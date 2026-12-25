import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { paymentWebhookSchema } from '../src/validators/payment.validator';
import { webhookController } from '../src/modules/payments/payments.controller';
import {
  handleRazorpayWebhook,
  isRazorpayConfigured,
} from '../src/modules/payments/payments.service';
import { resetEnvConfigCache } from '../src/config/env';
import { PaymentError } from '../src/utils/errors';

describe('Phase 5.2 Unit — Webhook Validation, Raw Body, Signature & Test-Mode Safety', () => {
  describe('Polymorphic paymentWebhookSchema (P5-D1)', () => {
    it('accepts payment.captured and payment.failed with payload.payment.entity', () => {
      const captured = paymentWebhookSchema.safeParse({
        body: {
          event: 'payment.captured',
          payload: {
            payment: {
              entity: {
                id: 'pay_test_1',
                order_id: 'order_test_1',
                amount: 149900,
                currency: 'INR',
                status: 'captured',
              },
            },
          },
        },
      });
      expect(captured.success).toBe(true);

      const failed = paymentWebhookSchema.safeParse({
        body: {
          event: 'payment.failed',
          payload: {
            payment: {
              entity: {
                id: 'pay_test_2',
                order_id: 'order_test_2',
                amount: 149900,
                currency: 'INR',
                status: 'failed',
              },
            },
          },
        },
      });
      expect(failed.success).toBe(true);
    });

    it('accepts refund.created, refund.processed, and refund.failed without requiring payload.payment.entity', () => {
      for (const event of ['refund.created', 'refund.processed', 'refund.failed'] as const) {
        const res = paymentWebhookSchema.safeParse({
          body: {
            event,
            payload: {
              refund: {
                entity: {
                  id: 'rfnd_test_1',
                  payment_id: 'pay_test_1',
                  amount: 50000,
                  currency: 'INR',
                  status: event === 'refund.failed' ? 'failed' : 'processed',
                },
              },
            },
          },
        });
        expect(res.success).toBe(true);
      }
    });

    it('rejects unsupported event types and malformed payloads', () => {
      const unsupported = paymentWebhookSchema.safeParse({
        body: {
          event: 'order.paid',
          payload: {},
        },
      });
      expect(unsupported.success).toBe(false);

      const malformedPayment = paymentWebhookSchema.safeParse({
        body: {
          event: 'payment.captured',
          payload: {},
        },
      });
      expect(malformedPayment.success).toBe(false);

      const malformedRefund = paymentWebhookSchema.safeParse({
        body: {
          event: 'refund.processed',
          payload: {},
        },
      });
      expect(malformedRefund.success).toBe(false);
    });
  });

  describe('Strict Raw-Body & Signature Verification (P5-D6)', () => {
    it('rejects missing req.rawBody in webhookController without falling back to JSON.stringify', async () => {
      const req = {
        body: { event: 'payment.captured', payload: {} },
        headers: { 'x-razorpay-signature': 'deadbeef' },
      } as unknown as Request;
      const res = {} as Response;
      const next = jest.fn() as NextFunction;

      await webhookController(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      const err = (next as jest.Mock).mock.calls[0][0];
      expect(err).toBeInstanceOf(PaymentError);
      expect(err.message).toMatch(/raw request body/i);
    });

    it('rejects missing or invalid webhook signature in handleRazorpayWebhook', async () => {
      const body = {
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_sig_1',
              order_id: 'order_sig_1',
              amount: 50000,
              currency: 'INR',
              status: 'captured',
            },
          },
        },
      };
      const rawBody = Buffer.from(JSON.stringify(body), 'utf8');

      await expect(
        handleRazorpayWebhook({
          rawBody,
          signature: undefined,
          eventId: 'evt_missing_sig',
          payload: body,
        })
      ).rejects.toThrow(PaymentError);

      const badSig = crypto
        .createHmac('sha256', 'wrong_secret')
        .update(rawBody)
        .digest('hex');

      await expect(
        handleRazorpayWebhook({
          rawBody,
          signature: badSig,
          eventId: 'evt_bad_sig',
          payload: body,
        })
      ).rejects.toThrow(PaymentError);
    });
  });

  describe('Test-Mode Safety Guard (P5-D8)', () => {
    const originalKeyId = process.env.RAZORPAY_KEY_ID;
    const originalKeySecret = process.env.RAZORPAY_KEY_SECRET;

    afterEach(() => {
      if (originalKeyId === undefined) delete process.env.RAZORPAY_KEY_ID;
      else process.env.RAZORPAY_KEY_ID = originalKeyId;
      if (originalKeySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
      else process.env.RAZORPAY_KEY_SECRET = originalKeySecret;
      resetEnvConfigCache();
    });

    it('rejects rzp_live_ credentials when NODE_ENV=test without exposing the key', () => {
      process.env.RAZORPAY_KEY_ID = 'rzp_live_DO_NOT_EXPOSURE_KEY';
      process.env.RAZORPAY_KEY_SECRET = 'secret_dummy';
      resetEnvConfigCache();

      let caught: Error | null = null;
      try {
        isRazorpayConfigured();
      } catch (err) {
        caught = err as Error;
      }

      expect(caught).toBeInstanceOf(PaymentError);
      expect(caught!.message).not.toContain('rzp_live_DO_NOT_EXPOSURE_KEY');
      expect(caught!.message).toMatch(/NODE_ENV=test/i);
    });

    it('allows rzp_test_ credentials in test mode', () => {
      process.env.RAZORPAY_KEY_ID = 'rzp_test_1234567890';
      process.env.RAZORPAY_KEY_SECRET = 'secret_dummy';
      resetEnvConfigCache();

      expect(isRazorpayConfigured()).toBe(true);
    });
  });
});
