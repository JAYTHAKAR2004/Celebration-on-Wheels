import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/auth.middleware';
import { validate } from '../../middleware/validate.middleware';
import {
  cancelBookingSchema,
  createBookingSchema,
  getBookingByIdSchema,
  getBookingsSchema,
  rescheduleBookingSchema,
} from '../../validators/booking.validator';
import * as bookingsController from './bookings.controller';

const quoteSchema = z.object({
  body: z.object({
    occasion: z.enum(['birthday', 'anniversary', 'wedding', 'new-baby']),
    carType: z.enum(['sedan', 'suv', 'tata-tiago', 'wagonr', 'suzuki-celerio-gl']),
    packageTier: z.enum(['tier1', 'tier2', 'tier3']),
    extras: z
      .array(
        z.enum([
          'extra-balloon-bunch',
          'photographer-1hr',
          'cold-fire-fountain',
          'custom-banner',
        ])
      )
      .default([]),
    distanceKm: z.number().min(0).max(100).default(5),
    bookingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    preferredTime: z.string().regex(/^\d{2}:\d{2}$/),
  }),
});

export function createBookingsRouter(): Router {
  const router = Router();

  // Authoritative server quote endpoint
  router.post('/quote', validate(quoteSchema), bookingsController.quoteController);

  router.use(authenticate);

  router.post('/', validate(createBookingSchema), bookingsController.createBookingController);
  router.get('/', validate(getBookingsSchema), bookingsController.listMyBookingsController);
  router.get(
    '/:id',
    validate(getBookingByIdSchema),
    bookingsController.getBookingByIdController
  );
  router.post(
    '/:id/cancel',
    validate(cancelBookingSchema),
    bookingsController.cancelBookingController
  );
  router.post(
    '/:id/reschedule',
    validate(rescheduleBookingSchema),
    bookingsController.rescheduleBookingController
  );

  return router;
}
