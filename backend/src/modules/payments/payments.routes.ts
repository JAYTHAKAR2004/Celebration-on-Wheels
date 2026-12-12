import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { validate } from '../../middleware/validate.middleware';
import {
  createPaymentOrderSchema,
  paymentWebhookSchema,
  verifyPaymentSchema,
} from '../../validators/payment.validator';
import * as paymentsController from './payments.controller';

export function createPaymentsRouter(): Router {
  const router = Router();

  // Razorpay webhook (signature-verified, no JWT)
  router.post(
    '/webhook',
    validate(paymentWebhookSchema),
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
