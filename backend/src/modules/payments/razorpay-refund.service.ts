import Razorpay from 'razorpay';
import { Prisma, type PaymentStatus, type RefundStatus } from '@prisma/client';
import { prisma } from '../../config/database';
import { getEnvConfig } from '../../config/env';
import { computeBookingPaymentStatusFromPayments } from '../../services/booking-lifecycle.service';
import {
  computePaymentRefundCapacity,
  getPaymentRefundCapacityTx,
} from '../../services/refund-ledger.service';
import {
  ConflictError,
  NotFoundError,
  PaymentError,
  ValidationError,
} from '../../utils/errors';
import {
  createNotification,
  safeNotify,
} from '../notifications/notification.service';
import { isRazorpayConfigured } from './payments.service';

export const DEFAULT_GATEWAY_TIMEOUT_MS = 15_000;
export const RECONCILE_PAGE_SIZE = 100;
export const RECONCILE_MAX_PAGES = 10;

export interface AuditMeta {
  adminUserId: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface RazorpayRemoteRefund {
  id: string;
  entity?: string;
  amount: number; // integer paise
  currency?: string;
  payment_id: string;
  status: 'pending' | 'processed' | 'failed' | string;
  receipt?: string | null;
  notes?: Record<string, unknown>;
  speed_processed?: string;
  speed_requested?: string;
  created_at?: number;
  batch_id?: string | null;
  acquirer_data?: Record<string, unknown>;
  error_description?: string;
}

export interface RazorpayRefundGateway {
  createRefund(
    gatewayPaymentId: string,
    params: {
      amount: number;
      speed: 'normal' | 'optimum';
      receipt: string;
      notes: Record<string, string | number>;
    }
  ): Promise<RazorpayRemoteRefund>;
  fetchPaymentRefunds(
    gatewayPaymentId: string,
    params?: { count: number; skip: number }
  ): Promise<RazorpayRemoteRefund[]>;
}

export async function fetchAllPaymentRefundsBounded(
  fetchPage: (params: {
    count: number;
    skip: number;
  }) => Promise<RazorpayRemoteRefund[]>,
  options?: {
    pageSize?: number;
    maxPages?: number;
  }
): Promise<{
  items: RazorpayRemoteRefund[];
  pagesFetched: number;
  truncated: boolean;
}> {
  const pageSize = options?.pageSize ?? RECONCILE_PAGE_SIZE;
  const maxPages = options?.maxPages ?? RECONCILE_MAX_PAGES;
  const items: RazorpayRemoteRefund[] = [];
  let pagesFetched = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const skip = page * pageSize;
    const pageItems = await fetchPage({ count: pageSize, skip });
    pagesFetched += 1;
    items.push(...pageItems);

    if (pageItems.length < pageSize) {
      return { items, pagesFetched, truncated: false };
    }
  }

  return { items, pagesFetched, truncated: true };
}

export class GatewayTimeoutError extends Error {
  constructor(message = 'Razorpay gateway request timed out') {
    super(message);
    this.name = 'GatewayTimeoutError';
  }
}

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new GatewayTimeoutError(
          `Razorpay gateway request exceeded ${timeoutMs}ms timeout`
        )
      );
    }, timeoutMs);

    promise
      .then((value) => {
        if (timer) clearTimeout(timer);
        resolve(value);
      })
      .catch((err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      });
  });
}

function createDefaultRazorpayGateway(): RazorpayRefundGateway {
  if (!isRazorpayConfigured()) {
    throw new PaymentError(
      'Razorpay gateway is not configured on this server'
    );
  }
  const config = getEnvConfig();
  const client = new Razorpay({
    key_id: config.RAZORPAY_KEY_ID!,
    key_secret: config.RAZORPAY_KEY_SECRET!,
  });

  return {
    async createRefund(gatewayPaymentId, params) {
      const res = await client.payments.refund(gatewayPaymentId, params);
      return res as unknown as RazorpayRemoteRefund;
    },
    async fetchPaymentRefunds(gatewayPaymentId, params) {
      const res = await client.payments.fetchMultipleRefund(gatewayPaymentId, {
        count: params?.count ?? RECONCILE_PAGE_SIZE,
        skip: params?.skip ?? 0,
      });
      return ((res as unknown as { items?: RazorpayRemoteRefund[] }).items ??
        []) as RazorpayRemoteRefund[];
    },
  };
}

/**
 * Injectable provider for unit/integration tests so live Razorpay is never called in tests.
 */
export const razorpayRefundGatewayProvider = {
  getGateway(): RazorpayRefundGateway {
    return createDefaultRazorpayGateway();
  },
};

export function sanitizeRazorpayRefundPayload(
  remote: RazorpayRemoteRefund
): Prisma.InputJsonValue {
  const sanitized: Record<string, unknown> = {
    id: remote.id,
    entity: remote.entity ?? 'refund',
    payment_id: remote.payment_id,
    amount: remote.amount,
    currency: remote.currency ?? 'INR',
    status: remote.status,
    receipt: remote.receipt ?? null,
    speed_processed: remote.speed_processed ?? null,
    speed_requested: remote.speed_requested ?? null,
    created_at: remote.created_at ?? null,
    batch_id: remote.batch_id ?? null,
  };
  if (remote.acquirer_data && typeof remote.acquirer_data === 'object') {
    sanitized.acquirer_data = {
      rrn:
        typeof remote.acquirer_data.rrn === 'string'
          ? remote.acquirer_data.rrn
          : null,
      arn:
        typeof remote.acquirer_data.arn === 'string'
          ? remote.acquirer_data.arn
          : null,
      utr:
        typeof remote.acquirer_data.utr === 'string'
          ? remote.acquirer_data.utr
          : null,
    };
  }
  return sanitized as Prisma.InputJsonValue;
}

export function mapRazorpayStatusToRefundStatus(
  remoteStatus: string
): RefundStatus {
  switch (remoteStatus?.toLowerCase()) {
    case 'processed':
      return 'PROCESSED';
    case 'failed':
      return 'FAILED';
    case 'pending':
    default:
      return 'PENDING';
  }
}

export interface ClassifiedGatewayError {
  kind: 'DEFINITE_REJECTION' | 'UNCERTAIN';
  reason: string;
  httpStatus?: number;
}

/**
 * Classifies errors from razorpay@^2.9.4:
 * - Definite rejection ONLY on confirmed Razorpay 4xx HTTP statusCode (400..499).
 * - Timeouts, connection resets, 5xx, or SDK TypeErrors from missing err.response are UNCERTAIN.
 */
export function classifyRazorpayRefundError(
  err: unknown
): ClassifiedGatewayError {
  if (err instanceof GatewayTimeoutError) {
    return {
      kind: 'UNCERTAIN',
      reason: 'Gateway request timed out; refund outcome is uncertain',
    };
  }

  if (err && typeof err === 'object') {
    const obj = err as {
      statusCode?: unknown;
      code?: unknown;
      error?: { description?: unknown; reason?: unknown; code?: unknown };
      message?: unknown;
    };

    if (
      typeof obj.statusCode === 'number' &&
      obj.statusCode >= 400 &&
      obj.statusCode < 500
    ) {
      const desc =
        (typeof obj.error?.description === 'string' && obj.error.description) ||
        (typeof obj.error?.reason === 'string' && obj.error.reason) ||
        (typeof obj.message === 'string' && obj.message) ||
        `Razorpay rejected refund request (HTTP ${obj.statusCode})`;
      return {
        kind: 'DEFINITE_REJECTION',
        reason: desc.slice(0, 500),
        httpStatus: obj.statusCode,
      };
    }

    if (typeof obj.statusCode === 'number' && obj.statusCode >= 500) {
      return {
        kind: 'UNCERTAIN',
        reason: `Razorpay server error (HTTP ${obj.statusCode}); refund outcome is uncertain`,
        httpStatus: obj.statusCode,
      };
    }

    const netCode = typeof obj.code === 'string' ? obj.code : '';
    if (
      ['ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED', 'ENOTFOUND', 'EAI_AGAIN'].includes(
        netCode
      )
    ) {
      return {
        kind: 'UNCERTAIN',
        reason: `Network error (${netCode}) while contacting Razorpay; refund outcome is uncertain`,
      };
    }
  }

  return {
    kind: 'UNCERTAIN',
    reason: 'Ambiguous gateway error; refund outcome is uncertain',
  };
}

function isIdempotencyUniqueError(err: unknown): boolean {
  if (
    !(err instanceof Prisma.PrismaClientKnownRequestError) ||
    err.code !== 'P2002'
  ) {
    return false;
  }
  const target = err.meta?.target;
  if (typeof target === 'string') return target.includes('idempotencyKey');
  if (Array.isArray(target)) return target.includes('idempotencyKey');
  return false;
}

async function writeRefundAuditLogTx(
  tx: Prisma.TransactionClient,
  audit: AuditMeta,
  action: string,
  entityId: string,
  oldData: Record<string, unknown> | null,
  newData: Record<string, unknown> | null
) {
  await tx.auditLog.create({
    data: {
      adminUserId: audit.adminUserId,
      action,
      entityType: 'Payment',
      entityId,
      oldData: oldData ? (oldData as Prisma.InputJsonValue) : undefined,
      newData: newData ? (newData as Prisma.InputJsonValue) : undefined,
      ipAddress: audit.ipAddress ?? null,
      userAgent: audit.userAgent ?? null,
    },
  });
}

async function lockBookingAndPaymentTx(
  tx: Prisma.TransactionClient,
  paymentId: string
) {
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
      gatewayPaymentId: string | null;
      refundAmount: number;
    }>
  >`
    SELECT "id", "bookingId", "amount", "status", "gatewayPaymentId", "refundAmount"
    FROM "Payment"
    WHERE "id" = ${paymentId}
    FOR UPDATE;
  `;
  const lockedPayment = paymentRows[0];
  if (!lockedPayment) throw new NotFoundError('Payment');

  return { lockedBooking, lockedPayment };
}

/**
 * Reusable transactional state-transition helper shared by Phase 5.3b (initiation + reconciliation)
 * and Phase 5.3c (refund webhooks).
 * Caller MUST hold Booking FOR UPDATE -> Payment FOR UPDATE locks.
 */
export async function applyRefundStatusTransitionTx(
  tx: Prisma.TransactionClient,
  params: {
    lockedBooking: {
      id: string;
      totalAmount: number;
      paymentStatus: PaymentStatus;
    };
    lockedPayment: {
      id: string;
      amount: number;
      status: PaymentStatus;
      refundAmount: number;
    };
    refundRow: {
      id: string;
      amount: number;
      status: RefundStatus;
      reason: string;
      gatewayRefundId: string | null;
    };
    nextStatus: RefundStatus;
    gatewayRefundId?: string | null;
    gatewayPayload?: Prisma.InputJsonValue;
    failureReason?: string | null;
    now?: Date;
  }
) {
  const now = params.now ?? new Date();
  const { lockedBooking, lockedPayment, refundRow, nextStatus } = params;

  // Monotonic terminal guard: never downgrade an already PROCESSED refund
  if (refundRow.status === 'PROCESSED') {
    const capacity = await getPaymentRefundCapacityTx(tx, lockedPayment);
    const currentPayment = await tx.payment.findUnique({
      where: { id: lockedPayment.id },
    });
    const currentRefund = await tx.paymentRefund.findUnique({
      where: { id: refundRow.id },
    });
    return {
      transitioned: false,
      refund: currentRefund!,
      payment: currentPayment!,
      bookingPaymentStatus: lockedBooking.paymentStatus,
      remainingRefundableAmount: capacity.remainingRefundableAmount,
    };
  }

  // Compute capacity BEFORE flipping status to PROCESSED so legacyUnledgredRefundAmount is exact
  const capacityBefore = await getPaymentRefundCapacityTx(tx, lockedPayment);

  const updatedRefund = await tx.paymentRefund.update({
    where: { id: refundRow.id },
    data: {
      status: nextStatus,
      ...(params.gatewayRefundId
        ? { gatewayRefundId: params.gatewayRefundId }
        : {}),
      ...(params.gatewayPayload !== undefined
        ? { gatewayPayload: params.gatewayPayload }
        : {}),
      ...(nextStatus === 'PROCESSED'
        ? { processedAt: now, failureReason: null }
        : {}),
      ...(nextStatus === 'FAILED'
        ? { failureReason: params.failureReason ?? 'Refund failed at gateway' }
        : {}),
    },
  });

  if (nextStatus === 'PROCESSED') {
    const nextFinalizedRefundAmount = Math.min(
      lockedPayment.amount,
      capacityBefore.effectiveProcessedRefundAmount + refundRow.amount
    );
    const isFullyRefunded = nextFinalizedRefundAmount >= lockedPayment.amount;
    const nextPaymentStatus: PaymentStatus = isFullyRefunded
      ? 'REFUNDED'
      : lockedPayment.status;

    const updatedPayment = await tx.payment.update({
      where: { id: lockedPayment.id },
      data: {
        status: nextPaymentStatus,
        refundAmount: nextFinalizedRefundAmount,
        refundReason: refundRow.reason,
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

    const capacityAfter = await getPaymentRefundCapacityTx(tx, {
      id: lockedPayment.id,
      amount: lockedPayment.amount,
      refundAmount: nextFinalizedRefundAmount,
    });

    return {
      transitioned: true,
      refund: updatedRefund,
      payment: updatedPayment,
      bookingPaymentStatus: nextBookingPaymentStatus,
      remainingRefundableAmount: capacityAfter.remainingRefundableAmount,
    };
  }

  const currentPayment = await tx.payment.findUnique({
    where: { id: lockedPayment.id },
  });
  const capacityAfter = await getPaymentRefundCapacityTx(tx, lockedPayment);

  return {
    transitioned: refundRow.status !== nextStatus,
    refund: updatedRefund,
    payment: currentPayment!,
    bookingPaymentStatus: lockedBooking.paymentStatus,
    remainingRefundableAmount: capacityAfter.remainingRefundableAmount,
  };
}

export function toPublicRefundSummary(r: {
  id: string;
  amount: number;
  mode: string;
  status: string;
  gatewayRefundId: string | null;
  reason: string;
  initiatedBy: string | null;
  failureReason: string | null;
  createdAt: Date;
  processedAt: Date | null;
}) {
  return {
    id: r.id,
    amount: r.amount,
    mode: r.mode,
    status: r.status,
    gatewayRefundId: r.gatewayRefundId,
    reason: r.reason,
    initiatedBy: r.initiatedBy,
    failureReason: r.failureReason,
    createdAt: r.createdAt,
    processedAt: r.processedAt,
  };
}

export async function initiateGatewayRefund(
  paymentId: string,
  input: {
    amount: number;
    reason: string;
    speed?: 'normal' | 'optimum';
  },
  audit: AuditMeta,
  idempotencyKey: string | undefined,
  options?: {
    timeoutMs?: number;
    gateway?: RazorpayRefundGateway;
  }
) {
  if (!idempotencyKey) {
    throw new ValidationError(
      'Idempotency-Key header is required for gateway refund initiation'
    );
  }

  // Validate gateway configuration & test-mode safety before TX 1
  const gateway =
    options?.gateway ?? razorpayRefundGatewayProvider.getGateway();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_GATEWAY_TIMEOUT_MS;
  const speed = input.speed ?? 'normal';
  const trimmedReason = input.reason.trim();

  // TX 1 — Reserve refund capacity atomically under Booking -> Payment FOR UPDATE locks
  let tx1Result:
    | {
        replayed: true;
        refund: ReturnType<typeof toPublicRefundSummary>;
        bookingPaymentStatus: PaymentStatus;
        remainingRefundableAmount: number;
        reconciliationRequired: boolean;
      }
    | {
        replayed: false;
        refundId: string;
        gatewayPaymentId: string;
        bookingId: string;
        bookingNumber: string;
        customerId: string;
      };

  try {
    tx1Result = await prisma.$transaction(async (tx) => {
      const { lockedBooking, lockedPayment } = await lockBookingAndPaymentTx(
        tx,
        paymentId
      );

      // Idempotency check
      const existing = await tx.paymentRefund.findUnique({
        where: { idempotencyKey },
      });
      if (existing) {
        if (
          existing.paymentId !== lockedPayment.id ||
          existing.amount !== input.amount ||
          existing.mode !== 'RAZORPAY_GATEWAY'
        ) {
          throw new ConflictError(
            'Idempotency-Key has already been used for a different refund request'
          );
        }

        const currentCap = await getPaymentRefundCapacityTx(tx, lockedPayment);
        return {
          replayed: true as const,
          refund: toPublicRefundSummary(existing),
          bookingPaymentStatus: lockedBooking.paymentStatus,
          remainingRefundableAmount: currentCap.remainingRefundableAmount,
          reconciliationRequired: existing.status === 'INITIATED',
        };
      }

      if (
        !['ADVANCE_PAID', 'PARTIALLY_PAID', 'PAID'].includes(
          lockedPayment.status
        )
      ) {
        throw new PaymentError(
          `Cannot initiate gateway refund for payment in ${lockedPayment.status} status`
        );
      }

      if (!lockedPayment.gatewayPaymentId) {
        throw new PaymentError(
          'Cannot initiate Razorpay gateway refund: payment has no gatewayPaymentId'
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

      const created = await tx.paymentRefund.create({
        data: {
          paymentId: lockedPayment.id,
          bookingId: lockedBooking.id,
          amount: input.amount,
          mode: 'RAZORPAY_GATEWAY',
          status: 'INITIATED',
          idempotencyKey,
          reason: trimmedReason,
          initiatedBy: audit.adminUserId,
        },
      });

      await writeRefundAuditLogTx(
        tx,
        audit,
        'GATEWAY_REFUND_INITIATED',
        lockedPayment.id,
        {
          status: lockedPayment.status,
          refundAmount: lockedPayment.refundAmount,
        },
        {
          paymentRefundId: created.id,
          amount: input.amount,
          speed,
          reason: trimmedReason,
          status: 'INITIATED',
        }
      );

      return {
        replayed: false as const,
        refundId: created.id,
        gatewayPaymentId: lockedPayment.gatewayPaymentId,
        bookingId: lockedBooking.id,
        bookingNumber: lockedBooking.bookingNumber,
        customerId: lockedBooking.customerId,
      };
    });
  } catch (err) {
    if (isIdempotencyUniqueError(err)) {
      throw new ConflictError(
        'Idempotency-Key has already been used for a different refund request'
      );
    }
    throw err;
  }

  if (tx1Result.replayed) {
    return {
      replayed: true,
      reconciliationRequired: tx1Result.reconciliationRequired,
      refund: tx1Result.refund,
      bookingPaymentStatus: tx1Result.bookingPaymentStatus,
      remainingRefundableAmount: tx1Result.remainingRefundableAmount,
    };
  }

  // External Razorpay API call (OUTSIDE PostgreSQL transaction & row locks)
  const amountPaise = input.amount * 100;
  let remoteRefund: RazorpayRemoteRefund;
  try {
    remoteRefund = await withTimeout(
      gateway.createRefund(tx1Result.gatewayPaymentId, {
        amount: amountPaise,
        speed,
        receipt: tx1Result.refundId,
        notes: {
          paymentRefundId: tx1Result.refundId,
          bookingId: tx1Result.bookingId,
          bookingNumber: tx1Result.bookingNumber,
        },
      }),
      timeoutMs
    );
  } catch (err) {
    const classified = classifyRazorpayRefundError(err);

    if (classified.kind === 'DEFINITE_REJECTION') {
      // TX 2 (Definite 4xx rejection): mark FAILED & release reserved capacity
      await prisma.$transaction(async (tx) => {
        const { lockedBooking, lockedPayment } = await lockBookingAndPaymentTx(
          tx,
          paymentId
        );
        const refundRow = await tx.paymentRefund.findUnique({
          where: { id: tx1Result.refundId },
        });
        if (refundRow) {
          await applyRefundStatusTransitionTx(tx, {
            lockedBooking,
            lockedPayment,
            refundRow,
            nextStatus: 'FAILED',
            failureReason: classified.reason,
          });
        }
        await writeRefundAuditLogTx(
          tx,
          audit,
          'GATEWAY_REFUND_REJECTED',
          lockedPayment.id,
          { paymentRefundId: tx1Result.refundId, status: 'INITIATED' },
          {
            paymentRefundId: tx1Result.refundId,
            status: 'FAILED',
            failureReason: classified.reason,
            httpStatus: classified.httpStatus ?? null,
          }
        );
      });

      throw new PaymentError(classified.reason);
    }

    // Uncertain outcome (timeout / connection reset / 5xx):
    // Keep status INITIATED and amount reserved; never auto-mark FAILED or auto-retry.
    const uncertainSnapshot = await prisma.$transaction(async (tx) => {
      const { lockedBooking, lockedPayment } = await lockBookingAndPaymentTx(
        tx,
        paymentId
      );
      const refundRow = await tx.paymentRefund.findUnique({
        where: { id: tx1Result.refundId },
      });
      const capacity = await getPaymentRefundCapacityTx(tx, lockedPayment);

      await writeRefundAuditLogTx(
        tx,
        audit,
        'GATEWAY_REFUND_UNCERTAIN_OUTCOME',
        lockedPayment.id,
        { paymentRefundId: tx1Result.refundId, status: 'INITIATED' },
        {
          paymentRefundId: tx1Result.refundId,
          status: 'INITIATED',
          reason: classified.reason,
          httpStatus: classified.httpStatus ?? null,
        }
      );

      return {
        refund: toPublicRefundSummary(refundRow!),
        bookingPaymentStatus: lockedBooking.paymentStatus,
        remainingRefundableAmount: capacity.remainingRefundableAmount,
      };
    });

    return {
      replayed: false,
      reconciliationRequired: true,
      message:
        'Gateway refund outcome is uncertain due to timeout or transport error. Refund remains INITIATED with capacity reserved; run reconciliation before retrying.',
      ...uncertainSnapshot,
    };
  }

  // TX 2 (Gateway responded with refund entity): persist status & reconcile if processed immediately
  const mappedStatus = mapRazorpayStatusToRefundStatus(remoteRefund.status);
  const sanitizedPayload = sanitizeRazorpayRefundPayload(remoteRefund);

  const tx2Result = await prisma.$transaction(async (tx) => {
    const { lockedBooking, lockedPayment } = await lockBookingAndPaymentTx(
      tx,
      paymentId
    );
    const refundRow = await tx.paymentRefund.findUnique({
      where: { id: tx1Result.refundId },
    });
    if (!refundRow) {
      throw new NotFoundError('PaymentRefund');
    }

    const applied = await applyRefundStatusTransitionTx(tx, {
      lockedBooking,
      lockedPayment,
      refundRow,
      nextStatus: mappedStatus,
      gatewayRefundId: remoteRefund.id,
      gatewayPayload: sanitizedPayload,
      failureReason:
        mappedStatus === 'FAILED'
          ? (remoteRefund.error_description ?? 'Refund failed at Razorpay')
          : null,
    });

    await writeRefundAuditLogTx(
      tx,
      audit,
      `GATEWAY_REFUND_${mappedStatus}`,
      lockedPayment.id,
      {
        paymentRefundId: refundRow.id,
        status: refundRow.status,
        refundAmount: lockedPayment.refundAmount,
      },
      {
        paymentRefundId: refundRow.id,
        gatewayRefundId: remoteRefund.id,
        status: applied.refund.status,
        refundAmount: applied.payment.refundAmount,
        bookingPaymentStatus: applied.bookingPaymentStatus,
      }
    );

    return {
      refund: toPublicRefundSummary(applied.refund),
      payment: applied.payment,
      bookingPaymentStatus: applied.bookingPaymentStatus,
      remainingRefundableAmount: applied.remainingRefundableAmount,
      transitionedToProcessed:
        applied.transitioned && applied.refund.status === 'PROCESSED',
    };
  });

  if (tx2Result.transitionedToProcessed) {
    await safeNotify(
      { event: 'GATEWAY_REFUND_PROCESSED', bookingId: tx1Result.bookingId },
      () =>
        createNotification({
          userId: tx1Result.customerId,
          title: `Refund Processed (${tx1Result.bookingNumber})`,
          message: `Your Razorpay refund of ₹${input.amount} for booking ${tx1Result.bookingNumber} has been processed.`,
          type: 'PAYMENT_REFUNDED',
          audience: 'CUSTOMER',
          relatedBookingId: tx1Result.bookingId,
          dedupeKey: `CUSTOMER:PAYMENT_REFUNDED:${paymentId}:${tx1Result.refundId}`,
        })
    );
  }

  return {
    replayed: false,
    reconciliationRequired: false,
    refund: tx2Result.refund,
    paymentStatus: tx2Result.payment.status,
    paymentRefundAmount: tx2Result.payment.refundAmount,
    bookingPaymentStatus: tx2Result.bookingPaymentStatus,
    remainingRefundableAmount: tx2Result.remainingRefundableAmount,
  };
}

export async function getPaymentRefundHistory(paymentId: string) {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      bookingId: true,
      amount: true,
      status: true,
      refundAmount: true,
      gatewayPaymentId: true,
      refunds: {
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          amount: true,
          mode: true,
          status: true,
          gatewayRefundId: true,
          reason: true,
          initiatedBy: true,
          failureReason: true,
          createdAt: true,
          processedAt: true,
        },
      },
    },
  });

  if (!payment) {
    throw new NotFoundError('Payment');
  }

  const capacity = computePaymentRefundCapacity({
    paymentAmount: payment.amount,
    paymentRefundAmount: payment.refundAmount,
    refunds: payment.refunds,
  });

  return {
    paymentId: payment.id,
    bookingId: payment.bookingId,
    paymentAmount: payment.amount,
    paymentStatus: payment.status,
    totalFinalizedRefundAmount: capacity.effectiveProcessedRefundAmount,
    inFlightReservedAmount: capacity.inFlightReservedAmount,
    remainingRefundableAmount: capacity.remainingRefundableAmount,
    refunds: payment.refunds.map(toPublicRefundSummary),
  };
}

export interface ReconciliationReport {
  paymentId: string;
  bookingId: string;
  gatewayPaymentId: string;
  remoteRefundCount: number;
  reconciledCount: number;
  truncated: boolean;
  pagination: {
    pageSize: number;
    pagesFetched: number;
    maxPages: number;
    truncated: boolean;
  };
  reconciledRefunds: Array<{
    localRefundId: string;
    gatewayRefundId: string;
    previousStatus: RefundStatus;
    newStatus: RefundStatus;
    amount: number;
  }>;
  discrepancies: {
    remoteOnlyRefunds: Array<{
      gatewayRefundId: string;
      amountPaise: number;
      status: string;
      receipt: string | null;
    }>;
    amountMismatches: Array<{
      localRefundId: string;
      gatewayRefundId: string;
      localAmountPaise: number;
      remoteAmountPaise: number;
    }>;
    unconfirmedLocalProcessed: Array<{
      localRefundId: string;
      gatewayRefundId: string | null;
      remoteStatus: string | null;
    }>;
    conflictingTerminalStates: Array<{
      localRefundId: string;
      gatewayRefundId: string;
      localStatus: RefundStatus;
      remoteStatus: string;
      localAmountPaise: number;
      remoteAmountPaise: number;
    }>;
    uncertainInitiatedRefunds: Array<{
      localRefundId: string;
      amount: number;
      createdAt: Date;
    }>;
  };
  paymentStatus: PaymentStatus;
  paymentRefundAmount: number;
  bookingPaymentStatus: PaymentStatus;
  remainingRefundableAmount: number;
}

export async function reconcilePaymentRefunds(
  paymentId: string,
  audit: AuditMeta,
  options?: {
    timeoutMs?: number;
    gateway?: RazorpayRefundGateway;
  }
): Promise<ReconciliationReport> {
  const paymentLookup = await prisma.payment.findUnique({
    where: { id: paymentId },
    select: { id: true, gatewayPaymentId: true },
  });
  if (!paymentLookup) throw new NotFoundError('Payment');
  if (!paymentLookup.gatewayPaymentId) {
    throw new PaymentError(
      'Cannot reconcile payment refunds: payment has no Razorpay gatewayPaymentId'
    );
  }

  const gateway =
    options?.gateway ?? razorpayRefundGatewayProvider.getGateway();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_GATEWAY_TIMEOUT_MS;

  // External bounded Razorpay pagination OUTSIDE DB transaction
  let remoteRefunds: RazorpayRemoteRefund[];
  let pagesFetched = 0;
  let truncated = false;
  try {
    const paged = await fetchAllPaymentRefundsBounded(
      (params) =>
        withTimeout(
          gateway.fetchPaymentRefunds(paymentLookup.gatewayPaymentId!, params),
          timeoutMs
        ),
      {
        pageSize: RECONCILE_PAGE_SIZE,
        maxPages: RECONCILE_MAX_PAGES,
      }
    );
    remoteRefunds = paged.items;
    pagesFetched = paged.pagesFetched;
    truncated = paged.truncated;
  } catch (err) {
    const classified = classifyRazorpayRefundError(err);
    throw new PaymentError(
      `Unable to fetch Razorpay refunds for reconciliation: ${classified.reason}`
    );
  }

  const txOutcome = await prisma.$transaction(async (tx) => {
    const { lockedBooking, lockedPayment } = await lockBookingAndPaymentTx(
      tx,
      paymentId
    );
    const localRefunds = await tx.paymentRefund.findMany({
      where: { paymentId: lockedPayment.id },
      orderBy: { createdAt: 'asc' },
    });

    const matchedLocalIds = new Set<string>();
    const reconciledRefunds: ReconciliationReport['reconciledRefunds'] = [];
    const newlyProcessedForNotify: Array<{ id: string; amount: number }> = [];
    const discrepancies: ReconciliationReport['discrepancies'] = {
      remoteOnlyRefunds: [],
      amountMismatches: [],
      unconfirmedLocalProcessed: [],
      conflictingTerminalStates: [],
      uncertainInitiatedRefunds: [],
    };

    let currentPaymentRefundAmount = lockedPayment.refundAmount;
    let currentPaymentStatus = lockedPayment.status;
    let currentBookingPaymentStatus = lockedBooking.paymentStatus;

    for (const remote of remoteRefunds) {
      if (remote.payment_id !== lockedPayment.gatewayPaymentId) {
        continue;
      }

      const noteRefundId =
        remote.notes && typeof remote.notes.paymentRefundId === 'string'
          ? remote.notes.paymentRefundId
          : null;

      // Match by gatewayRefundId first, then by receipt/notes correlation for timed-out INITIATED rows
      const local =
        localRefunds.find((r) => r.gatewayRefundId === remote.id) ??
        localRefunds.find(
          (r) =>
            r.mode === 'RAZORPAY_GATEWAY' &&
            !r.gatewayRefundId &&
            (r.id === remote.receipt || r.id === noteRefundId)
        );

      if (!local) {
        discrepancies.remoteOnlyRefunds.push({
          gatewayRefundId: remote.id,
          amountPaise: remote.amount,
          status: remote.status,
          receipt: remote.receipt ?? null,
        });
        continue;
      }

      matchedLocalIds.add(local.id);

      const expectedPaise = local.amount * 100;
      if (remote.amount !== expectedPaise) {
        discrepancies.amountMismatches.push({
          localRefundId: local.id,
          gatewayRefundId: remote.id,
          localAmountPaise: expectedPaise,
          remoteAmountPaise: remote.amount,
        });
        continue;
      }

      const mappedStatus = mapRazorpayStatusToRefundStatus(remote.status);

      if (local.status === 'PROCESSED') {
        if (mappedStatus !== 'PROCESSED') {
          discrepancies.unconfirmedLocalProcessed.push({
            localRefundId: local.id,
            gatewayRefundId: remote.id,
            remoteStatus: remote.status,
          });
        }
        continue;
      }

      if (local.status === 'FAILED') {
        // Do not silently overwrite terminal FAILED state; report explicitly for operator review
        if (mappedStatus === 'PROCESSED') {
          discrepancies.conflictingTerminalStates.push({
            localRefundId: local.id,
            gatewayRefundId: remote.id,
            localStatus: local.status,
            remoteStatus: remote.status,
            localAmountPaise: expectedPaise,
            remoteAmountPaise: remote.amount,
          });
        }
        continue;
      }

      // Reconcile INITIATED or PENDING local refund
      const applied = await applyRefundStatusTransitionTx(tx, {
        lockedBooking: {
          id: lockedBooking.id,
          totalAmount: lockedBooking.totalAmount,
          paymentStatus: currentBookingPaymentStatus,
        },
        lockedPayment: {
          id: lockedPayment.id,
          amount: lockedPayment.amount,
          status: currentPaymentStatus,
          refundAmount: currentPaymentRefundAmount,
        },
        refundRow: local,
        nextStatus: mappedStatus,
        gatewayRefundId: remote.id,
        gatewayPayload: sanitizeRazorpayRefundPayload(remote),
        failureReason:
          mappedStatus === 'FAILED'
            ? (remote.error_description ?? 'Refund failed at Razorpay')
            : null,
      });

      currentPaymentRefundAmount = applied.payment.refundAmount;
      currentPaymentStatus = applied.payment.status;
      currentBookingPaymentStatus = applied.bookingPaymentStatus;

      if (applied.transitioned || !local.gatewayRefundId) {
        reconciledRefunds.push({
          localRefundId: local.id,
          gatewayRefundId: remote.id,
          previousStatus: local.status,
          newStatus: applied.refund.status,
          amount: local.amount,
        });
      }

      if (applied.transitioned && applied.refund.status === 'PROCESSED') {
        newlyProcessedForNotify.push({ id: local.id, amount: local.amount });
      }
    }

    // Check unmatched local gateway refunds:
    // - Do NOT automatically mark unmatched INITIATED refunds FAILED (report as uncertain)
    // - Report unmatched PROCESSED gateway refunds as unconfirmed
    for (const local of localRefunds) {
      if (local.mode !== 'RAZORPAY_GATEWAY' || matchedLocalIds.has(local.id)) {
        continue;
      }
      if (local.status === 'INITIATED') {
        discrepancies.uncertainInitiatedRefunds.push({
          localRefundId: local.id,
          amount: local.amount,
          createdAt: local.createdAt,
        });
      } else if (local.status === 'PROCESSED') {
        discrepancies.unconfirmedLocalProcessed.push({
          localRefundId: local.id,
          gatewayRefundId: local.gatewayRefundId,
          remoteStatus: null,
        });
      }
    }

    const finalCapacity = await getPaymentRefundCapacityTx(tx, {
      id: lockedPayment.id,
      amount: lockedPayment.amount,
      refundAmount: currentPaymentRefundAmount,
    });

    await writeRefundAuditLogTx(
      tx,
      audit,
      'GATEWAY_REFUND_RECONCILED',
      lockedPayment.id,
      {
        status: lockedPayment.status,
        refundAmount: lockedPayment.refundAmount,
      },
      {
        reconciledCount: reconciledRefunds.length,
        remoteRefundCount: remoteRefunds.length,
        pagesFetched,
        truncated,
        discrepancyCounts: {
          remoteOnly: discrepancies.remoteOnlyRefunds.length,
          amountMismatches: discrepancies.amountMismatches.length,
          unconfirmedLocalProcessed:
            discrepancies.unconfirmedLocalProcessed.length,
          conflictingTerminalStates:
            discrepancies.conflictingTerminalStates.length,
          uncertainInitiated: discrepancies.uncertainInitiatedRefunds.length,
        },
        paymentStatus: currentPaymentStatus,
        refundAmount: currentPaymentRefundAmount,
        bookingPaymentStatus: currentBookingPaymentStatus,
      }
    );

    return {
      booking: lockedBooking,
      newlyProcessedForNotify,
      report: {
        paymentId: lockedPayment.id,
        bookingId: lockedBooking.id,
        gatewayPaymentId: lockedPayment.gatewayPaymentId!,
        remoteRefundCount: remoteRefunds.length,
        reconciledCount: reconciledRefunds.length,
        truncated,
        pagination: {
          pageSize: RECONCILE_PAGE_SIZE,
          pagesFetched,
          maxPages: RECONCILE_MAX_PAGES,
          truncated,
        },
        reconciledRefunds,
        discrepancies,
        paymentStatus: currentPaymentStatus,
        paymentRefundAmount: currentPaymentRefundAmount,
        bookingPaymentStatus: currentBookingPaymentStatus,
        remainingRefundableAmount: finalCapacity.remainingRefundableAmount,
      },
    };
  });

  for (const item of txOutcome.newlyProcessedForNotify) {
    await safeNotify(
      { event: 'GATEWAY_REFUND_RECONCILED_PROCESSED', bookingId: txOutcome.booking.id },
      () =>
        createNotification({
          userId: txOutcome.booking.customerId,
          title: `Refund Processed (${txOutcome.booking.bookingNumber})`,
          message: `Your Razorpay refund of ₹${item.amount} for booking ${txOutcome.booking.bookingNumber} has been confirmed as processed.`,
          type: 'PAYMENT_REFUNDED',
          audience: 'CUSTOMER',
          relatedBookingId: txOutcome.booking.id,
          dedupeKey: `CUSTOMER:PAYMENT_REFUNDED:${paymentId}:${item.id}`,
        })
    );
  }

  return txOutcome.report;
}

export interface RefundWebhookEntityInput {
  id?: string;
  payment_id?: string;
  amount?: number;
  currency?: string;
  status?: string;
  receipt?: string | null;
  notes?: Record<string, unknown>;
  speed_processed?: string | null;
  speed_requested?: string | null;
  batch_id?: string | null;
  created_at?: number;
  acquirer_data?: Record<string, unknown>;
  error_description?: string | null;
}

export interface RefundWebhookNotifyPayload {
  kind: 'REFUND_PROCESSED' | 'REFUND_FAILED';
  bookingId: string;
  bookingNumber: string;
  customerId: string;
  paymentId: string;
  paymentRefundId: string;
  gatewayRefundId: string;
  amount: number;
  failureReason?: string | null;
}

export interface ProcessRefundWebhookTxResult {
  processed: boolean;
  notify: RefundWebhookNotifyPayload | null;
}

/**
 * Processes Razorpay refund.created / refund.processed / refund.failed webhooks
 * atomically inside handleRazorpayWebhook's transaction.
 * - Preserves Booking -> Payment FOR UPDATE lock order.
 * - Reuses applyRefundStatusTransitionTx for financial integrity & legacy compatibility.
 * - Never auto-imports unknown remote refunds or overwrites conflicting terminal states.
 */
export async function processRefundWebhookTx(
  tx: Prisma.TransactionClient,
  params: {
    event: string;
    eventId: string;
    refundEntity?: RefundWebhookEntityInput;
    now?: Date;
  }
): Promise<ProcessRefundWebhookTxResult> {
  const now = params.now ?? new Date();
  const entity = params.refundEntity;

  // Validate required webhook refund fields before touching financial state
  if (
    !entity?.id ||
    !entity.payment_id ||
    typeof entity.amount !== 'number' ||
    !Number.isInteger(entity.amount) ||
    entity.amount <= 0
  ) {
    await tx.auditLog.create({
      data: {
        adminUserId: null,
        action: 'WEBHOOK_REFUND_INVALID_PAYLOAD',
        entityType: 'Payment',
        entityId: entity?.payment_id ?? 'unknown',
        newData: {
          event: params.event,
          eventId: params.eventId,
          gatewayRefundId: entity?.id ?? null,
          amount: entity?.amount ?? null,
          currency: entity?.currency ?? null,
        },
      },
    });
    return { processed: false, notify: null };
  }

  const paymentRef = await tx.payment.findFirst({
    where: { gatewayPaymentId: entity.payment_id },
    select: { id: true, bookingId: true },
  });

  const normalizedCurrency = (entity.currency ?? '').toUpperCase();
  if (normalizedCurrency !== 'INR') {
    await tx.auditLog.create({
      data: {
        adminUserId: null,
        action: 'WEBHOOK_REFUND_CURRENCY_MISMATCH',
        entityType: 'Payment',
        entityId: paymentRef?.id ?? entity.payment_id,
        newData: {
          event: params.event,
          eventId: params.eventId,
          gatewayPaymentId: entity.payment_id,
          gatewayRefundId: entity.id,
          currency: entity.currency ?? null,
          expectedCurrency: 'INR',
        },
      },
    });
    return { processed: false, notify: null };
  }

  if (!paymentRef) {
    await tx.auditLog.create({
      data: {
        adminUserId: null,
        action: 'WEBHOOK_REFUND_UNKNOWN_PAYMENT',
        entityType: 'Payment',
        entityId: entity.payment_id,
        newData: {
          event: params.event,
          eventId: params.eventId,
          gatewayRefundId: entity.id,
          amountPaise: entity.amount,
        },
      },
    });
    return { processed: false, notify: null };
  }

  // Strict parent-before-child lock order: Booking -> Payment
  const { lockedBooking, lockedPayment } = await lockBookingAndPaymentTx(
    tx,
    paymentRef.id
  );

  const localRefunds = await tx.paymentRefund.findMany({
    where: { paymentId: lockedPayment.id },
    orderBy: { createdAt: 'asc' },
  });

  const noteRefundId =
    entity.notes && typeof entity.notes.paymentRefundId === 'string'
      ? entity.notes.paymentRefundId
      : null;

  // Match by gatewayRefundId first, then by receipt/notes correlation for timed-out INITIATED rows
  const localRefund =
    localRefunds.find((r) => r.gatewayRefundId === entity.id) ??
    localRefunds.find(
      (r) =>
        r.mode === 'RAZORPAY_GATEWAY' &&
        !r.gatewayRefundId &&
        (r.id === entity.receipt || r.id === noteRefundId)
    );

  if (!localRefund) {
    // Do NOT auto-import unknown remote refunds; audit and acknowledge safely
    await tx.auditLog.create({
      data: {
        adminUserId: null,
        action: 'WEBHOOK_REFUND_UNKNOWN',
        entityType: 'Payment',
        entityId: lockedPayment.id,
        newData: {
          event: params.event,
          eventId: params.eventId,
          gatewayPaymentId: entity.payment_id,
          gatewayRefundId: entity.id,
          amountPaise: entity.amount,
          receipt: entity.receipt ?? null,
        },
      },
    });
    return { processed: false, notify: null };
  }

  const expectedPaise = localRefund.amount * 100;
  if (entity.amount !== expectedPaise) {
    await tx.auditLog.create({
      data: {
        adminUserId: null,
        action: 'WEBHOOK_REFUND_AMOUNT_MISMATCH',
        entityType: 'Payment',
        entityId: lockedPayment.id,
        oldData: {
          paymentRefundId: localRefund.id,
          localAmountPaise: expectedPaise,
          localStatus: localRefund.status,
        },
        newData: {
          event: params.event,
          eventId: params.eventId,
          gatewayRefundId: entity.id,
          remoteAmountPaise: entity.amount,
        },
      },
    });
    return { processed: false, notify: null };
  }

  const targetStatus: RefundStatus =
    params.event === 'refund.processed'
      ? 'PROCESSED'
      : params.event === 'refund.failed'
      ? 'FAILED'
      : 'PENDING';

  // Terminal state protection: PROCESSED must never be downgraded
  if (localRefund.status === 'PROCESSED') {
    if (targetStatus === 'FAILED') {
      await tx.auditLog.create({
        data: {
          adminUserId: null,
          action: 'WEBHOOK_REFUND_CONFLICTING_TERMINAL_STATE',
          entityType: 'Payment',
          entityId: lockedPayment.id,
          oldData: {
            paymentRefundId: localRefund.id,
            localStatus: localRefund.status,
            localAmountPaise: expectedPaise,
          },
          newData: {
            event: params.event,
            eventId: params.eventId,
            gatewayRefundId: entity.id,
            remoteStatus: entity.status ?? 'failed',
            remoteAmountPaise: entity.amount,
          },
        },
      });
    }
    return { processed: true, notify: null };
  }

  // Terminal state protection: FAILED must not be silently overwritten by late refund.processed
  if (localRefund.status === 'FAILED') {
    if (targetStatus === 'PROCESSED') {
      await tx.auditLog.create({
        data: {
          adminUserId: null,
          action: 'WEBHOOK_REFUND_CONFLICTING_TERMINAL_STATE',
          entityType: 'Payment',
          entityId: lockedPayment.id,
          oldData: {
            paymentRefundId: localRefund.id,
            localStatus: localRefund.status,
            localAmountPaise: expectedPaise,
          },
          newData: {
            event: params.event,
            eventId: params.eventId,
            gatewayRefundId: entity.id,
            remoteStatus: entity.status ?? 'processed',
            remoteAmountPaise: entity.amount,
          },
        },
      });
    }
    return { processed: true, notify: null };
  }

  // refund.created on an already PENDING refund that already has gatewayRefundId is a no-op
  if (
    targetStatus === 'PENDING' &&
    localRefund.status === 'PENDING' &&
    localRefund.gatewayRefundId === entity.id
  ) {
    return { processed: true, notify: null };
  }

  const sanitizedPayload = sanitizeRazorpayRefundPayload({
    id: entity.id,
    payment_id: entity.payment_id,
    amount: entity.amount,
    currency: normalizedCurrency,
    status: entity.status ?? targetStatus.toLowerCase(),
    receipt: entity.receipt ?? null,
    speed_processed: entity.speed_processed ?? undefined,
    speed_requested: entity.speed_requested ?? undefined,
    batch_id: entity.batch_id ?? null,
    created_at: entity.created_at,
    acquirer_data: entity.acquirer_data,
    error_description: entity.error_description ?? undefined,
  });

  const failureReason =
    targetStatus === 'FAILED'
      ? (entity.error_description?.trim() || 'Refund failed at Razorpay')
      : null;

  const applied = await applyRefundStatusTransitionTx(tx, {
    lockedBooking,
    lockedPayment,
    refundRow: localRefund,
    nextStatus: targetStatus,
    gatewayRefundId: entity.id,
    gatewayPayload: sanitizedPayload,
    failureReason,
    now,
  });

  const auditAction =
    params.event === 'refund.processed'
      ? 'WEBHOOK_REFUND_PROCESSED'
      : params.event === 'refund.failed'
      ? 'WEBHOOK_REFUND_FAILED'
      : 'WEBHOOK_REFUND_CREATED';

  await tx.auditLog.create({
    data: {
      adminUserId: null,
      action: auditAction,
      entityType: 'Payment',
      entityId: lockedPayment.id,
      oldData: {
        paymentRefundId: localRefund.id,
        previousStatus: localRefund.status,
        paymentRefundAmount: lockedPayment.refundAmount,
        bookingPaymentStatus: lockedBooking.paymentStatus,
      },
      newData: {
        event: params.event,
        eventId: params.eventId,
        paymentRefundId: localRefund.id,
        gatewayRefundId: entity.id,
        newStatus: applied.refund.status,
        paymentRefundAmount: applied.payment.refundAmount,
        paymentStatus: applied.payment.status,
        bookingPaymentStatus: applied.bookingPaymentStatus,
        ...(failureReason ? { failureReason } : {}),
      },
    },
  });

  if (applied.transitioned && applied.refund.status === 'PROCESSED') {
    return {
      processed: true,
      notify: {
        kind: 'REFUND_PROCESSED',
        bookingId: lockedBooking.id,
        bookingNumber: lockedBooking.bookingNumber,
        customerId: lockedBooking.customerId,
        paymentId: lockedPayment.id,
        paymentRefundId: localRefund.id,
        gatewayRefundId: entity.id,
        amount: localRefund.amount,
      },
    };
  }

  if (applied.transitioned && applied.refund.status === 'FAILED') {
    return {
      processed: true,
      notify: {
        kind: 'REFUND_FAILED',
        bookingId: lockedBooking.id,
        bookingNumber: lockedBooking.bookingNumber,
        customerId: lockedBooking.customerId,
        paymentId: lockedPayment.id,
        paymentRefundId: localRefund.id,
        gatewayRefundId: entity.id,
        amount: localRefund.amount,
        failureReason,
      },
    };
  }

  return { processed: true, notify: null };
}
