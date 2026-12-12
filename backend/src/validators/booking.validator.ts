import { z } from 'zod';

const occasionSchema = z.enum(['birthday', 'anniversary', 'wedding', 'new-baby']);
const carTypeSchema = z.enum(['sedan', 'suv', 'tata-tiago', 'wagonr', 'suzuki-celerio-gl']);
const packageTierSchema = z.enum(['tier1', 'tier2', 'tier3']);
const extraServiceSchema = z.enum(['extra-balloon-bunch', 'photographer-1hr', 'cold-fire-fountain', 'custom-banner']);
const bookingStatusSchema = z.enum(['PENDING', 'CONFIRMED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);
const paymentStatusSchema = z.enum(['UNPAID', 'ADVANCE_PENDING', 'ADVANCE_PAID', 'PARTIALLY_PAID', 'PAID', 'REFUNDED', 'FAILED']);

export const createBookingSchema = z.object({
  body: z.object({
    occasion: occasionSchema,
    carType: carTypeSchema,
    carColor: z.string().optional(),
    packageTier: packageTierSchema,
    extras: z.array(extraServiceSchema).default([]),
    bookingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Booking date must be in YYYY-MM-DD format'),
    preferredTime: z.string().regex(/^\d{2}:\d{2}$/, 'Preferred time must be in HH:mm format'),
    fullAddress: z.string().min(10, 'Address must be at least 10 characters'),
    landmark: z.string().optional(),
    distanceKm: z.number().min(0, 'Distance cannot be negative').max(100, 'Distance cannot exceed 100 km').default(5),
    bannerMessage: z.string().max(200, 'Banner message too long').optional(),
    customizationData: z.record(z.unknown()).optional(),
    upiTransactionId: z.string().optional(),
  }),
});

export const updateBookingSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid booking ID'),
  }),
  body: z.object({
    occasion: occasionSchema.optional(),
    carType: carTypeSchema.optional(),
    carColor: z.string().optional(),
    packageTier: packageTierSchema.optional(),
    extras: z.array(extraServiceSchema).optional(),
    bookingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Booking date must be in YYYY-MM-DD format').optional(),
    preferredTime: z.string().regex(/^\d{2}:\d{2}$/, 'Preferred time must be in HH:mm format').optional(),
    fullAddress: z.string().min(10, 'Address must be at least 10 characters').optional(),
    landmark: z.string().optional(),
    distanceKm: z.number().min(0).max(100).optional(),
    bannerMessage: z.string().max(200).optional(),
    customizationData: z.record(z.unknown()).optional(),
  }).partial(),
});

export const getBookingsSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(50).default(10),
    status: bookingStatusSchema.optional(),
    paymentStatus: paymentStatusSchema.optional(),
    occasion: occasionSchema.optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    sortBy: z.enum(['createdAt', 'bookingDate', 'totalAmount', 'bookingNumber']).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  }),
});

export const getBookingByIdSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid booking ID'),
  }),
});

export const cancelBookingSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid booking ID'),
  }),
  body: z.object({
    cancellationReason: z.string().min(5, 'Cancellation reason must be at least 5 characters').max(500),
  }),
});

export const rescheduleBookingSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid booking ID'),
  }),
  body: z.object({
    newBookingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Booking date must be in YYYY-MM-DD format'),
    newPreferredTime: z.string().regex(/^\d{2}:\d{2}$/, 'Preferred time must be in HH:mm format'),
    reason: z.string().min(5, 'Reason must be at least 5 characters').max(500).optional(),
  }),
});

export const bookingIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid booking ID'),
  }),
});

export type CreateBookingInput = z.infer<typeof createBookingSchema>['body'];
export type UpdateBookingInput = z.infer<typeof updateBookingSchema>['body'];
export type GetBookingsQuery = z.infer<typeof getBookingsSchema>['query'];
export type CancelBookingInput = z.infer<typeof cancelBookingSchema>['body'];
export type RescheduleBookingInput = z.infer<typeof rescheduleBookingSchema>['body'];