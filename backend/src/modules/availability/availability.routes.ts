import { Router } from 'express';
import {
  getAvailabilityController,
  validateAvailabilityQuery,
} from './availability.controller';

export function createAvailabilityRouter(): Router {
  const router = Router();
  router.get('/', validateAvailabilityQuery, getAvailabilityController);
  return router;
}
