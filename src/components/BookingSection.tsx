import { useEffect, useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  MessageCircle,
  Smartphone,
} from 'lucide-react';
import { BRAND } from '../config/brand';
import {
  CAR_MODELS,
  OCCASIONS,
  OPTIONAL_EXTRAS,
  getCarModelInfo,
  getOccasionConfig,
  getPackageConfig,
} from '../config/pricing';
import {
  ApiClientError,
  availabilityApi,
  bookingsApi,
  type ApiAvailabilitySlot,
  type ApiUser,
} from '../lib/api';
import {
  buildUpiDeepLink,
  buildWhatsAppBookingMessage,
  buildWhatsAppUrl,
  generateBookingId,
  getTodayDateString,
  validateCustomerDetails,
} from '../lib/booking';
import { calculatePricing, formatINR } from '../lib/pricing';
import type {
  CarColorOption,
  CarType,
  CustomerDetails,
  ExtraId,
  OccasionId,
  PackageTier,
} from '../types/booking';
import type { LocalBookingRecord } from '../types/notification';

interface BookingSectionProps {
  occasion: OccasionId;
  onOccasionChange: (id: OccasionId) => void;
  carType: CarType;
  onCarTypeChange: (type: CarType) => void;
  carColor: CarColorOption;
  packageTier: PackageTier;
  onPackageTierChange: (tier: PackageTier) => void;
  extras: ExtraId[];
  onToggleExtra: (id: ExtraId) => void;
  customer: CustomerDetails;
  onCustomerChange: (next: CustomerDetails) => void;
  onBookingDispatched?: (record: LocalBookingRecord) => void;
  authUser?: ApiUser | null;
  onRequestLogin?: () => void;
}

const STEPS = [
  { num: 1, label: 'Occasion' },
  { num: 2, label: 'Package' },
  { num: 3, label: 'Details' },
  { num: 4, label: 'Payment' },
];

export function BookingSection({
  occasion,
  onOccasionChange,
  carType,
  onCarTypeChange,
  carColor,
  packageTier,
  onPackageTierChange,
  extras,
  onToggleExtra,
  customer,
  onCustomerChange,
  onBookingDispatched,
  authUser = null,
  onRequestLogin,
}: BookingSectionProps) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [showErrors, setShowErrors] = useState(false);
  const [bookingId, setBookingId] = useState(() => generateBookingId());
  const [upiTxnId, setUpiTxnId] = useState('');
  const [whatsappConsent, setWhatsappConsent] = useState(true);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [slots, setSlots] = useState<ApiAvailabilitySlot[] | null>(null);
  const [apiSubmitting, setApiSubmitting] = useState(false);
  const [apiSavedBookingNumber, setApiSavedBookingNumber] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => {
    if (!customer.bookingDate) return;
    let cancelled = false;
    availabilityApi
      .getSlots(customer.bookingDate)
      .then((res) => {
        if (!cancelled) setSlots(res.slots);
      })
      .catch(() => {
        if (!cancelled) setSlots(null);
      });
    return () => {
      cancelled = true;
    };
  }, [customer.bookingDate]);

  const matchingSlot = useMemo(() => {
    if (!slots || !customer.preferredTime) return null;
    return (
      slots.find(
        (s) =>
          customer.preferredTime >= s.startTime &&
          customer.preferredTime < s.endTime
      ) ?? null
    );
  }, [slots, customer.preferredTime]);

  const occasionCfg = getOccasionConfig(occasion);
  const packageCfg = getPackageConfig(occasion, packageTier);

  const pricing = useMemo(
    () =>
      calculatePricing({
        occasion,
        carType,
        packageTier,
        extras,
        distanceKm: customer.distanceKm,
        bookingDate: customer.bookingDate,
        preferredTime: customer.preferredTime,
      }),
    [
      occasion,
      carType,
      packageTier,
      extras,
      customer.distanceKm,
      customer.bookingDate,
      customer.preferredTime,
    ]
  );

  const validationErrors = useMemo(
    () => validateCustomerDetails(customer),
    [customer]
  );
  const hasValidationErrors = Object.keys(validationErrors).length > 0;

  const upiDeepLink = useMemo(
    () => buildUpiDeepLink(pricing.advance, bookingId),
    [pricing.advance, bookingId]
  );

  const whatsappMessage = useMemo(
    () =>
      buildWhatsAppBookingMessage({
        bookingId,
        occasion,
        carType,
        carColorName: carColor.name,
        packageTier,
        extras,
        customer,
        pricing,
        upiTransactionId: upiTxnId,
      }),
    [
      bookingId,
      occasion,
      carType,
      carColor.name,
      packageTier,
      extras,
      customer,
      pricing,
      upiTxnId,
    ]
  );

  const whatsappUrl = useMemo(
    () => buildWhatsAppUrl(whatsappMessage),
    [whatsappMessage]
  );

  const handleNextFromStep3 = () => {
    setShowErrors(true);
    if (!hasValidationErrors) {
      setStep(4);
    }
  };

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(whatsappMessage);
      setCopiedMsg(true);
      setTimeout(() => setCopiedMsg(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleSaveToBackend = async () => {
    if (!authUser) {
      onRequestLogin?.();
      return;
    }
    setApiSubmitting(true);
    setApiError(null);
    try {
      const res = await bookingsApi.create({
        occasion,
        carType,
        carColor: carColor.name,
        packageTier,
        extras,
        bookingDate: customer.bookingDate,
        preferredTime: customer.preferredTime,
        fullAddress: customer.address.trim(),
        distanceKm: customer.distanceKm,
        bannerMessage: customer.bannerText.trim() || undefined,
        customizationData: { carColorHex: carColor.hex },
        upiTransactionId: upiTxnId.trim() || undefined,
      });
      setBookingId(res.booking.bookingNumber);
      setApiSavedBookingNumber(res.booking.bookingNumber);
    } catch (err) {
      setApiError(
        err instanceof ApiClientError
          ? err.message
          : 'Backend API unavailable — you can still dispatch via WhatsApp below.'
      );
    } finally {
      setApiSubmitting(false);
    }
  };

  return (
    <section
      id="booking"
      className="bg-[#151515] text-[#F5F1E9] py-24 md:py-32 border-t border-white/10"
    >
      <div className="mx-auto max-w-7xl px-6 lg:px-10">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
          <div>
            <p className="font-mono-tech text-xs uppercase tracking-[0.25em] text-[#C7A56B] mb-3">
              Reserve Your Slot
            </p>
            <h2 className="font-serif-display text-4xl md:text-5xl font-semibold tracking-tight">
              Book your doorstep celebration.
            </h2>
          </div>

          {/* Step Indicator */}
          <div className="flex items-center gap-2 sm:gap-3">
            {STEPS.map((s) => {
              const active = step === s.num;
              const completed = step > s.num;
              return (
                <button
                  key={s.num}
                  type="button"
                  onClick={() => {
                    if (s.num < step || (s.num === 4 && !hasValidationErrors)) {
                      setStep(s.num as 1 | 2 | 3 | 4);
                    }
                  }}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                    active
                      ? 'border-[#C7A56B] bg-[#C7A56B]/15 text-[#F5F1E9]'
                      : completed
                        ? 'border-white/20 bg-[#0B0B0B] text-[#C7A56B]'
                        : 'border-white/10 bg-[#0B0B0B]/50 text-[#858585]'
                  }`}
                >
                  <span className="font-mono-tech">0{s.num}</span>
                  <span className="hidden sm:inline">{s.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Step Form */}
          <div className="lg:col-span-8 bg-[#0B0B0B] border border-white/10 rounded-xl p-6 md:p-9">
            {/* STEP 1: OCCASION & CAR */}
            {step === 1 && (
              <div className="space-y-8">
                <div>
                  <h3 className="font-serif-display text-2xl font-semibold mb-1">
                    Step 1 — Choose Occasion & Vehicle
                  </h3>
                  <p className="text-sm text-[#858585]">
                    Select the celebration and your car silhouette.
                  </p>
                </div>

                <div>
                  <label className="block font-mono-tech text-xs uppercase tracking-widest text-[#858585] mb-3">
                    Occasion
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {OCCASIONS.map((occ) => {
                      const active = occasion === occ.id;
                      return (
                        <button
                          key={occ.id}
                          type="button"
                          onClick={() => onOccasionChange(occ.id)}
                          className={`p-4 rounded-lg border text-left transition-all cursor-pointer ${
                            active
                              ? 'border-[#C7A56B] bg-[#C7A56B]/10'
                              : 'border-white/10 bg-[#151515] hover:border-white/25'
                          }`}
                        >
                          <div className="font-semibold text-base text-[#F5F1E9]">
                            {occ.label}
                          </div>
                          <div className="text-xs text-[#858585] mt-1">
                            From {formatINR(occ.packages[0].prices[carType])}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block font-mono-tech text-xs uppercase tracking-widest text-[#858585] mb-3">
                    Vehicle Model
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {CAR_MODELS.map((model) => (
                      <button
                        key={model.id}
                        type="button"
                        onClick={() => onCarTypeChange(model.id)}
                        className={`p-4 rounded-lg border text-left transition-all cursor-pointer ${
                          carType === model.id
                            ? 'border-[#C7A56B] bg-[#C7A56B]/10'
                            : 'border-white/10 bg-[#151515] hover:border-white/25'
                        }`}
                      >
                        <div className="font-semibold uppercase text-sm">
                          {model.label}
                        </div>
                        <div className="text-xs text-[#858585] mt-1">
                          {model.category} · {model.examples}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="px-6 py-3 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <span>Continue to Package</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 2: PACKAGE & EXTRAS */}
            {step === 2 && (
              <div className="space-y-8">
                <div>
                  <h3 className="font-serif-display text-2xl font-semibold mb-1">
                    Step 2 — Package & Optional Extras
                  </h3>
                  <p className="text-sm text-[#858585]">
                    {occasionCfg.label} packages for {getCarModelInfo(carType).label}.
                  </p>
                </div>

                <div className="space-y-3">
                  {occasionCfg.packages.map((pkg) => {
                    const active = packageTier === pkg.tier;
                    return (
                      <button
                        key={pkg.tier}
                        type="button"
                        onClick={() => onPackageTierChange(pkg.tier)}
                        className={`w-full p-5 rounded-lg border text-left flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-all cursor-pointer ${
                          active
                            ? 'border-[#C7A56B] bg-[#C7A56B]/10'
                            : 'border-white/10 bg-[#151515] hover:border-white/25'
                        }`}
                      >
                        <div>
                          <div className="font-semibold text-base text-[#F5F1E9] flex items-center gap-2">
                            {pkg.name}
                            {pkg.recommended && (
                              <span className="text-[10px] font-mono-tech uppercase px-2 py-0.5 rounded bg-[#C7A56B] text-[#0B0B0B]">
                                Recommended
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#858585] mt-1">
                            {pkg.inclusions.slice(0, 3).join(' · ')}
                          </p>
                        </div>
                        <span className="font-mono-tech text-lg text-[#C7A56B] shrink-0">
                          {formatINR(pkg.prices[carType])}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div>
                  <label className="block font-mono-tech text-xs uppercase tracking-widest text-[#858585] mb-3">
                    Optional Add-Ons (Select Multiple)
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {OPTIONAL_EXTRAS.map((extra) => {
                      const selected = extras.includes(extra.id);
                      return (
                        <button
                          key={extra.id}
                          type="button"
                          onClick={() => onToggleExtra(extra.id)}
                          className={`p-4 rounded-lg border text-left flex items-start justify-between gap-3 transition-all cursor-pointer ${
                            selected
                              ? 'border-[#C7A56B] bg-[#C7A56B]/10'
                              : 'border-white/10 bg-[#151515] hover:border-white/25'
                          }`}
                        >
                          <div>
                            <div className="text-sm font-medium text-[#F5F1E9]">
                              {extra.name}
                            </div>
                            <div className="text-xs text-[#858585] mt-1">
                              {extra.description}
                            </div>
                            <div className="font-mono-tech text-xs text-[#C7A56B] mt-2">
                              +{formatINR(extra.price)}
                            </div>
                          </div>
                          <div
                            className={`h-5 w-5 rounded border flex items-center justify-center shrink-0 mt-0.5 ${
                              selected
                                ? 'bg-[#C7A56B] border-[#C7A56B] text-[#0B0B0B]'
                                : 'border-white/25'
                            }`}
                          >
                            {selected && <Check className="h-3.5 w-3.5" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live Slot Availability Banner (when backend connected) */}
                {matchingSlot && (
                  <div
                    className={`p-3 rounded-lg border text-xs flex items-center justify-between ${
                      matchingSlot.isAvailable
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-red-500/10 border-red-500/30 text-red-300'
                    }`}
                  >
                    <span>
                      Slot {matchingSlot.startTime}–{matchingSlot.endTime}:{' '}
                      {matchingSlot.isAvailable
                        ? `${matchingSlot.remainingCapacity} of ${matchingSlot.maxBookings} slots available`
                        : matchingSlot.isBlackout
                          ? 'Blackout date/slot'
                          : 'Slot fully booked'}
                    </span>
                  </div>
                )}

                <div className="pt-4 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="px-5 py-3 rounded-lg border border-white/15 text-sm text-[#F5F1E9] inline-flex items-center gap-2 hover:border-white/35 cursor-pointer"
                  >
                    <ArrowLeft className="h-4 w-4" /> Back
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="px-6 py-3 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <span>Customer Details</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 3: CUSTOMER DETAILS */}
            {step === 3 && (
              <div className="space-y-6">
                <div>
                  <h3 className="font-serif-display text-2xl font-semibold mb-1">
                    Step 3 — Schedule & Doorstep Address
                  </h3>
                  <p className="text-sm text-[#858585]">
                    Ahmedabad doorstep service. First 8 km from city centre are free.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label
                      htmlFor="fullName"
                      className="block text-xs uppercase tracking-wider text-[#858585] mb-2"
                    >
                      Full Name *
                    </label>
                    <input
                      id="fullName"
                      type="text"
                      value={customer.fullName}
                      onChange={(e) =>
                        onCustomerChange({ ...customer, fullName: e.target.value })
                      }
                      placeholder="e.g. Aarav Patel"
                      className="w-full rounded-lg bg-[#151515] border border-white/15 px-4 py-3 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                    />
                    {showErrors && validationErrors.fullName && (
                      <p className="text-xs text-red-400 mt-1.5 flex items-center gap-1">
                        <AlertCircle className="h-3.5 w-3.5" />
                        {validationErrors.fullName}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="whatsappNumber"
                      className="block text-xs uppercase tracking-wider text-[#858585] mb-2"
                    >
                      WhatsApp Number (10-digit Indian) *
                    </label>
                    <input
                      id="whatsappNumber"
                      type="tel"
                      maxLength={10}
                      value={customer.whatsappNumber}
                      onChange={(e) =>
                        onCustomerChange({
                          ...customer,
                          whatsappNumber: e.target.value.replace(/\D/g, ''),
                        })
                      }
                      placeholder="9876543210"
                      className="w-full rounded-lg bg-[#151515] border border-white/15 px-4 py-3 text-sm font-mono-tech text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                    />
                    {showErrors && validationErrors.whatsappNumber && (
                      <p className="text-xs text-red-400 mt-1.5 flex items-center gap-1">
                        <AlertCircle className="h-3.5 w-3.5" />
                        {validationErrors.whatsappNumber}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="bookingDate"
                      className="block text-xs uppercase tracking-wider text-[#858585] mb-2"
                    >
                      Booking Date *
                    </label>
                    <input
                      id="bookingDate"
                      type="date"
                      min={getTodayDateString()}
                      value={customer.bookingDate}
                      onChange={(e) =>
                        onCustomerChange({ ...customer, bookingDate: e.target.value })
                      }
                      className="w-full rounded-lg bg-[#151515] border border-white/15 px-4 py-3 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                    />
                    {showErrors && validationErrors.bookingDate && (
                      <p className="text-xs text-red-400 mt-1.5 flex items-center gap-1">
                        <AlertCircle className="h-3.5 w-3.5" />
                        {validationErrors.bookingDate}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="preferredTime"
                      className="block text-xs uppercase tracking-wider text-[#858585] mb-2"
                    >
                      Preferred Time *
                    </label>
                    <input
                      id="preferredTime"
                      type="time"
                      value={customer.preferredTime}
                      onChange={(e) =>
                        onCustomerChange({
                          ...customer,
                          preferredTime: e.target.value,
                        })
                      }
                      className="w-full rounded-lg bg-[#151515] border border-white/15 px-4 py-3 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                    />
                    {showErrors && validationErrors.preferredTime && (
                      <p className="text-xs text-red-400 mt-1.5 flex items-center gap-1">
                        <AlertCircle className="h-3.5 w-3.5" />
                        {validationErrors.preferredTime}
                      </p>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="address"
                    className="block text-xs uppercase tracking-wider text-[#858585] mb-2"
                  >
                    Full Ahmedabad Address with Landmark *
                  </label>
                  <textarea
                    id="address"
                    rows={3}
                    value={customer.address}
                    onChange={(e) =>
                      onCustomerChange({ ...customer, address: e.target.value })
                    }
                    placeholder="House/Flat No., Society/Apartment, Road, Landmark (e.g. Near Prahlad Nagar Garden, Ahmedabad)"
                    className="w-full rounded-lg bg-[#151515] border border-white/15 px-4 py-3 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                  />
                  {showErrors && validationErrors.address && (
                    <p className="text-xs text-red-400 mt-1.5 flex items-center gap-1">
                      <AlertCircle className="h-3.5 w-3.5" />
                      {validationErrors.address}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label
                      htmlFor="distanceKm"
                      className="block text-xs uppercase tracking-wider text-[#858585] mb-2"
                    >
                      Distance from City Centre (km)
                    </label>
                    <input
                      id="distanceKm"
                      type="number"
                      min={0}
                      max={100}
                      value={customer.distanceKm}
                      onChange={(e) =>
                        onCustomerChange({
                          ...customer,
                          distanceKm: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full rounded-lg bg-[#151515] border border-white/15 px-4 py-3 text-sm font-mono-tech text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                    />
                    <p className="text-[11px] text-[#858585] mt-1">
                      First 8 km free · ₹10/km thereafter
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="bannerText"
                      className="block text-xs uppercase tracking-wider text-[#858585] mb-2"
                    >
                      Optional Banner Name / Message
                    </label>
                    <input
                      id="bannerText"
                      type="text"
                      value={customer.bannerText}
                      onChange={(e) =>
                        onCustomerChange({ ...customer, bannerText: e.target.value })
                      }
                      placeholder="e.g. Happy Birthday Riya!"
                      className="w-full rounded-lg bg-[#151515] border border-white/15 px-4 py-3 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                    />
                  </div>
                </div>

                {/* Live Slot Availability Banner (when backend connected) */}
                {matchingSlot && (
                  <div
                    className={`p-3 rounded-lg border text-xs flex items-center justify-between ${
                      matchingSlot.isAvailable
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-red-500/10 border-red-500/30 text-red-300'
                    }`}
                  >
                    <span>
                      Slot {matchingSlot.startTime}–{matchingSlot.endTime}:{' '}
                      {matchingSlot.isAvailable
                        ? `${matchingSlot.remainingCapacity} of ${matchingSlot.maxBookings} slots available`
                        : matchingSlot.isBlackout
                          ? 'Blackout date/slot'
                          : 'Slot fully booked'}
                    </span>
                  </div>
                )}

                <div className="pt-4 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="px-5 py-3 rounded-lg border border-white/15 text-sm text-[#F5F1E9] inline-flex items-center gap-2 hover:border-white/35 cursor-pointer"
                  >
                    <ArrowLeft className="h-4 w-4" /> Back
                  </button>
                  <button
                    type="button"
                    onClick={handleNextFromStep3}
                    className="px-6 py-3 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <span>Proceed to Payment</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 4: PAYMENT & WHATSAPP CONFIRMATION */}
            {step === 4 && (
              <div className="space-y-7">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-5 border-b border-white/10">
                  <div>
                    <span className="font-mono-tech text-xs uppercase tracking-widest text-[#C7A56B]">
                      Booking Reference
                    </span>
                    <h3 className="font-mono-tech text-2xl font-semibold text-[#F5F1E9] mt-1">
                      {bookingId}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBookingId(generateBookingId())}
                    className="text-xs text-[#858585] hover:text-[#C7A56B] underline cursor-pointer"
                  >
                    Regenerate ID
                  </button>
                </div>

                {/* Advance & Balance Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="p-4 rounded-lg bg-[#151515] border border-white/10">
                    <div className="text-xs text-[#858585]">Total Amount</div>
                    <div className="font-mono-tech text-xl font-semibold mt-1">
                      {formatINR(pricing.total)}
                    </div>
                  </div>
                  <div className="p-4 rounded-lg bg-[#C7A56B]/10 border border-[#C7A56B]">
                    <div className="text-xs text-[#C7A56B]">30% Advance Now</div>
                    <div className="font-mono-tech text-xl font-semibold text-[#C7A56B] mt-1">
                      {formatINR(pricing.advance)}
                    </div>
                  </div>
                  <div className="p-4 rounded-lg bg-[#151515] border border-white/10">
                    <div className="text-xs text-[#858585]">Remaining Balance</div>
                    <div className="font-mono-tech text-xl font-semibold mt-1">
                      {formatINR(pricing.balance)}
                    </div>
                  </div>
                </div>

                {/* UPI QR & App Button */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center p-6 rounded-xl bg-[#151515] border border-white/10">
                  <div className="md:col-span-5 flex flex-col items-center">
                    <div className="p-3 bg-white rounded-xl">
                      <QRCodeSVG value={upiDeepLink} size={160} level="M" />
                    </div>
                    <p className="font-mono-tech text-xs text-[#C7A56B] mt-3">
                      {BRAND.upiId}
                    </p>
                  </div>

                  <div className="md:col-span-7 space-y-4">
                    <div>
                      <h4 className="text-base font-semibold text-[#F5F1E9]">
                        Pay {formatINR(pricing.advance)} Advance via UPI
                      </h4>
                      <p className="text-xs text-[#858585] mt-1 leading-relaxed">
                        Scan the QR code or tap the UPI button below on mobile to pay{' '}
                        {BRAND.name}.
                      </p>
                    </div>

                    <a
                      href={upiDeepLink}
                      className="w-full py-3 px-4 rounded-lg bg-white text-[#0B0B0B] hover:bg-[#F5F1E9] text-xs font-semibold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors"
                    >
                      <Smartphone className="h-4 w-4" />
                      <span>Pay {formatINR(pricing.advance)} with UPI App</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>

                    <div>
                      <label
                        htmlFor="upiTxnId"
                        className="block text-xs uppercase tracking-wider text-[#858585] mb-1.5"
                      >
                        Optional UPI Transaction / UTR ID
                      </label>
                      <input
                        id="upiTxnId"
                        type="text"
                        value={upiTxnId}
                        onChange={(e) => setUpiTxnId(e.target.value)}
                        placeholder="e.g. 432198765432"
                        className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-3.5 py-2.5 text-sm font-mono-tech text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                      />
                    </div>
                  </div>
                </div>

                {/* WhatsApp Consent */}
                <label className="flex items-start gap-3 p-3.5 rounded-lg bg-[#151515] border border-white/10 text-xs text-[#F5F1E9]/85 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={whatsappConsent}
                    onChange={(e) => setWhatsappConsent(e.target.checked)}
                    className="mt-0.5 accent-[#C7A56B]"
                  />
                  <span>
                    I consent to receive booking confirmation, payment verification, and
                    reminder updates on WhatsApp (+91 {customer.whatsappNumber || '...'}).
                  </span>
                </label>

                {/* Backend Account Booking Status / Action */}
                <div className="p-4 rounded-lg bg-[#151515] border border-white/10 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs">
                      <div className="font-semibold text-[#F5F1E9]">
                        {authUser
                          ? `Signed in as ${authUser.fullName}`
                          : 'Want to track this booking in your account?'}
                      </div>
                      <div className="text-[#858585] mt-0.5">
                        {authUser
                          ? 'Save directly to PostgreSQL with server-side slot reservation.'
                          : 'Sign in to save bookings to your dashboard, or dispatch via WhatsApp below.'}
                      </div>
                    </div>
                    {authUser ? (
                      <button
                        type="button"
                        disabled={apiSubmitting || Boolean(apiSavedBookingNumber)}
                        onClick={handleSaveToBackend}
                        className="px-4 py-2 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-xs font-semibold cursor-pointer disabled:opacity-60"
                      >
                        {apiSavedBookingNumber
                          ? `Saved (${apiSavedBookingNumber})`
                          : apiSubmitting
                            ? 'Saving...'
                            : 'Submit to Account'}
                      </button>
                    ) : (
                      onRequestLogin && (
                        <button
                          type="button"
                          onClick={onRequestLogin}
                          className="px-4 py-2 rounded-lg border border-[#C7A56B]/50 text-[#C7A56B] text-xs font-medium hover:bg-[#C7A56B]/10 cursor-pointer"
                        >
                          Sign In / Sign Up
                        </button>
                      )
                    )}
                  </div>
                  {apiError && (
                    <p className="text-xs text-red-400">{apiError}</p>
                  )}
                  {apiSavedBookingNumber && (
                    <p className="text-xs text-emerald-300">
                      Booking {apiSavedBookingNumber} saved to database with server-verified pricing.
                    </p>
                  )}
                </div>

                {/* Important Confirmation Notice */}
                <div className="p-4 rounded-lg bg-[#C7A56B]/10 border border-[#C7A56B]/40 flex items-start gap-3">
                  <CheckCircle2 className="h-5 w-5 text-[#C7A56B] shrink-0 mt-0.5" />
                  <div className="text-xs text-[#F5F1E9]/90 leading-relaxed">
                    <strong>Manual WhatsApp Dispatch Required:</strong> Clicking the button
                    below opens WhatsApp with your pre-filled booking summary. You must{' '}
                    <strong>press Send in WhatsApp</strong> to deliver it to{' '}
                    {BRAND.whatsappDisplay}. Your booking is{' '}
                    <strong>confirmed only after {BRAND.name} responds</strong>.
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="px-5 py-3 rounded-lg border border-white/15 text-sm text-[#F5F1E9] inline-flex items-center gap-2 hover:border-white/35 cursor-pointer"
                  >
                    <ArrowLeft className="h-4 w-4" /> Edit Details
                  </button>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleCopyMessage}
                      className="px-4 py-3 rounded-lg border border-white/15 text-xs font-medium text-[#F5F1E9] inline-flex items-center gap-2 hover:border-[#C7A56B] cursor-pointer"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>{copiedMsg ? 'Copied!' : 'Copy Summary'}</span>
                    </button>

                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        onBookingDispatched?.({
                          bookingId,
                          customerName: customer.fullName.trim(),
                          customerPhone: customer.whatsappNumber.replace(/\D/g, ''),
                          occasion: occasionCfg.label,
                          packageName: packageCfg.name,
                          carType,
                          bookingDate: customer.bookingDate,
                          preferredTime: customer.preferredTime,
                          total: pricing.total,
                          advance: pricing.advance,
                          upiTransactionId: upiTxnId.trim() || undefined,
                          whatsappConsent,
                          status: 'submitted',
                          paymentVerified: false,
                          createdAt: new Date().toISOString(),
                        });
                      }}
                      className="px-6 py-3 rounded-lg bg-[#25D366] hover:bg-[#22C35E] text-[#0B0B0B] text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                    >
                      <MessageCircle className="h-4 w-4" />
                      <span>Send Booking on WhatsApp</span>
                    </a>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right: Instant Pricing Breakdown */}
          <aside className="lg:col-span-4 bg-[#0B0B0B] border border-white/10 rounded-xl p-6 md:p-7 sticky top-24">
            <p className="font-mono-tech text-xs uppercase tracking-[0.2em] text-[#C7A56B] mb-4">
              Instant Quote Breakdown
            </p>

            <div className="space-y-3 text-sm pb-5 border-b border-white/10">
              <div className="flex justify-between">
                <span className="text-[#858585]">Occasion & Vehicle</span>
                <span className="font-medium text-[#F5F1E9]">
                  {occasionCfg.label} ({getCarModelInfo(carType).label})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#858585]">Package ({packageCfg.name})</span>
                <span className="font-mono-tech">{formatINR(pricing.packagePrice)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#858585]">Extras ({extras.length})</span>
                <span className="font-mono-tech">{formatINR(pricing.extrasTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#858585]">
                  Travel ({customer.distanceKm} km
                  {pricing.billableKm > 0 ? `, ${pricing.billableKm} km extra` : ', free'})
                </span>
                <span className="font-mono-tech">{formatINR(pricing.travelCharge)}</span>
              </div>
            </div>

            <div className="py-4 space-y-2.5 text-sm border-b border-white/10">
              <div className="flex justify-between font-medium">
                <span>Subtotal</span>
                <span className="font-mono-tech">{formatINR(pricing.subtotal)}</span>
              </div>

              {pricing.surcharges.length > 0 ? (
                pricing.surcharges.map((s) => (
                  <div key={s.id} className="flex justify-between text-xs text-[#C7A56B]">
                    <span>{s.label}</span>
                    <span className="font-mono-tech">+{formatINR(s.amount)}</span>
                  </div>
                ))
              ) : (
                <div className="text-xs text-[#858585]">No surcharges applied</div>
              )}
            </div>

            <div className="pt-5 space-y-2">
              <div className="flex items-baseline justify-between">
                <span className="text-base font-semibold">Total</span>
                <span className="font-mono-tech text-2xl font-semibold text-[#F5F1E9]">
                  {formatINR(pricing.total)}
                </span>
              </div>
              <div className="flex justify-between text-xs text-[#C7A56B]">
                <span>30% Advance</span>
                <span className="font-mono-tech">{formatINR(pricing.advance)}</span>
              </div>
              <div className="flex justify-between text-xs text-[#858585]">
                <span>Balance at Doorstep</span>
                <span className="font-mono-tech">{formatINR(pricing.balance)}</span>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}

