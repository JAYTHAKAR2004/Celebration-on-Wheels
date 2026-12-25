import { computePaymentRefundCapacity } from '../src/services/refund-ledger.service';

describe('Phase 5.3a Unit — Refund Capacity & Legacy Compatibility', () => {
  it('returns full paymentAmount when no refunds exist', () => {
    const cap = computePaymentRefundCapacity({
      paymentAmount: 1500,
      paymentRefundAmount: 0,
      refunds: [],
    });
    expect(cap).toEqual({
      paymentAmount: 1500,
      legacyUnledgredRefundAmount: 0,
      processedLedgerAmount: 0,
      effectiveProcessedRefundAmount: 0,
      inFlightReservedAmount: 0,
      totalCommittedAmount: 0,
      remainingRefundableAmount: 1500,
    });
  });

  it('preserves historical Payment.refundAmount when zero PaymentRefund rows exist', () => {
    const cap = computePaymentRefundCapacity({
      paymentAmount: 1500,
      paymentRefundAmount: 600,
      refunds: [],
    });
    expect(cap.legacyUnledgredRefundAmount).toBe(600);
    expect(cap.processedLedgerAmount).toBe(0);
    expect(cap.effectiveProcessedRefundAmount).toBe(600);
    expect(cap.remainingRefundableAmount).toBe(900);
  });

  it('does not double-count when historical Payment.refundAmount coexists with PaymentRefund PROCESSED rows', () => {
    // Example: ₹400 legacy refund + ₹300 new ledger refund => Payment.refundAmount === 700
    const cap = computePaymentRefundCapacity({
      paymentAmount: 1500,
      paymentRefundAmount: 700,
      refunds: [{ amount: 300, status: 'PROCESSED' }],
    });
    expect(cap.legacyUnledgredRefundAmount).toBe(400);
    expect(cap.processedLedgerAmount).toBe(300);
    expect(cap.effectiveProcessedRefundAmount).toBe(700);
    expect(cap.remainingRefundableAmount).toBe(800);
  });

  it('deducts INITIATED and PENDING gateway refunds from remaining capacity while ignoring FAILED', () => {
    const cap = computePaymentRefundCapacity({
      paymentAmount: 2000,
      paymentRefundAmount: 400,
      refunds: [
        { amount: 400, status: 'PROCESSED' },
        { amount: 300, status: 'INITIATED' },
        { amount: 250, status: 'PENDING' },
        { amount: 500, status: 'FAILED' },
      ],
    });
    expect(cap.legacyUnledgredRefundAmount).toBe(0);
    expect(cap.processedLedgerAmount).toBe(400);
    expect(cap.effectiveProcessedRefundAmount).toBe(400);
    expect(cap.inFlightReservedAmount).toBe(550);
    expect(cap.totalCommittedAmount).toBe(950);
    expect(cap.remainingRefundableAmount).toBe(1050);
  });

  it('clamps remainingRefundableAmount at 0 when committed exceeds paymentAmount', () => {
    const cap = computePaymentRefundCapacity({
      paymentAmount: 1000,
      paymentRefundAmount: 1000,
      refunds: [
        { amount: 1000, status: 'PROCESSED' },
        { amount: 200, status: 'PENDING' },
      ],
    });
    expect(cap.remainingRefundableAmount).toBe(0);
  });
});
