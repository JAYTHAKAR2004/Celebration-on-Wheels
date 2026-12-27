import crypto from 'crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { validate } from '../../middleware/validate.middleware';
import { ValidationError } from '../../utils/errors';
import {
  createPaymentOrderSchema,
  paymentWebhookSchema,
  verifyPaymentSchema,
} from '../../validators/payment.validator';
import * as paymentsController from './payments.controller';

function webhookIngressAndValidationDiagnostics(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const existingReqId =
    typeof req.headers['x-request-id'] === 'string' &&
    req.headers['x-request-id'].trim()
      ? req.headers['x-request-id'].trim()
      : crypto.randomUUID();
  req.headers['x-request-id'] = existingReqId;

  if (process.env.NODE_ENV !== 'test') {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const signature = req.headers['x-razorpay-signature'];
    const eventId = req.headers['x-razorpay-event-id'];
    const eventType =
      req.body && typeof req.body.event === 'string'
        ? (req.body.event as string)
        : null;

    console.info(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        component: 'razorpay_webhook',
        stage: 'ingress',
        requestId: existingReqId,
        eventType,
        hasRawBody: Buffer.isBuffer(rawBody) && rawBody.length > 0,
        rawBodyBytes: Buffer.isBuffer(rawBody) ? rawBody.length : 0,
        signaturePresent:
          typeof signature === 'string' && signature.trim().length > 0,
        eventIdPresent:
          typeof eventId === 'string' && eventId.trim().length > 0,
      })
    );
  }

  const validator = validate(paymentWebhookSchema);
  void validator(req, _res, (err?: unknown) => {
    if (err && process.env.NODE_ENV !== 'test') {
      const invalidFieldPaths =
        err instanceof ValidationError && err.details
          ? Object.keys(err.details)
          : [];
      console.info(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          component: 'razorpay_webhook',
          stage: 'validation_rejected',
          requestId: existingReqId,
          statusCode: err instanceof ValidationError ? err.statusCode : 400,
          invalidFieldPaths,
        })
      );
    }
    next(err);
  });
}

export function createPaymentsRouter(): Router {
  const router = Router();

  // Razorpay webhook (signature-verified, no JWT)
  router.post(
    '/webhook',
    webhookIngressAndValidationDiagnostics,
    paymentsController.webhookController
  );

  router.use(authenticate);

  router.get('/my', paymentsController.listMyPaymentsController);
  router.post(
    '/orders',
    validate(createPaymentOrderSchema),
    paymentsController.createPaymentOrderController
  );
  router.post(
    '/verify',
    validate(verifyPaymentSchema),
    paymentsController.verifyPaymentController
  );

  return router;
}
