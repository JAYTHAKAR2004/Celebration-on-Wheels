import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CreditCard,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  createInitialPaymentSnapshot,
  createPaymentFlowCoordinator,
  isBookingEligibleForAdvancePayment,
  type PaymentCustomerPrefill,
  type PaymentFlowCoordinator,
  type PaymentFlowSnapshot,
} from '../../lib/payment-flow';
import { formatINR } from '../../lib/pricing';
import type { ApiBooking } from '../../types/api';
import { ErrorState, LoadingState, SuccessBanner } from '../ui/AsyncState';
import { PaymentStatusBadge } from '../ui/StatusBadge';

export interface BookingPaymentPanelProps {
  booking: ApiBooking;
  customer?: PaymentCustomerPrefill;
  onBookingUpdated?: (booking: ApiBooking) => void;
  /** Optional pre-configured snapshot for deterministic rendering/tests */
  initialSnapshotOverride?: PaymentFlowSnapshot;
  compact?: boolean;
}

export function BookingPaymentPanel({
  booking,
  customer,
  onBookingUpdated,
  initialSnapshotOverride,
  compact = false,
}: BookingPaymentPanelProps) {
  const coordinatorRef = useRef<PaymentFlowCoordinator | null>(null);
  const bookingRef = useRef(booking);
  bookingRef.current = booking;
  const customerRef = useRef(customer);
  customerRef.current = customer;
  const onBookingUpdatedRef = useRef(onBookingUpdated);
  onBookingUpdatedRef.current = onBookingUpdated;

  // R63B-L1: Pure state initializer (zero side effects during render)
  const [snapshot, setSnapshot] = useState<PaymentFlowSnapshot>(() =>
    initialSnapshotOverride ?? createInitialPaymentSnapshot(booking)
  );

  // R63B-H2: Create & dispose coordinator strictly inside React effect lifecycle
  // Re-creates only when booking.id or override mode changes, disposing previous instance cleanly.
  useEffect(() => {
    if (initialSnapshotOverride) {
      setSnapshot(initialSnapshotOverride);
      return;
    }

    const coord = createPaymentFlowCoordinator({
      initialBooking: bookingRef.current,
      customer: customerRef.current,
      onStateChange: (next) => setSnapshot(next),
      onBookingUpdated: (updated) => onBookingUpdatedRef.current?.(updated),
    });
    coordinatorRef.current = coord;
    setSnapshot(coord.getSnapshot());

    return () => {
      coord.dispose();
      if (coordinatorRef.current === coord) {
        coordinatorRef.current = null;
      }
    };
  }, [booking.id, initialSnapshotOverride]);

  // Keep coordinator booking state synchronized without recreating the coordinator
  useEffect(() => {
    if (initialSnapshotOverride) return;
    coordinatorRef.current?.syncBooking(booking);
  }, [booking, initialSnapshotOverride]);

  // R63B-L1: Keep customer prefill fresh when authentication hydrates after mount
  useEffect(() => {
    if (initialSnapshotOverride) return;
    coordinatorRef.current?.syncCustomer(customer);
  }, [customer?.fullName, customer?.email, customer?.phone, customer, initialSnapshotOverride]);

  const activeBooking = snapshot.booking;
  const eligible = isBookingEligibleForAdvancePayment(activeBooking);

  // Hide panel entirely for cancelled bookings
  if (activeBooking.bookingStatus === 'CANCELLED') {
    return null;
  }

  const busy =
    snapshot.state === 'creating_order' ||
    snapshot.state === 'checkout_open' ||
    snapshot.state === 'verifying';

  return (
    <div
      className={`rounded-xl border border-[#C7A56B]/30 bg-[#151515] ${
        compact ? 'p-4 space-y-3' : 'p-5 md:p-6 space-y-4'
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono-tech text-[11px] uppercase tracking-[0.2em] text-[#C7A56B]">
            Advance Payment · {activeBooking.bookingNumber}
          </p>
          <p className="text-xs text-[#858585] mt-0.5">
            Total {formatINR(activeBooking.totalAmount)} · 30% Advance{' '}
            <span className="text-[#F5F1E9] font-mono-tech">
              {formatINR(activeBooking.advanceAmount)}
            </span>{' '}
            · Balance {formatINR(activeBooking.balanceAmount)}
          </p>
        </div>
        <PaymentStatusBadge status={activeBooking.paymentStatus} />
      </div>

      {/* Verified Success State (ONLY after backend verified === true or authoritative GET /bookings/:id) */}
      {snapshot.state === 'paid_verified' && (
        <SuccessBanner
          title="Advance payment verified"
          description={
            snapshot.message ||
            'Your payment has been verified by the server and recorded against your booking.'
          }
        />
      )}

      {/* Loading / Active States */}
      {(snapshot.state === 'creating_order' || snapshot.state === 'verifying') && (
        <LoadingState
          compact
          label={
            snapshot.message ||
            (snapshot.state === 'verifying'
              ? 'Verifying payment with server…'
              : 'Preparing Razorpay checkout…')
          }
        />
      )}

      {snapshot.state === 'checkout_open' && (
        <div
          role="status"
          aria-live="polite"
          className="p-3.5 rounded-lg border border-[#C7A56B]/35 bg-[#C7A56B]/10 text-xs text-[#F5F1E9] flex items-center gap-2.5"
        >
          <CreditCard className="h-4 w-4 text-[#C7A56B] shrink-0" />
          <span>
            {snapshot.message ||
              'Razorpay Checkout is open. Complete payment in the popup window.'}
          </span>
        </div>
      )}

      {/* Checkout Dismissed */}
      {snapshot.state === 'checkout_dismissed' && (
        <div
          role="status"
          className="p-3.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-xs text-amber-100 flex items-start gap-2.5"
        >
          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          <span>
            {snapshot.message ||
              'Checkout was closed before payment completed. Resume anytime using the same payment order.'}
          </span>
        </div>
      )}

      {/* Verification Pending (Uncertain outcome after timeout/5xx — never falsely claim success or failure) */}
      {snapshot.state === 'verification_pending' && (
        <div
          role="alert"
          className="p-4 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-100 space-y-1.5"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold text-amber-200">
                Payment confirmation pending
              </p>
              <p className="text-amber-100/85 leading-relaxed">
                {snapshot.message ||
                  'Verification was interrupted. Do not pay again — retry verification or check payment status.'}
              </p>
              {snapshot.error && (
                <p className="text-amber-200/75 font-mono-tech text-[11px]">
                  {snapshot.error}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Gateway Unavailable */}
      {snapshot.state === 'gateway_unavailable' && (
        <div
          role="status"
          className="p-3.5 rounded-lg border border-white/15 bg-[#0B0B0B] text-xs text-[#858585]"
        >
          {snapshot.message ||
            'Online Razorpay checkout is currently unavailable on this server.'}
        </div>
      )}

      {/* Payment / Verification Failed */}
      {(snapshot.state === 'payment_failed' ||
        snapshot.state === 'verification_failed') &&
        snapshot.error && (
          <ErrorState
            title={
              snapshot.state === 'verification_failed'
                ? 'Payment verification could not be completed'
                : 'Payment attempt was not completed'
            }
            message={snapshot.error}
          />
        )}

      {/* Informational Status Message (e.g. after Check Payment Status returns still unpaid) */}
      {snapshot.state === 'idle' && snapshot.message && (
        <p className="text-xs text-[#858585]">{snapshot.message}</p>
      )}
      {snapshot.state === 'idle' && snapshot.error && (
        <ErrorState title="Could not check status" message={snapshot.error} />
      )}

      {/* Action Buttons */}
      {snapshot.state !== 'paid_verified' && eligible && (
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {snapshot.state === 'verification_pending' &&
          snapshot.hasPendingVerification ? (
            <button
              type="button"
              disabled={busy || snapshot.checkingStatus}
              onClick={() => void coordinatorRef.current?.retryVerification()}
              className="px-5 py-2.5 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry Verification</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || snapshot.checkingStatus}
              onClick={() => void coordinatorRef.current?.startOrResumePayment()}
              className="px-5 py-2.5 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <CreditCard className="h-3.5 w-3.5" />
              <span>
                {snapshot.state === 'checkout_dismissed'
                  ? `Resume Payment — ${formatINR(activeBooking.advanceAmount)}`
                  : snapshot.state === 'payment_failed'
                    ? `Retry Advance — ${formatINR(activeBooking.advanceAmount)}`
                    : `Pay 30% Advance — ${formatINR(activeBooking.advanceAmount)}`}
              </span>
            </button>
          )}

          {(snapshot.state !== 'idle' ||
            activeBooking.paymentStatus === 'ADVANCE_PENDING' ||
            activeBooking.paymentStatus === 'FAILED') && (
            <button
              type="button"
              disabled={busy || snapshot.checkingStatus}
              onClick={() => void coordinatorRef.current?.checkPaymentStatus()}
              className="px-4 py-2.5 rounded-lg border border-white/15 hover:border-[#C7A56B] text-xs text-[#F5F1E9] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  snapshot.checkingStatus ? 'animate-spin' : ''
                }`}
              />
              <span>
                {snapshot.checkingStatus
                  ? 'Checking…'
                  : 'Check Payment Status'}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Security footer */}
      {snapshot.state !== 'paid_verified' && eligible && (
        <div className="flex items-center gap-2 text-[11px] text-[#858585]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#C7A56B] shrink-0" />
          <span>
            Secured by Razorpay · Payment is confirmed only after server signature verification.
          </span>
        </div>
      )}
    </div>
  );
}
