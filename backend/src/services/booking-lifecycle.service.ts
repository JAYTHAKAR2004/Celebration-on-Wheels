import type {
  BookingActorType,
  BookingStatus,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { parseIstDateTime } from '../utils/datetime';
import { BookingError } from '../utils/errors';

const MS_PER_HOUR = 60 * 60 * 1000;
export const FULL_REFUND_MIN_HOURS = 24;
export const PARTIAL_REFUND_MIN_HOURS = 6;
export const SELF_RESCHEDULE_MIN_HOURS = 6;

/**
 * Explicit booking status transition matrix.
 * COMPLETED and CANCELLED are terminal states.
 */
export const ALLOWED_BOOKING_TRANSITIONS: Readonly<
  Record<BookingStatus, readonly BookingStatus[]>
> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['ASSIGNED', 'CANCELLED'],
  ASSIGNED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

export interface TransitionCheckResult {
  isStatusChange: boolean;
}

/**
 * Validates whether transitioning from currentStatus to nextStatus is permitted.
 * Allows updating assignment metadata while remaining in ASSIGNED without treating it as a status change.
 */
export function assertValidBookingTransition(
  currentStatus: BookingStatus,
  nextStatus: BookingStatus,
  options?: { hasAssignmentMetadataChange?: boolean }
): TransitionCheckResult {
  if (currentStatus === nextStatus) {
    if (currentStatus === 'ASSIGNED' && options?.hasAssignmentMetadataChange) {
      return { isStatusChange: false };
    }
    if (currentStatus === 'COMPLETED' || currentStatus === 'CANCELLED') {
      throw new BookingError(
        `Cannot transition a ${currentStatus.toLowerCase()} booking`
      );
    }
    throw new BookingError(`Booking is already in ${currentStatus} status`);
  }

  const allowed = ALLOWED_BOOKING_TRANSITIONS[currentStatus] ?? [];
  if (!allowed.includes(nextStatus)) {
    throw new BookingError(
      `Invalid booking status transition from ${currentStatus} to ${nextStatus}`
    );
  }

  return { isStatusChange: true };
}

export function formatUtcDateOnly(date: Date | string): string {
  if (typeof date === 'string') {
    return date.slice(0, 10);
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Resolves the scheduled booking instant in Asia/Kolkata.
 */
export function resolveScheduledIstInstant(
  bookingDate: Date | string,
  bookingTime: string
): Date {
  const dateStr = formatUtcDateOnly(bookingDate);
  const instant = parseIstDateTime(dateStr, bookingTime);
  if (!instant) {
    throw new BookingError(
      `Invalid scheduled booking date/time (${dateStr} ${bookingTime})`
    );
  }
  return instant;
}

/**
 * Resolves the applicable scheduled instant for refund eligibility.
 * Preserves the original scheduled datetime so repeated rescheduling to a later date
 * cannot be used to inflate refund eligibility.
 */
export function getApplicableRefundScheduledInstant(booking: {
  bookingDate: Date | string;
  bookingTime: string;
  originalBookingDate?: Date | string | null;
  originalBookingTime?: string | null;
}): Date {
  const currentScheduled = resolveScheduledIstInstant(
    booking.bookingDate,
    booking.bookingTime
  );

  if (booking.originalBookingDate && booking.originalBookingTime) {
    const originalScheduled = resolveScheduledIstInstant(
      booking.originalBookingDate,
      booking.originalBookingTime
    );
    return originalScheduled.getTime() <= currentScheduled.getTime()
      ? originalScheduled
      : currentScheduled;
  }

  return currentScheduled;
}

/**
 * Ensures customer self-cancellation is only allowed before the scheduled IST booking time.
 */
export function assertCustomerCancellationAllowed(
  bookingDate: Date | string,
  bookingTime: string,
  now: Date = new Date()
): void {
  const scheduled = resolveScheduledIstInstant(bookingDate, bookingTime);
  if (scheduled.getTime() <= now.getTime()) {
    throw new BookingError(
      'Past scheduled bookings cannot be cancelled by customer'
    );
  }
}

/**
 * Ensures customer self-rescheduling is only allowed when the ORIGINAL scheduled booking
 * time is at least 6 hours away in Asia/Kolkata.
 */
export function assertCustomerRescheduleCutoff(
  originalBookingDate: Date | string,
  originalBookingTime: string,
  now: Date = new Date()
): void {
  const originalScheduled = resolveScheduledIstInstant(
    originalBookingDate,
    originalBookingTime
  );
  const hoursUntilOriginal =
    (originalScheduled.getTime() - now.getTime()) / MS_PER_HOUR;

  if (hoursUntilOriginal < SELF_RESCHEDULE_MIN_HOURS) {
    throw new BookingError(
      `Self-rescheduling is only allowed at least ${SELF_RESCHEDULE_MIN_HOURS} hours before the original scheduled booking time`
    );
  }
}

export interface PaymentLike {
  amount: number;
  status: PaymentStatus;
  refundAmount?: number | null;
  verifiedAt?: Date | null;
}

export function isVerifiedPaymentRecord(payment: PaymentLike): boolean {
  if (
    payment.status === 'ADVANCE_PAID' ||
    payment.status === 'PARTIALLY_PAID' ||
    payment.status === 'PAID'
  ) {
    return true;
  }
  // Fully refunded payments that were previously verified still count toward
  // historical verifiedPaidAmount (offset by their refundAmount).
  if (
    payment.status === 'REFUNDED' &&
    (payment.verifiedAt != null || (payment.refundAmount ?? 0) > 0)
  ) {
    return true;
  }
  return false;
}

export function aggregateVerifiedPayments(payments: readonly PaymentLike[]): {
  verifiedPaidAmount: number;
  previouslyRecordedRefunds: number;
  remainingRefundableAmount: number;
} {
  let verifiedPaidAmount = 0;
  let previouslyRecordedRefunds = 0;

  for (const payment of payments) {
    if (!isVerifiedPaymentRecord(payment)) {
      continue;
    }
    const amt = Math.max(0, Math.round(payment.amount));
    const refunded = Math.min(amt, Math.max(0, Math.round(payment.refundAmount ?? 0)));
    verifiedPaidAmount += amt;
    previouslyRecordedRefunds += refunded;
  }

  const remainingRefundableAmount = Math.max(
    0,
    verifiedPaidAmount - previouslyRecordedRefunds
  );

  return {
    verifiedPaidAmount,
    previouslyRecordedRefunds,
    remainingRefundableAmount,
  };
}

export interface RefundEligibilityResult {
  applicableScheduledAt: string;
  hoursBeforeBooking: number;
  refundEligibilityPercent: 0 | 50 | 100;
  verifiedPaidAmount: number;
  previouslyRecordedRefunds: number;
  remainingRefundableAmount: number;
  eligibleRefundAmount: number;
  /** Explicitly indicates eligibility is a calculation, not a completed gateway payout */
  isRefundProcessed: false;
}

/**
 * Pure deterministic refund eligibility calculation in Asia/Kolkata:
 * - >= 24 hours before applicable scheduled time: 100%
 * - >= 6 hours and < 24 hours: 50%
 * - < 6 hours: 0%
 *
 * Formula:
 * eligibleRefundAmount = Math.round(verifiedPaidAmount * refundEligibilityPercent / 100) - previouslyRecordedRefunds
 * Bounded to [0, remainingRefundableAmount].
 */
export function calculateRefundEligibility(params: {
  bookingDate: Date | string;
  bookingTime: string;
  originalBookingDate?: Date | string | null;
  originalBookingTime?: string | null;
  cancelledAt?: Date;
  payments: readonly PaymentLike[];
}): RefundEligibilityResult {
  const cancelledAt = params.cancelledAt ?? new Date();
  const applicableScheduled = getApplicableRefundScheduledInstant({
    bookingDate: params.bookingDate,
    bookingTime: params.bookingTime,
    originalBookingDate: params.originalBookingDate,
    originalBookingTime: params.originalBookingTime,
  });

  const hoursBeforeBooking =
    (applicableScheduled.getTime() - cancelledAt.getTime()) / MS_PER_HOUR;

  let refundEligibilityPercent: 0 | 50 | 100;
  if (hoursBeforeBooking >= FULL_REFUND_MIN_HOURS) {
    refundEligibilityPercent = 100;
  } else if (hoursBeforeBooking >= PARTIAL_REFUND_MIN_HOURS) {
    refundEligibilityPercent = 50;
  } else {
    refundEligibilityPercent = 0;
  }

  const {
    verifiedPaidAmount,
    previouslyRecordedRefunds,
    remainingRefundableAmount,
  } = aggregateVerifiedPayments(params.payments);

  const grossEligible = Math.round(
    (verifiedPaidAmount * refundEligibilityPercent) / 100
  );
  const rawEligible = grossEligible - previouslyRecordedRefunds;
  const eligibleRefundAmount = Math.min(
    remainingRefundableAmount,
    Math.max(0, rawEligible)
  );

  return {
    applicableScheduledAt: applicableScheduled.toISOString(),
    hoursBeforeBooking: Number(hoursBeforeBooking.toFixed(4)),
    refundEligibilityPercent,
    verifiedPaidAmount,
    previouslyRecordedRefunds,
    remainingRefundableAmount,
    eligibleRefundAmount,
    isRefundProcessed: false,
  };
}

/**
 * Recomputes Booking.paymentStatus accurately from all Payment records on the booking.
 * Ensures a booking is NOT marked REFUNDED while other verified payments remain unrefunded.
 */
export function computeBookingPaymentStatusFromPayments(
  bookingTotalAmount: number,
  payments: readonly PaymentLike[]
): PaymentStatus {
  const { verifiedPaidAmount, previouslyRecordedRefunds, remainingRefundableAmount } =
    aggregateVerifiedPayments(payments);

  if (verifiedPaidAmount > 0) {
    if (remainingRefundableAmount === 0) {
      return 'REFUNDED';
    }
    if (remainingRefundableAmount >= bookingTotalAmount && bookingTotalAmount > 0) {
      return 'PAID';
    }
    if (previouslyRecordedRefunds > 0) {
      return 'PARTIALLY_PAID';
    }
    const hasAdvancePaid = payments.some((p) => p.status === 'ADVANCE_PAID');
    return hasAdvancePaid ? 'ADVANCE_PAID' : 'PARTIALLY_PAID';
  }

  if (payments.some((p) => p.status === 'ADVANCE_PENDING')) {
    return 'ADVANCE_PENDING';
  }
  if (payments.some((p) => p.status === 'FAILED')) {
    return 'FAILED';
  }
  return 'UNPAID';
}

export async function recordBookingStatusHistoryTx(
  tx: Prisma.TransactionClient,
  input: {
    bookingId: string;
    previousStatus: BookingStatus | null;
    newStatus: BookingStatus;
    actorType: BookingActorType;
    actorId?: string | null;
    reason?: string | null;
    metadata?: Prisma.InputJsonValue | null;
  }
) {
  return tx.bookingStatusHistory.create({
    data: {
      bookingId: input.bookingId,
      previousStatus: input.previousStatus,
      newStatus: input.newStatus,
      actorType: input.actorType,
      actorId: input.actorId ?? null,
      reason: input.reason ?? null,
      metadata:
        input.metadata === null || input.metadata === undefined
          ? undefined
          : input.metadata,
    },
  });
}
