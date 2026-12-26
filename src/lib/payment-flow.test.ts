import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMyBookingPaymentPanelUiState } from '../components/AuthAndAccountModal';
import { BookingPaymentPanel } from '../components/booking/BookingPaymentPanel';
import type { ApiBooking } from '../types/api';
import { ApiClientError } from './api';
import {
  createPaymentFlowCoordinator,
  isBookingEligibleForAdvancePayment,
  type PaymentFlowSnapshot,
} from './payment-flow';
import {
  loadRazorpayCheckoutScript,
  resetRazorpayLoaderState,
  type RazorpayCheckoutInstance,
  type RazorpayCheckoutOptions,
  type RazorpayConstructor,
  type RazorpayPaymentFailedEvent,
  type RazorpayScriptDomAdapter,
} from './razorpay-checkout';

const UNPAID_BOOKING: ApiBooking = {
  id: 'cbook63b00000000000000001',
  bookingNumber: 'COW-63B001',
  occasion: 'BIRTHDAY',
  carType: 'SEDAN',
  bookingDate: '2026-12-30T00:00:00.000Z',
  bookingTime: '15:00',
  fullAddress: '12 Prahlad Nagar Road, Ahmedabad',
  distanceKm: 5,
  subtotal: 2499,
  travelCharge: 0,
  surchargeTotal: 0,
  totalAmount: 2499,
  advanceAmount: 750,
  balanceAmount: 1749,
  bookingStatus: 'PENDING',
  paymentStatus: 'UNPAID',
  createdAt: '2026-12-26T06:00:00.000Z',
};

const PAID_BOOKING: ApiBooking = {
  ...UNPAID_BOOKING,
  paymentStatus: 'ADVANCE_PAID',
};

const CANCELLED_BOOKING: ApiBooking = {
  ...UNPAID_BOOKING,
  bookingStatus: 'CANCELLED',
};

function createMockOrderResponse(
  orderId = 'order_rzp_63b_1',
  paymentId = 'cpay63b00000000000000001'
) {
  return {
    payment: {
      id: paymentId,
      bookingId: UNPAID_BOOKING.id,
      amount: UNPAID_BOOKING.advanceAmount,
      status: 'ADVANCE_PENDING' as const,
      gatewayOrderId: orderId,
      paymentMethod: 'UPI',
      createdAt: '2026-12-26T06:01:00.000Z',
    },
    gatewayConfigured: true,
    razorpayKeyId: 'rzp_test_public_only',
    gatewayOrderId: orderId,
    upiDetails: {
      upiId: 'tirthjani622@okaxis',
      payeeName: 'પ્રસંગ',
      amount: UNPAID_BOOKING.advanceAmount,
      upiDeepLink: 'upi://pay?pa=tirthjani622@okaxis',
    },
  };
}

function createMockRazorpayHarness() {
  let lastOptions: RazorpayCheckoutOptions | null = null;
  let failedHandler: ((e: RazorpayPaymentFailedEvent) => void) | null = null;
  const openSpy = vi.fn();
  const closeSpy = vi.fn();

  const MockCtor = vi.fn(function (
    this: RazorpayCheckoutInstance,
    opts: RazorpayCheckoutOptions
  ) {
    lastOptions = opts;
    this.open = openSpy;
    this.close = closeSpy;
    this.on = (_event, handler) => {
      failedHandler = handler;
    };
  }) as unknown as RazorpayConstructor;

  return {
    MockCtor,
    openSpy,
    closeSpy,
    getLastOptions: () => lastOptions,
    triggerFailed: (evt: RazorpayPaymentFailedEvent) => failedHandler?.(evt),
  };
}

describe('Phase 6.3B & 6.3B.1 — Razorpay Checkout Loader, Payment Coordinator & UI Panel', () => {
  afterEach(() => {
    resetRazorpayLoaderState();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('Dynamic Razorpay Script Loader', () => {
    it('loads checkout.js once and deduplicates concurrent load requests', async () => {
      let globalCtor: RazorpayConstructor | undefined;
      let onLoadCb: (() => void) | null = null;
      const appendSpy = vi.fn((_src, onLoad) => {
        onLoadCb = onLoad;
        return {} as HTMLScriptElement;
      });

      const adapter: RazorpayScriptDomAdapter = {
        getGlobalRazorpay: () => globalCtor,
        findExistingScript: () => null,
        appendScript: appendSpy,
        removeScript: vi.fn(),
      };

      const p1 = loadRazorpayCheckoutScript(adapter);
      const p2 = loadRazorpayCheckoutScript(adapter);
      expect(appendSpy).toHaveBeenCalledTimes(1);

      const { MockCtor } = createMockRazorpayHarness();
      globalCtor = MockCtor;
      onLoadCb!();

      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1).toBe(MockCtor);
      expect(r2).toBe(MockCtor);

      // Subsequent call returns existing window.Razorpay immediately without appending again
      const r3 = await loadRazorpayCheckoutScript(adapter);
      expect(r3).toBe(MockCtor);
      expect(appendSpy).toHaveBeenCalledTimes(1);
    });

    it('clears failed script tag on load error and succeeds on retry', async () => {
      let globalCtor: RazorpayConstructor | undefined;
      const removeSpy = vi.fn();
      let attempt = 0;

      const adapter: RazorpayScriptDomAdapter = {
        getGlobalRazorpay: () => globalCtor,
        findExistingScript: () => null,
        appendScript: (_src, onLoad, onError) => {
          attempt += 1;
          const fakeEl = { id: `script-${attempt}` } as unknown as HTMLScriptElement;
          if (attempt === 1) {
            queueMicrotask(onError);
          } else {
            const { MockCtor } = createMockRazorpayHarness();
            globalCtor = MockCtor;
            queueMicrotask(onLoad);
          }
          return fakeEl;
        },
        removeScript: removeSpy,
      };

      await expect(loadRazorpayCheckoutScript(adapter)).rejects.toThrow(
        /Unable to load Razorpay Checkout/i
      );
      expect(removeSpy).toHaveBeenCalledTimes(1);

      const loaded = await loadRazorpayCheckoutScript(adapter);
      expect(typeof loaded).toBe('function');
      expect(attempt).toBe(2);
    });

    // Regression Test #10 (R63B-M3)
    it('rejects on bounded timeout, ignores late load event from timed-out attempt, and permits a clean retry', async () => {
      vi.useFakeTimers();
      let globalCtor: RazorpayConstructor | undefined;
      const removeSpy = vi.fn();
      const loadCallbacks: Array<() => void> = [];

      const adapter: RazorpayScriptDomAdapter = {
        getGlobalRazorpay: () => globalCtor,
        findExistingScript: () => null,
        appendScript: (_src, onLoad) => {
          loadCallbacks.push(onLoad);
          return { id: `script-${loadCallbacks.length}` } as unknown as HTMLScriptElement;
        },
        removeScript: removeSpy,
      };

      const firstPromise = loadRazorpayCheckoutScript(adapter, { timeoutMs: 500 });
      const firstRejection = expect(firstPromise).rejects.toThrow(
        /Timed out loading Razorpay Checkout/i
      );

      await vi.advanceTimersByTimeAsync(500);
      await firstRejection;
      expect(removeSpy).toHaveBeenCalledTimes(1);

      // Start retry attempt
      const retryPromise = loadRazorpayCheckoutScript(adapter, { timeoutMs: 500 });
      expect(loadCallbacks).toHaveLength(2);

      // Late load event from timed-out attempt 1 must NOT corrupt or remove attempt 2
      loadCallbacks[0]();
      expect(removeSpy).toHaveBeenCalledTimes(1);

      // Now attempt 2 finishes cleanly
      const { MockCtor } = createMockRazorpayHarness();
      globalCtor = MockCtor;
      loadCallbacks[1]();

      const resolved = await retryPromise;
      expect(resolved).toBe(MockCtor);
    });

    // Regression Test #11 (R63B-M3)
    it('replaces an already-present orphaned script tag whose load event already fired without hanging', async () => {
      let globalCtor: RazorpayConstructor | undefined;
      const orphanedScript = { id: 'orphaned-script' } as unknown as HTMLScriptElement;
      const removeSpy = vi.fn();
      const appendSpy = vi.fn((_src, onLoad) => {
        const { MockCtor } = createMockRazorpayHarness();
        globalCtor = MockCtor;
        queueMicrotask(onLoad);
        return { id: 'fresh-script' } as unknown as HTMLScriptElement;
      });

      const adapter: RazorpayScriptDomAdapter = {
        getGlobalRazorpay: () => globalCtor,
        findExistingScript: () => orphanedScript,
        appendScript: appendSpy,
        removeScript: removeSpy,
      };

      const ctor = await loadRazorpayCheckoutScript(adapter);
      expect(typeof ctor).toBe('function');
      expect(removeSpy).toHaveBeenCalledWith(orphanedScript);
      expect(appendSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('Payment Flow Coordinator State Machine', () => {
    it('creates an order, opens Checkout, verifies via backend before paid_verified, and refreshes booking', async () => {
      const states: string[] = [];
      const harness = createMockRazorpayHarness();
      const createOrder = vi.fn().mockResolvedValue(createMockOrderResponse());
      const verifyPayment = vi.fn().mockResolvedValue({
        payment: { ...createMockOrderResponse().payment, status: 'ADVANCE_PAID' },
        verified: true,
        verificationMode: 'GATEWAY' as const,
      });
      const fetchBooking = vi.fn().mockResolvedValue({ booking: PAID_BOOKING });
      const onBookingUpdated = vi.fn();

      const coordinator = createPaymentFlowCoordinator({
        initialBooking: UNPAID_BOOKING,
        customer: { fullName: 'Aarav Patel', email: 'aarav@test.in', phone: '9876543210' },
        createOrder,
        verifyPayment,
        fetchBooking,
        loadRazorpay: async () => harness.MockCtor,
        onStateChange: (s) => states.push(s.state),
        onBookingUpdated,
      });

      await coordinator.startOrResumePayment();

      expect(createOrder).toHaveBeenCalledWith({
        bookingId: UNPAID_BOOKING.id,
        amount: 750,
        paymentMethod: 'UPI',
      });
      expect(harness.openSpy).toHaveBeenCalledTimes(1);
      expect(harness.getLastOptions()?.key).toBe('rzp_test_public_only');
      expect(harness.getLastOptions()?.amount).toBe(75000);
      expect(harness.getLastOptions()?.currency).toBe('INR');
      expect(harness.getLastOptions()?.order_id).toBe('order_rzp_63b_1');
      expect(coordinator.getSnapshot().state).toBe('checkout_open');

      // Duplicate click while checkout is open must be ignored
      await coordinator.startOrResumePayment();
      expect(createOrder).toHaveBeenCalledTimes(1);

      // Invoke Razorpay success callback -> must transition through 'verifying' (never false success before backend!)
      harness.getLastOptions()!.handler({
        razorpay_order_id: 'order_rzp_63b_1',
        razorpay_payment_id: 'pay_rzp_63b_1',
        razorpay_signature: 'sig_valid_hex',
      });

      // Duplicate success callback must be ignored
      harness.getLastOptions()!.handler({
        razorpay_order_id: 'order_rzp_63b_1',
        razorpay_payment_id: 'pay_rzp_63b_1',
        razorpay_signature: 'sig_valid_hex',
      });

      await vi.waitFor(() => {
        expect(coordinator.getSnapshot().state).toBe('paid_verified');
      });

      expect(states).toContain('verifying');
      expect(verifyPayment).toHaveBeenCalledTimes(1);
      expect(verifyPayment).toHaveBeenCalledWith({
        bookingId: UNPAID_BOOKING.id,
        paymentId: 'cpay63b00000000000000001',
        razorpayOrderId: 'order_rzp_63b_1',
        razorpayPaymentId: 'pay_rzp_63b_1',
        razorpaySignature: 'sig_valid_hex',
      });
      expect(fetchBooking).toHaveBeenCalledWith(UNPAID_BOOKING.id);
      expect(onBookingUpdated).toHaveBeenCalledWith(PAID_BOOKING);
    });

    // Regression Test #1 (R63B-H1): dismissal reuses cached order, whereas payment.failed invalidates cache and requests fresh backend order
    it('reuses cached order on checkout dismissal, but invalidates cached order on payment.failed so retry requests a fresh backend order', async () => {
      const harness = createMockRazorpayHarness();
      const createOrder = vi
        .fn()
        .mockResolvedValueOnce(
          createMockOrderResponse('order_rzp_attempt_1', 'cpay_attempt_1')
        )
        .mockResolvedValueOnce(
          createMockOrderResponse('order_rzp_attempt_2', 'cpay_attempt_2')
        );

      const coordinator = createPaymentFlowCoordinator({
        initialBooking: UNPAID_BOOKING,
        createOrder,
        loadRazorpay: async () => harness.MockCtor,
      });

      await coordinator.startOrResumePayment();
      expect(createOrder).toHaveBeenCalledTimes(1);

      // Customer dismisses Checkout without paying -> cached order preserved
      harness.getLastOptions()!.modal?.ondismiss?.();
      expect(coordinator.getSnapshot().state).toBe('checkout_dismissed');
      expect(coordinator.getSnapshot().activeOrder?.gatewayOrderId).toBe(
        'order_rzp_attempt_1'
      );

      // Resume payment after dismissal -> reopens Checkout with cached order, zero duplicate createOrder calls
      await coordinator.startOrResumePayment();
      expect(createOrder).toHaveBeenCalledTimes(1);
      expect(harness.openSpy).toHaveBeenCalledTimes(2);
      expect(harness.getLastOptions()?.order_id).toBe('order_rzp_attempt_1');

      // Payment fails inside Razorpay Checkout -> cachedOrder MUST be invalidated
      harness.triggerFailed({
        error: { description: 'Insufficient funds in UPI account' },
      });
      expect(coordinator.getSnapshot().state).toBe('payment_failed');
      expect(coordinator.getSnapshot().error).toContain('Insufficient funds');
      expect(coordinator.getSnapshot().activeOrder).toBeNull();

      // Retry after payment.failed -> MUST call backend createOrder for fresh/Phase-6.3A-decided order
      await coordinator.startOrResumePayment();
      expect(createOrder).toHaveBeenCalledTimes(2);
      expect(harness.getLastOptions()?.order_id).toBe('order_rzp_attempt_2');
      expect(coordinator.getSnapshot().state).toBe('checkout_open');
    });

    // Regression Tests #2 & #3 (R63B-H1): definitive 4xx invalidates cached order & is not treated as transient retry
    it('invalidates cached order on definitive 4xx verification failure and does not treat it as a transient retry', async () => {
      const harness = createMockRazorpayHarness();
      const createOrder = vi
        .fn()
        .mockResolvedValueOnce(
          createMockOrderResponse('order_rzp_bad_sig_1', 'cpay_bad_1')
        )
        .mockResolvedValueOnce(
          createMockOrderResponse('order_rzp_fresh_2', 'cpay_fresh_2')
        );
      const verifyPayment = vi
        .fn()
        .mockRejectedValueOnce(
          new ApiClientError(
            'Payment signature verification failed',
            400,
            'PAYMENT_ERROR'
          )
        );

      const coordinator = createPaymentFlowCoordinator({
        initialBooking: UNPAID_BOOKING,
        createOrder,
        verifyPayment,
        loadRazorpay: async () => harness.MockCtor,
      });

      await coordinator.startOrResumePayment();
      harness.getLastOptions()!.handler({
        razorpay_order_id: 'order_rzp_bad_sig_1',
        razorpay_payment_id: 'pay_bad_sig',
        razorpay_signature: 'invalid_sig',
      });

      await vi.waitFor(() => {
        expect(coordinator.getSnapshot().state).toBe('verification_failed');
      });

      expect(coordinator.getSnapshot().hasPendingVerification).toBe(false);
      expect(coordinator.getSnapshot().activeOrder).toBeNull();
      expect(coordinator.getSnapshot().error).toMatch(/signature/i);

      // Next attempt must call createOrder for a fresh order (never replay old failed order)
      await coordinator.startOrResumePayment();
      expect(createOrder).toHaveBeenCalledTimes(2);
      expect(harness.getLastOptions()?.order_id).toBe('order_rzp_fresh_2');
    });

    // Regression Test #4: verified: false never produces paid_verified
    it('never enters paid_verified when backend returns verified: false', async () => {
      const harness = createMockRazorpayHarness();
      const createOrder = vi.fn().mockResolvedValue(createMockOrderResponse());
      const verifyPayment = vi.fn().mockResolvedValue({
        payment: { ...createMockOrderResponse().payment, status: 'ADVANCE_PENDING' },
        verified: false,
        verificationMode: 'PENDING_STAFF_VERIFICATION' as const,
      });

      const coordinator = createPaymentFlowCoordinator({
        initialBooking: UNPAID_BOOKING,
        createOrder,
        verifyPayment,
        loadRazorpay: async () => harness.MockCtor,
      });

      await coordinator.startOrResumePayment();
      harness.getLastOptions()!.handler({
        razorpay_order_id: 'order_rzp_63b_1',
        razorpay_payment_id: 'pay_pending_1',
        razorpay_signature: 'sig_pending_1',
      });

      await vi.waitFor(() => {
        expect(coordinator.getSnapshot().state).toBe('verification_pending');
      });
      expect(coordinator.getSnapshot().state).not.toBe('paid_verified');
    });

    it('preserves exact verification payload and cachedOrder on timeout/5xx and retries without creating another order', async () => {
      const harness = createMockRazorpayHarness();
      const createOrder = vi.fn().mockResolvedValue(createMockOrderResponse());
      const verifyPayment = vi
        .fn()
        .mockRejectedValueOnce(
          new ApiClientError('Request timed out.', 408, 'REQUEST_TIMEOUT')
        )
        .mockResolvedValueOnce({
          payment: { ...createMockOrderResponse().payment, status: 'ADVANCE_PAID' },
          verified: true,
          verificationMode: 'GATEWAY' as const,
        });
      const fetchBooking = vi.fn().mockResolvedValue({ booking: PAID_BOOKING });

      const coordinator = createPaymentFlowCoordinator({
        initialBooking: UNPAID_BOOKING,
        createOrder,
        verifyPayment,
        fetchBooking,
        loadRazorpay: async () => harness.MockCtor,
      });

      await coordinator.startOrResumePayment();
      harness.getLastOptions()!.handler({
        razorpay_order_id: 'order_rzp_63b_1',
        razorpay_payment_id: 'pay_timeout_1',
        razorpay_signature: 'sig_timeout_1',
      });

      await vi.waitFor(() => {
        expect(coordinator.getSnapshot().state).toBe('verification_pending');
      });

      expect(coordinator.getSnapshot().hasPendingVerification).toBe(true);
      expect(coordinator.getSnapshot().activeOrder?.gatewayOrderId).toBe(
        'order_rzp_63b_1'
      );

      // Retry verification reuses exact same payload and never calls createOrder again
      await coordinator.retryVerification();
      expect(coordinator.getSnapshot().state).toBe('paid_verified');
      expect(createOrder).toHaveBeenCalledTimes(1);
      expect(verifyPayment).toHaveBeenCalledTimes(2);
      expect(verifyPayment.mock.calls[0][0]).toEqual(verifyPayment.mock.calls[1][0]);
    });

    // Regression Test #5: Webhook-before-verification is recognized safely
    it('recognizes webhook-captured payment safely when webhook completes before verification retry', async () => {
      const harness = createMockRazorpayHarness();
      const createOrder = vi.fn().mockResolvedValue(createMockOrderResponse());
      const verifyPayment = vi
        .fn()
        .mockRejectedValueOnce(
          new ApiClientError('Network error', 0, 'NETWORK_ERROR')
        );
      const fetchBooking = vi.fn().mockResolvedValue({ booking: PAID_BOOKING });
      const onBookingUpdated = vi.fn();

      const coordinator = createPaymentFlowCoordinator({
        initialBooking: UNPAID_BOOKING,
        createOrder,
        verifyPayment,
        fetchBooking,
        loadRazorpay: async () => harness.MockCtor,
        onBookingUpdated,
      });

      await coordinator.startOrResumePayment();
      harness.getLastOptions()!.handler({
        razorpay_order_id: 'order_rzp_63b_1',
        razorpay_payment_id: 'pay_webhook_first',
        razorpay_signature: 'sig_webhook_first',
      });

      await vi.waitFor(() => {
        expect(coordinator.getSnapshot().state).toBe('verification_pending');
      });

      // Webhook already finalized payment on backend -> Check Payment Status reconciles cleanly
      await coordinator.checkPaymentStatus();
      expect(coordinator.getSnapshot().state).toBe('paid_verified');
      expect(coordinator.getSnapshot().hasPendingVerification).toBe(false);
      expect(coordinator.getSnapshot().activeOrder).toBeNull();
      expect(onBookingUpdated).toHaveBeenCalledWith(PAID_BOOKING);
    });

    // Regression Test #6 (R63B-M1): Stale status response cannot downgrade paid_verified
    it('discards stale checkPaymentStatus response that resolves after payment verification succeeded', async () => {
      const harness = createMockRazorpayHarness();
      const createOrder = vi.fn().mockResolvedValue(createMockOrderResponse());
      const verifyPayment = vi.fn().mockResolvedValue({
        payment: { ...createMockOrderResponse().payment, status: 'ADVANCE_PAID' },
        verified: true,
        verificationMode: 'GATEWAY' as const,
      });

      let resolveStaleStatus!: (val: { booking: ApiBooking }) => void;
      const staleStatusPromise = new Promise<{ booking: ApiBooking }>((res) => {
        resolveStaleStatus = res;
      });
      const fetchBooking = vi
        .fn()
        .mockReturnValueOnce(staleStatusPromise)
        .mockResolvedValueOnce({ booking: PAID_BOOKING });
      const onBookingUpdated = vi.fn();

      const coordinator = createPaymentFlowCoordinator({
        initialBooking: UNPAID_BOOKING,
        createOrder,
        verifyPayment,
        fetchBooking,
        loadRazorpay: async () => harness.MockCtor,
        onBookingUpdated,
      });

      await coordinator.startOrResumePayment();

      // Start status check while checkout is open (will return stale ADVANCE_PENDING later)
      const statusCheckRun = coordinator.checkPaymentStatus();

      // Meanwhile Razorpay callback succeeds and verification completes
      harness.getLastOptions()!.handler({
        razorpay_order_id: 'order_rzp_63b_1',
        razorpay_payment_id: 'pay_race_1',
        razorpay_signature: 'sig_race_1',
      });

      await vi.waitFor(() => {
        expect(coordinator.getSnapshot().state).toBe('paid_verified');
      });

      // Now the stale checkPaymentStatus resolves with ADVANCE_PENDING
      resolveStaleStatus({
        booking: { ...UNPAID_BOOKING, paymentStatus: 'ADVANCE_PENDING' },
      });
      await statusCheckRun;

      // Must remain paid_verified with ADVANCE_PAID booking
      expect(coordinator.getSnapshot().state).toBe('paid_verified');
      expect(coordinator.getSnapshot().booking.paymentStatus).toBe('ADVANCE_PAID');
      expect(onBookingUpdated).toHaveBeenLastCalledWith(PAID_BOOKING);
    });

    // Regression Test #7 (R63B-M1): syncBooking cannot overwrite paid state with stale unpaid data
    it('prevents syncBooking from downgrading a paid booking with stale UNPAID or ADVANCE_PENDING data', () => {
      const onStateChange = vi.fn();
      const coordinator = createPaymentFlowCoordinator({
        initialBooking: PAID_BOOKING,
        onStateChange,
      });

      expect(coordinator.getSnapshot().state).toBe('paid_verified');

      coordinator.syncBooking(UNPAID_BOOKING);
      coordinator.syncBooking({
        ...UNPAID_BOOKING,
        paymentStatus: 'ADVANCE_PENDING',
      });

      expect(coordinator.getSnapshot().state).toBe('paid_verified');
      expect(coordinator.getSnapshot().booking.paymentStatus).toBe('ADVANCE_PAID');

      // Forward transition to PAID is still permitted
      coordinator.syncBooking({ ...PAID_BOOKING, paymentStatus: 'PAID' });
      expect(coordinator.getSnapshot().booking.paymentStatus).toBe('PAID');
    });

    // Regression Test #8 (R63B-H2): dispose during active checkout suppresses callbacks and closes modal
    it('disposes cleanly during active checkout, closes modal, and suppresses subsequent callbacks', async () => {
      const harness = createMockRazorpayHarness();
      const createOrder = vi.fn().mockResolvedValue(createMockOrderResponse());
      const verifyPayment = vi.fn();
      const onStateChange = vi.fn();

      const coordinator = createPaymentFlowCoordinator({
        initialBooking: UNPAID_BOOKING,
        createOrder,
        verifyPayment,
        loadRazorpay: async () => harness.MockCtor,
        onStateChange,
      });

      await coordinator.startOrResumePayment();
      expect(coordinator.getSnapshot().state).toBe('checkout_open');

      const callsBeforeDispose = onStateChange.mock.calls.length;
      coordinator.dispose();
      // Idempotent second dispose
      coordinator.dispose();

      expect(coordinator.isDisposed()).toBe(true);
      expect(harness.closeSpy).toHaveBeenCalledTimes(1);

      // Late Razorpay callbacks after disposal must be completely ignored
      harness.getLastOptions()!.modal?.ondismiss?.();
      harness.triggerFailed({ error: { description: 'Late failure' } });
      harness.getLastOptions()!.handler({
        razorpay_order_id: 'order_rzp_63b_1',
        razorpay_payment_id: 'pay_after_dispose',
        razorpay_signature: 'sig_after_dispose',
      });

      expect(verifyPayment).not.toHaveBeenCalled();
      expect(onStateChange.mock.calls.length).toBe(callsBeforeDispose);
    });

    // Regression Test #9 (R63B-H2): dispose during verification suppresses stale UI updates
    it('suppresses late UI emissions and onBookingUpdated when disposed during in-flight verification', async () => {
      const harness = createMockRazorpayHarness();
      const createOrder = vi.fn().mockResolvedValue(createMockOrderResponse());

      let resolveVerify!: (val: {
        payment: ReturnType<typeof createMockOrderResponse>['payment'];
        verified: boolean;
        verificationMode: 'GATEWAY';
      }) => void;
      const verifyPayment = vi.fn().mockReturnValue(
        new Promise((res) => {
          resolveVerify = res;
        })
      );
      const onStateChange = vi.fn();
      const onBookingUpdated = vi.fn();

      const coordinator = createPaymentFlowCoordinator({
        initialBooking: UNPAID_BOOKING,
        createOrder,
        verifyPayment,
        loadRazorpay: async () => harness.MockCtor,
        onStateChange,
        onBookingUpdated,
      });

      await coordinator.startOrResumePayment();
      harness.getLastOptions()!.handler({
        razorpay_order_id: 'order_rzp_63b_1',
        razorpay_payment_id: 'pay_inflight',
        razorpay_signature: 'sig_inflight',
      });

      expect(coordinator.getSnapshot().state).toBe('verifying');
      const emissionsBeforeDispose = onStateChange.mock.calls.length;

      coordinator.dispose();

      // Backend verification completes after unmount — must NOT emit UI updates or call onBookingUpdated
      resolveVerify({
        payment: { ...createMockOrderResponse().payment, status: 'ADVANCE_PAID' as never },
        verified: true,
        verificationMode: 'GATEWAY',
      });
      await Promise.resolve();
      await Promise.resolve();

      expect(onStateChange.mock.calls.length).toBe(emissionsBeforeDispose);
      expect(onBookingUpdated).not.toHaveBeenCalled();
    });

    // Regression Test #12 (R63B-L1): Customer prefill updates after authentication hydration
    it('applies updated customer prefill after syncCustomer is called post-mount', async () => {
      const harness = createMockRazorpayHarness();
      const createOrder = vi.fn().mockResolvedValue(createMockOrderResponse());

      const coordinator = createPaymentFlowCoordinator({
        initialBooking: UNPAID_BOOKING,
        customer: undefined,
        createOrder,
        loadRazorpay: async () => harness.MockCtor,
      });

      // Auth hydrates after component mount
      coordinator.syncCustomer({
        fullName: 'Meera Shah',
        email: 'meera@example.in',
        phone: '9825012345',
      });

      await coordinator.startOrResumePayment();

      expect(harness.getLastOptions()?.prefill).toEqual({
        name: 'Meera Shah',
        email: 'meera@example.in',
        contact: '9825012345',
      });
    });

    it('recovers asynchronously via Check Payment Status (GET /bookings/:id) after webhook capture or page refresh', async () => {
      const fetchBooking = vi.fn().mockResolvedValue({ booking: PAID_BOOKING });
      const onBookingUpdated = vi.fn();

      const coordinator = createPaymentFlowCoordinator({
        initialBooking: { ...UNPAID_BOOKING, paymentStatus: 'ADVANCE_PENDING' },
        fetchBooking,
        onBookingUpdated,
      });

      expect(coordinator.getSnapshot().state).toBe('idle');
      await coordinator.checkPaymentStatus();

      expect(fetchBooking).toHaveBeenCalledWith(UNPAID_BOOKING.id);
      expect(coordinator.getSnapshot().state).toBe('paid_verified');
      expect(onBookingUpdated).toHaveBeenCalledWith(PAID_BOOKING);
    });

    it('blocks cancelled bookings and handles gateway_unavailable cleanly', async () => {
      expect(isBookingEligibleForAdvancePayment(CANCELLED_BOOKING)).toBe(false);

      const createOrder = vi.fn();
      const cancelledCoord = createPaymentFlowCoordinator({
        initialBooking: CANCELLED_BOOKING,
        createOrder,
      });
      await cancelledCoord.startOrResumePayment();
      expect(createOrder).not.toHaveBeenCalled();
      expect(cancelledCoord.getSnapshot().error).toMatch(/cancelled/i);

      const harness = createMockRazorpayHarness();
      const unconfiguredOrder = vi.fn().mockResolvedValue({
        ...createMockOrderResponse(),
        gatewayConfigured: false,
        razorpayKeyId: null,
        gatewayOrderId: null,
      });
      const unconfiguredCoord = createPaymentFlowCoordinator({
        initialBooking: UNPAID_BOOKING,
        createOrder: unconfiguredOrder,
        loadRazorpay: async () => harness.MockCtor,
      });
      await unconfiguredCoord.startOrResumePayment();
      expect(unconfiguredCoord.getSnapshot().state).toBe('gateway_unavailable');
      expect(harness.openSpy).not.toHaveBeenCalled();
    });
  });

  describe('BookingPaymentPanel & My Bookings UI Confirmation', () => {
    const renderWithState = (
      state: PaymentFlowSnapshot['state'],
      overrides: Partial<PaymentFlowSnapshot> = {}
    ) =>
      renderToStaticMarkup(
        createElement(BookingPaymentPanel, {
          booking: overrides.booking ?? UNPAID_BOOKING,
          initialSnapshotOverride: {
            state,
            message: overrides.message ?? null,
            error: overrides.error ?? null,
            booking: overrides.booking ?? UNPAID_BOOKING,
            activeOrder: null,
            hasPendingVerification: overrides.hasPendingVerification ?? false,
            checkingStatus: false,
          },
        })
      );

    it('renders idle, dismissed, verification_pending, paid_verified, failed, and hides cancelled bookings', () => {
      const idleHtml = renderWithState('idle');
      expect(idleHtml).toContain('COW-63B001');
      expect(idleHtml).toContain('Pay 30% Advance');
      expect(idleHtml).toContain('750');
      expect(idleHtml).not.toContain('Advance payment verified');

      const dismissedHtml = renderWithState('checkout_dismissed');
      expect(dismissedHtml).toContain('Resume Payment');
      expect(dismissedHtml).toContain('Check Payment Status');

      const pendingHtml = renderWithState('verification_pending', {
        hasPendingVerification: true,
        error: 'Request timed out.',
      });
      expect(pendingHtml).toContain('Payment confirmation pending');
      expect(pendingHtml).toContain('Retry Verification');
      expect(pendingHtml).toContain('Check Payment Status');
      expect(pendingHtml).not.toContain('Advance payment verified');

      const paidHtml = renderWithState('paid_verified', { booking: PAID_BOOKING });
      expect(paidHtml).toContain('Advance payment verified');
      expect(paidHtml).not.toContain('Pay 30% Advance');

      const failedHtml = renderWithState('payment_failed', {
        error: 'Card declined by issuer',
      });
      expect(failedHtml).toContain('Card declined by issuer');
      expect(failedHtml).toContain('Retry Advance');

      const cancelledHtml = renderWithState('idle', { booking: CANCELLED_BOOKING });
      expect(cancelledHtml).toBe('');
    });

    // Regression Test #13 (R63B-M2): My Bookings preserves successful payment confirmation until manually collapsed
    it('keeps My Bookings payment panel mounted with verified banner after payment succeeds, allows manual collapse, and does not re-enable payment', () => {
      // 1. Before payment, collapsed
      const beforeCollapsed = getMyBookingPaymentPanelUiState(UNPAID_BOOKING, null);
      expect(beforeCollapsed).toEqual({
        showPanel: false,
        showToggle: true,
        toggleLabel: 'Pay Advance / Check Status',
      });

      // 2. Expanded while paying
      const whileExpanded = getMyBookingPaymentPanelUiState(
        UNPAID_BOOKING,
        UNPAID_BOOKING.id
      );
      expect(whileExpanded).toEqual({
        showPanel: true,
        showToggle: true,
        toggleLabel: 'Hide Payment',
      });

      // 3. After payment succeeds (ADVANCE_PAID), panel stays mounted showing verified confirmation
      const afterPaidStillExpanded = getMyBookingPaymentPanelUiState(
        PAID_BOOKING,
        PAID_BOOKING.id
      );
      expect(afterPaidStillExpanded).toEqual({
        showPanel: true,
        showToggle: true,
        toggleLabel: 'Hide Confirmation',
      });

      // Panel rendered with PAID_BOOKING shows verified banner and no Pay button
      const paidPanelHtml = renderToStaticMarkup(
        createElement(BookingPaymentPanel, { compact: true, booking: PAID_BOOKING })
      );
      expect(paidPanelHtml).toContain('Advance payment verified');
      expect(paidPanelHtml).not.toContain('Pay 30% Advance');

      // 4. Once customer manually collapses confirmation, payment toggle is gone (cannot re-enable payment)
      const afterManualCollapse = getMyBookingPaymentPanelUiState(PAID_BOOKING, null);
      expect(afterManualCollapse).toEqual({
        showPanel: false,
        showToggle: false,
        toggleLabel: 'Pay Advance / Check Status',
      });
    });
  });
});
