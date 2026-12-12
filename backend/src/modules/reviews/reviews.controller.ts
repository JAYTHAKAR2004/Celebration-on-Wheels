import type { NextFunction, Request, Response } from 'express';
import { paginatedResponse, successResponse } from '../../utils/response';
import * as reviewsService from './reviews.service';

export async function listPublicReviewsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const page = Number(req.query.page) || 1;
    const limit = Math.min(50, Number(req.query.limit) || 12);
    const { items, total } = await reviewsService.listPublicReviews(page, limit);
    res.status(200).json(paginatedResponse(items, page, limit, total));
  } catch (err) {
    next(err);
  }
}

export async function listMyReviewsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reviews = await reviewsService.listCustomerReviews(req.user!.userId);
    res.status(200).json(successResponse({ reviews }));
  } catch (err) {
    next(err);
  }
}

export async function submitReviewController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const review = await reviewsService.submitReview(req.user!.userId, req.body);
    res.status(201).json(successResponse({ review }));
  } catch (err) {
    next(err);
  }
}
