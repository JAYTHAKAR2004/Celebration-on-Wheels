import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.middleware';
import { successResponse } from '../../utils/response';
import { calendarDateSchema } from '../../validators/booking.validator';
import * as availabilityService from './availability.service';

export const getAvailabilityQuerySchema = z.object({
  query: z.object({
    date: calendarDateSchema('Date must be in YYYY-MM-DD format'),
  }),
});

export async function getAvailabilityController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const date = String(req.query.date);
    const slots = await availabilityService.getAvailabilityForDate(date);
    res.status(200).json(successResponse({ date, slots }));
  } catch (err) {
    next(err);
  }
}

export const validateAvailabilityQuery = validate(getAvailabilityQuerySchema);
