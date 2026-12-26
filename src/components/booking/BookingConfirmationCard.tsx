import { AlertTriangle, CalendarCheck2, PlusCircle } from 'lucide-react';
import { formatOccasionLabel, formatVehicleLabel } from '../../lib/catalog';
import type { PaymentCustomerPrefill } from '../../lib/payment-flow';
import { formatINR } from '../../lib/pricing';
import type { ApiBooking, ApiPricingBreakdown } from '../../types/api';
import { SuccessBanner } from '../ui/AsyncState';
import { BookingStatusBadge, PaymentStatusBadge } from '../ui/StatusBadge';
import { BookingPaymentPanel } from './BookingPaymentPanel';

interface BookingConfirmationCardProps {
  booking: ApiBooking;
  previousQuote: ApiPricingBreakdown | null;
  priceChanged: boolean;
  idempotencyReplayed: boolean;
  customer?: PaymentCustomerPrefill;
  onBookingUpdated?: (booking: ApiBooking) => void;
  onOpenAccount?: () => void;
  onBookAnother: () => void;
}

export function BookingConfirmationCard({
  booking,
  previousQuote,
  priceChanged,
  idempotencyReplayed,
  customer,
  onBookingUpdated,
  onOpenAccount,
  onBookAnother,
}: BookingConfirmationCardProps) {
  return (
    <div className="space-y-6">
      <SuccessBanner
        title={
          idempotencyReplayed
            ? 'Existing booking returned safely'
            : 'Booking created and slot reserved'
        }
        description={
          idempotencyReplayed
            ? 'Your previous submission was already confirmed. Showing the authoritative booking record.'
            : 'Your celebration slot has been reserved with server-verified pricing. Complete the 30% advance payment below to confirm your payment.'
        }
      />

      {priceChanged && previousQuote && (
        <div
          role="alert"
          className="p-4 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-100 text-xs flex items-start gap-3"
        >
          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold text-amber-200">
              Authoritative price updated at confirmation
            </p>
            <p className="text-amber-100/85 leading-relaxed">
              Your previous quote was {formatINR(previousQuote.total)} (30% advance{' '}
              {formatINR(previousQuote.advance)}). The confirmed server-authoritative
              total is now <strong>{formatINR(booking.totalAmount)}</strong> (30% advance{' '}
              <strong>{formatINR(booking.advanceAmount)}</strong>). Please review the
              updated amount below before proceeding to payment.
            </p>
          </div>
        </div>
      )}

      {/* Reference & Statuses */}
      <div className="p-5 rounded-xl bg-[#151515] border border-white/10 flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="font-mono-tech text-[11px] uppercase tracking-[0.2em] text-[#C7A56B]">
            Booking Reference
          </span>
          <h3 className="font-mono-tech text-2xl font-semibold text-[#F5F1E9] mt-1">
            {booking.bookingNumber}
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <BookingStatusBadge status={booking.bookingStatus} />
          <PaymentStatusBadge status={booking.paymentStatus} />
        </div>
      </div>

      {/* Confirmed Financial Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-lg bg-[#151515] border border-white/10">
          <div className="text-xs text-[#858585]">Confirmed Total</div>
          <div className="font-mono-tech text-xl font-semibold mt-1 text-[#F5F1E9]">
            {formatINR(booking.totalAmount)}
          </div>
        </div>
        <div className="p-4 rounded-lg bg-[#C7A56B]/10 border border-[#C7A56B]">
          <div className="text-xs text-[#C7A56B]">30% Advance Due</div>
          <div className="font-mono-tech text-xl font-semibold text-[#C7A56B] mt-1">
            {formatINR(booking.advanceAmount)}
          </div>
        </div>
        <div className="p-4 rounded-lg bg-[#151515] border border-white/10">
          <div className="text-xs text-[#858585]">Remaining Balance</div>
          <div className="font-mono-tech text-xl font-semibold mt-1 text-[#F5F1E9]">
            {formatINR(booking.balanceAmount)}
          </div>
        </div>
      </div>

      {/* Schedule & Location Summary */}
      <div className="p-5 rounded-xl bg-[#151515] border border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
        <div>
          <span className="text-[#858585] uppercase tracking-wider">Date & Time</span>
          <p className="font-mono-tech text-sm text-[#F5F1E9] mt-1">
            {booking.bookingDate.slice(0, 10)} at {booking.bookingTime}
          </p>
        </div>
        <div>
          <span className="text-[#858585] uppercase tracking-wider">Occasion & Vehicle</span>
          <p className="text-sm text-[#F5F1E9] mt-1">
            {formatOccasionLabel(booking.occasion)} · {formatVehicleLabel(booking.carType)}
          </p>
        </div>
        <div className="sm:col-span-2">
          <span className="text-[#858585] uppercase tracking-wider">Doorstep Address</span>
          <p className="text-sm text-[#F5F1E9] mt-1">
            {booking.fullAddress}
            {booking.landmark ? ` (Landmark: ${booking.landmark})` : ''}
          </p>
        </div>
      </div>

      {/* Advance Payment Checkout Panel (hidden automatically for cancelled bookings) */}
      <BookingPaymentPanel
        booking={booking}
        customer={customer}
        onBookingUpdated={onBookingUpdated}
      />

      {/* Next Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        {onOpenAccount && (
          <button
            type="button"
            onClick={onOpenAccount}
            className="px-6 py-3 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <CalendarCheck2 className="h-4 w-4" />
            <span>View in My Bookings</span>
          </button>
        )}
        <button
          type="button"
          onClick={onBookAnother}
          className="px-5 py-3 rounded-lg border border-white/15 hover:border-[#C7A56B] text-sm text-[#F5F1E9] inline-flex items-center gap-2 cursor-pointer"
        >
          <PlusCircle className="h-4 w-4" />
          <span>Book Another Celebration</span>
        </button>
      </div>
    </div>
  );
}
