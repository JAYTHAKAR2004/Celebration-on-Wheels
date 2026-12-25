import type { NextFunction, Request, Response } from 'express';
import { paginatedResponse, successResponse } from '../../utils/response';
import {
  parseIdempotencyKeyHeader,
  type GetBookingsQuery,
} from '../../validators/booking.validator';
import * as bookingsService from './bookings.service';

export async function quoteController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await bookingsService.calculateServerQuote(req.body);
    res.status(200).json(successResponse({ pricing: result.breakdown }));
  } catch (err) {
    next(err);
  }
}

export async function createBookingController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const idempotencyKey = parseIdempotencyKeyHeader(req.headers['idempotency-key']);
    const { booking, replayed } = await bookingsService.createBooking(
      req.user!.userId,
      req.body,
      idempotencyKey
    );
    if (replayed) {
      res.setHeader('Idempotency-Replayed', 'true');
    }
    res.status(201).json(successResponse({ booking }));
  } catch (err) {
    next(err);
  }
}

export async function listMyBookingsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as GetBookingsQuery;
    const { items, total } = await bookingsService.getCustomerBookings(
      req.user!.userId,
      query
    );
    res
      .status(200)
      .json(paginatedResponse(items, query.page, query.limit, total));
  } catch (err) {
    next(err);
  }
}

export async function getBookingByIdController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const booking = await bookingsService.getCustomerBookingById(
      req.user!.userId,
      req.user!.role,
      req.params.id
    );
    res.status(200).json(successResponse({ booking }));
  } catch (err) {
    next(err);
  }
}

export async function cancelBookingController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const booking = await bookingsService.cancelCustomerBooking(
      req.user!.userId,
      req.params.id,
      req.body
    );
    res.status(200).json(successResponse({ booking }));
  } catch (err) {
    next(err);
  }
}

export async function rescheduleBookingController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const booking = await bookingsService.requestBookingReschedule(
      req.user!.userId,
      req.params.id,
      req.body
    );
    res.status(200).json(successResponse({ booking }));
  } catch (err) {
    next(err);
  }
}
