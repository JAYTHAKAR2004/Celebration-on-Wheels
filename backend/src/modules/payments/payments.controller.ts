import type { NextFunction, Request, Response } from 'express';
import { PaymentError } from '../../utils/errors';
import { successResponse } from '../../utils/response';
import * as paymentsService from './payments.service';

export async function createPaymentOrderController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await paymentsService.createPaymentOrder(
      req.user!.userId,
      req.body
    );
    res.status(201).json(successResponse(result));
  } catch (err) {
    next(err);
  }
}

export async function verifyPaymentController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await paymentsService.verifyCustomerPayment(
      req.user!.userId,
      req.body
    );
    res.status(200).json(successResponse(result));
  } catch (err) {
    next(err);
  }
}

export async function webhookController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      throw new PaymentError(
        'Missing raw request body for webhook signature verification'
      );
    }
    const signature = req.headers['x-razorpay-signature'] as string | undefined;
    const eventId = req.headers['x-razorpay-event-id'] as string | undefined;

    const result = await paymentsService.handleRazorpayWebhook({
      rawBody,
      signature,
      eventId,
      payload: req.body,
    });
    res.status(200).json(successResponse(result));
  } catch (err) {
    next(err);
  }
}

export async function listMyPaymentsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const payments = await paymentsService.getCustomerPayments(req.user!.userId);
    res.status(200).json(successResponse({ payments }));
  } catch (err) {
    next(err);
  }
}
