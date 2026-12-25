import type { Prisma, RefundStatus } from '@prisma/client';
import { ValidationError } from '../utils/errors';

const IDEMPOTENCY_KEY_REGEX = /^[\x21-\x7E]{1,128}$/;

/**
 * Validates an optional Idempotency-Key HTTP header value.
 * Trims whitespace, requires 1-128 printable ASCII token characters.
 */
export function parseOptionalIdempotencyKey(
  rawHeader: string | string[] | undefined
): string | undefined {
  if (rawHeader === undefined) {
    return undefined;
  }
  const value = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const trimmed = value.trim();
  if (!IDEMPOTENCY_KEY_REGEX.test(trimmed)) {
    throw new ValidationError(
      'Idempotency-Key must be 1–128 printable ASCII characters without spaces'
    );
  }
  return trimmed;
}

export interface RefundRecordLike {
  amount: number;
  status: RefundStatus;
}

export interface PaymentRefundCapacity {
  paymentAmount: number;
  legacyUnledgredRefundAmount: number;
  processedLedgerAmount: number;
  effectiveProcessedRefundAmount: number;
  inFlightReservedAmount: number;
  totalCommittedAmount: number;
  remainingRefundableAmount: number;
}

/**
 * Pure deterministic refund capacity calculation that reconciles:
 * - Historical Payment.refundAmount values (preserved without double-counting)
 * - Finalized PaymentRefund rows (status === 'PROCESSED')
 * - In-flight gateway PaymentRefund rows (status === 'INITIATED' | 'PENDING')
 *
 * Formulas:
 * - processedLedgerAmount = sum(refund.amount where status === 'PROCESSED')
 * - inFlightReservedAmount = sum(refund.amount where status IN ('INITIATED', 'PENDING'))
 * - legacyUnledgredRefundAmount = max(0, payment.refundAmount - processedLedgerAmount)
 * - effectiveProcessedRefundAmount = legacyUnledgredRefundAmount + processedLedgerAmount
 * - totalCommittedAmount = effectiveProcessedRefundAmount + inFlightReservedAmount
 * - remainingRefundableAmount = max(0, payment.amount - totalCommittedAmount)
 */
export function computePaymentRefundCapacity(params: {
  paymentAmount: number;
  paymentRefundAmount: number;
  refunds: readonly RefundRecordLike[];
}): PaymentRefundCapacity {
  const paymentAmount = Math.max(0, Math.round(params.paymentAmount));
  const historicalRefundAmount = Math.max(
    0,
    Math.round(params.paymentRefundAmount ?? 0)
  );

  let processedLedgerAmount = 0;
  let inFlightReservedAmount = 0;

  for (const r of params.refunds) {
    const amt = Math.max(0, Math.round(r.amount));
    if (r.status === 'PROCESSED') {
      processedLedgerAmount += amt;
    } else if (r.status === 'INITIATED' || r.status === 'PENDING') {
      inFlightReservedAmount += amt;
    }
  }

  // Preserves pre-PaymentRefund manual refunds without double-counting new ledger rows
  const legacyUnledgredRefundAmount = Math.max(
    0,
    historicalRefundAmount - processedLedgerAmount
  );

  const effectiveProcessedRefundAmount =
    legacyUnledgredRefundAmount + processedLedgerAmount;
  const totalCommittedAmount =
    effectiveProcessedRefundAmount + inFlightReservedAmount;
  const remainingRefundableAmount = Math.max(
    0,
    paymentAmount - totalCommittedAmount
  );

  return {
    paymentAmount,
    legacyUnledgredRefundAmount,
    processedLedgerAmount,
    effectiveProcessedRefundAmount,
    inFlightReservedAmount,
    totalCommittedAmount,
    remainingRefundableAmount,
  };
}

/**
 * Transaction-safe helper: reads all PaymentRefund rows for a locked Payment
 * inside an active Prisma transaction (caller MUST hold Booking -> Payment FOR UPDATE locks).
 */
export async function getPaymentRefundCapacityTx(
  tx: Prisma.TransactionClient,
  lockedPayment: {
    id: string;
    amount: number;
    refundAmount: number;
  }
): Promise<PaymentRefundCapacity> {
  const refunds = await tx.paymentRefund.findMany({
    where: { paymentId: lockedPayment.id },
    select: {
      amount: true,
      status: true,
    },
  });

  return computePaymentRefundCapacity({
    paymentAmount: lockedPayment.amount,
    paymentRefundAmount: lockedPayment.refundAmount,
    refunds,
  });
}
