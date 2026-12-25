import { paymentWebhookSchema } from '../src/validators/payment.validator';

describe('Phase 5.3c Unit — Refund Webhook Schema & Payload Preservation', () => {
  it('preserves error_description, acquirer_data, receipt, and notes on refund.processed and refund.failed', () => {
    const processed = paymentWebhookSchema.safeParse({
      body: {
        event: 'refund.processed',
        payload: {
          refund: {
            entity: {
              id: 'rfnd_unit_1',
              payment_id: 'pay_unit_1',
              amount: 15000,
              currency: 'INR',
              status: 'processed',
              receipt: 'crfd_local_1',
              notes: { paymentRefundId: 'crfd_local_1' },
              speed_processed: 'normal',
              acquirer_data: { rrn: '9876543210' },
            },
          },
        },
      },
    });
    expect(processed.success).toBe(true);
    if (processed.success && processed.data.body.event === 'refund.processed') {
      expect(processed.data.body.payload.refund.entity.receipt).toBe('crfd_local_1');
      expect(processed.data.body.payload.refund.entity.acquirer_data).toEqual({
        rrn: '9876543210',
      });
    }

    const failed = paymentWebhookSchema.safeParse({
      body: {
        event: 'refund.failed',
        payload: {
          refund: {
            entity: {
              id: 'rfnd_unit_2',
              payment_id: 'pay_unit_1',
              amount: 15000,
              currency: 'INR',
              status: 'failed',
              error_description: 'Refund failed at issuer bank',
            },
          },
        },
      },
    });
    expect(failed.success).toBe(true);
    if (failed.success && failed.data.body.event === 'refund.failed') {
      expect(failed.data.body.payload.refund.entity.error_description).toBe(
        'Refund failed at issuer bank'
      );
    }
  });

  it('rejects malformed refund webhooks missing required fields', () => {
    const missingPaymentId = paymentWebhookSchema.safeParse({
      body: {
        event: 'refund.processed',
        payload: {
          refund: {
            entity: {
              id: 'rfnd_bad_1',
              amount: 10000,
              currency: 'INR',
              status: 'processed',
            },
          },
        },
      },
    });
    expect(missingPaymentId.success).toBe(false);
  });
});
