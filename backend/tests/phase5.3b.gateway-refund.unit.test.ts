import {
  GatewayTimeoutError,
  classifyRazorpayRefundError,
  fetchAllPaymentRefundsBounded,
  mapRazorpayStatusToRefundStatus,
  sanitizeRazorpayRefundPayload,
  withTimeout,
  type RazorpayRemoteRefund,
} from '../src/modules/payments/razorpay-refund.service';
import { adminGatewayRefundSchema } from '../src/validators/admin.validator';

describe('Phase 5.3b Unit — Gateway Refund Error Classification, Sanitization & Validation', () => {
  it('classifies Razorpay 4xx as DEFINITE_REJECTION and timeout/ECONNRESET/5xx/TypeError as UNCERTAIN', () => {
    const r400 = classifyRazorpayRefundError({
      statusCode: 400,
      error: { description: 'The refund amount exceeds payment amount' },
    });
    expect(r400.kind).toBe('DEFINITE_REJECTION');
    expect(r400.reason).toContain('refund amount exceeds');

    const r502 = classifyRazorpayRefundError({ statusCode: 502 });
    expect(r502.kind).toBe('UNCERTAIN');

    const rTimeout = classifyRazorpayRefundError(new GatewayTimeoutError());
    expect(rTimeout.kind).toBe('UNCERTAIN');

    const rReset = classifyRazorpayRefundError({ code: 'ECONNRESET' });
    expect(rReset.kind).toBe('UNCERTAIN');

    const rSdkTypeErr = classifyRazorpayRefundError(
      new TypeError("Cannot read properties of undefined (reading 'status')")
    );
    expect(rSdkTypeErr.kind).toBe('UNCERTAIN');
  });

  it('maps Razorpay refund statuses accurately', () => {
    expect(mapRazorpayStatusToRefundStatus('pending')).toBe('PENDING');
    expect(mapRazorpayStatusToRefundStatus('processed')).toBe('PROCESSED');
    expect(mapRazorpayStatusToRefundStatus('failed')).toBe('FAILED');
  });

  it('sanitizes Razorpay refund payloads by keeping only whitelisted fields', () => {
    const clean = sanitizeRazorpayRefundPayload({
      id: 'rfnd_clean_1',
      payment_id: 'pay_clean_1',
      amount: 50000,
      currency: 'INR',
      status: 'processed',
      receipt: 'crfd_123',
      acquirer_data: { rrn: '1234567890', secret_internal: 'SHOULD_STRIP' },
      // @ts-expect-error testing extra untrusted key stripping
      authorization: 'Basic SECRET_TOKEN',
    }) as Record<string, unknown>;

    expect(clean.id).toBe('rfnd_clean_1');
    expect(clean.amount).toBe(50000);
    expect(clean.authorization).toBeUndefined();
    expect((clean.acquirer_data as Record<string, unknown>).rrn).toBe('1234567890');
    expect(
      (clean.acquirer_data as Record<string, unknown>).secret_internal
    ).toBeUndefined();
  });

  it('enforces bounded timeout via withTimeout', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 100)).resolves.toBe('ok');

    const never = new Promise<string>(() => {
      // intentionally unresolved
    });
    await expect(withTimeout(never, 20)).rejects.toThrow(GatewayTimeoutError);
  });

  it('validates adminGatewayRefundSchema strictly', () => {
    const validId = 'clxxxxxxxxxxxxxxxxxxxxxxxxx';
    expect(
      adminGatewayRefundSchema.safeParse({
        params: { id: validId },
        body: { amount: 500, reason: 'Customer cancelled in 24h window', speed: 'optimum' },
      }).success
    ).toBe(true);

    expect(
      adminGatewayRefundSchema.safeParse({
        params: { id: validId },
        body: { amount: 500.5, reason: 'Float amount rejected' },
      }).success
    ).toBe(false);

    expect(
      adminGatewayRefundSchema.safeParse({
        params: { id: validId },
        body: { amount: 500, reason: 'Bad speed value', speed: 'instant' },
      }).success
    ).toBe(false);
  });

  describe('Bounded Razorpay Refund Pagination', () => {
    const makeRefund = (idx: number): RazorpayRemoteRefund => ({
      id: `rfnd_page_${idx}`,
      payment_id: 'pay_page_test',
      amount: 10000,
      currency: 'INR',
      status: 'processed',
    });

    it('paginates across >100 refunds with incrementing skip values and stops when page < 100', async () => {
      const calls: Array<{ count: number; skip: number }> = [];
      const fetchPage = jest.fn(async (params: { count: number; skip: number }) => {
        calls.push(params);
        if (params.skip === 0) return Array.from({ length: 100 }, (_, i) => makeRefund(i));
        if (params.skip === 100) return Array.from({ length: 100 }, (_, i) => makeRefund(100 + i));
        return Array.from({ length: 35 }, (_, i) => makeRefund(200 + i));
      });

      const res = await fetchAllPaymentRefundsBounded(fetchPage);
      expect(calls).toEqual([
        { count: 100, skip: 0 },
        { count: 100, skip: 100 },
        { count: 100, skip: 200 },
      ]);
      expect(res.items).toHaveLength(235);
      expect(res.pagesFetched).toBe(3);
      expect(res.truncated).toBe(false);
    });

    it('stops at maxPages (10) and sets truncated: true when another page may exist', async () => {
      const fetchPage = jest.fn(async ({ count, skip }: { count: number; skip: number }) =>
        Array.from({ length: count }, (_, i) => makeRefund(skip + i))
      );

      const res = await fetchAllPaymentRefundsBounded(fetchPage);
      expect(fetchPage).toHaveBeenCalledTimes(10);
      expect(res.items).toHaveLength(1000);
      expect(res.pagesFetched).toBe(10);
      expect(res.truncated).toBe(true);
    });
  });
});
