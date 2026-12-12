import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/auth.middleware';
import { validate } from '../../middleware/validate.middleware';
import * as reviewsController from './reviews.controller';

const createReviewSchema = z.object({
  body: z.object({
    bookingId: z.string().cuid('Invalid booking ID'),
    rating: z.number().int().min(1).max(5),
    comment: z.string().max(1000).optional(),
  }),
});

export function createReviewsRouter(): Router {
  const router = Router();

  router.get('/', reviewsController.listPublicReviewsController);

  router.use(authenticate);
  router.get('/my', reviewsController.listMyReviewsController);
  router.post('/', validate(createReviewSchema), reviewsController.submitReviewController);

  return router;
}
