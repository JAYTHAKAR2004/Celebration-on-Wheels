import crypto from 'crypto';
import { z } from 'zod';
import { isValid24HourTime, isValidCalendarDate } from '../utils/datetime';
import { ValidationError } from '../utils/errors';

const occasionSchema = z.enum(['birthday', 'anniversary', 'wedding', 'new-baby']);
const carTypeSchema = z.enum(['sedan', 'suv', 'tata-tiago', 'wagonr', 'suzuki-celerio-gl']);
const packageTierSchema = z.enum(['tier1', 'tier2', 'tier3']);
const extraServiceSchema = z.enum([
  'extra-balloon-bunch',
  'photographer-1hr',
  'cold-fire-fountain',
  'custom-banner',
]);
const bookingStatusSchema = z.enum([
  'PENDING',
  'CONFIRMED',
  'ASSIGNED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
]);
const paymentStatusSchema = z.enum([
  'UNPAID',
  'ADVANCE_PENDING',
  'ADVANCE_PAID',
  'PARTIALLY_PAID',
  'PAID',
  'REFUNDED',
  'FAILED',
]);

export const MAX_CUSTOMIZATION_BYTES = 8192;
export const MAX_CUSTOMIZATION_DEPTH = 3;
export const MAX_CUSTOMIZATION_KEYS = 30;
export const MAX_CUSTOMIZATION_ARRAY_LENGTH = 25;
export const MAX_CUSTOMIZATION_KEY_LENGTH = 64;
export const MAX_CUSTOMIZATION_STRING_LENGTH = 500;
const FORBIDDEN_CUSTOMIZATION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function calendarDateSchema(
  formatMessage = 'Booking date must be in YYYY-MM-DD format'
) {
  return z.string().superRefine((val, ctx) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: formatMessage,
      });
      return;
    }
    if (!isValidCalendarDate(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invalid calendar date',
      });
    }
  });
}

export function time24HourSchema(
  formatMessage = 'Preferred time must be in HH:mm format'
) {
  return z.string().superRefine((val, ctx) => {
    if (!/^\d{2}:\d{2}$/.test(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: formatMessage,
      });
      return;
    }
    if (!isValid24HourTime(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invalid 24-hour time (must be between 00:00 and 23:59)',
      });
    }
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateCustomizationNode(
  node: unknown,
  depth: number,
  path: (string | number)[],
  ctx: z.RefinementCtx
): boolean {
  if (node === null || typeof node === 'boolean') {
    return true;
  }

  if (typeof node === 'number') {
    if (!Number.isFinite(node)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'customizationData contains non-finite number',
      });
      return false;
    }
    return true;
  }

  if (typeof node === 'string') {
    if (node.length > MAX_CUSTOMIZATION_STRING_LENGTH) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: `customizationData string exceeds maximum length of ${MAX_CUSTOMIZATION_STRING_LENGTH}`,
      });
      return false;
    }
    return true;
  }

  if (Array.isArray(node)) {
    if (depth > MAX_CUSTOMIZATION_DEPTH) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: `customizationData exceeds maximum nesting depth of ${MAX_CUSTOMIZATION_DEPTH}`,
      });
      return false;
    }
    if (node.length > MAX_CUSTOMIZATION_ARRAY_LENGTH) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: `customizationData array exceeds maximum length of ${MAX_CUSTOMIZATION_ARRAY_LENGTH}`,
      });
      return false;
    }
    for (let i = 0; i < node.length; i += 1) {
      if (!validateCustomizationNode(node[i], depth + 1, [...path, i], ctx)) {
        return false;
      }
    }
    return true;
  }

  if (isPlainObject(node)) {
    if (depth > MAX_CUSTOMIZATION_DEPTH) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: `customizationData exceeds maximum nesting depth of ${MAX_CUSTOMIZATION_DEPTH}`,
      });
      return false;
    }

    const keys = Object.getOwnPropertyNames(node);
    if (keys.length > MAX_CUSTOMIZATION_KEYS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: `customizationData object exceeds maximum of ${MAX_CUSTOMIZATION_KEYS} keys`,
      });
      return false;
    }

    for (const key of keys) {
      if (key.length === 0 || key.length > MAX_CUSTOMIZATION_KEY_LENGTH) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, key],
          message: `customizationData key length must be between 1 and ${MAX_CUSTOMIZATION_KEY_LENGTH}`,
        });
        return false;
      }
      if (FORBIDDEN_CUSTOMIZATION_KEYS.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, key],
          message: 'customizationData contains forbidden key',
        });
        return false;
      }
      if (!validateCustomizationNode(node[key], depth + 1, [...path, key], ctx)) {
        return false;
      }
    }
    return true;
  }

  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path,
    message: 'customizationData contains unsupported value type',
  });
  return false;
}

export const customizationDataSchema = z
  .custom<Record<string, unknown>>(
    (val) => isPlainObject(val),
    'customizationData must be a plain JSON object'
  )
  .superRefine((val, ctx) => {
    try {
      const serialized = JSON.stringify(val);
      if (Buffer.byteLength(serialized, 'utf8') > MAX_CUSTOMIZATION_BYTES) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `customizationData exceeds maximum size of ${MAX_CUSTOMIZATION_BYTES} bytes`,
        });
        return;
      }
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'customizationData must be JSON serializable',
      });
      return;
    }

    validateCustomizationNode(val, 1, [], ctx);
  });

const cuidIdSchema = (message: string) => z.string().trim().cuid(message).max(64);
const carColorSchema = z
  .string()
  .trim()
  .min(1, 'Car color cannot be empty')
  .max(60, 'Car color cannot exceed 60 characters');
const fullAddressSchema = z
  .string()
  .trim()
  .min(10, 'Address must be at least 10 characters')
  .max(500, 'Address cannot exceed 500 characters');
const landmarkSchema = z
  .string()
  .trim()
  .max(200, 'Landmark cannot exceed 200 characters');
const bannerMessageSchema = z
  .string()
  .trim()
  .max(200, 'Banner message too long');
const upiTransactionIdSchema = z
  .string()
  .trim()
  .min(1, 'UPI transaction ID cannot be empty')
  .max(100, 'UPI transaction ID cannot exceed 100 characters');
const extrasArraySchema = z
  .array(extraServiceSchema)
  .max(10, 'Cannot select more than 10 extra services');

export const quoteBookingSchema = z.object({
  body: z
    .object({
      packageId: cuidIdSchema('Invalid package ID').optional(),
      occasion: occasionSchema.optional(),
      packageTier: packageTierSchema.optional(),
      carType: carTypeSchema,
      extras: extrasArraySchema.default([]),
      distanceKm: z
        .number()
        .min(0, 'Distance cannot be negative')
        .max(100, 'Distance cannot exceed 100 km')
        .default(5),
      bookingDate: calendarDateSchema(),
      slotId: cuidIdSchema('Invalid slot ID').optional(),
      preferredTime: time24HourSchema().optional(),
    })
    .superRefine((data, ctx) => {
      if (!data.packageId) {
        if (!data.occasion) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['occasion'],
            message: 'Occasion is required when packageId is not provided',
          });
        }
        if (!data.packageTier) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['packageTier'],
            message: 'Package tier is required when packageId is not provided',
          });
        }
      }
      if (!data.slotId && !data.preferredTime) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['preferredTime'],
          message: 'Preferred time is required when slotId is not provided',
        });
      }
    }),
});

export const createBookingSchema = z.object({
  body: z
    .object({
      packageId: cuidIdSchema('Invalid package ID').optional(),
      occasion: occasionSchema.optional(),
      carType: carTypeSchema,
      carColor: carColorSchema.optional(),
      packageTier: packageTierSchema.optional(),
      extras: extrasArraySchema.default([]),
      bookingDate: calendarDateSchema(),
      slotId: cuidIdSchema('Invalid slot ID').optional(),
      preferredTime: time24HourSchema().optional(),
      fullAddress: fullAddressSchema,
      landmark: landmarkSchema.optional(),
      distanceKm: z
        .number()
        .min(0, 'Distance cannot be negative')
        .max(100, 'Distance cannot exceed 100 km')
        .default(5),
      bannerMessage: bannerMessageSchema.optional(),
      customizationData: customizationDataSchema.optional(),
      upiTransactionId: upiTransactionIdSchema.optional(),
    })
    .superRefine((data, ctx) => {
      if (!data.packageId) {
        if (!data.occasion) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['occasion'],
            message: 'Occasion is required when packageId is not provided',
          });
        }
        if (!data.packageTier) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['packageTier'],
            message: 'Package tier is required when packageId is not provided',
          });
        }
      }
      if (!data.slotId && !data.preferredTime) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['preferredTime'],
          message: 'Preferred time is required when slotId is not provided',
        });
      }
    }),
});

export const updateBookingSchema = z.object({
  params: z.object({
    id: cuidIdSchema('Invalid booking ID'),
  }),
  body: z
    .object({
      packageId: cuidIdSchema('Invalid package ID').optional(),
      occasion: occasionSchema.optional(),
      carType: carTypeSchema.optional(),
      carColor: carColorSchema.optional(),
      packageTier: packageTierSchema.optional(),
      extras: extrasArraySchema.optional(),
      bookingDate: calendarDateSchema().optional(),
      slotId: cuidIdSchema('Invalid slot ID').optional(),
      preferredTime: time24HourSchema().optional(),
      fullAddress: fullAddressSchema.optional(),
      landmark: landmarkSchema.optional(),
      distanceKm: z.number().min(0).max(100).optional(),
      bannerMessage: bannerMessageSchema.optional(),
      customizationData: customizationDataSchema.optional(),
    })
    .partial(),
});

export const getBookingsSchema = z.object({
  query: z
    .object({
      page: z.coerce.number().int().positive().default(1),
      limit: z.coerce.number().int().positive().max(50).default(10),
      status: bookingStatusSchema.optional(),
      paymentStatus: paymentStatusSchema.optional(),
      occasion: occasionSchema.optional(),
      startDate: calendarDateSchema('Date must be in YYYY-MM-DD format').optional(),
      endDate: calendarDateSchema('Date must be in YYYY-MM-DD format').optional(),
      sortBy: z
        .enum(['createdAt', 'bookingDate', 'totalAmount', 'bookingNumber'])
        .default('createdAt'),
      sortOrder: z.enum(['asc', 'desc']).default('desc'),
    })
    .refine((q) => !q.startDate || !q.endDate || q.startDate <= q.endDate, {
      message: 'startDate cannot be after endDate',
      path: ['endDate'],
    }),
});

export const getBookingByIdSchema = z.object({
  params: z.object({
    id: cuidIdSchema('Invalid booking ID'),
  }),
});

export const cancelBookingSchema = z.object({
  params: z.object({
    id: cuidIdSchema('Invalid booking ID'),
  }),
  body: z.object({
    cancellationReason: z
      .string()
      .trim()
      .min(5, 'Cancellation reason must be at least 5 characters')
      .max(500, 'Cancellation reason cannot exceed 500 characters'),
  }),
});

export const rescheduleBookingSchema = z.object({
  params: z.object({
    id: cuidIdSchema('Invalid booking ID'),
  }),
  body: z
    .object({
      newBookingDate: calendarDateSchema(),
      slotId: cuidIdSchema('Invalid slot ID').optional(),
      newPreferredTime: time24HourSchema().optional(),
      reason: z
        .string()
        .trim()
        .min(5, 'Reason must be at least 5 characters')
        .max(500, 'Reason cannot exceed 500 characters')
        .optional(),
    })
    .superRefine((data, ctx) => {
      if (!data.slotId && !data.newPreferredTime) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['newPreferredTime'],
          message: 'Preferred time is required when slotId is not provided',
        });
      }
    }),
});

export const bookingIdParamSchema = z.object({
  params: z.object({
    id: cuidIdSchema('Invalid booking ID'),
  }),
});

export const IDEMPOTENCY_KEY_MAX_LENGTH = 128;
const IDEMPOTENCY_KEY_REGEX = /^[\x21-\x7E]{1,128}$/;

export function parseIdempotencyKeyHeader(
  rawHeader: string | string[] | undefined
): string | undefined {
  if (rawHeader === undefined) {
    return undefined;
  }

  if (Array.isArray(rawHeader)) {
    throw new ValidationError('Validation failed', {
      'headers.idempotency-key': ['Duplicate Idempotency-Key headers are not allowed'],
    });
  }

  const trimmed = rawHeader.trim();
  if (trimmed.length === 0) {
    throw new ValidationError('Validation failed', {
      'headers.idempotency-key': ['Idempotency-Key must be between 1 and 128 characters'],
    });
  }

  if (trimmed.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
    throw new ValidationError('Validation failed', {
      'headers.idempotency-key': [
        `Idempotency-Key must not exceed ${IDEMPOTENCY_KEY_MAX_LENGTH} characters`,
      ],
    });
  }

  if (!IDEMPOTENCY_KEY_REGEX.test(trimmed)) {
    throw new ValidationError('Validation failed', {
      'headers.idempotency-key': [
        'Idempotency-Key must contain only printable ASCII token characters (no spaces)',
      ],
    });
  }

  return trimmed;
}

function canonicalizeForHash(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeForHash);
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    sorted[key] = canonicalizeForHash(obj[key]);
  }
  return sorted;
}

/**
 * Deterministic SHA-256 fingerprint over all validated, normalized booking fields
 * that materially affect booking creation or payment processing.
 */
export function computeBookingRequestHash(input: CreateBookingInput): string {
  const normalized = {
    packageId: input.packageId ?? null,
    occasion: input.occasion ?? null,
    packageTier: input.packageTier ?? null,
    carType: input.carType,
    carColor: input.carColor?.trim() ?? null,
    extras: [...new Set(input.extras)].sort(),
    bookingDate: input.bookingDate,
    slotId: input.slotId ?? null,
    preferredTime: input.preferredTime ?? null,
    fullAddress: input.fullAddress.trim(),
    landmark: input.landmark?.trim() ?? null,
    distanceKm: input.distanceKm,
    bannerMessage: input.bannerMessage?.trim() ?? null,
    customizationData: input.customizationData ?? null,
    upiTransactionId: input.upiTransactionId?.trim() ?? null,
  };

  return crypto
    .createHash('sha256')
    .update(JSON.stringify(canonicalizeForHash(normalized)))
    .digest('hex');
}

export type QuoteBookingInput = z.infer<typeof quoteBookingSchema>['body'];
export type CreateBookingInput = z.infer<typeof createBookingSchema>['body'];
export type UpdateBookingInput = z.infer<typeof updateBookingSchema>['body'];
export type GetBookingsQuery = z.infer<typeof getBookingsSchema>['query'];
export type CancelBookingInput = z.infer<typeof cancelBookingSchema>['body'];
export type RescheduleBookingInput = z.infer<typeof rescheduleBookingSchema>['body'];
