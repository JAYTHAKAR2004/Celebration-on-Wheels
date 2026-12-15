import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import {
  calculatePricing,
  generateBookingNumber,
  pricingToJson,
  type CarType,
  type ExtraServiceId,
  type OccasionType,
  type PackageTier,
} from '../../services/pricing.service';
import {
  BookingError,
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
import type {
  CancelBookingInput,
  CreateBookingInput,
  GetBookingsQuery,
  QuoteBookingInput,
  RescheduleBookingInput,
} from '../../validators/booking.validator';
import {
  isTimeWithinSlotWindow,
  releaseAvailabilitySlotTx,
  reserveAvailabilitySlotTx,
} from '../availability/availability.service';
import {
  createNotification,
  notifyAllAdmins,
} from '../notifications/notification.service';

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

  const slot = await prisma.availabilitySlot.findUnique({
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

export async function calculateServerQuote(input: QuoteBookingInput) {
  const resolvedSlot = await resolveSlotAndPreferredTime(
    input.bookingDate,
    input.preferredTime,
    input.slotId
  );

  const prismaCar = CAR_TYPE_TO_PRISMA[input.carType];
  let resolvedOccasion: OccasionType;
  let resolvedTier: PackageTier;

  const dbPackage = input.packageId
    ? await prisma.decorationPackage.findUnique({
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
        return prisma.decorationPackage.findUnique({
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

  if (input.packageId) {
    if (!dbPackage) {
      throw new ValidationError('Invalid packageId: decoration package not found');
    }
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

  // Base calculation from authoritative pricing service
  const baseBreakdown = calculatePricing({
    occasion: resolvedOccasion,
    carType: input.carType,
    packageTier: resolvedTier,
    extras: input.extras,
    distanceKm: input.distanceKm,
    bookingDate: input.bookingDate,
    preferredTime: resolvedSlot.preferredTime,
  });

  const dbExtraIds = [...new Set(input.extras)].map((e) => EXTRA_TO_PRISMA[e]);
  const dbExtras =
    dbExtraIds.length > 0
      ? await prisma.extraService.findMany({
          where: { serviceId: { in: dbExtraIds }, isActive: true },
        })
      : [];

  const dbPkgPrice = dbPackage?.prices[0]?.price;
  const packagePrice = dbPkgPrice ?? baseBreakdown.packagePrice;

  const extrasTotal =
    dbExtras.length === dbExtraIds.length && dbExtras.length > 0
      ? dbExtras.reduce((sum, ex) => sum + ex.price, 0)
      : baseBreakdown.extrasTotal;

  if (
    packagePrice === baseBreakdown.packagePrice &&
    extrasTotal === baseBreakdown.extrasTotal
  ) {
    return {
      breakdown: baseBreakdown,
      packageId: dbPackage?.id ?? null,
      dbExtras,
      occasion: resolvedOccasion,
      packageTier: resolvedTier,
      preferredTime: resolvedSlot.preferredTime,
      slotId: resolvedSlot.slotId,
    };
  }

  // Recompute totals with DB price overrides
  const subtotal = packagePrice + extrasTotal + baseBreakdown.travelCharge;
  const surcharges = baseBreakdown.surcharges.map((s) => ({
    ...s,
    amount: Math.round(subtotal * s.rate),
  }));
  const surchargeTotal = surcharges.reduce((sum, s) => sum + s.amount, 0);
  const total = subtotal + surchargeTotal;
  const advance = Math.round(total * 0.3);
  const balance = total - advance;

  return {
    breakdown: {
      packagePrice,
      extrasTotal,
      travelCharge: baseBreakdown.travelCharge,
      billableKm: baseBreakdown.billableKm,
      subtotal,
      surcharges,
      surchargeTotal,
      total,
      advance,
      balance,
    },
    packageId: dbPackage?.id ?? null,
    dbExtras,
    occasion: resolvedOccasion,
    packageTier: resolvedTier,
    preferredTime: resolvedSlot.preferredTime,
    slotId: resolvedSlot.slotId,
  };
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

export async function createBooking(customerId: string, input: CreateBookingInput) {
  const quote = await calculateServerQuote({
    packageId: input.packageId,
    occasion: input.occasion,
    carType: input.carType,
    packageTier: input.packageTier,
    extras: input.extras,
    distanceKm: input.distanceKm,
    bookingDate: input.bookingDate,
    slotId: input.slotId,
    preferredTime: input.preferredTime,
  });

  assertFutureSlot(input.bookingDate, quote.preferredTime);

  if (!quote.packageId) {
    throw new ValidationError(
      'Selected decoration package is not seeded/available in the database'
    );
  }

  const customer = await prisma.user.findUnique({
    where: { id: customerId },
    select: { id: true, fullName: true },
  });
  if (!customer) {
    throw new NotFoundError('Customer');
  }

  const booking = await prisma.$transaction(async (tx) => {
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
        packageId: quote.packageId!,
        bookingDate: bookingDateUtc,
        bookingTime: quote.preferredTime,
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

    return created;
  });

  // Persistent + real-time notifications (non-blocking if socket not mounted in tests)
  await createNotification({
    userId: customerId,
    title: `Booking Submitted (${booking.bookingNumber})`,
    message: `Your ${quote.occasion} booking for ${input.bookingDate} at ${quote.preferredTime} has been submitted. Total: ₹${booking.totalAmount} (30% advance: ₹${booking.advanceAmount}).`,
    type: 'BOOKING_SUBMITTED',
    audience: 'CUSTOMER',
    relatedBookingId: booking.id,
    dedupeKey: `CUSTOMER:BOOKING_SUBMITTED:${booking.id}`,
  });

  await notifyAllAdmins({
    title: `New Booking: ${booking.bookingNumber}`,
    message: `${customer.fullName} requested ${quote.occasion} (${input.carType}) on ${input.bookingDate} at ${quote.preferredTime}.`,
    type: 'NEW_BOOKING',
    relatedBookingId: booking.id,
    dedupeKeyPrefix: `ADMIN:NEW_BOOKING:${booking.id}`,
  });

  if (input.upiTransactionId) {
    await notifyAllAdmins({
      title: `Advance UTR Reported (${booking.bookingNumber})`,
      message: `Customer reported UPI UTR ${input.upiTransactionId} for ₹${booking.advanceAmount}. Awaiting staff verification.`,
      type: 'ADVANCE_REPORTED',
      relatedBookingId: booking.id,
      dedupeKeyPrefix: `ADMIN:ADVANCE_REPORTED:${booking.id}`,
    });
  }

  return booking;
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

async function lockCustomerBookingForUpdateTx(
  tx: Prisma.TransactionClient,
  bookingId: string,
  customerId: string
): Promise<{
  id: string;
  customerId: string;
  bookingStatus: string;
  availabilitySlotId: string | null;
} | null> {
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      customerId: string;
      bookingStatus: string;
      availabilitySlotId: string | null;
    }>
  >`
    SELECT "id", "customerId", "bookingStatus", "availabilitySlotId"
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
  const updated = await prisma.$transaction(async (tx) => {
    const locked = await lockCustomerBookingForUpdateTx(tx, bookingId, customerId);

    if (!locked) {
      throw new NotFoundError('Booking');
    }

    if (!['PENDING', 'CONFIRMED'].includes(locked.bookingStatus)) {
      throw new BookingError(
        `Bookings in ${locked.bookingStatus} status cannot be cancelled by customer`
      );
    }

    const cancelled = await tx.booking.update({
      where: { id: bookingId },
      data: {
        bookingStatus: 'CANCELLED',
        cancelledAt: new Date(),
        cancellationReason: input.cancellationReason.trim(),
      },
    });

    await releaseAvailabilitySlotTx(tx, locked.availabilitySlotId);
    return cancelled;
  });

  await createNotification({
    userId: customerId,
    title: `Booking Cancelled (${updated.bookingNumber})`,
    message: `Your booking ${updated.bookingNumber} has been cancelled.`,
    type: 'BOOKING_CANCELLED',
    audience: 'CUSTOMER',
    relatedBookingId: updated.id,
    dedupeKey: `CUSTOMER:BOOKING_CANCELLED:${updated.id}`,
  });

  await notifyAllAdmins({
    title: `Booking Cancelled (${updated.bookingNumber})`,
    message: `Customer cancelled booking ${updated.bookingNumber}. Reason: ${input.cancellationReason}`,
    type: 'BOOKING_CANCELLED_ADMIN',
    relatedBookingId: updated.id,
    dedupeKeyPrefix: `ADMIN:BOOKING_CANCELLED:${updated.id}`,
  });

  return updated;
}

export async function requestBookingReschedule(
  customerId: string,
  bookingId: string,
  input: RescheduleBookingInput
) {
  const resolvedSlot = await resolveSlotAndPreferredTime(
    input.newBookingDate,
    input.newPreferredTime,
    input.slotId
  );

  assertFutureSlot(input.newBookingDate, resolvedSlot.preferredTime);

  const updated = await prisma.$transaction(async (tx) => {
    const locked = await lockCustomerBookingForUpdateTx(tx, bookingId, customerId);

    if (!locked) {
      throw new NotFoundError('Booking');
    }

    if (!['PENDING', 'CONFIRMED'].includes(locked.bookingStatus)) {
      throw new BookingError(
        `Cannot reschedule a booking in ${locked.bookingStatus} status`
      );
    }

    // Release old slot and reserve new slot atomically so double-booking is prevented
    await releaseAvailabilitySlotTx(tx, locked.availabilitySlotId);
    const newSlot = await reserveAvailabilitySlotTx(
      tx,
      input.newBookingDate,
      resolvedSlot.preferredTime,
      resolvedSlot.slotId
    );

    return tx.booking.update({
      where: { id: bookingId },
      data: {
        bookingDate: new Date(`${input.newBookingDate}T00:00:00.000Z`),
        bookingTime: resolvedSlot.preferredTime,
        availabilitySlotId: newSlot.id,
        rescheduleRequestedDate: new Date(`${input.newBookingDate}T00:00:00.000Z`),
        rescheduleRequestedTime: resolvedSlot.preferredTime,
        rescheduleReason: input.reason?.trim() ?? null,
        rescheduleStatus: 'APPROVED',
      },
    });
  });

  await createNotification({
    userId: customerId,
    title: `Booking Rescheduled (${updated.bookingNumber})`,
    message: `Your booking ${updated.bookingNumber} has been rescheduled to ${input.newBookingDate} at ${resolvedSlot.preferredTime}.`,
    type: 'BOOKING_RESCHEDULED',
    audience: 'CUSTOMER',
    relatedBookingId: updated.id,
    dedupeKey: `CUSTOMER:BOOKING_RESCHEDULED:${updated.id}:${input.newBookingDate}:${resolvedSlot.preferredTime}`,
  });

  await notifyAllAdmins({
    title: `Booking Rescheduled (${updated.bookingNumber})`,
    message: `Booking ${updated.bookingNumber} moved to ${input.newBookingDate} at ${resolvedSlot.preferredTime}.`,
    type: 'NEW_BOOKING',
    relatedBookingId: updated.id,
    dedupeKeyPrefix: `ADMIN:BOOKING_RESCHEDULED:${updated.id}:${input.newBookingDate}:${resolvedSlot.preferredTime}`,
  });

  return updated;
}
