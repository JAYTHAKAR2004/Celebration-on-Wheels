import crypto from 'crypto';
import {
  Prisma,
  type BookingStatus,
  type OccasionType as PrismaOccasionType,
  type PrismaClient,
} from '@prisma/client';
import { prisma } from '../../config/database';
import {
  calculatePricingFromRates,
  generateBookingNumber,
  pricingToJson,
  type OccasionType,
  type PackageTier,
} from '../../services/pricing.service';
import {
  assertCustomerCancellationAllowed,
  assertCustomerRescheduleCutoff,
  calculateRefundEligibility,
  formatUtcDateOnly,
  recordBookingStatusHistoryTx,
} from '../../services/booking-lifecycle.service';
import {
  AppError,
  BookingError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../utils/errors';
import {
  CAR_TYPE_TO_PRISMA,
  EXTRA_TO_PRISMA,
  OCCASION_TO_PRISMA,
  PRISMA_TO_OCCASION,
  PRISMA_TO_TIER,
  TIER_TO_PRISMA,
} from '../../utils/mappers';
import { parseIstDateTime } from '../../utils/datetime';
import {
  computeBookingRequestHash,
  type CancelBookingInput,
  type CreateBookingInput,
  type GetBookingsQuery,
  type QuoteBookingInput,
  type RescheduleBookingInput,
} from '../../validators/booking.validator';
import {
  isTimeWithinSlotWindow,
  releaseAvailabilitySlotTx,
  reserveAvailabilitySlotTx,
  swapAvailabilitySlotTx,
} from '../availability/availability.service';
import {
  createNotification,
  notifyAllAdmins,
  safeNotify,
} from '../notifications/notification.service';

type PrismaDbClient = PrismaClient | Prisma.TransactionClient;

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_BOOKING_TX_ATTEMPTS = 3;

function generateIdempotencyCuid(): string {
  return `c${crypto.randomBytes(12).toString('hex')}`;
}

export function isBookingNumberUniqueConstraintError(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') {
    return false;
  }
  const target = err.meta?.target;
  if (typeof target === 'string') {
    return target === 'Booking_bookingNumber_key' || target === 'bookingNumber';
  }
  if (Array.isArray(target)) {
    return target.length === 1 && target[0] === 'bookingNumber';
  }
  return false;
}

export function assertFutureSlot(
  bookingDate: string,
  preferredTime: string,
  now: Date = new Date()
): void {
  const scheduled = parseIstDateTime(bookingDate, preferredTime);
  if (!scheduled) {
    throw new ValidationError('Invalid booking date or time');
  }
  if (scheduled.getTime() < now.getTime() - 60_000) {
    throw new ValidationError('Booking date and time cannot be in the past');
  }
}

async function resolveSlotAndPreferredTime(
  client: PrismaDbClient,
  bookingDate: string,
  preferredTime?: string,
  slotId?: string
): Promise<{ preferredTime: string; slotId?: string }> {
  if (!slotId) {
    if (!preferredTime) {
      throw new ValidationError('Preferred time is required when slotId is not provided');
    }
    return { preferredTime };
  }

  const slot = await client.availabilitySlot.findUnique({
    where: { id: slotId },
  });
  if (!slot) {
    throw new ValidationError('Invalid slotId: availability slot not found');
  }

  const slotDateStr = slot.date.toISOString().slice(0, 10);
  if (slotDateStr !== bookingDate) {
    throw new ValidationError('Provided slotId does not match bookingDate');
  }

  const effectiveTime = preferredTime ?? slot.startTime;
  if (!isTimeWithinSlotWindow(effectiveTime, slot.startTime, slot.endTime)) {
    throw new ValidationError(
      `Preferred time ${effectiveTime} is outside selected slot window (${slot.startTime}-${slot.endTime})`
    );
  }

  return { preferredTime: effectiveTime, slotId: slot.id };
}

async function resolveAuthoritativeQuoteTx(
  client: PrismaDbClient,
  input: QuoteBookingInput,
  now: Date = new Date()
) {
  const resolvedSlot = await resolveSlotAndPreferredTime(
    client,
    input.bookingDate,
    input.preferredTime,
    input.slotId
  );

  const prismaCar = CAR_TYPE_TO_PRISMA[input.carType];
  let resolvedOccasion: OccasionType;
  let resolvedTier: PackageTier;

  const dbPackage = input.packageId
    ? await client.decorationPackage.findUnique({
        where: { id: input.packageId },
        include: {
          prices: {
            where: { carType: prismaCar },
          },
        },
      })
    : await (async () => {
        if (!input.occasion || !input.packageTier) {
          throw new ValidationError(
            'Occasion and packageTier are required when packageId is not provided'
          );
        }
        return client.decorationPackage.findUnique({
          where: {
            occasion_tier: {
              occasion: OCCASION_TO_PRISMA[input.occasion],
              tier: TIER_TO_PRISMA[input.packageTier],
            },
          },
          include: {
            prices: {
              where: { carType: prismaCar },
            },
          },
        });
      })();

  if (!dbPackage) {
    throw new ValidationError(
      input.packageId
        ? 'Invalid packageId: decoration package not found'
        : 'Selected decoration package is not available'
    );
  }

  if (!dbPackage.isActive) {
    throw new ValidationError('Selected decoration package is currently inactive');
  }

  if (input.packageId) {
    resolvedOccasion = PRISMA_TO_OCCASION[dbPackage.occasion];
    resolvedTier = PRISMA_TO_TIER[dbPackage.tier];

    if (input.occasion && input.occasion !== resolvedOccasion) {
      throw new ValidationError('Provided occasion does not match packageId');
    }
    if (input.packageTier && input.packageTier !== resolvedTier) {
      throw new ValidationError('Provided packageTier does not match packageId');
    }
  } else {
    resolvedOccasion = input.occasion!;
    resolvedTier = input.packageTier!;
  }

  const dbPkgPrice = dbPackage.prices[0]?.price;
  if (dbPkgPrice === undefined) {
    throw new ValidationError(
      `Selected package does not have pricing configured for vehicle type "${input.carType}"`
    );
  }

  const uniqueExtraSlugs = [...new Set(input.extras)];
  const dbExtraServiceIds = uniqueExtraSlugs.map((e) => EXTRA_TO_PRISMA[e]);
  let dbExtras: Array<{ id: string; serviceId: string; price: number; isActive: boolean }> = [];

  if (dbExtraServiceIds.length > 0) {
    const foundExtras = await client.extraService.findMany({
      where: { serviceId: { in: dbExtraServiceIds } },
    });
    const byServiceId = new Map(foundExtras.map((ex) => [ex.serviceId, ex]));

    const missingExtras = uniqueExtraSlugs.filter(
      (slug) => !byServiceId.has(EXTRA_TO_PRISMA[slug])
    );
    if (missingExtras.length > 0) {
      throw new ValidationError(
        `Requested extra service(s) not found: ${missingExtras.join(', ')}`
      );
    }

    const inactiveExtras = uniqueExtraSlugs.filter(
      (slug) => byServiceId.get(EXTRA_TO_PRISMA[slug])?.isActive !== true
    );
    if (inactiveExtras.length > 0) {
      throw new ValidationError(
        `Requested extra service(s) are currently inactive: ${inactiveExtras.join(', ')}`
      );
    }

    dbExtras = uniqueExtraSlugs.map((slug) => byServiceId.get(EXTRA_TO_PRISMA[slug])!);
  }

  const extrasTotal = dbExtras.reduce((sum, ex) => sum + ex.price, 0);

  const breakdown = calculatePricingFromRates({
    packagePrice: dbPkgPrice,
    extrasTotal,
    occasion: resolvedOccasion,
    distanceKm: input.distanceKm,
    bookingDate: input.bookingDate,
    preferredTime: resolvedSlot.preferredTime,
    now,
  });

  return {
    breakdown,
    packageId: dbPackage.id,
    dbExtras,
    occasion: resolvedOccasion,
    packageTier: resolvedTier,
    preferredTime: resolvedSlot.preferredTime,
    slotId: resolvedSlot.slotId,
  };
}

export async function calculateServerQuote(input: QuoteBookingInput, now: Date = new Date()) {
  return resolveAuthoritativeQuoteTx(prisma, input, now);
}

async function generateUniqueBookingNumber(tx: Prisma.TransactionClient): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = generateBookingNumber();
    const existing = await tx.booking.findUnique({
      where: { bookingNumber: candidate },
      select: { id: true },
    });
    if (!existing) {
      return candidate;
    }
  }
  throw new BookingError('Unable to allocate unique booking number, please retry');
}

export async function createBooking(
  customerId: string,
  input: CreateBookingInput,
  idempotencyKey?: string
) {
  const customer = await prisma.user.findUnique({
    where: { id: customerId },
    select: { id: true, fullName: true },
  });
  if (!customer) {
    throw new NotFoundError('Customer');
  }

  const now = new Date();
  const requestHash = idempotencyKey ? computeBookingRequestHash(input) : null;

  let txResult: {
    booking: Awaited<ReturnType<typeof prisma.booking.create>>;
    replayed: boolean;
    occasion: OccasionType;
    preferredTime: string;
  } | null = null;

  for (let attempt = 1; attempt <= MAX_BOOKING_TX_ATTEMPTS; attempt += 1) {
    try {
      txResult = await prisma.$transaction(async (tx) => {
        let idempotencyRowId: string | null = null;

        if (idempotencyKey && requestHash) {
          // Purge expired idempotency record for this user & key (Prisma ORM handles UTC TIMESTAMP(3) cleanly)
          await tx.bookingIdempotency.deleteMany({
            where: {
              userId: customerId,
              key: idempotencyKey,
              expiresAt: { lte: now },
            },
          });

          const candidateIdemId = generateIdempotencyCuid();
          const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS);

          const inserted = await tx.$queryRaw<Array<{ id: string }>>`
            INSERT INTO "BookingIdempotency" (
              "id",
              "userId",
              "key",
              "requestHash",
              "expiresAt",
              "createdAt",
              "updatedAt"
            )
            VALUES (
              ${candidateIdemId},
              ${customerId},
              ${idempotencyKey},
              ${requestHash},
              (${expiresAt} AT TIME ZONE 'UTC'),
              (${now} AT TIME ZONE 'UTC'),
              (${now} AT TIME ZONE 'UTC')
            )
            ON CONFLICT ("userId", "key") DO NOTHING
            RETURNING "id";
          `;

          if (inserted.length === 0) {
            const existingIdem = await tx.bookingIdempotency.findUnique({
              where: {
                userId_key: {
                  userId: customerId,
                  key: idempotencyKey,
                },
              },
              include: {
                booking: {
                  include: {
                    package: true,
                    items: { include: { extraService: true } },
                    payments: true,
                  },
                },
              },
            });

            if (!existingIdem) {
              throw new ConflictError(
                'Idempotency key state changed concurrently; please retry'
              );
            }

            if (existingIdem.requestHash !== requestHash) {
              throw new ConflictError(
                'Idempotency-Key has already been used with a different booking payload'
              );
            }

            if (!existingIdem.bookingId || !existingIdem.booking) {
              throw new AppError(
                'Idempotency integrity error: committed key has no associated booking',
                500,
                'IDEMPOTENCY_INTEGRITY_ERROR'
              );
            }

            return {
              booking: existingIdem.booking,
              replayed: true,
              occasion: PRISMA_TO_OCCASION[existingIdem.booking.occasion],
              preferredTime: existingIdem.booking.bookingTime,
            };
          }

          idempotencyRowId = inserted[0].id;
        }

        // Authoritative database-backed pricing resolved atomically inside the transaction
        const quote = await resolveAuthoritativeQuoteTx(
          tx,
          {
            packageId: input.packageId,
            occasion: input.occasion,
            carType: input.carType,
            packageTier: input.packageTier,
            extras: input.extras,
            distanceKm: input.distanceKm,
            bookingDate: input.bookingDate,
            slotId: input.slotId,
            preferredTime: input.preferredTime,
          },
          now
        );

        assertFutureSlot(input.bookingDate, quote.preferredTime, now);

        const slot = await reserveAvailabilitySlotTx(
          tx,
          input.bookingDate,
          quote.preferredTime,
          quote.slotId
        );

        const bookingNumber = await generateUniqueBookingNumber(tx);
        const bookingDateUtc = new Date(`${input.bookingDate}T00:00:00.000Z`);

        const created = await tx.booking.create({
          data: {
            bookingNumber,
            customerId,
            occasion: OCCASION_TO_PRISMA[quote.occasion],
            carType: CAR_TYPE_TO_PRISMA[input.carType],
            carColor: input.carColor ?? null,
            packageId: quote.packageId,
            bookingDate: bookingDateUtc,
            bookingTime: quote.preferredTime,
            originalBookingDate: bookingDateUtc,
            originalBookingTime: quote.preferredTime,
            fullAddress: input.fullAddress.trim(),
            landmark: input.landmark?.trim() ?? null,
            distanceKm: input.distanceKm,
            bannerMessage: input.bannerMessage?.trim() ?? null,
            customizationData: {
              ...(input.customizationData ?? {}),
              pricingBreakdown: pricingToJson(quote.breakdown),
            } as Prisma.InputJsonValue,
            subtotal: quote.breakdown.subtotal,
            travelCharge: quote.breakdown.travelCharge,
            surchargeTotal: quote.breakdown.surchargeTotal,
            totalAmount: quote.breakdown.total,
            advanceAmount: quote.breakdown.advance,
            balanceAmount: quote.breakdown.balance,
            bookingStatus: 'PENDING',
            paymentStatus: input.upiTransactionId ? 'ADVANCE_PENDING' : 'UNPAID',
            availabilitySlotId: slot.id,
            items: {
              create: quote.dbExtras.map((extra) => ({
                extraServiceId: extra.id,
                quantity: 1,
                unitPrice: extra.price,
                totalPrice: extra.price,
              })),
            },
            ...(input.upiTransactionId
              ? {
                  payments: {
                    create: {
                      amount: quote.breakdown.advance,
                      paymentMethod: 'UPI',
                      transactionId: input.upiTransactionId.trim(),
                      status: 'ADVANCE_PENDING',
                    },
                  },
                }
              : {}),
          },
          include: {
            package: true,
            items: { include: { extraService: true } },
            payments: true,
          },
        });

        if (idempotencyRowId) {
          await tx.bookingIdempotency.update({
            where: { id: idempotencyRowId },
            data: { bookingId: created.id },
          });
        }

        await recordBookingStatusHistoryTx(tx, {
          bookingId: created.id,
          previousStatus: null,
          newStatus: 'PENDING',
          actorType: 'CUSTOMER',
          actorId: customerId,
          reason: 'Booking created',
          metadata: {
            bookingNumber: created.bookingNumber,
            bookingDate: input.bookingDate,
            bookingTime: quote.preferredTime,
            totalAmount: created.totalAmount,
          },
        });

        return {
          booking: created,
          replayed: false,
          occasion: quote.occasion,
          preferredTime: quote.preferredTime,
        };
      });
      break;
    } catch (err) {
      if (
        isBookingNumberUniqueConstraintError(err) &&
        attempt < MAX_BOOKING_TX_ATTEMPTS
      ) {
        continue;
      }
      throw err;
    }
  }

  if (!txResult) {
    throw new BookingError('Unable to allocate unique booking number, please retry');
  }

  const { booking, replayed, occasion, preferredTime } = txResult;

  if (!replayed) {
    // Persistent + real-time notifications isolated so notification failures never fail committed bookings
    await safeNotify(
      { event: 'BOOKING_SUBMITTED', bookingId: booking.id },
      () =>
        createNotification({
          userId: customerId,
          title: `Booking Submitted (${booking.bookingNumber})`,
          message: `Your ${occasion} booking for ${input.bookingDate} at ${preferredTime} has been submitted. Total: ₹${booking.totalAmount} (30% advance: ₹${booking.advanceAmount}).`,
          type: 'BOOKING_SUBMITTED',
          audience: 'CUSTOMER',
          relatedBookingId: booking.id,
          dedupeKey: `CUSTOMER:BOOKING_SUBMITTED:${booking.id}`,
        })
    );

    await safeNotify(
      { event: 'NEW_BOOKING', bookingId: booking.id },
      () =>
        notifyAllAdmins({
          title: `New Booking: ${booking.bookingNumber}`,
          message: `${customer.fullName} requested ${occasion} (${input.carType}) on ${input.bookingDate} at ${preferredTime}.`,
          type: 'NEW_BOOKING',
          relatedBookingId: booking.id,
          dedupeKeyPrefix: `ADMIN:NEW_BOOKING:${booking.id}`,
        })
    );

    if (input.upiTransactionId) {
      await safeNotify(
        { event: 'ADVANCE_REPORTED', bookingId: booking.id },
        () =>
          notifyAllAdmins({
            title: `Advance UTR Reported (${booking.bookingNumber})`,
            message: `Customer reported UPI UTR ${input.upiTransactionId} for ₹${booking.advanceAmount}. Awaiting staff verification.`,
            type: 'ADVANCE_REPORTED',
            relatedBookingId: booking.id,
            dedupeKeyPrefix: `ADMIN:ADVANCE_REPORTED:${booking.id}`,
          })
      );
    }
  }

  return { booking, replayed };
}

export async function getCustomerBookings(customerId: string, query: GetBookingsQuery) {
  const where: Prisma.BookingWhereInput = {
    customerId,
    ...(query.status ? { bookingStatus: query.status } : {}),
    ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
    ...(query.occasion ? { occasion: OCCASION_TO_PRISMA[query.occasion] } : {}),
    ...(query.startDate || query.endDate
      ? {
          bookingDate: {
            ...(query.startDate
              ? { gte: new Date(`${query.startDate}T00:00:00.000Z`) }
              : {}),
            ...(query.endDate
              ? { lte: new Date(`${query.endDate}T23:59:59.999Z`) }
              : {}),
          },
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      include: {
        package: true,
        items: { include: { extraService: true } },
        payments: { orderBy: { createdAt: 'desc' } },
      },
      orderBy: { [query.sortBy]: query.sortOrder },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.booking.count({ where }),
  ]);

  return { items, total };
}

export async function getCustomerBookingById(
  userId: string,
  role: string,
  bookingId: string
) {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: {
      customer: {
        select: { id: true, fullName: true, email: true, phone: true },
      },
      package: true,
      items: { include: { extraService: true } },
      payments: { orderBy: { createdAt: 'desc' } },
      reviews: true,
    },
  });

  if (!booking) {
    throw new NotFoundError('Booking');
  }

  if (role !== 'ADMIN' && booking.customerId !== userId) {
    throw new NotFoundError('Booking');
  }

  return booking;
}

interface LockedCustomerBookingRow {
  id: string;
  customerId: string;
  bookingNumber: string;
  occasion: PrismaOccasionType;
  bookingDate: Date;
  bookingTime: string;
  originalBookingDate: Date | null;
  originalBookingTime: string | null;
  distanceKm: number;
  subtotal: number;
  travelCharge: number;
  totalAmount: number;
  bookingStatus: BookingStatus;
  availabilitySlotId: string | null;
  customizationData: Prisma.JsonValue | null;
}

async function lockCustomerBookingForUpdateTx(
  tx: Prisma.TransactionClient,
  bookingId: string,
  customerId: string
): Promise<LockedCustomerBookingRow | null> {
  const rows = await tx.$queryRaw<LockedCustomerBookingRow[]>`
    SELECT
      "id",
      "customerId",
      "bookingNumber",
      "occasion",
      "bookingDate",
      "bookingTime",
      "originalBookingDate",
      "originalBookingTime",
      "distanceKm",
      "subtotal",
      "travelCharge",
      "totalAmount",
      "bookingStatus",
      "availabilitySlotId",
      "customizationData"
    FROM "Booking"
    WHERE "id" = ${bookingId} AND "customerId" = ${customerId}
    FOR UPDATE;
  `;
  return rows[0] ?? null;
}

export async function cancelCustomerBooking(
  customerId: string,
  bookingId: string,
  input: CancelBookingInput
) {
  const now = new Date();
  const { updated, refundEligibility } = await prisma.$transaction(async (tx) => {
    const locked = await lockCustomerBookingForUpdateTx(tx, bookingId, customerId);

    if (!locked) {
      throw new NotFoundError('Booking');
    }

    if (!['PENDING', 'CONFIRMED'].includes(locked.bookingStatus)) {
      throw new BookingError(
        `Bookings in ${locked.bookingStatus} status cannot be cancelled by customer`
      );
    }

    assertCustomerCancellationAllowed(locked.bookingDate, locked.bookingTime, now);

    const payments = await tx.payment.findMany({
      where: { bookingId },
      select: {
        amount: true,
        status: true,
        refundAmount: true,
        verifiedAt: true,
      },
    });

    const eligibility = calculateRefundEligibility({
      bookingDate: locked.bookingDate,
      bookingTime: locked.bookingTime,
      originalBookingDate: locked.originalBookingDate,
      originalBookingTime: locked.originalBookingTime,
      cancelledAt: now,
      payments,
    });

    const reason = input.cancellationReason.trim();
    const cancelled = await tx.booking.update({
      where: { id: bookingId },
      data: {
        bookingStatus: 'CANCELLED',
        cancelledAt: now,
        cancellationReason: reason,
        refundEligibilityPercent: eligibility.refundEligibilityPercent,
        eligibleRefundAmount: eligibility.eligibleRefundAmount,
      },
    });

    await releaseAvailabilitySlotTx(tx, locked.availabilitySlotId);

    await recordBookingStatusHistoryTx(tx, {
      bookingId,
      previousStatus: locked.bookingStatus,
      newStatus: 'CANCELLED',
      actorType: 'CUSTOMER',
      actorId: customerId,
      reason,
      metadata: {
        refundEligibilityPercent: eligibility.refundEligibilityPercent,
        eligibleRefundAmount: eligibility.eligibleRefundAmount,
        verifiedPaidAmount: eligibility.verifiedPaidAmount,
        previouslyRecordedRefunds: eligibility.previouslyRecordedRefunds,
        hoursBeforeBooking: eligibility.hoursBeforeBooking,
        isRefundProcessed: false,
      },
    });

    return { updated: cancelled, refundEligibility: eligibility };
  });

  await safeNotify(
    { event: 'BOOKING_CANCELLED', bookingId: updated.id },
    () =>
      createNotification({
        userId: customerId,
        title: `Booking Cancelled (${updated.bookingNumber})`,
        message: `Your booking ${updated.bookingNumber} has been cancelled. Refund eligibility: ${refundEligibility.refundEligibilityPercent}% (₹${refundEligibility.eligibleRefundAmount} eligible against verified payments; refunds are processed manually by staff).`,
        type: 'BOOKING_CANCELLED',
        audience: 'CUSTOMER',
        relatedBookingId: updated.id,
        dedupeKey: `CUSTOMER:BOOKING_CANCELLED:${updated.id}`,
      })
  );

  await safeNotify(
    { event: 'BOOKING_CANCELLED_ADMIN', bookingId: updated.id },
    () =>
      notifyAllAdmins({
        title: `Booking Cancelled (${updated.bookingNumber})`,
        message: `Customer cancelled booking ${updated.bookingNumber}. Reason: ${input.cancellationReason}. Eligible refund: ₹${refundEligibility.eligibleRefundAmount} (${refundEligibility.refundEligibilityPercent}%).`,
        type: 'BOOKING_CANCELLED_ADMIN',
        relatedBookingId: updated.id,
        dedupeKeyPrefix: `ADMIN:BOOKING_CANCELLED:${updated.id}`,
      })
  );

  return {
    ...updated,
    refundEligibility,
  };
}

export async function requestBookingReschedule(
  customerId: string,
  bookingId: string,
  input: RescheduleBookingInput
) {
  const now = new Date();

  const { updated, preferredTime, historyId } = await prisma.$transaction(async (tx) => {
    const locked = await lockCustomerBookingForUpdateTx(tx, bookingId, customerId);

    if (!locked) {
      throw new NotFoundError('Booking');
    }

    if (!['PENDING', 'CONFIRMED'].includes(locked.bookingStatus)) {
      throw new BookingError(
        `Cannot reschedule a booking in ${locked.bookingStatus} status`
      );
    }

    const originalDate = locked.originalBookingDate ?? locked.bookingDate;
    const originalTime = locked.originalBookingTime ?? locked.bookingTime;

    // Enforce approved 6-hour cutoff against the ORIGINAL scheduled booking datetime in IST
    assertCustomerRescheduleCutoff(originalDate, originalTime, now);

    // Resolve target slot inside the transaction to prevent TOCTOU races
    const resolvedSlot = await resolveSlotAndPreferredTime(
      tx,
      input.newBookingDate,
      input.newPreferredTime,
      input.slotId
    );

    assertFutureSlot(input.newBookingDate, resolvedSlot.preferredTime, now);

    // Recalculate authoritative surcharges & totals without silently changing package/extra unit prices
    const items = await tx.bookingItem.findMany({
      where: { bookingId },
      select: { totalPrice: true },
    });
    const extrasPrice = items.reduce((sum, item) => sum + item.totalPrice, 0);
    const packagePrice = Math.max(
      0,
      locked.subtotal - locked.travelCharge - extrasPrice
    );

    const recalculated = calculatePricingFromRates({
      occasion: PRISMA_TO_OCCASION[locked.occasion],
      packagePrice,
      extrasTotal: extrasPrice,
      distanceKm: locked.distanceKm,
      bookingDate: input.newBookingDate,
      preferredTime: resolvedSlot.preferredTime,
      now,
    });

    // Atomically swap slots using deterministic ascending-ID locking (prevents cross-slot 40P01 deadlocks)
    const newSlot = await swapAvailabilitySlotTx(
      tx,
      locked.availabilitySlotId,
      input.newBookingDate,
      resolvedSlot.preferredTime,
      resolvedSlot.slotId
    );

    const existingCustomization =
      locked.customizationData &&
      typeof locked.customizationData === 'object' &&
      !Array.isArray(locked.customizationData)
        ? (locked.customizationData as Record<string, unknown>)
        : {};

    const newBookingDateUtc = new Date(`${input.newBookingDate}T00:00:00.000Z`);
    const reason = input.reason?.trim() ?? null;

    const nextBooking = await tx.booking.update({
      where: { id: bookingId },
      data: {
        bookingDate: newBookingDateUtc,
        bookingTime: resolvedSlot.preferredTime,
        originalBookingDate: originalDate,
        originalBookingTime: originalTime,
        availabilitySlotId: newSlot.id,
        subtotal: recalculated.subtotal,
        travelCharge: recalculated.travelCharge,
        surchargeTotal: recalculated.surchargeTotal,
        totalAmount: recalculated.total,
        advanceAmount: recalculated.advance,
        balanceAmount: recalculated.balance,
        customizationData: {
          ...existingCustomization,
          pricingBreakdown: pricingToJson(recalculated),
        } as Prisma.InputJsonValue,
        rescheduleRequestedDate: newBookingDateUtc,
        rescheduleRequestedTime: resolvedSlot.preferredTime,
        rescheduleReason: reason,
        rescheduleStatus: 'APPROVED',
      },
    });

    const historyEntry = await recordBookingStatusHistoryTx(tx, {
      bookingId,
      previousStatus: locked.bookingStatus,
      newStatus: locked.bookingStatus,
      actorType: 'CUSTOMER',
      actorId: customerId,
      reason: reason ?? 'Customer rescheduled booking',
      metadata: {
        event: 'BOOKING_RESCHEDULED',
        previousBookingDate: formatUtcDateOnly(locked.bookingDate),
        previousBookingTime: locked.bookingTime,
        newBookingDate: input.newBookingDate,
        newBookingTime: resolvedSlot.preferredTime,
        originalBookingDate: formatUtcDateOnly(originalDate),
        originalBookingTime: originalTime,
        previousSlotId: locked.availabilitySlotId,
        newSlotId: newSlot.id,
        previousTotalAmount: locked.totalAmount,
        newTotalAmount: recalculated.total,
      },
    });

    return {
      updated: nextBooking,
      preferredTime: resolvedSlot.preferredTime,
      historyId: historyEntry.id,
    };
  });

  await safeNotify(
    { event: 'BOOKING_RESCHEDULED', bookingId: updated.id },
    () =>
      createNotification({
        userId: customerId,
        title: `Booking Rescheduled (${updated.bookingNumber})`,
        message: `Your booking ${updated.bookingNumber} has been rescheduled to ${input.newBookingDate} at ${preferredTime}. Updated total: ₹${updated.totalAmount}.`,
        type: 'BOOKING_RESCHEDULED',
        audience: 'CUSTOMER',
        relatedBookingId: updated.id,
        dedupeKey: `CUSTOMER:BOOKING_RESCHEDULED:${updated.id}:${historyId}`,
      })
  );

  await safeNotify(
    { event: 'BOOKING_RESCHEDULED_ADMIN', bookingId: updated.id },
    () =>
      notifyAllAdmins({
        title: `Booking Rescheduled (${updated.bookingNumber})`,
        message: `Booking ${updated.bookingNumber} moved to ${input.newBookingDate} at ${preferredTime}. Updated total: ₹${updated.totalAmount}.`,
        type: 'BOOKING_RESCHEDULED_ADMIN',
        relatedBookingId: updated.id,
        dedupeKeyPrefix: `ADMIN:BOOKING_RESCHEDULED:${updated.id}:${historyId}`,
      })
  );

  return updated;
}
