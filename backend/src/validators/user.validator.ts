import { z } from 'zod';

export const updateProfileSchema = z.object({
  body: z.object({
    fullName: z.string().min(2, 'Full name must be at least 2 characters').max(100).optional(),
    phone: z.string().regex(/^[6-9]\d{9}$/, 'Invalid Indian mobile number').optional(),
    email: z.string().email('Invalid email address').toLowerCase().optional(),
  }).refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  }),
});

export const updateAddressSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid address ID'),
  }),
  body: z.object({
    label: z.string().min(1, 'Label is required').max(50).optional(),
    fullAddress: z.string().min(10, 'Address must be at least 10 characters').optional(),
    landmark: z.string().optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    isDefault: z.boolean().optional(),
  }).refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  }),
});

export const createAddressSchema = z.object({
  body: z.object({
    label: z.string().min(1, 'Label is required').max(50),
    fullAddress: z.string().min(10, 'Address must be at least 10 characters'),
    landmark: z.string().optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    isDefault: z.boolean().default(false),
  }),
});

export const addressIdParamSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid address ID'),
  }),
});

export const getUsersSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(50).default(10),
    search: z.string().optional(),
    role: z.enum(['CUSTOMER', 'ADMIN']).optional(),
    isActive: z.coerce.boolean().optional(),
    isVerified: z.coerce.boolean().optional(),
    sortBy: z.enum(['createdAt', 'fullName', 'email', 'phone']).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  }),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>['body'];
export type UpdateAddressInput = z.infer<typeof updateAddressSchema>['body'];
export type CreateAddressInput = z.infer<typeof createAddressSchema>['body'];
export type GetUsersQuery = z.infer<typeof getUsersSchema>['query'];