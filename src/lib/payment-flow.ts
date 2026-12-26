import { BRAND } from '../config/brand';
import type { ApiBooking, ApiPaymentSummary, PaymentStatus } from '../types/api';
import { ApiClientError, bookingsApi, paymentsApi } from './api';
import { isRetryableNetworkError } from './booking-flow';
import {
  loadRazorpayCheckoutScript,
  type RazorpayCheckoutInstance,
  type RazorpayCheckoutOptions,
  type RazorpayConstructor,
  type RazorpayPaymentFailedEvent,
  type RazorpaySuccessResponse,
} from './razorpay-checkout';

export type PaymentFlowState =
  | 'idle'
  | 'creating_order'
  | 'gateway_unavailable'
  | 'checkout_open'
  | 'checkout_dismissed'
  | 'payment_failed'
  | 'verifying'
  | 'verification_pending'
  | 'verification_failed'
  | 'paid_verified';

const PAID_BOOKING_STATUSES: ReadonlySet<PaymentStatus> = new Set([
  'ADVANCE_PAID',
  'PARTIALLY_PAID',
  'PAID',
]);

export function isBookingPaidOrAdvancePaid(
  booking: Pick<ApiBooking, 'paymentStatus'>
): boolean {
  return PAID_BOOKING_STATUSES.has(booking.paymentStatus);
}

export function isBookingEligibleForAdvancePayment(
  booking: Pick<ApiBooking, 'bookingStatus' | 'paymentStatus' | 'advanceAmount'>
): boolean {
  if (
    booking.bookingStatus === 'CANCELLED' ||
    booking.bookingStatus === 'COMPLETED'
  ) {
    return false;
  }
  if (
    booking.paymentStatus === 'ADVANCE_PAID' ||
    booking.paymentStatus === 'PARTIALLY_PAID' ||
    booking.paymentStatus === 'PAID' ||
    booking.paymentStatus === 'REFUNDED'
  ) {
    return false;
  }
  return Number.isFinite(booking.advanceAmount) && booking.advanceAmount > 0;
}

/**
 * Pure helper to construct the initial snapshot for React state without side effects during render.
 */
export function createInitialPaymentSnapshot(
  booking: ApiBooking
): PaymentFlowSnapshot {
  const paid = isBookingPaidOrAdvancePaid(booking);
  return {
    state: paid ? 'paid_verified' : 'idle',
    message: paid ? 'Your advance payment has been verified.' : null,
    error: null,
    booking,
    activeOrder: null,
    hasPendingVerification: false,
    checkingStatus: false,
  };
}

/**
 * Monotonic guard: prevents stale UNPAID / ADVANCE_PENDING / FAILED responses
 * from downgrading an already-verified paid booking state.
 * Legitimate forward transitions (e.g., ADVANCE_PAID -> PAID, REFUNDED, or CANCELLED) are allowed.
 */
function wouldDowngradePaidBooking(
  current: ApiBooking,
  incoming: ApiBooking
): boolean {
  if (!isBookingPaidOrAdvancePaid(current)) {
    return false;
  }
  if (
    isBookingPaidOrAdvancePaid(incoming) ||
    incoming.paymentStatus === 'REFUNDED' ||
    incoming.bookingStatus === 'CANCELLED'
  ) {
    return false;
  }
  return true;
}

export interface CachedGatewayOrder {
  bookingId: string;
  bookingNumber: string;
  paymentId: string;
  gatewayOrderId: string;
  razorpayKeyId: string;
  amount: number;
}

export interface PendingVerificationPayload {
  bookingId: string;
  paymentId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

export interface PaymentFlowSnapshot {
  state: PaymentFlowState;
  message: string | null;
  error: string | null;
  booking: ApiBooking;
  activeOrder: CachedGatewayOrder | null;
  hasPendingVerification: boolean;
  checkingStatus: boolean;
}

export interface PaymentCustomerPrefill {
  fullName?: string;
  email?: string;
  phone?: string;
}

export interface PaymentFlowDeps {
  initialBooking: ApiBooking;
  customer?: PaymentCustomerPrefill;
  createOrder?: typeof paymentsApi.createOrder;
  verifyPayment?: typeof paymentsApi.verify;
  fetchBooking?: typeof bookingsApi.getById;
  loadRazorpay?: () => Promise<RazorpayConstructor>;
  onStateChange?: (snapshot: PaymentFlowSnapshot) => void;
  onBookingUpdated?: (booking: ApiBooking) => void;
}

/**
 * Pure, testable Razorpay Checkout state machine & coordinator.
 *
 * Security & recovery invariants:
 * - Never trusts Razorpay's frontend success callback as proof of payment;
 *   always verifies via POST /api/v1/payments/verify.
 * - Reuses cached open gateway orders on checkout dismissal without creating duplicate orders.
 * - Invalidates cached orders on payment.failed, definitive 4xx verification failure,
 *   or authoritative FAILED / CANCELLED booking status so Phase 6.3A backend reuse/creation decides.
 * - Reuses the exact original verification payload on timeout/5xx retry (in memory only).
 * - Supports webhook-assisted reconciliation via GET /api/v1/bookings/:id with monotonic sequencing.
 * - Supports idempotent dispose() for safe React unmount / booking switch cleanup.
 */
export function createPaymentFlowCoordinator(deps: PaymentFlowDeps) {
  const createOrder = deps.createOrder ?? paymentsApi.createOrder;
  const verifyPayment = deps.verifyPayment ?? paymentsApi.verify;
  const fetchBooking = deps.fetchBooking ?? bookingsApi.getById;
  const loadRazorpay = deps.loadRazorpay ?? (() => loadRazorpayCheckoutScript());

  let booking: ApiBooking = deps.initialBooking;
  let customer: PaymentCustomerPrefill | undefined = deps.customer;
  let state: PaymentFlowState = isBookingPaidOrAdvancePaid(booking)
    ? 'paid_verified'
    : 'idle';
  let message: string | null =
    state === 'paid_verified'
      ? 'Your advance payment has been verified.'
      : null;
  let error: string | null = null;
  let cachedOrder: CachedGatewayOrder | null = null;
  let pendingVerification: PendingVerificationPayload | null = null;
  let checkingStatus = false;
  let callbackHandledForOrderId: string | null = null;
  let disposed = false;
  let activeCheckoutInstance: RazorpayCheckoutInstance | null = null;
  let statusCheckSeq = 0;
  let paymentVersion = 0;

  const getSnapshot = (): PaymentFlowSnapshot => ({
    state,
    message,
    error,
    booking,
    activeOrder: cachedOrder,
    hasPendingVerification: pendingVerification !== null,
    checkingStatus,
  });

  const emit = () => {
    if (disposed) return;
    deps.onStateChange?.(getSnapshot());
  };

  const applyAuthoritativeBooking = (nextBooking: ApiBooking): boolean => {
    if (disposed) return false;
    if (wouldDowngradePaidBooking(booking, nextBooking)) {
      return false;
    }
    booking = nextBooking;
    deps.onBookingUpdated?.(nextBooking);
    return true;
  };

  const openCheckoutWithOrder = (
    RazorpayCtor: RazorpayConstructor,
    order: CachedGatewayOrder
  ) => {
    if (disposed) return;

    callbackHandledForOrderId = null;
    state = 'checkout_open';
    message = 'Complete your advance payment in the Razorpay Checkout window.';
    error = null;
    emit();

    const options: RazorpayCheckoutOptions = {
      key: order.razorpayKeyId,
      amount: order.amount * 100, // INR -> paise (matches backend order locked on Razorpay)
      currency: 'INR',
      name: BRAND.name,
      description: `30% Advance for Booking ${order.bookingNumber}`,
      order_id: order.gatewayOrderId,
      prefill: {
        name: customer?.fullName,
        email: customer?.email,
        contact: customer?.phone,
      },
      notes: {
        bookingId: order.bookingId,
        bookingNumber: order.bookingNumber,
        paymentId: order.paymentId,
      },
      theme: {
        color: '#C7A56B',
      },
      modal: {
        ondismiss: () => {
          if (disposed) return;
          activeCheckoutInstance = null;
          // Only mark dismissed if payment callback hasn't already moved us to verifying/paid/failed
          if (state === 'checkout_open') {
            state = 'checkout_dismissed';
            message =
              'Checkout was closed before payment completed. You can resume using the same order anytime.';
            error = null;
            emit();
          }
        },
      },
      handler: (response: RazorpaySuccessResponse) => {
        if (disposed) return;
        activeCheckoutInstance = null;
        // Deduplicate duplicate Razorpay success callbacks for the same order
        if (
          callbackHandledForOrderId === order.gatewayOrderId ||
          state === 'verifying' ||
          state === 'paid_verified'
        ) {
          return;
        }
        callbackHandledForOrderId = order.gatewayOrderId;

        pendingVerification = {
          bookingId: order.bookingId,
          paymentId: order.paymentId,
          razorpayOrderId: response.razorpay_order_id || order.gatewayOrderId,
          razorpayPaymentId: response.razorpay_payment_id,
          razorpaySignature: response.razorpay_signature,
        };

        void verifyPendingPayment();
      },
    };

    const instance = new RazorpayCtor(options);
    activeCheckoutInstance = instance;

    instance.on('payment.failed', (evt: RazorpayPaymentFailedEvent) => {
      if (disposed) return;
      if (state === 'verifying' || state === 'paid_verified') {
        return;
      }
      // R63B-H1: Invalidate cachedOrder on payment.failed so subsequent retries call
      // POST /api/v1/payments/orders and let Phase 6.3A backend reuse/creation decide.
      cachedOrder = null;
      state = 'payment_failed';
      message = null;
      error =
        evt.error?.description ||
        'Payment failed at the payment gateway. You can retry safely.';
      emit();
    });

    instance.open();
  };

  async function verifyPendingPayment(): Promise<PaymentFlowSnapshot> {
    if (disposed || !pendingVerification) {
      return getSnapshot();
    }
    if (state === 'verifying' || state === 'paid_verified') {
      return getSnapshot();
    }

    const payload = pendingVerification;
    state = 'verifying';
    message = 'Verifying your payment signature with the server…';
    error = null;
    emit();

    try {
      const verifyRes = await verifyPayment(payload);
      if (disposed) {
        return getSnapshot();
      }

      if (!verifyRes.verified) {
        state = 'verification_pending';
        message =
          'Payment received and pending confirmation. Use Check Payment Status to refresh.';
        error = null;
        emit();
        return getSnapshot();
      }

      // Authoritative backend verification succeeded: advance version & invalidate older status checks
      paymentVersion += 1;
      statusCheckSeq += 1;

      const conservativePaidBooking: ApiBooking = {
        ...booking,
        paymentStatus: verifyRes.payment.status as PaymentStatus,
      };

      // Refresh authoritative booking record from backend
      try {
        const refreshed = await fetchBooking(payload.bookingId);
        if (disposed) {
          return getSnapshot();
        }
        if (isBookingPaidOrAdvancePaid(refreshed.booking)) {
          applyAuthoritativeBooking(refreshed.booking);
        } else {
          // Guard against a read-replica/stale response right after verified === true
          applyAuthoritativeBooking(conservativePaidBooking);
        }
      } catch {
        if (disposed) {
          return getSnapshot();
        }
        applyAuthoritativeBooking(conservativePaidBooking);
      }

      pendingVerification = null;
      cachedOrder = null;
      state = 'paid_verified';
      message = 'Advance payment verified by server. Your booking is updated.';
      error = null;
      emit();
      return getSnapshot();
    } catch (err: unknown) {
      if (disposed) {
        return getSnapshot();
      }

      if (isRetryableNetworkError(err)) {
        // Keep pendingVerification and cachedOrder intact on transient timeout/5xx
        state = 'verification_pending';
        message =
          'We could not reach the server to finish verification. Retry verification or check payment status — do not pay again.';
        error =
          err instanceof ApiClientError
            ? err.message
            : 'Network interruption while verifying payment.';
        emit();
        return getSnapshot();
      }

      // Definite 4xx rejection (e.g., invalid signature / order mismatch -> backend marks payment FAILED)
      // R63B-H1: Clear both pendingVerification and cachedOrder so next retry requests a fresh order.
      pendingVerification = null;
      cachedOrder = null;
      state = 'verification_failed';
      message = null;
      error =
        err instanceof ApiClientError
          ? err.message
          : 'Payment verification failed. Please check payment status before retrying.';
      emit();
      return getSnapshot();
    }
  }

  async function startOrResumePayment(): Promise<PaymentFlowSnapshot> {
    if (disposed) {
      return getSnapshot();
    }

    if (!isBookingEligibleForAdvancePayment(booking)) {
      error =
        booking.bookingStatus === 'CANCELLED'
          ? 'Cannot pay for a cancelled booking.'
          : 'This booking is not eligible for advance payment.';
      emit();
      return getSnapshot();
    }

    // Prevent duplicate clicks during active transitions or when already verified
    if (
      state === 'creating_order' ||
      state === 'checkout_open' ||
      state === 'verifying' ||
      state === 'paid_verified'
    ) {
      return getSnapshot();
    }

    // Never create a new order if a payment callback is awaiting verification
    if (pendingVerification) {
      return verifyPendingPayment();
    }

    // Reuse cached open order ONLY when returning from checkout_dismissed and booking is not FAILED
    if (
      state === 'checkout_dismissed' &&
      booking.paymentStatus !== 'FAILED' &&
      cachedOrder &&
      cachedOrder.bookingId === booking.id &&
      cachedOrder.amount === booking.advanceAmount
    ) {
      state = 'creating_order';
      message = 'Reopening Razorpay Checkout with your existing order…';
      error = null;
      emit();

      try {
        const RazorpayCtor = await loadRazorpay();
        if (disposed) {
          return getSnapshot();
        }
        openCheckoutWithOrder(RazorpayCtor, cachedOrder);
        return getSnapshot();
      } catch (err: unknown) {
        if (disposed) {
          return getSnapshot();
        }
        state = 'payment_failed';
        message = null;
        error =
          err instanceof Error
            ? err.message
            : 'Unable to load Razorpay Checkout. Please retry.';
        emit();
        return getSnapshot();
      }
    }

    state = 'creating_order';
    message = 'Preparing secure Razorpay payment order…';
    error = null;
    emit();

    try {
      // Load Checkout script first so script-load/offline failures don't create unused orders
      const RazorpayCtor = await loadRazorpay();
      if (disposed) {
        return getSnapshot();
      }

      const orderRes = await createOrder({
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
      });
      if (disposed) {
        return getSnapshot();
      }

      if (
        !orderRes.gatewayConfigured ||
        !orderRes.razorpayKeyId ||
        !orderRes.gatewayOrderId
      ) {
        state = 'gateway_unavailable';
        message =
          'Online Razorpay checkout is not configured on this server right now.';
        error = null;
        emit();
        return getSnapshot();
      }

      cachedOrder = {
        bookingId: booking.id,
        bookingNumber: booking.bookingNumber,
        paymentId: orderRes.payment.id,
        gatewayOrderId: orderRes.gatewayOrderId,
        razorpayKeyId: orderRes.razorpayKeyId,
        amount: orderRes.payment.amount,
      };

      openCheckoutWithOrder(RazorpayCtor, cachedOrder);
      return getSnapshot();
    } catch (err: unknown) {
      if (disposed) {
        return getSnapshot();
      }
      state = 'payment_failed';
      message = null;
      error =
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to initiate payment. Please try again.';
      emit();
      return getSnapshot();
    }
  }

  async function checkPaymentStatus(): Promise<PaymentFlowSnapshot> {
    if (disposed || checkingStatus) {
      return getSnapshot();
    }

    const seq = ++statusCheckSeq;
    const versionAtStart = paymentVersion;
    checkingStatus = true;
    error = null;
    emit();

    try {
      const res = await fetchBooking(booking.id);
      if (disposed) {
        return getSnapshot();
      }

      // R63B-M1: Ignore stale status response if a newer status check or payment verification completed
      if (seq !== statusCheckSeq || versionAtStart !== paymentVersion) {
        return getSnapshot();
      }

      // Never downgrade an already verified paid state from an older UNPAID/ADVANCE_PENDING response
      if (
        state === 'paid_verified' &&
        wouldDowngradePaidBooking(booking, res.booking)
      ) {
        return getSnapshot();
      }

      applyAuthoritativeBooking(res.booking);

      if (isBookingPaidOrAdvancePaid(res.booking)) {
        paymentVersion += 1;
        pendingVerification = null;
        cachedOrder = null;
        state = 'paid_verified';
        message =
          'Payment confirmed by server. Your booking status is up to date.';
        error = null;
      } else if (res.booking.bookingStatus === 'CANCELLED') {
        paymentVersion += 1;
        pendingVerification = null;
        cachedOrder = null;
        state = 'idle';
        message = 'This booking has been cancelled.';
        error = null;
      } else if (res.booking.paymentStatus === 'REFUNDED') {
        paymentVersion += 1;
        pendingVerification = null;
        cachedOrder = null;
        state = 'idle';
        message = 'This booking payment has been refunded.';
        error = null;
      } else if (res.booking.paymentStatus === 'FAILED') {
        // R63B-H1: Authoritative FAILED status clears cached order so next retry requests a fresh order
        cachedOrder = null;
        if (state !== 'verifying') {
          message =
            state === 'verification_pending'
              ? 'Payment is still awaiting server confirmation. You can retry verification or check again shortly.'
              : 'Your previous payment attempt failed. You can start a fresh payment attempt.';
        }
      } else if (state !== 'verifying') {
        message =
          state === 'verification_pending'
            ? 'Payment is still awaiting server confirmation. You can retry verification or check again shortly.'
            : 'No verified payment recorded yet. You can proceed with paying the advance.';
      }
    } catch (err: unknown) {
      if (disposed) {
        return getSnapshot();
      }
      if (seq === statusCheckSeq && versionAtStart === paymentVersion) {
        error =
          err instanceof ApiClientError
            ? err.message
            : 'Unable to fetch latest booking status. Please try again.';
      }
    } finally {
      if (!disposed && seq === statusCheckSeq) {
        checkingStatus = false;
        emit();
      }
    }

    return getSnapshot();
  }

  function syncBooking(nextBooking: ApiBooking): void {
    if (disposed) return;

    // R63B-M1: Never let stale parent booking props overwrite a verified paid state
    if (wouldDowngradePaidBooking(booking, nextBooking)) {
      return;
    }

    booking = nextBooking;

    if (nextBooking.bookingStatus === 'CANCELLED') {
      paymentVersion += 1;
      statusCheckSeq += 1;
      pendingVerification = null;
      cachedOrder = null;
      state = 'idle';
      message = 'This booking has been cancelled.';
      error = null;
      emit();
      return;
    }

    if (nextBooking.paymentStatus === 'REFUNDED') {
      paymentVersion += 1;
      statusCheckSeq += 1;
      pendingVerification = null;
      cachedOrder = null;
      state = 'idle';
      message = 'This booking payment has been refunded.';
      error = null;
      emit();
      return;
    }

    if (isBookingPaidOrAdvancePaid(nextBooking)) {
      paymentVersion += 1;
      statusCheckSeq += 1;
      pendingVerification = null;
      cachedOrder = null;
      if (state !== 'paid_verified') {
        state = 'paid_verified';
        message = 'Your advance payment has been verified.';
        error = null;
      }
      emit();
      return;
    }

    if (nextBooking.paymentStatus === 'FAILED' && cachedOrder !== null) {
      cachedOrder = null;
      emit();
    }
  }

  function syncCustomer(nextCustomer?: PaymentCustomerPrefill): void {
    if (disposed) return;
    customer = nextCustomer;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    statusCheckSeq += 1;
    paymentVersion += 1;
    if (activeCheckoutInstance) {
      try {
        activeCheckoutInstance.close?.();
      } catch {
        // Closing an already-closed modal must never throw during unmount
      }
      activeCheckoutInstance = null;
    }
  }

  return {
    getSnapshot,
    getPendingVerification: (): PendingVerificationPayload | null =>
      pendingVerification,
    isDisposed: (): boolean => disposed,
    startOrResumePayment,
    retryVerification: verifyPendingPayment,
    checkPaymentStatus,
    syncBooking,
    syncCustomer,
    dispose,
  };
}

export type PaymentFlowCoordinator = ReturnType<
  typeof createPaymentFlowCoordinator
>;

export type PaymentOrderResponseSummary = {
  payment: ApiPaymentSummary;
  gatewayConfigured: boolean;
  razorpayKeyId: string | null;
  gatewayOrderId: string | null;
};
