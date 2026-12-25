import { Clock, RefreshCw } from 'lucide-react';
import {
  formatSlotWindow,
  getSlotKey,
  isSlotSelectable,
  isSlotStartInPastIst,
} from '../../lib/booking-flow';
import type { ApiAvailabilitySlot } from '../../types/api';
import { EmptyState, ErrorState, LoadingState } from '../ui/AsyncState';

interface AvailabilitySlotPickerProps {
  bookingDate: string;
  slots: ApiAvailabilitySlot[];
  selectedSlotKey: string | null;
  onSelectSlot: (slot: ApiAvailabilitySlot) => void;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  now?: Date;
}

export function AvailabilitySlotPicker({
  bookingDate,
  slots,
  selectedSlotKey,
  onSelectSlot,
  loading,
  error,
  onRetry,
  now,
}: AvailabilitySlotPickerProps) {
  const evalNow = now ?? new Date();
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <label className="block font-mono-tech text-xs uppercase tracking-widest text-[#858585]">
          Live Time Slots ({bookingDate || 'Select a date'}) *
        </label>
        <button
          type="button"
          onClick={onRetry}
          disabled={loading || !bookingDate}
          className="inline-flex items-center gap-1.5 text-xs text-[#C7A56B] hover:text-[#D5B57D] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {loading && <LoadingState compact label="Checking live slot availability…" />}

      {!loading && error && (
        <ErrorState
          title="Could not load slot availability"
          message={error}
          onRetry={onRetry}
        />
      )}

      {!loading && !error && slots.length === 0 && (
        <EmptyState
          title="No time slots returned for this date"
          description="Try choosing another celebration date or refresh availability."
        />
      )}

      {!loading && !error && slots.length > 0 && (
        <div
          role="group"
          aria-label="Available celebration time slots"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
        >
          {slots.map((slot) => {
            const key = getSlotKey(slot);
            const pastInIst = isSlotStartInPastIst(slot, evalNow);
            const selectable = isSlotSelectable(slot, evalNow);
            const selected = selectable && selectedSlotKey === key;

            let statusText: string;
            if (slot.isBlackout) {
              statusText = slot.blackoutReason || 'Blackout slot';
            } else if (!slot.isActive) {
              statusText = 'Inactive slot';
            } else if (pastInIst) {
              statusText = 'Slot time passed';
            } else if (slot.remainingCapacity <= 0 || !slot.isAvailable) {
              statusText = 'Fully booked';
            } else {
              statusText = `${slot.remainingCapacity} of ${slot.maxBookings} open`;
            }

            return (
              <button
                key={key}
                type="button"
                disabled={!selectable}
                aria-pressed={selected}
                onClick={() => {
                  if (selectable) onSelectSlot(slot);
                }}
                className={`p-3.5 rounded-lg border text-left transition-all ${
                  selected
                    ? 'border-[#C7A56B] bg-[#C7A56B]/15 text-[#F5F1E9]'
                    : selectable
                      ? 'border-white/10 bg-[#151515] text-[#F5F1E9] hover:border-white/30 cursor-pointer'
                      : 'border-white/5 bg-[#151515]/40 text-[#858585]/60 cursor-not-allowed'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-tech text-xs font-medium inline-flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-[#C7A56B]" aria-hidden="true" />
                    {formatSlotWindow(slot)}
                  </span>
                </div>
                <div
                  className={`text-[11px] mt-1.5 ${
                    selectable
                      ? selected
                        ? 'text-[#C7A56B]'
                        : 'text-emerald-300/85'
                      : 'text-rose-300/70'
                  }`}
                >
                  {statusText}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
