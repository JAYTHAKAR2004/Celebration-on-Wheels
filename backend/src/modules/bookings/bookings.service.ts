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
  TIER_TO_PRISMA,
} from '../../utils/mappers';
import type {
  CancelBookingInput,
  CreateBookingInput,
  GetBookingsQuery,
  RescheduleBookingInput,
} from '../../validators/booking.validator';
import {
  releaseAvailabilitySlotTx,
  reserveAvailabilitySlotTx,
} from '../availability/availability.service';
import {
  createNotification,
  notifyAllAdmins,
} from '../notifications/notification.service';

function parseLocalSlotDateTime(bookingDate: string, preferredTime: string): Date {
  const [y, m, d] = bookingDate.split('-').map(Number);
  const [hh, mm] = preferredTime.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0);
}

function assertFutureSlot(bookingDate: string, preferredTime: string): void {
  const now = new Date();
  const scheduled = parseLocalSlotDateTime(bookingDate, preferredTime);
  if (Number.isNaN(scheduled.getTime())) {
    throw new ValidationError('Invalid booking date or time');
  }
  if (scheduled.getTime() < now.getTime() - 60_000) {
    throw new ValidationError('Booking date and time cannot be in the past');
  }
}

export async function calculateServerQuote(input: {
  occasion: OccasionType;
  carType: CarType;
  packageTier: PackageTier;
  extras: ExtraServiceId[];
  distanceKm: number;
  bookingDate: string;
  preferredTime: string;
}) {
  // Base calculation from authoritative pricing service
  const baseBreakdown = calculatePricing(input);

  // If DB has custom package/extra prices configured by admin, use those overrides
  const prismaOcc = OCCASION_TO_PRISMA[input.occasion];
  const prismaTier = TIER_TO_PRISMA[input.packageTier];
  const prismaCar = CAR_TYPE_TO_PRISMA[input.carType];

  const dbPackage = await prisma.decorationPackage.findUnique({
    where: {
      occasion_tier: {
        occasion: prismaOcc,
        tier: prismaTier,
      },
    },
    include: {
      prices: {
        where: { carType: prismaCar },
      },
    },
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
  assertFutureSlot(input.bookingDate, input.preferredTime);

  const quote = await calculateServerQuote({
    occasion: input.occasion,
    carType: input.carType,
    packageTier: input.packageTier,
    extras: input.extras,
    distanceKm: input.distanceKm,
    bookingDate: input.bookingDate,
    preferredTime: input.preferredTime,
  });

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
      input.preferredTime
    );

    const bookingNumber = await generateUniqueBookingNumber(tx);
    const bookingDateUtc = new Date(`${input.bookingDate}T00:00:00.000Z`);

    const created = await tx.booking.create({
      data: {
        bookingNumber,
        customerId,
        occasion: OCCASION_TO_PRISMA[input.occasion],
        carType: CAR_TYPE_TO_PRISMA[input.carType],
        carColor: input.carColor ?? null,
        packageId: quote.packageId!,
        bookingDate: bookingDateUtc,
        bookingTime: input.preferredTime,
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
    message: `Your ${input.occasion} booking for ${input.bookingDate} at ${input.preferredTime} has been submitted. Total: ₹${booking.totalAmount} (30% advance: ₹${booking.advanceAmount}).`,
    type: 'BOOKING_SUBMITTED',
    audience: 'CUSTOMER',
    relatedBookingId: booking.id,
    dedupeKey: `CUSTOMER:BOOKING_SUBMITTED:${booking.id}`,
  });

  await notifyAllAdmins({
    title: `New Booking: ${booking.bookingNumber}`,
    message: `${customer.fullName} requested ${input.occasion} (${input.carType}) on ${input.bookingDate} at ${input.preferredTime}.`,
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

export async function cancelCustomerBooking(
  customerId: string,
  bookingId: string,
  input: CancelBookingInput
) {
  const existing = await prisma.booking.findFirst({
    where: { id: bookingId, customerId },
  });

  if (!existing) {
    throw new NotFoundError('Booking');
  }

  if (!['PENDING', 'CONFIRMED'].includes(existing.bookingStatus)) {
    throw new BookingError(
      `Bookings in ${existing.bookingStatus} status cannot be cancelled by customer`
    );
  }

  const updated = await prisma.$transaction(async (tx) => {
    const cancelled = await tx.booking.update({
      where: { id: bookingId },
      data: {
        bookingStatus: 'CANCELLED',
        cancelledAt: new Date(),
        cancellationReason: input.cancellationReason.trim(),
      },
    });

    await releaseAvailabilitySlotTx(tx, existing.availabilitySlotId);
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
  assertFutureSlot(input.newBookingDate, input.newPreferredTime);

  const existing = await prisma.booking.findFirst({
    where: { id: bookingId, customerId },
  });

  if (!existing) {
    throw new NotFoundError('Booking');
  }

  if (!['PENDING', 'CONFIRMED'].includes(existing.bookingStatus)) {
    throw new BookingError(
      `Cannot reschedule a booking in ${existing.bookingStatus} status`
    );
  }

  const updated = await prisma.$transaction(async (tx) => {
    // Release old slot and reserve new slot atomically so double-booking is prevented
    await releaseAvailabilitySlotTx(tx, existing.availabilitySlotId);
    const newSlot = await reserveAvailabilitySlotTx(
      tx,
      input.newBookingDate,
      input.newPreferredTime
    );

    return tx.booking.update({
      where: { id: bookingId },
      data: {
        bookingDate: new Date(`${input.newBookingDate}T00:00:00.000Z`),
        bookingTime: input.newPreferredTime,
        availabilitySlotId: newSlot.id,
        rescheduleRequestedDate: new Date(`${input.newBookingDate}T00:00:00.000Z`),
        rescheduleRequestedTime: input.newPreferredTime,
        rescheduleReason: input.reason?.trim() ?? null,
        rescheduleStatus: 'APPROVED',
      },
    });
  });

  await createNotification({
    userId: customerId,
    title: `Booking Rescheduled (${updated.bookingNumber})`,
    message: `Your booking ${updated.bookingNumber} has been rescheduled to ${input.newBookingDate} at ${input.newPreferredTime}.`,
    type: 'BOOKING_RESCHEDULED',
    audience: 'CUSTOMER',
    relatedBookingId: updated.id,
    dedupeKey: `CUSTOMER:BOOKING_RESCHEDULED:${updated.id}:${input.newBookingDate}:${input.newPreferredTime}`,
  });

  await notifyAllAdmins({
    title: `Booking Rescheduled (${updated.bookingNumber})`,
    message: `Booking ${updated.bookingNumber} moved to ${input.newBookingDate} at ${input.newPreferredTime}.`,
    type: 'NEW_BOOKING',
    relatedBookingId: updated.id,
    dedupeKeyPrefix: `ADMIN:BOOKING_RESCHEDULED:${updated.id}:${input.newBookingDate}:${input.newPreferredTime}`,
  });

  return updated;
}
