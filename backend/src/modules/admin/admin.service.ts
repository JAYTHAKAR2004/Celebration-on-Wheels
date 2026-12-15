import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { emitBookingStatusUpdate } from '../../config/socket';
import {
  BookingError,
  NotFoundError,
  PaymentError,
} from '../../utils/errors';
import {
  CAR_TYPE_TO_PRISMA,
  EXTRA_TO_PRISMA,
  OCCASION_TO_PRISMA,
  TIER_TO_PRISMA,
} from '../../utils/mappers';
import type {
  AdminAvailabilityQuery,
  AdminBookingsQuery,
  AdminCreateAvailabilitySlotInput,
  AdminCreateExtraServiceInput,
  AdminCreatePackageInput,
  AdminDashboardQuery,
  AdminModerateReviewInput,
  AdminRecordRefundInput,
  AdminReviewsQuery,
  AdminUpdateAvailabilitySlotInput,
  AdminUpdateBookingStatusInput,
  AdminUpdateExtraServiceInput,
  AdminUpdatePackageInput,
  AdminVerifyPaymentInput,
} from '../../validators/admin.validator';
import type { GetUsersQuery } from '../../validators/user.validator';
import { sanitizeUser } from '../auth/auth.service';
import {
  releaseAvailabilitySlotTx,
  toDateOnlyUtc,
} from '../availability/availability.service';
import { createNotification } from '../notifications/notification.service';

interface AuditMeta {
  adminUserId: string;
  ipAddress?: string;
  userAgent?: string;
}

async function writeAuditLog(
  tx: Prisma.TransactionClient,
  meta: AuditMeta,
  action: string,
  entityType: string,
  entityId: string,
  oldData: unknown,
  newData: unknown
) {
  await tx.auditLog.create({
    data: {
      adminUserId: meta.adminUserId,
      action,
      entityType,
      entityId,
      oldData: oldData ? (oldData as Prisma.InputJsonValue) : undefined,
      newData: newData ? (newData as Prisma.InputJsonValue) : undefined,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    },
  });
}

export async function getDashboardStats(query: AdminDashboardQuery) {
  const dateFilter: Prisma.BookingWhereInput =
    query.startDate || query.endDate
      ? {
          createdAt: {
            ...(query.startDate
              ? { gte: new Date(`${query.startDate}T00:00:00.000Z`) }
              : {}),
            ...(query.endDate
              ? { lte: new Date(`${query.endDate}T23:59:59.999Z`) }
              : {}),
          },
        }
      : {};

  const [
    totalBookings,
    pendingBookings,
    confirmedBookings,
    completedBookings,
    cancelledBookings,
    totalCustomers,
    pendingManualPayments,
    verifiedPaymentsAgg,
    upcomingBookings,
  ] = await Promise.all([
    prisma.booking.count({ where: dateFilter }),
    prisma.booking.count({ where: { ...dateFilter, bookingStatus: 'PENDING' } }),
    prisma.booking.count({ where: { ...dateFilter, bookingStatus: 'CONFIRMED' } }),
    prisma.booking.count({ where: { ...dateFilter, bookingStatus: 'COMPLETED' } }),
    prisma.booking.count({ where: { ...dateFilter, bookingStatus: 'CANCELLED' } }),
    prisma.user.count({ where: { role: 'CUSTOMER' } }),
    prisma.payment.count({ where: { status: 'ADVANCE_PENDING' } }),
    prisma.payment.aggregate({
      where: { status: { in: ['ADVANCE_PAID', 'PARTIALLY_PAID', 'PAID'] } },
      _sum: { amount: true },
    }),
    prisma.booking.findMany({
      where: {
        bookingStatus: { in: ['PENDING', 'CONFIRMED', 'ASSIGNED'] },
        bookingDate: { gte: new Date(new Date().toISOString().slice(0, 10)) },
      },
      include: {
        customer: { select: { id: true, fullName: true, phone: true } },
        package: { select: { id: true, name: true, occasion: true } },
      },
      orderBy: { bookingDate: 'asc' },
      take: 10,
    }),
  ]);

  return {
    summary: {
      totalBookings,
      pendingBookings,
      confirmedBookings,
      completedBookings,
      cancelledBookings,
      totalCustomers,
      pendingManualPayments,
      verifiedRevenueInr: verifiedPaymentsAgg._sum.amount ?? 0,
    },
    upcomingBookings,
  };
}

export async function listAdminBookings(query: AdminBookingsQuery) {
  const where: Prisma.BookingWhereInput = {
    ...(query.status ? { bookingStatus: query.status } : {}),
    ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
    ...(query.occasion ? { occasion: OCCASION_TO_PRISMA[query.occasion] } : {}),
    ...(query.carType ? { carType: CAR_TYPE_TO_PRISMA[query.carType] } : {}),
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
    ...(query.search
      ? {
          OR: [
            { bookingNumber: { contains: query.search, mode: 'insensitive' } },
            {
              customer: {
                fullName: { contains: query.search, mode: 'insensitive' },
              },
            },
            {
              customer: {
                phone: { contains: query.search, mode: 'insensitive' },
              },
            },
          ],
        }
      : {}),
  };

  const orderBy: Prisma.BookingOrderByWithRelationInput =
    query.sortBy === 'customerName'
      ? { customer: { fullName: query.sortOrder } }
      : { [query.sortBy]: query.sortOrder };

  const [items, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      include: {
        customer: {
          select: { id: true, fullName: true, email: true, phone: true },
        },
        package: true,
        items: { include: { extraService: true } },
        payments: { orderBy: { createdAt: 'desc' } },
      },
      orderBy,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.booking.count({ where }),
  ]);

  return { items, total };
}

export async function getAdminBookingById(bookingId: string) {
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
      availabilitySlot: true,
    },
  });
  if (!booking) throw new NotFoundError('Booking');
  return booking;
}

export async function updateBookingStatus(
  bookingId: string,
  input: AdminUpdateBookingStatusInput,
  audit: AuditMeta
) {
  const now = new Date();
  const { existing, updated } = await prisma.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<
      Array<{
        id: string;
        customerId: string;
        bookingStatus: string;
        assignedTeamId: string | null;
        availabilitySlotId: string | null;
      }>
    >`
      SELECT "id", "customerId", "bookingStatus", "assignedTeamId", "availabilitySlotId"
      FROM "Booking"
      WHERE "id" = ${bookingId}
      FOR UPDATE;
    `;
    const existingRow = lockedRows[0];
    if (!existingRow) throw new NotFoundError('Booking');

    if (
      existingRow.bookingStatus === 'CANCELLED' &&
      input.bookingStatus !== 'CANCELLED'
    ) {
      throw new BookingError('Cannot transition a cancelled booking');
    }

    const next = await tx.booking.update({
      where: { id: bookingId },
      data: {
        bookingStatus: input.bookingStatus,
        ...(input.assignedTeamId !== undefined
          ? { assignedTeamId: input.assignedTeamId, assignedAt: now }
          : {}),
        ...(input.bookingStatus === 'IN_PROGRESS' ? { startedAt: now } : {}),
        ...(input.bookingStatus === 'COMPLETED' ? { completedAt: now } : {}),
        ...(input.bookingStatus === 'CANCELLED'
          ? {
              cancelledAt: now,
              cancellationReason:
                input.cancellationReason ?? 'Cancelled by administrator',
            }
          : {}),
      },
    });

    if (
      input.bookingStatus === 'CANCELLED' &&
      existingRow.bookingStatus !== 'CANCELLED'
    ) {
      await releaseAvailabilitySlotTx(tx, existingRow.availabilitySlotId);
    }

    await writeAuditLog(
      tx,
      audit,
      `BOOKING_STATUS_${input.bookingStatus}`,
      'Booking',
      bookingId,
      {
        bookingStatus: existingRow.bookingStatus,
        assignedTeamId: existingRow.assignedTeamId,
      },
      { bookingStatus: next.bookingStatus, assignedTeamId: next.assignedTeamId }
    );

    return { existing: existingRow, updated: next };
  });

  emitBookingStatusUpdate(bookingId, updated.bookingStatus, {
    bookingNumber: updated.bookingNumber,
  });

  if (input.bookingStatus === 'CONFIRMED' && existing.bookingStatus !== 'CONFIRMED') {
    await createNotification({
      userId: existing.customerId,
      title: `Booking Confirmed (${updated.bookingNumber})`,
      message: `Great news! Your booking ${updated.bookingNumber} has been confirmed by our team.`,
      type: 'BOOKING_CONFIRMED',
      audience: 'CUSTOMER',
      relatedBookingId: updated.id,
      dedupeKey: `CUSTOMER:BOOKING_CONFIRMED:${updated.id}`,
    });
  } else if (
    input.bookingStatus === 'CANCELLED' &&
    existing.bookingStatus !== 'CANCELLED'
  ) {
    await createNotification({
      userId: existing.customerId,
      title: `Booking Cancelled (${updated.bookingNumber})`,
      message: `Your booking ${updated.bookingNumber} was cancelled by staff. ${updated.cancellationReason ?? ''}`,
      type: 'BOOKING_CANCELLED',
      audience: 'CUSTOMER',
      relatedBookingId: updated.id,
      dedupeKey: `CUSTOMER:BOOKING_CANCELLED:${updated.id}`,
    });
  }

  return updated;
}

export async function verifyManualPayment(
  paymentId: string,
  input: AdminVerifyPaymentInput,
  audit: AuditMeta
) {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: { booking: true },
  });
  if (!payment) throw new NotFoundError('Payment');

  const nextPaymentStatus = input.verified
    ? payment.amount >= payment.booking.totalAmount
      ? 'PAID'
      : 'ADVANCE_PAID'
    : 'FAILED';

  const updated = await prisma.$transaction(async (tx) => {
    const p = await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: nextPaymentStatus,
        verifiedAt: input.verified ? new Date() : null,
        verifiedBy: audit.adminUserId,
        failureReason: input.verified ? null : input.notes ?? 'Rejected by staff',
      },
    });

    await tx.booking.update({
      where: { id: payment.bookingId },
      data: {
        paymentStatus: nextPaymentStatus,
      },
    });

    await writeAuditLog(
      tx,
      audit,
      input.verified ? 'PAYMENT_VERIFIED' : 'PAYMENT_REJECTED',
      'Payment',
      paymentId,
      { status: payment.status },
      { status: p.status, notes: input.notes }
    );

    return p;
  });

  if (input.verified) {
    await createNotification({
      userId: payment.booking.customerId,
      title: `Payment Verified (${payment.booking.bookingNumber})`,
      message: `Our team verified your ₹${payment.amount} payment for booking ${payment.booking.bookingNumber}.`,
      type: 'PAYMENT_VERIFIED',
      audience: 'CUSTOMER',
      relatedBookingId: payment.bookingId,
      dedupeKey: `CUSTOMER:PAYMENT_VERIFIED:${payment.id}`,
    });
  }

  return updated;
}

export async function recordRefund(
  paymentId: string,
  input: AdminRecordRefundInput,
  audit: AuditMeta
) {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: { booking: true },
  });
  if (!payment) throw new NotFoundError('Payment');

  if (input.amount > payment.amount) {
    throw new PaymentError('Refund amount cannot exceed original payment amount');
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: 'REFUNDED',
        refundAmount: input.amount,
        refundReason: input.reason.trim(),
        refundedAt: new Date(),
      },
    });

    await tx.booking.update({
      where: { id: payment.bookingId },
      data: { paymentStatus: 'REFUNDED' },
    });

    await writeAuditLog(
      tx,
      audit,
      'PAYMENT_REFUNDED',
      'Payment',
      paymentId,
      { status: payment.status, refundAmount: payment.refundAmount },
      { status: 'REFUNDED', refundAmount: input.amount, reason: input.reason }
    );

    return updated;
  });
}

export async function listCustomers(query: GetUsersQuery) {
  const where: Prisma.UserWhereInput = {
    ...(query.role ? { role: query.role } : {}),
    ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
    ...(query.isVerified !== undefined ? { isVerified: query.isVerified } : {}),
    ...(query.search
      ? {
          OR: [
            { fullName: { contains: query.search, mode: 'insensitive' } },
            { email: { contains: query.search, mode: 'insensitive' } },
            { phone: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      orderBy: { [query.sortBy]: query.sortOrder },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.user.count({ where }),
  ]);

  return {
    items: users.map(sanitizeUser),
    total,
  };
}

export async function updateUserRole(
  targetUserId: string,
  role: 'CUSTOMER' | 'ADMIN',
  audit: AuditMeta
) {
  const existing = await prisma.user.findUnique({ where: { id: targetUserId } });
  if (!existing) throw new NotFoundError('User');

  const updated = await prisma.$transaction(async (tx) => {
    const next = await tx.user.update({
      where: { id: targetUserId },
      data: { role },
    });

    await writeAuditLog(
      tx,
      audit,
      'USER_ROLE_UPDATED',
      'User',
      targetUserId,
      { role: existing.role },
      { role: next.role }
    );
    return next;
  });

  return sanitizeUser(updated);
}

export async function createPackage(input: AdminCreatePackageInput, audit: AuditMeta) {
  return prisma.$transaction(async (tx) => {
    const pkg = await tx.decorationPackage.create({
      data: {
        occasion: OCCASION_TO_PRISMA[input.occasion],
        tier: TIER_TO_PRISMA[input.tier],
        name: input.name,
        subtitle: input.subtitle,
        inclusions: input.inclusions,
        isRecommended: input.isRecommended,
        sortOrder: input.sortOrder,
        prices: {
          create: (Object.keys(input.prices) as Array<keyof typeof input.prices>).map(
            (car) => ({
              carType: CAR_TYPE_TO_PRISMA[car],
              price: input.prices[car],
            })
          ),
        },
      },
      include: { prices: true },
    });

    await writeAuditLog(tx, audit, 'PACKAGE_CREATED', 'DecorationPackage', pkg.id, null, pkg);
    return pkg;
  });
}

export async function updatePackage(
  packageId: string,
  input: AdminUpdatePackageInput,
  audit: AuditMeta
) {
  const existing = await prisma.decorationPackage.findUnique({
    where: { id: packageId },
    include: { prices: true },
  });
  if (!existing) throw new NotFoundError('DecorationPackage');

  return prisma.$transaction(async (tx) => {
    if (input.prices) {
      for (const car of Object.keys(input.prices) as Array<keyof typeof input.prices>) {
        await tx.packagePrice.upsert({
          where: {
            packageId_carType: {
              packageId,
              carType: CAR_TYPE_TO_PRISMA[car],
            },
          },
          update: { price: input.prices[car] },
          create: {
            packageId,
            carType: CAR_TYPE_TO_PRISMA[car],
            price: input.prices[car],
          },
        });
      }
    }

    const updated = await tx.decorationPackage.update({
      where: { id: packageId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.subtitle !== undefined ? { subtitle: input.subtitle } : {}),
        ...(input.inclusions !== undefined ? { inclusions: input.inclusions } : {}),
        ...(input.isRecommended !== undefined ? { isRecommended: input.isRecommended } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
      include: { prices: true },
    });

    await writeAuditLog(
      tx,
      audit,
      'PACKAGE_UPDATED',
      'DecorationPackage',
      packageId,
      existing,
      updated
    );
    return updated;
  });
}

export async function createExtraService(
  input: AdminCreateExtraServiceInput,
  audit: AuditMeta
) {
  return prisma.$transaction(async (tx) => {
    const extra = await tx.extraService.create({
      data: {
        serviceId: EXTRA_TO_PRISMA[input.serviceId],
        name: input.name,
        description: input.description,
        price: input.price,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
      },
    });
    await writeAuditLog(tx, audit, 'EXTRA_CREATED', 'ExtraService', extra.id, null, extra);
    return extra;
  });
}

export async function updateExtraService(
  id: string,
  input: AdminUpdateExtraServiceInput,
  audit: AuditMeta
) {
  const existing = await prisma.extraService.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError('ExtraService');

  return prisma.$transaction(async (tx) => {
    const updated = await tx.extraService.update({
      where: { id },
      data: input,
    });
    await writeAuditLog(tx, audit, 'EXTRA_UPDATED', 'ExtraService', id, existing, updated);
    return updated;
  });
}

export async function listAvailabilitySlots(query: AdminAvailabilityQuery) {
  const where: Prisma.AvailabilitySlotWhereInput = {
    ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
    ...(query.isBlackout !== undefined ? { isBlackout: query.isBlackout } : {}),
    ...(query.startDate || query.endDate
      ? {
          date: {
            ...(query.startDate ? { gte: toDateOnlyUtc(query.startDate) } : {}),
            ...(query.endDate ? { lte: toDateOnlyUtc(query.endDate) } : {}),
          },
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    prisma.availabilitySlot.findMany({
      where,
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.availabilitySlot.count({ where }),
  ]);

  return { items, total };
}

export async function createAvailabilitySlot(
  input: AdminCreateAvailabilitySlotInput,
  audit: AuditMeta
) {
  return prisma.$transaction(async (tx) => {
    const slot = await tx.availabilitySlot.create({
      data: {
        date: toDateOnlyUtc(input.date),
        startTime: input.startTime,
        endTime: input.endTime,
        maxBookings: input.maxBookings,
        isBlackout: input.isBlackout,
        blackoutReason: input.blackoutReason ?? null,
      },
    });
    await writeAuditLog(tx, audit, 'AVAILABILITY_CREATED', 'AvailabilitySlot', slot.id, null, slot);
    return slot;
  });
}

export async function updateAvailabilitySlot(
  id: string,
  input: AdminUpdateAvailabilitySlotInput,
  audit: AuditMeta
) {
  const existing = await prisma.availabilitySlot.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError('AvailabilitySlot');

  return prisma.$transaction(async (tx) => {
    const updated = await tx.availabilitySlot.update({
      where: { id },
      data: input,
    });
    await writeAuditLog(tx, audit, 'AVAILABILITY_UPDATED', 'AvailabilitySlot', id, existing, updated);
    return updated;
  });
}

export async function deleteAvailabilitySlot(id: string, audit: AuditMeta) {
  const existing = await prisma.availabilitySlot.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError('AvailabilitySlot');

  await prisma.$transaction(async (tx) => {
    await tx.availabilitySlot.delete({ where: { id } });
    await writeAuditLog(tx, audit, 'AVAILABILITY_DELETED', 'AvailabilitySlot', id, existing, null);
  });
}

export async function listAdminReviews(query: AdminReviewsQuery) {
  const where: Prisma.ReviewWhereInput = {
    ...(query.isVerified !== undefined ? { isVerified: query.isVerified } : {}),
    ...(query.isPublic !== undefined ? { isPublic: query.isPublic } : {}),
    ...(query.rating !== undefined ? { rating: query.rating } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.review.findMany({
      where,
      include: {
        customer: { select: { id: true, fullName: true, email: true } },
        booking: { select: { id: true, bookingNumber: true, occasion: true } },
      },
      orderBy: { [query.sortBy]: query.sortOrder },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.review.count({ where }),
  ]);

  return { items, total };
}

export async function moderateReview(
  reviewId: string,
  input: AdminModerateReviewInput,
  audit: AuditMeta
) {
  const existing = await prisma.review.findUnique({ where: { id: reviewId } });
  if (!existing) throw new NotFoundError('Review');

  return prisma.$transaction(async (tx) => {
    const updated = await tx.review.update({
      where: { id: reviewId },
      data: {
        isPublic: input.isPublic,
        moderatedAt: new Date(),
        moderatedBy: audit.adminUserId,
      },
    });
    await writeAuditLog(tx, audit, 'REVIEW_MODERATED', 'Review', reviewId, existing, updated);
    return updated;
  });
}

export async function listAuditLogs(page: number = 1, limit: number = 30) {
  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.auditLog.count(),
  ]);
  return { items, total };
}
