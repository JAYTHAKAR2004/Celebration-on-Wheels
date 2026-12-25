import { RefreshCw, ShieldCheck } from 'lucide-react';
import { formatSlotWindow } from '../../lib/booking-flow';
import type { CatalogPackageView } from '../../lib/catalog';
import { getSupportedVehicleMeta } from '../../lib/catalog';
import { formatINR } from '../../lib/pricing';
import type { ApiAvailabilitySlot, ApiPricingBreakdown } from '../../types/api';
import type { CarType } from '../../types/booking';
import { ErrorState, LoadingState } from '../ui/AsyncState';

interface BookingQuoteSummaryProps {
  occasionLabel: string;
  selectedPackage: CatalogPackageView | null;
  carType: CarType;
  extrasCount: number;
  bookingDate: string;
  selectedSlot: ApiAvailabilitySlot | null;
  distanceKm: number;
  quote: ApiPricingBreakdown | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export function BookingQuoteSummary({
  occasionLabel,
  selectedPackage,
  carType,
  extrasCount,
  bookingDate,
  selectedSlot,
  distanceKm,
  quote,
  loading,
  error,
  onRetry,
}: BookingQuoteSummaryProps) {
  const vehicle = getSupportedVehicleMeta(carType);

  return (
    <aside
      aria-label="Server-authoritative quotation summary"
      className="lg:col-span-4 bg-[#0B0B0B] border border-white/10 rounded-xl p-6 md:p-7 sticky top-24 space-y-5"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-mono-tech text-xs uppercase tracking-[0.2em] text-[#C7A56B]">
          Live Server Quotation
        </p>
        {selectedSlot && selectedPackage && (
          <button
            type="button"
            onClick={onRetry}
            disabled={loading}
            aria-label="Refresh quotation"
            className="text-xs text-[#858585] hover:text-[#C7A56B] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
        )}
      </div>

      {/* Current Selection Overview */}
      <div className="space-y-2.5 text-sm pb-4 border-b border-white/10">
        <div className="flex justify-between gap-3">
          <span className="text-[#858585]">Occasion & Vehicle</span>
          <span className="font-medium text-[#F5F1E9] text-right">
            {occasionLabel} ({vehicle.label})
          </span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-[#858585]">Package</span>
          <span className="font-medium text-[#F5F1E9] text-right">
            {selectedPackage ? selectedPackage.name : 'Not selected'}
          </span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-[#858585]">Schedule</span>
          <span className="font-mono-tech text-xs text-[#F5F1E9] text-right">
            {bookingDate || '—'}
            {selectedSlot ? ` · ${formatSlotWindow(selectedSlot)}` : ' · Pick slot'}
          </span>
        </div>
      </div>

      {/* Quotation Body */}
      {loading && <LoadingState compact label="Calculating authoritative quote…" />}

      {!loading && error && (
        <ErrorState
          title="Quotation unavailable"
          message={error}
          onRetry={onRetry}
        />
      )}

      {!loading && !error && !quote && (
        <div className="p-4 rounded-lg bg-[#151515] border border-white/10 text-xs text-[#858585] leading-relaxed">
          {!selectedPackage
            ? 'Select a decoration package and supported vehicle to request a live server quote.'
            : !selectedSlot
              ? 'Select an available date and time slot to calculate your exact server-verified quotation.'
              : 'Updating your live quotation…'}
        </div>
      )}

      {!loading && !error && quote && (
        <>
          <div className="space-y-2.5 text-sm pb-4 border-b border-white/10">
            <div className="flex justify-between">
              <span className="text-[#858585]">Package Price</span>
              <span className="font-mono-tech">{formatINR(quote.packagePrice)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#858585]">Extras ({extrasCount})</span>
              <span className="font-mono-tech">{formatINR(quote.extrasTotal)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#858585]">
                Travel ({distanceKm} km
                {quote.billableKm > 0 ? `, ${quote.billableKm} km extra` : ', free'})
              </span>
              <span className="font-mono-tech">{formatINR(quote.travelCharge)}</span>
            </div>
          </div>

          <div className="space-y-2.5 text-sm pb-4 border-b border-white/10">
            <div className="flex justify-between font-medium">
              <span>Subtotal</span>
              <span className="font-mono-tech">{formatINR(quote.subtotal)}</span>
            </div>

            {quote.surcharges.length > 0 ? (
              quote.surcharges.map((s) => (
                <div
                  key={s.id}
                  className="flex justify-between text-xs text-[#C7A56B]"
                >
                  <span>{s.label}</span>
                  <span className="font-mono-tech">+{formatINR(s.amount)}</span>
                </div>
              ))
            ) : (
              <div className="text-xs text-[#858585]">No surcharges applied</div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="text-base font-semibold">Authoritative Total</span>
              <span className="font-mono-tech text-2xl font-semibold text-[#F5F1E9]">
                {formatINR(quote.total)}
              </span>
            </div>
            <div className="flex justify-between text-xs text-[#C7A56B]">
              <span>30% Advance</span>
              <span className="font-mono-tech">{formatINR(quote.advance)}</span>
            </div>
            <div className="flex justify-between text-xs text-[#858585]">
              <span>Remaining Balance</span>
              <span className="font-mono-tech">{formatINR(quote.balance)}</span>
            </div>
          </div>

          <div className="pt-2 flex items-center gap-2 text-[11px] text-[#858585]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#C7A56B] shrink-0" />
            <span>Calculated live by the Celebration on Wheels server.</span>
          </div>
        </>
      )}
    </aside>
  );
}
