import crypto from 'crypto';
import Razorpay from 'razorpay';
import type { PaymentStatus, Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { getEnvConfig } from '../../config/env';
import {
  aggregateVerifiedPayments,
  computeBookingPaymentStatusFromPayments,
} from '../../services/booking-lifecycle.service';
import { ConflictError, NotFoundError, PaymentError } from '../../utils/errors';
import type {
  CreatePaymentOrderInput,
  VerifyPaymentInput,
} from '../../validators/payment.validator';
import {
  createNotification,
  notifyAllAdmins,
  safeNotify,
} from '../notifications/notification.service';
import {
  processRefundWebhookTx,
  type RefundWebhookEntityInput,
  type RefundWebhookNotifyPayload,
} from './razorpay-refund.service';

const PROTECTED_PAYMENT_STATUSES: ReadonlySet<PaymentStatus> = new Set([
  'ADVANCE_PAID',
  'PARTIALLY_PAID',
  'PAID',
  'REFUNDED',
]);

function generateWebhookEventCuid(): string {
  return `c${crypto.randomBytes(12).toString('hex')}`;
}

/**
 * Prevents live Razorpay keys (rzp_live_*) from ever being used when NODE_ENV=test.
 * Never logs or includes credential values in error messages.
 */
function assertRazorpayKeySafeForEnv(): void {
  const config = getEnvConfig();
  if (
    config.NODE_ENV === 'test' &&
    config.RAZORPAY_KEY_ID &&
    config.RAZORPAY_KEY_ID.trim().startsWith('rzp_live_')
  ) {
    throw new PaymentError(
      'Live Razorpay credentials cannot be used when NODE_ENV=test'
    );
  }
}

export function isRazorpayConfigured(): boolean {
  assertRazorpayKeySafeForEnv();
  const config = getEnvConfig();
  return Boolean(
    config.RAZORPAY_KEY_ID &&
      config.RAZORPAY_KEY_SECRET &&
      !config.RAZORPAY_KEY_ID.includes('your_key_id')
  );
}

export interface RazorpayOrderClient {
  orders: {
    create: (params: {
      amount: number;
      currency: string;
      receipt: string;
      notes: Record<string, string>;
    }) => Promise<{ id: string }>;
  };
}

function getRazorpayClient(): Razorpay | null {
  if (!isRazorpayConfigured()) return null;
  const config = getEnvConfig();
  return new Razorpay({
    key_id: config.RAZORPAY_KEY_ID!,
    key_secret: config.RAZORPAY_KEY_SECRET!,
  });
}

export const ORDER_GATEWAY_TIMEOUT_MS = 15_000;
export const STALE_INFLIGHT_ORDER_TTL_MS = 2 * 60 * 1000;

export const orderCreationTimingConfig = {
  gatewayTimeoutMs: ORDER_GATEWAY_TIMEOUT_MS,
  staleInFlightTtlMs: STALE_INFLIGHT_ORDER_TTL_MS,
};

export class OrderGatewayTimeoutError extends Error {
  constructor(message = 'Razorpay order creation timed out') {
    super(message);
    this.name = 'OrderGatewayTimeoutError';
  }
}

function withOrderTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  // Attach no-op catch so a late rejection after timeout never becomes an unhandled rejection
  promise.catch(() => {});
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new OrderGatewayTimeoutError(
          `Razorpay order creation timed out after ${timeoutMs}ms`
        )
      );
    }, timeoutMs);
    timer.unref?.();
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export const razorpayOrderClientProvider = {
  getClient: (): RazorpayOrderClient | null => getRazorpayClient(),
};

function buildUpiDeepLink(amount: number, bookingNumber: string): string {
  const config = getEnvConfig();
  const params = new URLSearchParams({
    pa: config.BRAND_UPI_ID,
    pn: config.BRAND_NAME,
    am: String(amount),
    cu: 'INR',
    tn: `Advance for ${bookingNumber}`,
  });
  return `upi://pay?${params.toString()}`;
}

export async function createPaymentOrder(
  userId: string,
  input: CreatePaymentOrderInput
) {
  // Validate test-mode safety before any DB mutation
  const razorpay = razorpayOrderClientProvider.getClient();

  // Phase 1: Lock parent Booking FOR UPDATE, reuse eligible open Razorpay order or reserve pending payment
  const { booking, payment: reservedPayment, reused } = await prisma.$transaction(
    async (tx) => {
      const bookingRows = await tx.$queryRaw<
        Array<{
          id: string;
          customerId: string;
          bookingNumber: string;
          totalAmount: number;
          bookingStatus: string;
          paymentStatus: PaymentStatus;
        }>
      >`
        SELECT
          "id",
          "customerId",
          "bookingNumber",
          "totalAmount",
          "bookingStatus",
          "paymentStatus"
        FROM "Booking"
        WHERE "id" = ${input.bookingId} AND "customerId" = ${userId}
        FOR UPDATE;
      `;
      const lockedBooking = bookingRows[0];

      if (!lockedBooking) {
        throw new NotFoundError('Booking');
      }

      if (lockedBooking.bookingStatus === 'CANCELLED') {
        throw new PaymentError(
          'Cannot initiate payment for a cancelled booking'
        );
      }

      const existingPayments = await tx.payment.findMany({
        where: { bookingId: lockedBooking.id },
        orderBy: { createdAt: 'desc' },
      });

      const nowMs = Date.now();

      if (razorpay) {
        // Recover genuinely abandoned in-flight Razorpay order reservations
        // (gatewayOrderId === null AND mode === 'RAZORPAY_GATEWAY' AND older than staleInFlightTtlMs,
        // which is conservatively 8x the 15s gateway timeout so active requests are never touched).
        const staleInFlightIds = existingPayments
          .filter((p) => {
            const meta = p.metadata as Record<string, unknown> | null;
            return (
              meta?.mode === 'RAZORPAY_GATEWAY' &&
              p.status === 'ADVANCE_PENDING' &&
              p.gatewayOrderId === null &&
              p.verifiedAt === null &&
              p.refundAmount === 0 &&
              nowMs - p.createdAt.getTime() >=
                orderCreationTimingConfig.staleInFlightTtlMs
            );
          })
          .map((p) => p.id);

        if (staleInFlightIds.length > 0) {
          await tx.payment.updateMany({
            where: {
              id: { in: staleInFlightIds },
              status: 'ADVANCE_PENDING',
              gatewayOrderId: null,
            },
            data: {
              status: 'FAILED',
              failureReason: 'Abandoned in-flight payment order creation timed out',
            },
          });

          const staleSet = new Set(staleInFlightIds);
          for (const p of existingPayments) {
            if (staleSet.has(p.id)) {
              p.status = 'FAILED';
            }
          }

          const recomputedAfterRecovery =
            computeBookingPaymentStatusFromPayments(
              lockedBooking.totalAmount,
              existingPayments
            );
          if (recomputedAfterRecovery !== lockedBooking.paymentStatus) {
            await tx.booking.update({
              where: { id: lockedBooking.id },
              data: { paymentStatus: recomputedAfterRecovery },
            });
            lockedBooking.paymentStatus = recomputedAfterRecovery;
          }
        }

        // Reuse an existing open Razorpay order for the exact booking, amount, and paymentMethod
        const reusablePayment = existingPayments.find(
          (p) =>
            p.status === 'ADVANCE_PENDING' &&
            p.amount === input.amount &&
            p.paymentMethod === input.paymentMethod &&
            typeof p.gatewayOrderId === 'string' &&
            p.gatewayOrderId.trim().length > 0 &&
            p.verifiedAt === null &&
            p.refundAmount === 0
        );

        if (reusablePayment) {
          return {
            booking: lockedBooking,
            payment: reusablePayment,
            reused: true,
          };
        }

        // Prevent concurrent duplicate reservations while another Razorpay order is still in flight
        const inFlightOrder = existingPayments.find(
          (p) =>
            p.status === 'ADVANCE_PENDING' &&
            p.amount === input.amount &&
            p.paymentMethod === input.paymentMethod &&
            p.gatewayOrderId === null &&
            p.verifiedAt === null &&
            p.refundAmount === 0
        );

        if (inFlightOrder) {
          throw new ConflictError(
            'A payment order for this booking and amount is already being created. Please retry shortly.'
          );
        }
      }

      const { remainingRefundableAmount: verifiedNetPaid } =
        aggregateVerifiedPayments(existingPayments);
      const pendingReserved = existingPayments
        .filter((p) => p.status === 'ADVANCE_PENDING')
        .reduce((sum, p) => sum + Math.max(0, p.amount), 0);

      const remainingBalance = Math.max(
        0,
        lockedBooking.totalAmount - verifiedNetPaid - pendingReserved
      );

      if (remainingBalance <= 0) {
        throw new PaymentError(
          'Booking has no remaining unpaid balance available for a new payment order'
        );
      }

      if (input.amount > remainingBalance) {
        throw new PaymentError(
          `Payment amount (₹${input.amount}) exceeds remaining unpaid balance (₹${remainingBalance})`
        );
      }

      const created = await tx.payment.create({
        data: {
          bookingId: lockedBooking.id,
          amount: input.amount,
          paymentMethod: input.paymentMethod,
          gatewayOrderId: null,
          status: 'ADVANCE_PENDING',
          metadata: {
            mode: razorpay ? 'RAZORPAY_GATEWAY' : 'UPI_MANUAL',
            gatewayConfigured: Boolean(razorpay),
          } as Prisma.InputJsonValue,
        },
      });

      const updatedPayments = [
        ...existingPayments,
        {
          amount: created.amount,
          status: created.status,
          refundAmount: 0,
          verifiedAt: null,
        },
      ];
      const nextBookingPaymentStatus = computeBookingPaymentStatusFromPayments(
        lockedBooking.totalAmount,
        updatedPayments
      );

      if (nextBookingPaymentStatus !== lockedBooking.paymentStatus) {
        await tx.booking.update({
          where: { id: lockedBooking.id },
          data: { paymentStatus: nextBookingPaymentStatus },
        });
      }

      return { booking: lockedBooking, payment: created, reused: false };
    }
  );

  // Phase 2: Create Razorpay order outside the DB lock if gateway is configured and order was not reused
  let finalPayment = reservedPayment;
  let gatewayOrderId: string | null = reservedPayment.gatewayOrderId;

  if (razorpay && !reused) {
    try {
      const order = await withOrderTimeout(
        razorpay.orders.create({
          amount: input.amount * 100, // INR -> paise
          currency: 'INR',
          receipt: booking.bookingNumber,
          notes: {
            bookingId: booking.id,
            bookingNumber: booking.bookingNumber,
            paymentId: reservedPayment.id,
          },
        }),
        orderCreationTimingConfig.gatewayTimeoutMs
      );
      gatewayOrderId = order.id;

      // Conditional update prevents a late gateway response from resurrecting a recovered/FAILED row
      const updated = await prisma.payment.updateMany({
        where: {
          id: reservedPayment.id,
          status: 'ADVANCE_PENDING',
          gatewayOrderId: null,
        },
        data: {
          gatewayOrderId,
          metadata: order as unknown as Prisma.InputJsonValue,
        },
      });

      if (updated.count === 0) {
        throw new PaymentError(
          'Payment order reservation expired before gateway response completed. Please retry.'
        );
      }

      const refreshed = await prisma.payment.findUnique({
        where: { id: reservedPayment.id },
      });
      if (refreshed) {
        finalPayment = refreshed;
      }
    } catch (err) {
      const isTimeout = err instanceof OrderGatewayTimeoutError;
      const failureReason = isTimeout
        ? 'Payment gateway timed out while creating order'
        : 'Failed to create payment order at gateway';

      // Release pending reservation cleanly if Razorpay order creation fails or times out
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "Booking" WHERE "id" = ${booking.id} FOR UPDATE;
        `;
        await tx.payment.updateMany({
          where: {
            id: reservedPayment.id,
            status: 'ADVANCE_PENDING',
            gatewayOrderId: null,
          },
          data: {
            status: 'FAILED',
            failureReason,
          },
        });
        const allPayments = await tx.payment.findMany({
          where: { bookingId: booking.id },
          select: {
            amount: true,
            status: true,
            refundAmount: true,
            verifiedAt: true,
          },
        });
        const recomputed = computeBookingPaymentStatusFromPayments(
          booking.totalAmount,
          allPayments
        );
        await tx.booking.update({
          where: { id: booking.id },
          data: { paymentStatus: recomputed },
        });
      });

      throw new PaymentError(
        isTimeout
          ? 'Payment gateway timed out while creating order. Please retry.'
          : 'Unable to create payment order with payment gateway. Please try again.'
      );
    }
  }

  const config = getEnvConfig();

  return {
    payment: finalPayment,
    gatewayConfigured: Boolean(razorpay),
    razorpayKeyId: razorpay ? config.RAZORPAY_KEY_ID : null,
    gatewayOrderId,
    upiDetails: {
      upiId: config.BRAND_UPI_ID,
      payeeName: config.BRAND_NAME,
      amount: input.amount,
      upiDeepLink: buildUpiDeepLink(input.amount, booking.bookingNumber),
    },
  };
}

function timingSafeCompareHex(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function verifyCustomerPayment(
  userId: string,
  input: VerifyPaymentInput
) {
  // Case 1: Razorpay signature verification
  if (
    input.razorpayPaymentId &&
    input.razorpayOrderId &&
    input.razorpaySignature
  ) {
    const config = getEnvConfig();
    if (!config.RAZORPAY_KEY_SECRET) {
      throw new PaymentError(
        'Razorpay secret is not configured on the server to verify signature'
      );
    }

    const expectedSignature = crypto
      .createHmac('sha256', config.RAZORPAY_KEY_SECRET)
      .update(`${input.razorpayOrderId}|${input.razorpayPaymentId}`)
      .digest('hex');

    const signatureValid = timingSafeCompareHex(
      expectedSignature,
      input.razorpaySignature
    );

    const txResult = await prisma.$transaction(async (tx) => {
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
        WHERE "id" = ${input.bookingId} AND "customerId" = ${userId}
        FOR UPDATE;
      `;
      const lockedBooking = bookingRows[0];
      if (!lockedBooking) {
        throw new NotFoundError('Booking');
      }

      const paymentRows = await tx.$queryRaw<
        Array<{
          id: string;
          bookingId: string;
          amount: number;
          gatewayOrderId: string | null;
          status: PaymentStatus;
          refundAmount: number;
          verifiedAt: Date | null;
        }>
      >`
        SELECT
          "id",
          "bookingId",
          "amount",
          "gatewayOrderId",
          "status",
          "refundAmount",
          "verifiedAt"
        FROM "Payment"
        WHERE "id" = ${input.paymentId} AND "bookingId" = ${lockedBooking.id}
        FOR UPDATE;
      `;
      const lockedPayment = paymentRows[0];
      if (!lockedPayment) {
        throw new NotFoundError('Payment');
      }

      if (
        lockedPayment.gatewayOrderId &&
        lockedPayment.gatewayOrderId !== input.razorpayOrderId
      ) {
        throw new PaymentError('Order ID mismatch');
      }

      const isProtected = PROTECTED_PAYMENT_STATUSES.has(lockedPayment.status);

      if (!signatureValid) {
        if (!isProtected) {
          await tx.payment.update({
            where: { id: lockedPayment.id },
            data: {
              status: 'FAILED',
              failureReason: 'Invalid Razorpay signature',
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
          const nextBookingPaymentStatus =
            computeBookingPaymentStatusFromPayments(
              lockedBooking.totalAmount,
              allPayments
            );
          await tx.booking.update({
            where: { id: lockedBooking.id },
            data: { paymentStatus: nextBookingPaymentStatus },
          });
        }

        return { outcome: 'INVALID_SIGNATURE' as const };
      }

      if (lockedPayment.status === 'REFUNDED') {
        throw new PaymentError('Cannot verify a refunded payment');
      }

      // Already verified (e.g., via webhook or prior verification): return idempotently
      if (isProtected) {
        const existingPayment = await tx.payment.findUnique({
          where: { id: lockedPayment.id },
        });
        return {
          outcome: 'ALREADY_VERIFIED' as const,
          payment: existingPayment!,
          booking: lockedBooking,
        };
      }

      const nextPaymentStatus: PaymentStatus =
        lockedPayment.amount >= lockedBooking.totalAmount
          ? 'PAID'
          : 'ADVANCE_PAID';

      const updatedPayment = await tx.payment.update({
        where: { id: lockedPayment.id },
        data: {
          gatewayOrderId: input.razorpayOrderId,
          gatewayPaymentId: input.razorpayPaymentId,
          gatewaySignature: input.razorpaySignature,
          status: nextPaymentStatus,
          verifiedAt: new Date(),
          failureReason: null,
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

      return {
        outcome: 'VERIFIED' as const,
        payment: updatedPayment,
        booking: lockedBooking,
      };
    });

    if (txResult.outcome === 'INVALID_SIGNATURE') {
      throw new PaymentError('Payment signature verification failed');
    }

    if (txResult.outcome === 'VERIFIED') {
      await safeNotify(
        { event: 'PAYMENT_VERIFIED', bookingId: txResult.booking.id },
        () =>
          createNotification({
            userId,
            title: `Payment Verified (${txResult.booking.bookingNumber})`,
            message: `Your payment of ₹${txResult.payment.amount} for booking ${txResult.booking.bookingNumber} has been verified via payment gateway.`,
            type: 'PAYMENT_VERIFIED',
            audience: 'CUSTOMER',
            relatedBookingId: txResult.booking.id,
            dedupeKey: `CUSTOMER:PAYMENT_VERIFIED:${txResult.payment.id}`,
          })
      );

      await safeNotify(
        { event: 'PAYMENT_VERIFIED_ADMIN', bookingId: txResult.booking.id },
        () =>
          notifyAllAdmins({
            title: `Gateway Payment Verified (${txResult.booking.bookingNumber})`,
            message: `Razorpay payment ₹${txResult.payment.amount} (${input.razorpayPaymentId}) verified.`,
            type: 'PAYMENT_VERIFIED_ADMIN',
            relatedBookingId: txResult.booking.id,
            dedupeKeyPrefix: `ADMIN:PAYMENT_VERIFIED:${txResult.payment.id}`,
          })
      );
    }

    return {
      payment: txResult.payment,
      verified: true,
      verificationMode: 'GATEWAY' as const,
    };
  }

  // Case 2: Manual UPI UTR submission -> MUST stay ADVANCE_PENDING until staff explicitly verifies!
  if (input.upiTransactionId && input.upiTransactionId.trim().length > 0) {
    const utr = input.upiTransactionId.trim();

    const { payment: updated, booking } = await prisma.$transaction(
      async (tx) => {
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
          WHERE "id" = ${input.bookingId} AND "customerId" = ${userId}
          FOR UPDATE;
        `;
        const lockedBooking = bookingRows[0];
        if (!lockedBooking) {
          throw new NotFoundError('Booking');
        }

        const paymentRows = await tx.$queryRaw<
          Array<{
            id: string;
            bookingId: string;
            amount: number;
            status: PaymentStatus;
          }>
        >`
          SELECT "id", "bookingId", "amount", "status"
          FROM "Payment"
          WHERE "id" = ${input.paymentId} AND "bookingId" = ${lockedBooking.id}
          FOR UPDATE;
        `;
        const lockedPayment = paymentRows[0];
        if (!lockedPayment) {
          throw new NotFoundError('Payment');
        }

        if (PROTECTED_PAYMENT_STATUSES.has(lockedPayment.status)) {
          throw new PaymentError(
            `Cannot submit manual UTR for a payment in ${lockedPayment.status} status`
          );
        }

        const p = await tx.payment.update({
          where: { id: lockedPayment.id },
          data: {
            transactionId: utr,
            status: 'ADVANCE_PENDING',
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

        const nextBookingPaymentStatus =
          computeBookingPaymentStatusFromPayments(
            lockedBooking.totalAmount,
            allPayments
          );

        await tx.booking.update({
          where: { id: lockedBooking.id },
          data: { paymentStatus: nextBookingPaymentStatus },
        });

        return { payment: p, booking: lockedBooking };
      }
    );

    await safeNotify(
      { event: 'ADVANCE_REPORTED', bookingId: booking.id },
      () =>
        notifyAllAdmins({
          title: `UPI UTR Reported (${booking.bookingNumber})`,
          message: `Customer submitted UTR ${utr} for ₹${updated.amount}. Manual staff verification required.`,
          type: 'ADVANCE_REPORTED',
          relatedBookingId: booking.id,
          dedupeKeyPrefix: `ADMIN:ADVANCE_REPORTED:${updated.id}:${utr}`,
        })
    );

    return {
      payment: updated,
      verified: false,
      verificationMode: 'PENDING_STAFF_VERIFICATION' as const,
    };
  }

  throw new PaymentError(
    'Provide either Razorpay verification fields or a UPI transaction ID'
  );
}

export interface RazorpayWebhookPayload {
  event: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        amount?: number;
        status?: string;
        utr?: string;
      };
    };
    refund?: {
      entity?: RefundWebhookEntityInput;
    };
  };
}

export async function handleRazorpayWebhook(params: {
  rawBody: Buffer | undefined;
  signature: string | undefined;
  eventId: string | undefined;
  payload: RazorpayWebhookPayload;
}) {
  const config = getEnvConfig();
  if (!config.RAZORPAY_WEBHOOK_SECRET) {
    throw new PaymentError('Razorpay webhook secret is not configured');
  }
  if (!Buffer.isBuffer(params.rawBody) || params.rawBody.length === 0) {
    throw new PaymentError(
      'Missing raw request body for webhook signature verification'
    );
  }
  if (!params.signature) {
    throw new PaymentError('Missing x-razorpay-signature header');
  }

  const expectedSig = crypto
    .createHmac('sha256', config.RAZORPAY_WEBHOOK_SECRET)
    .update(params.rawBody)
    .digest('hex');

  if (!timingSafeCompareHex(expectedSig, params.signature)) {
    throw new PaymentError('Invalid webhook signature');
  }

  const paymentEntity = params.payload.payload?.payment?.entity;
  const refundEntity = params.payload.payload?.refund?.entity;
  const dedupeEventId =
    params.eventId?.trim() ||
    `${params.payload.event}:${paymentEntity?.id ?? refundEntity?.id ?? 'unknown'}:${paymentEntity?.status ?? refundEntity?.status ?? ''}`;

  const webhookRowId = generateWebhookEventCuid();
  const now = new Date();

  const txOutcome = await prisma.$transaction(async (tx) => {
    // Conflict-safe event deduplication: never aborts PG transaction (no 25P02)
    const inserted = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "PaymentWebhookEvent" (
        "id",
        "eventId",
        "eventType",
        "payload",
        "processedAt"
      )
      VALUES (
        ${webhookRowId},
        ${dedupeEventId},
        ${params.payload.event},
        ${JSON.stringify(params.payload)}::jsonb,
        NOW()
      )
      ON CONFLICT ("eventId") DO NOTHING
      RETURNING "id";
    `;

    if (inserted.length === 0) {
      return {
        duplicate: true,
        processed: false,
        eventId: dedupeEventId,
        notify: null as null | {
          kind: 'CAPTURED' | 'FAILED';
          bookingId: string;
          bookingNumber: string;
          customerId: string;
          paymentId: string;
          amount: number;
          gatewayPaymentId: string | null;
        },
        refundNotify: null as RefundWebhookNotifyPayload | null,
      };
    }

    // Refund webhooks (refund.created, refund.processed, refund.failed)
    if (params.payload.event.startsWith('refund.')) {
      const refundOutcome = await processRefundWebhookTx(tx, {
        event: params.payload.event,
        eventId: dedupeEventId,
        refundEntity,
        now,
      });
      return {
        duplicate: false,
        processed: refundOutcome.processed,
        eventId: dedupeEventId,
        notify: null,
        refundNotify: refundOutcome.notify,
      };
    }

    if (!paymentEntity?.order_id) {
      return {
        duplicate: false,
        processed: true,
        eventId: dedupeEventId,
        notify: null,
        refundNotify: null,
      };
    }

    const paymentRef = await tx.payment.findFirst({
      where: { gatewayOrderId: paymentEntity.order_id },
      select: { id: true, bookingId: true },
    });

    if (!paymentRef) {
      return {
        duplicate: false,
        processed: true,
        eventId: dedupeEventId,
        notify: null,
        refundNotify: null,
      };
    }

    // Parent-before-child lock order: Booking -> Payment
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
    if (!lockedBooking) {
      return {
        duplicate: false,
        processed: true,
        eventId: dedupeEventId,
        notify: null,
      };
    }

    const paymentRows = await tx.$queryRaw<
      Array<{
        id: string;
        bookingId: string;
        amount: number;
        status: PaymentStatus;
        gatewayPaymentId: string | null;
        transactionId: string | null;
      }>
    >`
      SELECT "id", "bookingId", "amount", "status", "gatewayPaymentId", "transactionId"
      FROM "Payment"
      WHERE "id" = ${paymentRef.id}
      FOR UPDATE;
    `;
    const lockedPayment = paymentRows[0];
    if (!lockedPayment) {
      return {
        duplicate: false,
        processed: true,
        eventId: dedupeEventId,
        notify: null,
      };
    }

    if (params.payload.event === 'payment.captured') {
      // Monotonic & idempotent: never overwrite already-verified or refunded payment
      if (PROTECTED_PAYMENT_STATUSES.has(lockedPayment.status)) {
        return {
          duplicate: false,
          processed: true,
          eventId: dedupeEventId,
          notify: null,
        };
      }

      const nextStatus: PaymentStatus =
        lockedPayment.amount >= lockedBooking.totalAmount
          ? 'PAID'
          : 'ADVANCE_PAID';

      await tx.payment.update({
        where: { id: lockedPayment.id },
        data: {
          gatewayPaymentId: paymentEntity.id ?? lockedPayment.gatewayPaymentId,
          transactionId: paymentEntity.utr ?? lockedPayment.transactionId,
          status: nextStatus,
          verifiedAt: now,
          failureReason: null,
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

      await tx.auditLog.create({
        data: {
          adminUserId: null,
          action: 'WEBHOOK_PAYMENT_CAPTURED',
          entityType: 'Payment',
          entityId: lockedPayment.id,
          oldData: {
            status: lockedPayment.status,
            bookingPaymentStatus: lockedBooking.paymentStatus,
          },
          newData: {
            status: nextStatus,
            bookingPaymentStatus: nextBookingPaymentStatus,
            eventId: dedupeEventId,
            gatewayPaymentId: paymentEntity.id ?? null,
          },
        },
      });

      return {
        duplicate: false,
        processed: true,
        eventId: dedupeEventId,
        notify: {
          kind: 'CAPTURED' as const,
          bookingId: lockedBooking.id,
          bookingNumber: lockedBooking.bookingNumber,
          customerId: lockedBooking.customerId,
          paymentId: lockedPayment.id,
          amount: lockedPayment.amount,
          gatewayPaymentId: paymentEntity.id ?? null,
        },
      };
    }

    if (params.payload.event === 'payment.failed') {
      // Out-of-order guard: NEVER downgrade ADVANCE_PAID, PARTIALLY_PAID, PAID, or REFUNDED
      if (PROTECTED_PAYMENT_STATUSES.has(lockedPayment.status)) {
        return {
          duplicate: false,
          processed: true,
          eventId: dedupeEventId,
          notify: null,
        };
      }

      if (lockedPayment.status === 'FAILED') {
        return {
          duplicate: false,
          processed: true,
          eventId: dedupeEventId,
          notify: null,
        };
      }

      await tx.payment.update({
        where: { id: lockedPayment.id },
        data: {
          gatewayPaymentId: paymentEntity.id ?? lockedPayment.gatewayPaymentId,
          status: 'FAILED',
          failureReason: 'Payment failed at gateway',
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

      await tx.auditLog.create({
        data: {
          adminUserId: null,
          action: 'WEBHOOK_PAYMENT_FAILED',
          entityType: 'Payment',
          entityId: lockedPayment.id,
          oldData: {
            status: lockedPayment.status,
            bookingPaymentStatus: lockedBooking.paymentStatus,
          },
          newData: {
            status: 'FAILED',
            bookingPaymentStatus: nextBookingPaymentStatus,
            eventId: dedupeEventId,
            gatewayPaymentId: paymentEntity.id ?? null,
          },
        },
      });

      return {
        duplicate: false,
        processed: true,
        eventId: dedupeEventId,
        notify: {
          kind: 'FAILED' as const,
          bookingId: lockedBooking.id,
          bookingNumber: lockedBooking.bookingNumber,
          customerId: lockedBooking.customerId,
          paymentId: lockedPayment.id,
          amount: lockedPayment.amount,
          gatewayPaymentId: paymentEntity.id ?? null,
        },
      };
    }

    return {
      duplicate: false,
      processed: true,
      eventId: dedupeEventId,
      notify: null,
    };
  });

  if (txOutcome.notify) {
    const info = txOutcome.notify;
    if (info.kind === 'CAPTURED') {
      await safeNotify(
        { event: 'WEBHOOK_PAYMENT_CAPTURED', bookingId: info.bookingId },
        () =>
          createNotification({
            userId: info.customerId,
            title: `Payment Verified (${info.bookingNumber})`,
            message: `Your payment of ₹${info.amount} for booking ${info.bookingNumber} has been captured by the payment gateway.`,
            type: 'PAYMENT_VERIFIED',
            audience: 'CUSTOMER',
            relatedBookingId: info.bookingId,
            dedupeKey: `CUSTOMER:PAYMENT_VERIFIED:${info.paymentId}`,
          })
      );

      await safeNotify(
        { event: 'WEBHOOK_PAYMENT_CAPTURED_ADMIN', bookingId: info.bookingId },
        () =>
          notifyAllAdmins({
            title: `Gateway Payment Captured (${info.bookingNumber})`,
            message: `Razorpay webhook captured ₹${info.amount} (${info.gatewayPaymentId ?? 'N/A'}) for booking ${info.bookingNumber}.`,
            type: 'PAYMENT_VERIFIED_ADMIN',
            relatedBookingId: info.bookingId,
            dedupeKeyPrefix: `ADMIN:PAYMENT_VERIFIED:${info.paymentId}`,
          })
      );
    } else if (info.kind === 'FAILED') {
      await safeNotify(
        { event: 'WEBHOOK_PAYMENT_FAILED', bookingId: info.bookingId },
        () =>
          createNotification({
            userId: info.customerId,
            title: `Payment Failed (${info.bookingNumber})`,
            message: `Your ₹${info.amount} payment attempt for booking ${info.bookingNumber} failed at the gateway. Please retry to confirm your booking.`,
            type: 'BOOKING_REMINDER',
            audience: 'CUSTOMER',
            relatedBookingId: info.bookingId,
            dedupeKey: `CUSTOMER:PAYMENT_FAILED:${info.paymentId}:${dedupeEventId}`,
          })
      );

      await safeNotify(
        { event: 'WEBHOOK_PAYMENT_FAILED_ADMIN', bookingId: info.bookingId },
        () =>
          notifyAllAdmins({
            title: `Gateway Payment Failed (${info.bookingNumber})`,
            message: `Razorpay payment of ₹${info.amount} failed for booking ${info.bookingNumber}.`,
            type: 'ADVANCE_REPORTED',
            relatedBookingId: info.bookingId,
            dedupeKeyPrefix: `ADMIN:PAYMENT_FAILED:${info.paymentId}:${dedupeEventId}`,
          })
      );
    }
  }

  if (txOutcome.refundNotify) {
    const info = txOutcome.refundNotify;
    if (info.kind === 'REFUND_PROCESSED') {
      await safeNotify(
        { event: 'WEBHOOK_REFUND_PROCESSED', bookingId: info.bookingId },
        () =>
          createNotification({
            userId: info.customerId,
            title: `Refund Processed (${info.bookingNumber})`,
            message: `Your Razorpay refund of ₹${info.amount} for booking ${info.bookingNumber} has been processed.`,
            type: 'PAYMENT_REFUNDED',
            audience: 'CUSTOMER',
            relatedBookingId: info.bookingId,
            dedupeKey: `CUSTOMER:PAYMENT_REFUNDED:${info.paymentId}:${info.paymentRefundId}`,
          })
      );

      await safeNotify(
        { event: 'WEBHOOK_REFUND_PROCESSED_ADMIN', bookingId: info.bookingId },
        () =>
          notifyAllAdmins({
            title: `Gateway Refund Processed (${info.bookingNumber})`,
            message: `Razorpay confirmed refund ₹${info.amount} (${info.gatewayRefundId}) for booking ${info.bookingNumber}.`,
            type: 'PAYMENT_REFUNDED',
            relatedBookingId: info.bookingId,
            dedupeKeyPrefix: `ADMIN:PAYMENT_REFUNDED:${info.paymentId}:${info.paymentRefundId}`,
          })
      );
    } else if (info.kind === 'REFUND_FAILED') {
      await safeNotify(
        { event: 'WEBHOOK_REFUND_FAILED_ADMIN', bookingId: info.bookingId },
        () =>
          notifyAllAdmins({
            title: `Gateway Refund Failed (${info.bookingNumber})`,
            message: `Razorpay refund of ₹${info.amount} (${info.gatewayRefundId}) failed for booking ${info.bookingNumber}. ${info.failureReason ?? ''}`.trim(),
            type: 'ADVANCE_REPORTED',
            relatedBookingId: info.bookingId,
            dedupeKeyPrefix: `ADMIN:REFUND_FAILED:${info.paymentId}:${info.paymentRefundId}`,
          })
      );
    }
  }

  return {
    duplicate: txOutcome.duplicate,
    processed: txOutcome.processed,
    eventId: txOutcome.eventId,
  };
}

export async function getCustomerPayments(userId: string) {
  return prisma.payment.findMany({
    where: {
      booking: { customerId: userId },
    },
    include: {
      booking: {
        select: {
          id: true,
          bookingNumber: true,
          occasion: true,
          totalAmount: true,
          advanceAmount: true,
          paymentStatus: true,
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });
}
