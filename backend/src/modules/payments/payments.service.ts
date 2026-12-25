import crypto from 'crypto';
import Razorpay from 'razorpay';
import type { PaymentStatus, Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { getEnvConfig } from '../../config/env';
import {
  ConflictError,
  NotFoundError,
  PaymentError,
} from '../../utils/errors';
import type {
  CreatePaymentOrderInput,
  VerifyPaymentInput,
} from '../../validators/payment.validator';
import {
  createNotification,
  notifyAllAdmins,
  safeNotify,
} from '../notifications/notification.service';

export function isRazorpayConfigured(): boolean {
  const config = getEnvConfig();
  return Boolean(
    config.RAZORPAY_KEY_ID &&
      config.RAZORPAY_KEY_SECRET &&
      !config.RAZORPAY_KEY_ID.includes('your_key_id')
  );
}

function getRazorpayClient(): Razorpay | null {
  if (!isRazorpayConfigured()) return null;
  const config = getEnvConfig();
  return new Razorpay({
    key_id: config.RAZORPAY_KEY_ID!,
    key_secret: config.RAZORPAY_KEY_SECRET!,
  });
}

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
  const booking = await prisma.booking.findFirst({
    where: { id: input.bookingId, customerId: userId },
  });

  if (!booking) {
    throw new NotFoundError('Booking');
  }

  if (booking.bookingStatus === 'CANCELLED') {
    throw new PaymentError('Cannot initiate payment for a cancelled booking');
  }

  if (input.amount > booking.totalAmount) {
    throw new PaymentError('Payment amount cannot exceed booking total amount');
  }

  const razorpay = getRazorpayClient();
  let gatewayOrderId: string | null = null;
  let gatewayPayload: Record<string, unknown> | null = null;

  if (razorpay) {
    const order = await razorpay.orders.create({
      amount: input.amount * 100, // INR -> paise
      currency: 'INR',
      receipt: booking.bookingNumber,
      notes: {
        bookingId: booking.id,
        bookingNumber: booking.bookingNumber,
      },
    });
    gatewayOrderId = order.id;
    gatewayPayload = order as unknown as Record<string, unknown>;
  }

  const payment = await prisma.$transaction(async (tx) => {
    const created = await tx.payment.create({
      data: {
        bookingId: booking.id,
        amount: input.amount,
        paymentMethod: input.paymentMethod,
        gatewayOrderId,
        status: 'ADVANCE_PENDING',
        metadata: (gatewayPayload ?? {
          mode: 'UPI_MANUAL',
          gatewayConfigured: false,
        }) as Prisma.InputJsonValue,
      },
    });

    if (booking.paymentStatus === 'UNPAID') {
      await tx.booking.update({
        where: { id: booking.id },
        data: { paymentStatus: 'ADVANCE_PENDING' },
      });
    }

    return created;
  });

  const config = getEnvConfig();

  return {
    payment,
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
  const booking = await prisma.booking.findFirst({
    where: { id: input.bookingId, customerId: userId },
  });
  if (!booking) {
    throw new NotFoundError('Booking');
  }

  const payment = await prisma.payment.findFirst({
    where: { id: input.paymentId, bookingId: booking.id },
  });
  if (!payment) {
    throw new NotFoundError('Payment');
  }

  // Case 1: Razorpay signature verification
  if (input.razorpayPaymentId && input.razorpayOrderId && input.razorpaySignature) {
    const config = getEnvConfig();
    if (!config.RAZORPAY_KEY_SECRET) {
      throw new PaymentError(
        'Razorpay secret is not configured on the server to verify signature'
      );
    }

    if (payment.gatewayOrderId && payment.gatewayOrderId !== input.razorpayOrderId) {
      throw new PaymentError('Order ID mismatch');
    }

    const expectedSignature = crypto
      .createHmac('sha256', config.RAZORPAY_KEY_SECRET)
      .update(`${input.razorpayOrderId}|${input.razorpayPaymentId}`)
      .digest('hex');

    if (!timingSafeCompareHex(expectedSignature, input.razorpaySignature)) {
      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: 'FAILED',
          failureReason: 'Invalid Razorpay signature',
        },
      });
      throw new PaymentError('Payment signature verification failed');
    }

    const newPaymentStatus: PaymentStatus =
      payment.amount >= booking.totalAmount ? 'PAID' : 'ADVANCE_PAID';

    const updated = await prisma.$transaction(async (tx) => {
      const p = await tx.payment.update({
        where: { id: payment.id },
        data: {
          gatewayOrderId: input.razorpayOrderId,
          gatewayPaymentId: input.razorpayPaymentId,
          gatewaySignature: input.razorpaySignature,
          status: newPaymentStatus,
          verifiedAt: new Date(),
        },
      });

      await tx.booking.update({
        where: { id: booking.id },
        data: { paymentStatus: newPaymentStatus },
      });

      return p;
    });

    await safeNotify(
      { event: 'PAYMENT_VERIFIED', bookingId: booking.id },
      () =>
        createNotification({
          userId,
          title: `Payment Verified (${booking.bookingNumber})`,
          message: `Your payment of ₹${payment.amount} for booking ${booking.bookingNumber} has been verified via payment gateway.`,
          type: 'PAYMENT_VERIFIED',
          audience: 'CUSTOMER',
          relatedBookingId: booking.id,
          dedupeKey: `CUSTOMER:PAYMENT_VERIFIED:${payment.id}`,
        })
    );

    await safeNotify(
      { event: 'PAYMENT_VERIFIED_ADMIN', bookingId: booking.id },
      () =>
        notifyAllAdmins({
          title: `Gateway Payment Verified (${booking.bookingNumber})`,
          message: `Razorpay payment ₹${payment.amount} (${input.razorpayPaymentId}) verified.`,
          type: 'PAYMENT_VERIFIED_ADMIN',
          relatedBookingId: booking.id,
          dedupeKeyPrefix: `ADMIN:PAYMENT_VERIFIED:${payment.id}`,
        })
    );

    return { payment: updated, verified: true, verificationMode: 'GATEWAY' as const };
  }

  // Case 2: Manual UPI UTR submission -> MUST stay ADVANCE_PENDING until staff explicitly verifies!
  if (input.upiTransactionId && input.upiTransactionId.trim().length > 0) {
    const utr = input.upiTransactionId.trim();
    const updated = await prisma.$transaction(async (tx) => {
      const p = await tx.payment.update({
        where: { id: payment.id },
        data: {
          transactionId: utr,
          status: 'ADVANCE_PENDING',
        },
      });

      await tx.booking.update({
        where: { id: booking.id },
        data: { paymentStatus: 'ADVANCE_PENDING' },
      });

      return p;
    });

    await safeNotify(
      { event: 'ADVANCE_REPORTED', bookingId: booking.id },
      () =>
        notifyAllAdmins({
          title: `UPI UTR Reported (${booking.bookingNumber})`,
          message: `Customer submitted UTR ${utr} for ₹${payment.amount}. Manual staff verification required.`,
          type: 'ADVANCE_REPORTED',
          relatedBookingId: booking.id,
          dedupeKeyPrefix: `ADMIN:ADVANCE_REPORTED:${payment.id}:${utr}`,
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

export async function handleRazorpayWebhook(params: {
  rawBody: Buffer | string;
  signature: string | undefined;
  eventId: string | undefined;
  payload: {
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
    };
  };
}) {
  const config = getEnvConfig();
  if (!config.RAZORPAY_WEBHOOK_SECRET) {
    throw new PaymentError('Razorpay webhook secret is not configured');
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

  const entity = params.payload.payload?.payment?.entity;
  const dedupeEventId =
    params.eventId ||
    `${params.payload.event}:${entity?.id ?? 'unknown'}:${entity?.status ?? ''}`;

  // Duplicate webhook protection via unique constraint
  const existingEvent = await prisma.paymentWebhookEvent.findUnique({
    where: { eventId: dedupeEventId },
  });
  if (existingEvent) {
    return { duplicate: true, processed: false, eventId: dedupeEventId };
  }

  await prisma.$transaction(async (tx) => {
    try {
      await tx.paymentWebhookEvent.create({
        data: {
          eventId: dedupeEventId,
          eventType: params.payload.event,
          payload: params.payload as unknown as Prisma.InputJsonValue,
        },
      });
    } catch {
      throw new ConflictError('Duplicate webhook event');
    }

    if (entity?.order_id) {
      const payment = await tx.payment.findFirst({
        where: { gatewayOrderId: entity.order_id },
        include: { booking: true },
      });

      if (payment) {
        if (params.payload.event === 'payment.captured') {
          const nextStatus: PaymentStatus =
            payment.amount >= payment.booking.totalAmount ? 'PAID' : 'ADVANCE_PAID';
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              gatewayPaymentId: entity.id ?? payment.gatewayPaymentId,
              transactionId: entity.utr ?? payment.transactionId,
              status: nextStatus,
              verifiedAt: new Date(),
            },
          });
          await tx.booking.update({
            where: { id: payment.bookingId },
            data: { paymentStatus: nextStatus },
          });
        } else if (params.payload.event === 'payment.failed') {
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              gatewayPaymentId: entity.id ?? payment.gatewayPaymentId,
              status: 'FAILED',
              failureReason: 'Payment failed at gateway',
            },
          });
        }
      }
    }
  });

  return { duplicate: false, processed: true, eventId: dedupeEventId };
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
