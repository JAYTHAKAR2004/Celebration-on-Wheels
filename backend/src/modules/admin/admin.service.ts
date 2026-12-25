import type { BookingStatus, PaymentStatus, Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { emitBookingStatusUpdate } from '../../config/socket';
import {
  assertValidBookingTransition,
  calculateRefundEligibility,
  computeBookingPaymentStatusFromPayments,
  recordBookingStatusHistoryTx,
  type RefundEligibilityResult,
} from '../../services/booking-lifecycle.service';
import { getPaymentRefundCapacityTx } from '../../services/refund-ledger.service';
import {
  BookingError,
  ConflictError,
  NotFoundError,
  PaymentError,
  ValidationError,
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
import {
  createNotification,
  safeNotify,
} from '../notifications/notification.service';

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
  const { existing, updated, isStatusChange, refundEligibility } =
    await prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<
        Array<{
          id: string;
          customerId: string;
          bookingDate: Date;
          bookingTime: string;
          originalBookingDate: Date | null;
          originalBookingTime: string | null;
          bookingStatus: BookingStatus;
          assignedTeamId: string | null;
          availabilitySlotId: string | null;
        }>
      >`
        SELECT
          "id",
          "customerId",
          "bookingDate",
          "bookingTime",
          "originalBookingDate",
          "originalBookingTime",
          "bookingStatus",
          "assignedTeamId",
          "availabilitySlotId"
        FROM "Booking"
        WHERE "id" = ${bookingId}
        FOR UPDATE;
      `;
      const existingRow = lockedRows[0];
      if (!existingRow) throw new NotFoundError('Booking');

      const trimmedTeamId = input.assignedTeamId?.trim();
      const hasAssignmentMetadataChange =
        trimmedTeamId !== undefined &&
        trimmedTeamId !== (existingRow.assignedTeamId ?? '');

      const transition = assertValidBookingTransition(
        existingRow.bookingStatus,
        input.bookingStatus,
        { hasAssignmentMetadataChange }
      );

      if (
        input.bookingStatus === 'ASSIGNED' &&
        !trimmedTeamId &&
        !existingRow.assignedTeamId
      ) {
        throw new ValidationError(
          'assignedTeamId is required when setting bookingStatus to ASSIGNED'
        );
      }

      let eligibility: RefundEligibilityResult | null = null;
      const cancellationReason =
        input.bookingStatus === 'CANCELLED'
          ? (input.cancellationReason?.trim() || 'Cancelled by administrator')
          : undefined;

      if (input.bookingStatus === 'CANCELLED' && transition.isStatusChange) {
        const payments = await tx.payment.findMany({
          where: { bookingId },
          select: {
            amount: true,
            status: true,
            refundAmount: true,
            verifiedAt: true,
          },
        });

        eligibility = calculateRefundEligibility({
          bookingDate: existingRow.bookingDate,
          bookingTime: existingRow.bookingTime,
          originalBookingDate: existingRow.originalBookingDate,
          originalBookingTime: existingRow.originalBookingTime,
          cancelledAt: now,
          payments,
        });
      }

      const next = await tx.booking.update({
        where: { id: bookingId },
        data: {
          bookingStatus: input.bookingStatus,
          ...(trimmedTeamId !== undefined
            ? { assignedTeamId: trimmedTeamId, assignedAt: now }
            : {}),
          ...(input.bookingStatus === 'IN_PROGRESS' && transition.isStatusChange
            ? { startedAt: now }
            : {}),
          ...(input.bookingStatus === 'COMPLETED' && transition.isStatusChange
            ? { completedAt: now }
            : {}),
          ...(input.bookingStatus === 'CANCELLED' && transition.isStatusChange
            ? {
                cancelledAt: now,
                cancellationReason,
                refundEligibilityPercent: eligibility?.refundEligibilityPercent ?? 0,
                eligibleRefundAmount: eligibility?.eligibleRefundAmount ?? 0,
              }
            : {}),
        },
      });

      if (input.bookingStatus === 'CANCELLED' && transition.isStatusChange) {
        await releaseAvailabilitySlotTx(tx, existingRow.availabilitySlotId);
      }

      await recordBookingStatusHistoryTx(tx, {
        bookingId,
        previousStatus: existingRow.bookingStatus,
        newStatus: next.bookingStatus,
        actorType: 'ADMIN',
        actorId: audit.adminUserId,
        reason:
          cancellationReason ??
          (transition.isStatusChange
            ? `Status changed to ${next.bookingStatus} by administrator`
            : 'Assigned team updated by administrator'),
        metadata: {
          isStatusChange: transition.isStatusChange,
          previousAssignedTeamId: existingRow.assignedTeamId,
          newAssignedTeamId: next.assignedTeamId,
          ...(eligibility
            ? {
                refundEligibilityPercent: eligibility.refundEligibilityPercent,
                eligibleRefundAmount: eligibility.eligibleRefundAmount,
                verifiedPaidAmount: eligibility.verifiedPaidAmount,
                previouslyRecordedRefunds: eligibility.previouslyRecordedRefunds,
                hoursBeforeBooking: eligibility.hoursBeforeBooking,
                isRefundProcessed: false,
              }
            : {}),
        },
      });

      await writeAuditLog(
        tx,
        audit,
        transition.isStatusChange
          ? `BOOKING_STATUS_${input.bookingStatus}`
          : 'BOOKING_TEAM_REASSIGNED',
        'Booking',
        bookingId,
        {
          bookingStatus: existingRow.bookingStatus,
          assignedTeamId: existingRow.assignedTeamId,
        },
        {
          bookingStatus: next.bookingStatus,
          assignedTeamId: next.assignedTeamId,
          ...(eligibility
            ? {
                refundEligibilityPercent: eligibility.refundEligibilityPercent,
                eligibleRefundAmount: eligibility.eligibleRefundAmount,
              }
            : {}),
        }
      );

      return {
        existing: existingRow,
        updated: next,
        isStatusChange: transition.isStatusChange,
        refundEligibility: eligibility,
      };
    });

  await safeNotify(
    { event: 'SOCKET_BOOKING_STATUS_UPDATE', bookingId },
    async () => {
      emitBookingStatusUpdate(bookingId, updated.bookingStatus, {
        bookingNumber: updated.bookingNumber,
      });
    }
  );

  if (isStatusChange && input.bookingStatus === 'CONFIRMED') {
    await safeNotify(
      { event: 'BOOKING_CONFIRMED', bookingId: updated.id },
      () =>
        createNotification({
          userId: existing.customerId,
          title: `Booking Confirmed (${updated.bookingNumber})`,
          message: `Great news! Your booking ${updated.bookingNumber} has been confirmed by our team.`,
          type: 'BOOKING_CONFIRMED',
          audience: 'CUSTOMER',
          relatedBookingId: updated.id,
          dedupeKey: `CUSTOMER:BOOKING_CONFIRMED:${updated.id}`,
        })
    );
  } else if (isStatusChange && input.bookingStatus === 'ASSIGNED') {
    await safeNotify(
      { event: 'BOOKING_ASSIGNED', bookingId: updated.id },
      () =>
        createNotification({
          userId: existing.customerId,
          title: `Team Assigned (${updated.bookingNumber})`,
          message: `A decoration team has been assigned to your booking ${updated.bookingNumber}.`,
          type: 'BOOKING_ASSIGNED',
          audience: 'CUSTOMER',
          relatedBookingId: updated.id,
          dedupeKey: `CUSTOMER:BOOKING_ASSIGNED:${updated.id}`,
        })
    );
  } else if (isStatusChange && input.bookingStatus === 'COMPLETED') {
    await safeNotify(
      { event: 'BOOKING_COMPLETED', bookingId: updated.id },
      () =>
        createNotification({
          userId: existing.customerId,
          title: `Booking Completed (${updated.bookingNumber})`,
          message: `Your celebration booking ${updated.bookingNumber} has been completed. We would love your feedback!`,
          type: 'BOOKING_COMPLETED',
          audience: 'CUSTOMER',
          relatedBookingId: updated.id,
          dedupeKey: `CUSTOMER:BOOKING_COMPLETED:${updated.id}`,
        })
    );
  } else if (isStatusChange && input.bookingStatus === 'CANCELLED') {
    await safeNotify(
      { event: 'BOOKING_CANCELLED', bookingId: updated.id },
      () =>
        createNotification({
          userId: existing.customerId,
          title: `Booking Cancelled (${updated.bookingNumber})`,
          message: `Your booking ${updated.bookingNumber} was cancelled by staff. ${updated.cancellationReason ?? ''} Refund eligibility: ${refundEligibility?.refundEligibilityPercent ?? 0}% (₹${refundEligibility?.eligibleRefundAmount ?? 0} eligible against verified payments; refunds are processed manually).`,
          type: 'BOOKING_CANCELLED',
          audience: 'CUSTOMER',
          relatedBookingId: updated.id,
          dedupeKey: `CUSTOMER:BOOKING_CANCELLED:${updated.id}`,
        })
    );
  }

  return refundEligibility
    ? { ...updated, refundEligibility }
    : updated;
}

export async function verifyManualPayment(
  paymentId: string,
  input: AdminVerifyPaymentInput,
  audit: AuditMeta
) {
  const now = new Date();
  const { payment: updatedPayment, booking } = await prisma.$transaction(
    async (tx) => {
      // Resolve immutable bookingId first so we always lock parent Booking BEFORE child Payment
      const paymentRef = await tx.payment.findUnique({
        where: { id: paymentId },
        select: { bookingId: true },
      });
      if (!paymentRef) throw new NotFoundError('Payment');

      const bookingRows = await tx.$queryRaw<
        Array<{
          id: string;
          customerId: string;
          bookingNumber: string;
          totalAmount: number;
          paymentStatus: PaymentStatus;
        }>
      >`
        SELECT "id", "customerId", "bookingNumber", "totalAmount", "paymentStatus"
        FROM "Booking"
        WHERE "id" = ${paymentRef.bookingId}
        FOR UPDATE;
      `;
      const lockedBooking = bookingRows[0];
      if (!lockedBooking) throw new NotFoundError('Booking');

      const paymentRows = await tx.$queryRaw<
        Array<{
          id: string;
          bookingId: string;
          amount: number;
          status: PaymentStatus;
          refundAmount: number;
        }>
      >`
        SELECT "id", "bookingId", "amount", "status", "refundAmount"
        FROM "Payment"
        WHERE "id" = ${paymentId}
        FOR UPDATE;
      `;
      const lockedPayment = paymentRows[0];
      if (!lockedPayment) throw new NotFoundError('Payment');

      if (lockedPayment.status === 'REFUNDED') {
        throw new PaymentError('Cannot modify a refunded payment');
      }
      if (
        input.verified &&
        ['ADVANCE_PAID', 'PARTIALLY_PAID', 'PAID'].includes(lockedPayment.status)
      ) {
        throw new PaymentError('Payment has already been verified');
      }
      if (!input.verified && lockedPayment.refundAmount > 0) {
        throw new PaymentError(
          'Cannot reject a payment that already has recorded refunds'
        );
      }

      const nextPaymentStatus: PaymentStatus = input.verified
        ? lockedPayment.amount >= lockedBooking.totalAmount
          ? 'PAID'
          : 'ADVANCE_PAID'
        : 'FAILED';

      const p = await tx.payment.update({
        where: { id: paymentId },
        data: {
          status: nextPaymentStatus,
          verifiedAt: input.verified ? now : null,
          verifiedBy: audit.adminUserId,
          failureReason: input.verified
            ? null
            : input.notes ?? 'Rejected by staff',
        },
      });

      const allPayments = await tx.payment.findMany({
        where: { bookingId: lockedBooking.id },
        select: {
          amount: true,
          status: true,
          refundAmount: true,
          verifiedAt: true,
        },
      });

      const nextBookingPaymentStatus = computeBookingPaymentStatusFromPayments(
        lockedBooking.totalAmount,
        allPayments
      );

      await tx.booking.update({
        where: { id: lockedBooking.id },
        data: { paymentStatus: nextBookingPaymentStatus },
      });

      await writeAuditLog(
        tx,
        audit,
        input.verified ? 'PAYMENT_VERIFIED' : 'PAYMENT_REJECTED',
        'Payment',
        paymentId,
        {
          status: lockedPayment.status,
          bookingPaymentStatus: lockedBooking.paymentStatus,
        },
        {
          status: p.status,
          bookingPaymentStatus: nextBookingPaymentStatus,
          notes: input.notes,
        }
      );

      return { payment: p, booking: lockedBooking };
    }
  );

  if (input.verified) {
    await safeNotify(
      { event: 'PAYMENT_VERIFIED', bookingId: booking.id },
      () =>
        createNotification({
          userId: booking.customerId,
          title: `Payment Verified (${booking.bookingNumber})`,
          message: `Our team verified your ₹${updatedPayment.amount} payment for booking ${booking.bookingNumber}.`,
          type: 'PAYMENT_VERIFIED',
          audience: 'CUSTOMER',
          relatedBookingId: booking.id,
          dedupeKey: `CUSTOMER:PAYMENT_VERIFIED:${updatedPayment.id}`,
        })
    );
  }

  return updatedPayment;
}

export async function recordRefund(
  paymentId: string,
  input: AdminRecordRefundInput,
  audit: AuditMeta,
  idempotencyKey?: string
) {
  const now = new Date();
  const {
    payment: updatedPayment,
    refundRecord,
    booking,
    remainingRefundableAmount,
    bookingPaymentStatus,
    replayed,
  } = await prisma.$transaction(async (tx) => {
    // Resolve immutable bookingId first so we always lock parent Booking BEFORE child Payment
    const paymentRef = await tx.payment.findUnique({
      where: { id: paymentId },
      select: { bookingId: true },
    });
    if (!paymentRef) throw new NotFoundError('Payment');

    const bookingRows = await tx.$queryRaw<
      Array<{
        id: string;
        customerId: string;
        bookingNumber: string;
        totalAmount: number;
        paymentStatus: PaymentStatus;
      }>
    >`
      SELECT "id", "customerId", "bookingNumber", "totalAmount", "paymentStatus"
      FROM "Booking"
      WHERE "id" = ${paymentRef.bookingId}
      FOR UPDATE;
    `;
    const lockedBooking = bookingRows[0];
    if (!lockedBooking) throw new NotFoundError('Booking');

    const paymentRows = await tx.$queryRaw<
      Array<{
        id: string;
        bookingId: string;
        amount: number;
        status: PaymentStatus;
        refundAmount: number;
      }>
    >`
      SELECT "id", "bookingId", "amount", "status", "refundAmount"
      FROM "Payment"
      WHERE "id" = ${paymentId}
      FOR UPDATE;
    `;
    const lockedPayment = paymentRows[0];
    if (!lockedPayment) throw new NotFoundError('Payment');

    // Idempotent duplicate-request guard when Idempotency-Key is supplied
    if (idempotencyKey) {
      const existingRefund = await tx.paymentRefund.findUnique({
        where: { idempotencyKey },
      });
      if (existingRefund) {
        if (
          existingRefund.paymentId !== lockedPayment.id ||
          existingRefund.amount !== input.amount ||
          existingRefund.mode !== 'MANUAL_LEDGER'
        ) {
          throw new ConflictError(
            'Idempotency-Key has already been used for a different refund request'
          );
        }

        const currentPayment = await tx.payment.findUnique({
          where: { id: lockedPayment.id },
        });
        const currentCapacity = await getPaymentRefundCapacityTx(tx, lockedPayment);

        return {
          payment: currentPayment!,
          refundRecord: existingRefund,
          booking: lockedBooking,
          remainingRefundableAmount: currentCapacity.remainingRefundableAmount,
          bookingPaymentStatus: lockedBooking.paymentStatus,
          replayed: true,
        };
      }
    }

    if (
      !['ADVANCE_PAID', 'PARTIALLY_PAID', 'PAID'].includes(lockedPayment.status)
    ) {
      throw new PaymentError(
        `Cannot record refund for payment in ${lockedPayment.status} status`
      );
    }

    const capacity = await getPaymentRefundCapacityTx(tx, lockedPayment);

    if (capacity.remainingRefundableAmount <= 0) {
      throw new PaymentError(
        capacity.inFlightReservedAmount > 0
          ? 'Payment has no remaining refundable balance due to in-flight refunds'
          : 'Payment has already been fully refunded'
      );
    }

    if (input.amount > capacity.remainingRefundableAmount) {
      throw new PaymentError(
        `Refund amount (₹${input.amount}) exceeds remaining refundable amount (₹${capacity.remainingRefundableAmount})`
      );
    }

    const trimmedReason = input.reason.trim();
    const createdRefund = await tx.paymentRefund.create({
      data: {
        paymentId: lockedPayment.id,
        bookingId: lockedBooking.id,
        amount: input.amount,
        mode: 'MANUAL_LEDGER',
        status: 'PROCESSED',
        idempotencyKey: idempotencyKey ?? null,
        reason: trimmedReason,
        initiatedBy: audit.adminUserId,
        processedAt: now,
      },
    });

    // Materialized Payment.refundAmount reflects finalized refunds only (legacy + processed ledger)
    const cumulativeRefundAmount =
      capacity.effectiveProcessedRefundAmount + input.amount;
    const isFullyRefunded = cumulativeRefundAmount >= lockedPayment.amount;
    const nextPaymentStatus: PaymentStatus = isFullyRefunded
      ? 'REFUNDED'
      : lockedPayment.status;

    const updated = await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: nextPaymentStatus,
        refundAmount: cumulativeRefundAmount,
        refundReason: trimmedReason,
        refundedAt: now,
      },
    });

    const allPayments = await tx.payment.findMany({
      where: { bookingId: lockedBooking.id },
      select: {
        amount: true,
        status: true,
        refundAmount: true,
        verifiedAt: true,
      },
    });

    const nextBookingPaymentStatus = computeBookingPaymentStatusFromPayments(
      lockedBooking.totalAmount,
      allPayments
    );

    await tx.booking.update({
      where: { id: lockedBooking.id },
      data: { paymentStatus: nextBookingPaymentStatus },
    });

    await writeAuditLog(
      tx,
      audit,
      'PAYMENT_REFUNDED',
      'Payment',
      paymentId,
      {
        status: lockedPayment.status,
        refundAmount: lockedPayment.refundAmount,
        bookingPaymentStatus: lockedBooking.paymentStatus,
      },
      {
        status: nextPaymentStatus,
        paymentRefundId: createdRefund.id,
        incrementAmount: input.amount,
        refundAmount: cumulativeRefundAmount,
        bookingPaymentStatus: nextBookingPaymentStatus,
        reason: trimmedReason,
        isManualLedgerRefund: true,
      }
    );

    return {
      payment: updated,
      refundRecord: createdRefund,
      booking: lockedBooking,
      remainingRefundableAmount:
        capacity.remainingRefundableAmount - input.amount,
      bookingPaymentStatus: nextBookingPaymentStatus,
      replayed: false,
    };
  });

  if (!replayed) {
    await safeNotify(
      { event: 'PAYMENT_REFUNDED', bookingId: booking.id },
      () =>
        createNotification({
          userId: booking.customerId,
          title: `Refund Recorded (${booking.bookingNumber})`,
          message: `Our team recorded a manual refund of ₹${input.amount} (total refunded on this payment: ₹${updatedPayment.refundAmount}) for booking ${booking.bookingNumber}.`,
          type: 'PAYMENT_REFUNDED',
          audience: 'CUSTOMER',
          relatedBookingId: booking.id,
          dedupeKey: `CUSTOMER:PAYMENT_REFUNDED:${updatedPayment.id}:${refundRecord.id}`,
        })
    );
  }

  return {
    ...updatedPayment,
    paymentRefund: refundRecord,
    recordedRefundIncrement: input.amount,
    remainingRefundableAmount,
    bookingPaymentStatus,
    isManualLedgerRefund: true,
    replayed,
  };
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
