import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.middleware';
import { successResponse } from '../../utils/response';
import * as availabilityService from './availability.service';

export const getAvailabilityQuerySchema = z.object({
  query: z.object({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format'),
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
