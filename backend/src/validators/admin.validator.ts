import { z } from 'zod';

const bookingStatusSchema = z.enum(['PENDING', 'CONFIRMED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);
const paymentStatusSchema = z.enum(['UNPAID', 'ADVANCE_PENDING', 'ADVANCE_PAID', 'PARTIALLY_PAID', 'PAID', 'REFUNDED', 'FAILED']);
const occasionSchema = z.enum(['birthday', 'anniversary', 'wedding', 'new-baby']);
const carTypeSchema = z.enum(['sedan', 'suv', 'tata-tiago', 'wagonr', 'suzuki-celerio-gl']);
const packageTierSchema = z.enum(['tier1', 'tier2', 'tier3']);
const extraServiceSchema = z.enum(['extra-balloon-bunch', 'photographer-1hr', 'cold-fire-fountain', 'custom-banner']);

export const adminDashboardSchema = z.object({
  query: z.object({
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }),
});

export const adminBookingsSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
    status: bookingStatusSchema.optional(),
    paymentStatus: paymentStatusSchema.optional(),
    occasion: occasionSchema.optional(),
    carType: carTypeSchema.optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    search: z.string().optional(), // Search by booking number, customer name, phone
    sortBy: z.enum(['createdAt', 'bookingDate', 'totalAmount', 'bookingNumber', 'customerName']).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  }),
});

export const adminBookingIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid booking ID'),
  }),
});

export const adminUpdateBookingStatusSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid booking ID'),
  }),
  body: z
    .object({
      bookingStatus: bookingStatusSchema,
      assignedTeamId: z
        .string()
        .trim()
        .min(1, 'Assigned team ID cannot be empty')
        .max(64, 'Assigned team ID cannot exceed 64 characters')
        .optional(),
      cancellationReason: z.string().trim().max(500).optional(),
    })
    .superRefine((data, ctx) => {
      if (data.bookingStatus === 'ASSIGNED' && !data.assignedTeamId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['assignedTeamId'],
          message: 'assignedTeamId is required when bookingStatus is ASSIGNED',
        });
      }
    }),
});

export const adminVerifyPaymentSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid payment ID'),
  }),
  body: z.object({
    verified: z.boolean(),
    notes: z.string().max(500).optional(),
    verifiedBy: z.string().optional(), // Will be filled from auth context
  }),
});

export const adminRecordRefundSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid payment ID'),
  }),
  body: z.object({
    amount: z.number().int().positive('Refund amount must be a positive integer'),
    reason: z.string().min(5, 'Reason must be at least 5 characters').max(500),
  }),
});

export const adminPaymentIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid payment ID'),
  }),
});

export const adminGatewayRefundSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid payment ID'),
  }),
  body: z.object({
    amount: z.number().int().positive('Refund amount must be a positive integer'),
    reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(500),
    speed: z.enum(['normal', 'optimum']).default('normal'),
  }),
});

export const adminCreatePackageSchema = z.object({
  body: z.object({
    occasion: occasionSchema,
    tier: packageTierSchema,
    name: z.string().min(1, 'Name is required').max(100),
    subtitle: z.string().min(1, 'Subtitle is required').max(200),
    prices: z.object({
      sedan: z.number().int().positive(),
      suv: z.number().int().positive(),
      'tata-tiago': z.number().int().positive(),
      wagonr: z.number().int().positive(),
      'suzuki-celerio-gl': z.number().int().positive(),
    }),
    inclusions: z.array(z.string().min(1)).min(1, 'At least one inclusion is required'),
    isRecommended: z.boolean().default(false),
    sortOrder: z.number().int().default(0),
  }),
});

export const adminUpdatePackageSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid package ID'),
  }),
  body: z.object({
    name: z.string().min(1).max(100).optional(),
    subtitle: z.string().min(1).max(200).optional(),
    prices: z.object({
      sedan: z.number().int().positive(),
      suv: z.number().int().positive(),
      'tata-tiago': z.number().int().positive(),
      wagonr: z.number().int().positive(),
      'suzuki-celerio-gl': z.number().int().positive(),
    }).optional(),
    inclusions: z.array(z.string().min(1)).optional(),
    isRecommended: z.boolean().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  }).refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  }),
});

export const adminPackageIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid package ID'),
  }),
});

export const adminCreateExtraServiceSchema = z.object({
  body: z.object({
    serviceId: extraServiceSchema,
    name: z.string().min(1).max(100),
    description: z.string().min(1).max(500),
    price: z.number().int().positive(),
    isActive: z.boolean().default(true),
    sortOrder: z.number().int().default(0),
  }),
});

export const adminUpdateExtraServiceSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid extra service ID'),
  }),
  body: z.object({
    name: z.string().min(1).max(100).optional(),
    description: z.string().min(1).max(500).optional(),
    price: z.number().int().positive().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  }).refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  }),
});

export const adminExtraServiceIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid extra service ID'),
  }),
});

export const adminAvailabilitySchema = z.object({
  query: z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(30),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    isActive: z.coerce.boolean().optional(),
    isBlackout: z.coerce.boolean().optional(),
  }),
});

export const adminCreateAvailabilitySlotSchema = z.object({
  body: z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format'),
    startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Start time must be in HH:mm format'),
    endTime: z.string().regex(/^\d{2}:\d{2}$/, 'End time must be in HH:mm format'),
    maxBookings: z.number().int().positive().default(3),
    isBlackout: z.boolean().default(false),
    blackoutReason: z.string().optional(),
  }),
});

export const adminUpdateAvailabilitySlotSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid availability slot ID'),
  }),
  body: z.object({
    startTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    endTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    maxBookings: z.number().int().positive().optional(),
    isActive: z.boolean().optional(),
    isBlackout: z.boolean().optional(),
    blackoutReason: z.string().optional(),
  }).refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  }),
});

export const adminAvailabilityIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid availability slot ID'),
  }),
});

export const adminReviewsSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(50).default(10),
    isVerified: z.coerce.boolean().optional(),
    isPublic: z.coerce.boolean().optional(),
    rating: z.coerce.number().int().min(1).max(5).optional(),
    sortBy: z.enum(['createdAt', 'rating']).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  }),
});

export const adminModerateReviewSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid review ID'),
  }),
  body: z.object({
    isPublic: z.boolean(),
    moderatedBy: z.string().optional(), // Will be filled from auth context
  }),
});

export type AdminDashboardQuery = z.infer<typeof adminDashboardSchema>['query'];
export type AdminBookingsQuery = z.infer<typeof adminBookingsSchema>['query'];
export type AdminUpdateBookingStatusInput = z.infer<typeof adminUpdateBookingStatusSchema>['body'];
export type AdminVerifyPaymentInput = z.infer<typeof adminVerifyPaymentSchema>['body'];
export type AdminRecordRefundInput = z.infer<typeof adminRecordRefundSchema>['body'];
export type AdminCreatePackageInput = z.infer<typeof adminCreatePackageSchema>['body'];
export type AdminUpdatePackageInput = z.infer<typeof adminUpdatePackageSchema>['body'];
export type AdminCreateExtraServiceInput = z.infer<typeof adminCreateExtraServiceSchema>['body'];
export type AdminUpdateExtraServiceInput = z.infer<typeof adminUpdateExtraServiceSchema>['body'];
export type AdminAvailabilityQuery = z.infer<typeof adminAvailabilitySchema>['query'];
export type AdminCreateAvailabilitySlotInput = z.infer<typeof adminCreateAvailabilitySlotSchema>['body'];
export type AdminUpdateAvailabilitySlotInput = z.infer<typeof adminUpdateAvailabilitySlotSchema>['body'];
export type AdminReviewsQuery = z.infer<typeof adminReviewsSchema>['query'];
export type AdminModerateReviewInput = z.infer<typeof adminModerateReviewSchema>['body'];