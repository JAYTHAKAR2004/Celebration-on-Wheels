import { z } from 'zod';

const paymentMethodSchema = z.enum(['UPI', 'CASH', 'CARD', 'NET_BANKING', 'WALLET']);
const paymentStatusSchema = z.enum(['UNPAID', 'ADVANCE_PENDING', 'ADVANCE_PAID', 'PARTIALLY_PAID', 'PAID', 'REFUNDED', 'FAILED']);

export const createPaymentOrderSchema = z.object({
  body: z.object({
    bookingId: z.string().cuid('Invalid booking ID'),
    amount: z.number().int().positive('Amount must be a positive integer'),
    paymentMethod: paymentMethodSchema.default('UPI'),
  }),
});

export const verifyPaymentSchema = z.object({
  body: z.object({
    bookingId: z.string().cuid('Invalid booking ID'),
    paymentId: z.string().cuid('Invalid payment ID'),
    razorpayPaymentId: z.string().optional(),
    razorpayOrderId: z.string().optional(),
    razorpaySignature: z.string().optional(),
    upiTransactionId: z.string().optional(),
  }),
});

export const manualVerifyPaymentSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid payment ID'),
  }),
  body: z.object({
    verified: z.boolean(),
    notes: z.string().max(500).optional(),
  }),
});

export const refundPaymentSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid payment ID'),
  }),
  body: z.object({
    amount: z.number().int().positive('Refund amount must be a positive integer'),
    reason: z.string().min(5, 'Reason must be at least 5 characters').max(500),
  }),
});

export const getPaymentsSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(50).default(10),
    status: paymentStatusSchema.optional(),
    bookingId: z.string().cuid().optional(),
    paymentMethod: paymentMethodSchema.optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    sortBy: z.enum(['createdAt', 'amount', 'status']).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  }),
});

const paymentWebhookEntitySchema = z.object({
  id: z.string().min(1),
  order_id: z.string().min(1),
  amount: z.number(),
  currency: z.string().min(1),
  status: z.string().min(1),
  method: z.string().optional(),
  email: z.string().optional(),
  contact: z.string().optional(),
  utr: z.string().optional(),
});

const refundWebhookEntitySchema = z.object({
  id: z.string().min(1),
  payment_id: z.string().min(1),
  amount: z.number(),
  currency: z.string().min(1),
  status: z.string().min(1),
  receipt: z.string().nullable().optional(),
  notes: z.record(z.unknown()).optional(),
  speed_processed: z.string().nullable().optional(),
  speed_requested: z.string().nullable().optional(),
  batch_id: z.string().nullable().optional(),
  created_at: z.number().optional(),
  acquirer_data: z.record(z.unknown()).optional(),
  error_description: z.string().nullable().optional(),
});

const paymentEventWebhookBodySchema = z.object({
  event: z.enum(['payment.captured', 'payment.failed']),
  payload: z.object({
    payment: z.object({
      entity: paymentWebhookEntitySchema,
    }),
  }),
});

const refundEventWebhookBodySchema = z.object({
  event: z.enum(['refund.created', 'refund.processed', 'refund.failed']),
  payload: z.object({
    refund: z.object({
      entity: refundWebhookEntitySchema,
    }),
    payment: z
      .object({
        entity: paymentWebhookEntitySchema,
      })
      .optional(),
  }),
});

export const paymentWebhookSchema = z.object({
  body: z.discriminatedUnion('event', [
    paymentEventWebhookBodySchema,
    refundEventWebhookBodySchema,
  ]),
});

export type CreatePaymentOrderInput = z.infer<typeof createPaymentOrderSchema>['body'];
export type VerifyPaymentInput = z.infer<typeof verifyPaymentSchema>['body'];
export type ManualVerifyPaymentInput = z.infer<typeof manualVerifyPaymentSchema>['body'];
export type RefundPaymentInput = z.infer<typeof refundPaymentSchema>['body'];
export type GetPaymentsQuery = z.infer<typeof getPaymentsSchema>['query'];