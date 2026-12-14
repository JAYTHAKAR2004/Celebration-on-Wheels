import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { validate } from '../../middleware/validate.middleware';
import {
  cancelBookingSchema,
  createBookingSchema,
  getBookingByIdSchema,
  getBookingsSchema,
  quoteBookingSchema,
  rescheduleBookingSchema,
} from '../../validators/booking.validator';
import * as bookingsController from './bookings.controller';

export function createBookingsRouter(): Router {
  const router = Router();

  // Authoritative server quote endpoint
  router.post('/quote', validate(quoteBookingSchema), bookingsController.quoteController);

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
