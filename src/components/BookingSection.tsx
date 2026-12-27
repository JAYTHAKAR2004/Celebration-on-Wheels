import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Lock,
  MapPin,
  RefreshCw,
} from 'lucide-react';
import { useAvailabilitySlots } from '../hooks/useAvailabilitySlots';
import { useBookingQuote } from '../hooks/useBookingQuote';
import {
  bookingsApi,
  usersApi,
  type ApiAddress,
  type ApiAvailabilitySlot,
  type ApiBooking,
  type ApiPricingBreakdown,
  type ApiUser,
} from '../lib/api';
import {
  buildCreateBookingPayload,
  buildQuoteRequestPayload,
  computeUserDraftSignature,
  createBookingSubmissionCoordinator,
  formatSlotWindow,
  getIstDateString,
  getSlotKey,
  isSlotSelectable,
  validateBookingStepInputs,
} from '../lib/booking-flow';
import {
  SUPPORTED_VEHICLES,
  getPackagePriceForVehicle,
  getStartingPriceForOccasion,
  getSupportedVehicleMeta,
  isSupportedExtraId,
  type CatalogView,
} from '../lib/catalog';
import { formatINR } from '../lib/pricing';
import type {
  CarColorOption,
  CarType,
  CustomerDetails,
  ExtraId,
  OccasionId,
  PackageTier,
} from '../types/booking';
import type { LocalBookingRecord } from '../types/notification';
import { AvailabilitySlotPicker } from './booking/AvailabilitySlotPicker';
import { BookingConfirmationCard } from './booking/BookingConfirmationCard';
import { BookingQuoteSummary } from './booking/BookingQuoteSummary';
import { EmptyState, ErrorState, LoadingState } from './ui/AsyncState';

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
  onOpenAccount?: () => void;
  catalog: CatalogView | null;
  catalogLoading: boolean;
  catalogError: string | null;
  onRetryCatalog: () => void;
}

const STEPS = [
  { num: 1, label: 'Occasion' },
  { num: 2, label: 'Package' },
  { num: 3, label: 'Schedule' },
  { num: 4, label: 'Confirm' },
] as const;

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
  onOpenAccount,
  catalog,
  catalogLoading,
  catalogError,
  onRetryCatalog,
}: BookingSectionProps) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [landmark, setLandmark] = useState('');
  const [selectedSlotKey, setSelectedSlotKey] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);

  // Saved addresses for signed-in users
  const [savedAddresses, setSavedAddresses] = useState<ApiAddress[]>([]);

  // Submission & confirmation state
  const [submitting, setSubmitting] = useState(false);
  const coordinatorRef = useRef(createBookingSubmissionCoordinator('booking'));
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitFieldErrors, setSubmitFieldErrors] = useState<Record<string, string>>({});
  const [retryableFailure, setRetryableFailure] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [slotEvalNow, setSlotEvalNow] = useState<Date>(() => new Date());

  const [confirmedBooking, setConfirmedBooking] = useState<{
    booking: ApiBooking;
    previousQuote: ApiPricingBreakdown | null;
    priceChanged: boolean;
    idempotencyReplayed: boolean;
  } | null>(null);

  // Live catalog resolution
  const activeOccasionGroup = useMemo(() => {
    if (!catalog || catalog.occasions.length === 0) return null;
    return catalog.occasions.find((o) => o.id === occasion) ?? catalog.occasions[0];
  }, [catalog, occasion]);

  const selectedPackage = useMemo(() => {
    if (!activeOccasionGroup) return null;
    return (
      activeOccasionGroup.packages.find((p) => p.tier === packageTier) ??
      activeOccasionGroup.packages[0] ??
      null
    );
  }, [activeOccasionGroup, packageTier]);

  const catalogExtras = useMemo(() => catalog?.extras ?? [], [catalog]);

  // Filter selected extras to only those present in the live catalog
  const activeExtraIds = useMemo(() => {
    if (catalogExtras.length === 0) return [] as ExtraId[];
    const availableIds = new Set(catalogExtras.map((e) => e.id));
    return extras.filter((id) => availableIds.has(id));
  }, [catalogExtras, extras]);

  // Live availability slots for chosen date
  const {
    slots,
    loading: slotsLoading,
    error: slotsError,
    refresh: refreshSlots,
  } = useAvailabilitySlots(customer.bookingDate);

  // Re-evaluate IST time-sensitive slot eligibility when slots update or user visits Step 3
  useEffect(() => {
    setSlotEvalNow(new Date());
  }, [slots, step]);

  // Resolve currently selected slot object; automatically clear if unavailable or past in IST
  const selectedSlot: ApiAvailabilitySlot | null = useMemo(() => {
    if (!selectedSlotKey) return null;
    const found = slots.find((s) => getSlotKey(s) === selectedSlotKey) ?? null;
    if (!found || !isSlotSelectable(found, slotEvalNow)) return null;
    return found;
  }, [slots, selectedSlotKey, slotEvalNow]);

  // Reset slot selection when booking date changes
  useEffect(() => {
    setSelectedSlotKey(null);
  }, [customer.bookingDate]);

  // Auto-select the first available upcoming IST slot if user hasn't picked one yet
  // (never mutate selectedSlotKey while a pending ambiguous retry exists)
  useEffect(() => {
    if (slotsLoading || slots.length === 0) return;
    if (coordinatorRef.current.getPending()) return;
    if (selectedSlotKey) {
      const existing = slots.find((s) => getSlotKey(s) === selectedSlotKey);
      if (existing && isSlotSelectable(existing, slotEvalNow)) return;
    }
    const matchingPref = customer.preferredTime
      ? slots.find(
          (s) =>
            isSlotSelectable(s, slotEvalNow) &&
            customer.preferredTime >= s.startTime &&
            customer.preferredTime < s.endTime
        )
      : undefined;
    const nextSlot =
      matchingPref ?? slots.find((s) => isSlotSelectable(s, slotEvalNow)) ?? null;
    if (nextSlot) {
      setSelectedSlotKey(getSlotKey(nextSlot));
    } else {
      setSelectedSlotKey(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slots, slotsLoading, slotEvalNow]);

  // Load saved customer addresses & invalidate pending submission if user changed
  useEffect(() => {
    const invalidated = coordinatorRef.current.invalidateIfUserChanged(
      authUser?.id ?? null
    );
    if (invalidated) {
      setRetryableFailure(false);
      setSubmitError(null);
      setSubmitFieldErrors({});
    }
    if (authUser) {
      setSessionExpired(false);
    }

    if (!authUser) {
      setSavedAddresses([]);
      return;
    }
    let cancelled = false;
    usersApi
      .listAddresses()
      .then((res) => {
        if (!cancelled) setSavedAddresses(res.addresses);
      })
      .catch(() => {
        if (!cancelled) setSavedAddresses([]);
      });
    return () => {
      cancelled = true;
    };
  }, [authUser]);

  // Build authoritative quote request DTO
  const quotePayload = useMemo(
    () =>
      buildQuoteRequestPayload({
        selectedPackage,
        occasion: activeOccasionGroup?.id ?? occasion,
        packageTier: selectedPackage?.tier ?? packageTier,
        carType,
        extras: activeExtraIds,
        distanceKm: customer.distanceKm,
        bookingDate: customer.bookingDate,
        selectedSlot,
        now: slotEvalNow,
      }),
    [
      selectedPackage,
      activeOccasionGroup,
      occasion,
      packageTier,
      carType,
      activeExtraIds,
      customer.distanceKm,
      customer.bookingDate,
      selectedSlot,
      slotEvalNow,
    ]
  );

  // Track user-editable draft fields using explicit `selectedSlotKey` (never the time-filtered
  // `selectedSlot`) so clock ticks crossing a slot start boundary never discard a pending retry.
  const userDraftSignature = useMemo(
    () =>
      computeUserDraftSignature({
        packageKey: selectedPackage?.key ?? null,
        occasion: activeOccasionGroup?.id ?? occasion,
        packageTier: selectedPackage?.tier ?? packageTier,
        carType,
        carColorName: carColor.name,
        carColorHex: carColor.hex,
        extras: activeExtraIds,
        distanceKm: customer.distanceKm,
        bookingDate: customer.bookingDate,
        selectedSlotKey,
        fullAddress: customer.address,
        landmark,
        bannerMessage: customer.bannerText,
      }),
    [
      selectedPackage?.key,
      selectedPackage?.tier,
      activeOccasionGroup?.id,
      occasion,
      packageTier,
      carType,
      carColor.name,
      carColor.hex,
      activeExtraIds,
      customer.distanceKm,
      customer.bookingDate,
      selectedSlotKey,
      customer.address,
      landmark,
      customer.bannerText,
    ]
  );

  const prevDraftSignatureRef = useRef<string>(userDraftSignature);
  useEffect(() => {
    if (prevDraftSignatureRef.current !== userDraftSignature) {
      prevDraftSignatureRef.current = userDraftSignature;
      if (coordinatorRef.current.getPending()) {
        coordinatorRef.current.reset();
        setRetryableFailure(false);
      }
    }
  }, [userDraftSignature]);

  // Live server-authoritative quotation
  const {
    quote,
    loading: quoteLoading,
    error: quoteError,
    refresh: refreshQuote,
  } = useBookingQuote(quotePayload);

  // Form validation
  const validationErrors = useMemo(
    () =>
      validateBookingStepInputs(
        {
          selectedPackage,
          carType,
          bookingDate: customer.bookingDate,
          selectedSlot,
          fullAddress: customer.address,
          distanceKm: customer.distanceKm,
          bannerMessage: customer.bannerText,
        },
        slotEvalNow
      ),
    [
      selectedPackage,
      carType,
      customer.bookingDate,
      selectedSlot,
      customer.address,
      customer.distanceKm,
      customer.bannerText,
      slotEvalNow,
    ]
  );
  const hasValidationErrors = Object.keys(validationErrors).length > 0;

  const handleSelectSlot = (slot: ApiAvailabilitySlot) => {
    setSelectedSlotKey(getSlotKey(slot));
    setSubmitError(null);
    setSubmitFieldErrors({});
    onCustomerChange({
      ...customer,
      preferredTime: slot.startTime,
    });
  };

  const handleApplySavedAddress = (addr: ApiAddress) => {
    onCustomerChange({
      ...customer,
      address: addr.fullAddress,
    });
    setLandmark(addr.landmark ?? '');
    setSubmitFieldErrors((prev) => {
      const next = { ...prev };
      delete next.fullAddress;
      return next;
    });
  };

  const handleContinueFromStep3 = () => {
    setShowErrors(true);
    setSubmitError(null);
    if (!hasValidationErrors && quote) {
      setStep(4);
    }
  };

  const handleSubmitBooking = async (isExplicitRetry = false) => {
    if (coordinatorRef.current.isInFlight()) return;

    if (!authUser) {
      onRequestLogin?.();
      return;
    }

    setShowErrors(true);
    setSubmitError(null);
    setSubmitFieldErrors({});
    setSessionExpired(false);

    const hasPendingForSameUser = Boolean(
      coordinatorRef.current.getPending()?.userId === authUser.id
    );
    const shouldReplayPending = isExplicitRetry && hasPendingForSameUser;

    if (!shouldReplayPending) {
      if (hasValidationErrors) {
        setSubmitError('Please fix the highlighted fields before confirming your booking.');
        return;
      }

      if (!quote) {
        setSubmitError(
          'A live server quotation is required before confirming. Please refresh the quotation.'
        );
        return;
      }
    }

    setSubmitting(true);
    const submitNow = new Date();
    setSlotEvalNow(submitNow);

    try {
      const outcome = await coordinatorRef.current.execute({
        userId: authUser.id,
        isRetry: shouldReplayPending,
        selectedSlot,
        quotedSnapshot:
          quote ?? coordinatorRef.current.getPending()!.quotedSnapshot,
        now: submitNow,
        refreshSlots,
        buildDtoForSlot: (slot) =>
          buildCreateBookingPayload({
            selectedPackage,
            occasion: activeOccasionGroup?.id ?? occasion,
            packageTier: selectedPackage?.tier ?? packageTier,
            carType,
            carColorName: carColor.name,
            carColorHex: carColor.hex,
            extras: activeExtraIds,
            distanceKm: customer.distanceKm,
            bookingDate: customer.bookingDate,
            selectedSlot: slot,
            fullAddress: customer.address,
            landmark,
            bannerMessage: customer.bannerText,
            now: submitNow,
          }),
        createBooking: (dto, options) => bookingsApi.create(dto, options),
      });

      if (outcome.status === 'ignored_duplicate') {
        return;
      }

      if (outcome.status === 'confirmed') {
        setRetryableFailure(false);
        setSessionExpired(false);
        setConfirmedBooking({
          booking: outcome.booking,
          previousQuote: outcome.previousQuote,
          priceChanged: outcome.priceChanged,
          idempotencyReplayed: outcome.idempotencyReplayed,
        });

        onBookingDispatched?.({
          bookingId: outcome.booking.bookingNumber,
          customerName: authUser.fullName,
          customerPhone: authUser.phone,
          occasion: activeOccasionGroup?.label ?? outcome.booking.occasion,
          packageName: selectedPackage?.name ?? outcome.booking.package?.name ?? 'Package',
          carType,
          bookingDate: outcome.booking.bookingDate.slice(0, 10),
          preferredTime: outcome.booking.bookingTime,
          total: outcome.booking.totalAmount,
          advance: outcome.booking.advanceAmount,
          whatsappConsent: true,
          status: 'submitted',
          paymentVerified: false,
          createdAt: outcome.booking.createdAt,
        });
        return;
      }

      if (outcome.status === 'slot_unavailable_precheck') {
        setRetryableFailure(false);
        setSelectedSlotKey(null);
        setSubmitError(outcome.message);
        setStep(3);
        return;
      }

      if (outcome.status === 'slot_unavailable') {
        setRetryableFailure(false);
        void refreshSlots();
        setSelectedSlotKey(null);
        setSubmitError(outcome.message);
        setStep(3);
        return;
      }

      if (outcome.status === 'auth_expired') {
        setSessionExpired(true);
        setRetryableFailure(outcome.hasPendingAmbiguousRetry);
        setSubmitError(outcome.message);
        return;
      }

      if (outcome.status === 'retryable_error') {
        setRetryableFailure(true);
        setSubmitError(outcome.message);
        return;
      }

      setRetryableFailure(false);
      setSubmitError(outcome.summary);
      setSubmitFieldErrors(outcome.fieldErrors);
    } finally {
      setSubmitting(false);
    }
  };

  const handleBookAnother = () => {
    coordinatorRef.current.reset();
    setConfirmedBooking(null);
    setSubmitError(null);
    setSubmitFieldErrors({});
    setRetryableFailure(false);
    setSessionExpired(false);
    setShowErrors(false);
    setStep(1);
    setSlotEvalNow(new Date());
    void refreshSlots();
  };

  const catalogEmpty =
    !catalogLoading && !catalogError && (!catalog || catalog.packages.length === 0);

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
          {!confirmedBooking && (
            <nav aria-label="Booking steps" className="flex items-center gap-2 sm:gap-3">
              {STEPS.map((s) => {
                const active = step === s.num;
                const completed = step > s.num;
                const canJump =
                  s.num < step || (s.num === 4 && !hasValidationErrors && Boolean(quote));
                return (
                  <button
                    key={s.num}
                    type="button"
                    disabled={!canJump && !active}
                    aria-current={active ? 'step' : undefined}
                    onClick={() => {
                      if (canJump) setStep(s.num);
                    }}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs transition-colors ${
                      active
                        ? 'border-[#C7A56B] bg-[#C7A56B]/15 text-[#F5F1E9]'
                        : completed
                          ? 'border-white/20 bg-[#0B0B0B] text-[#C7A56B] cursor-pointer'
                          : 'border-white/10 bg-[#0B0B0B]/50 text-[#858585] cursor-not-allowed'
                    }`}
                  >
                    <span className="font-mono-tech">0{s.num}</span>
                    <span className="hidden sm:inline">{s.label}</span>
                  </button>
                );
              })}
            </nav>
          )}
        </div>

        {/* Catalog Loading / Error / Empty States */}
        {catalogLoading && (
          <LoadingState label="Loading live packages and vehicle pricing…" />
        )}

        {!catalogLoading && catalogError && (
          <ErrorState
            title="Live booking catalog unavailable"
            message={catalogError}
            onRetry={onRetryCatalog}
          />
        )}

        {catalogEmpty && (
          <EmptyState
            title="No packages available for online booking"
            description="The decoration catalog is currently empty. Please refresh or check back shortly."
            action={
              <button
                type="button"
                onClick={onRetryCatalog}
                className="px-4 py-2 rounded-lg border border-[#C7A56B]/50 text-[#C7A56B] text-xs font-medium hover:bg-[#C7A56B]/10 cursor-pointer"
              >
                Retry Catalog
              </button>
            }
          />
        )}

        {/* Main Booking Experience */}
        {!catalogLoading && !catalogError && catalog && catalog.packages.length > 0 && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left: Steps or Confirmation */}
            <div className="lg:col-span-8 bg-[#0B0B0B] border border-white/10 rounded-xl p-6 md:p-9">
              {confirmedBooking ? (
                <BookingConfirmationCard
                  booking={confirmedBooking.booking}
                  previousQuote={confirmedBooking.previousQuote}
                  priceChanged={confirmedBooking.priceChanged}
                  idempotencyReplayed={confirmedBooking.idempotencyReplayed}
                  customer={
                    authUser
                      ? {
                          fullName: authUser.fullName,
                          email: authUser.email,
                          phone: authUser.phone,
                        }
                      : undefined
                  }
                  onBookingUpdated={(updated) =>
                    setConfirmedBooking((prev) =>
                      prev ? { ...prev, booking: updated } : prev
                    )
                  }
                  onOpenAccount={onOpenAccount}
                  onBookAnother={handleBookAnother}
                />
              ) : (
                <>
                  {/* STEP 1: OCCASION & VEHICLE */}
                  {step === 1 && (
                    <div className="space-y-8">
                      <div>
                        <h3 className="font-serif-display text-2xl font-semibold mb-1">
                          Step 1 — Choose Occasion & Vehicle
                        </h3>
                        <p className="text-sm text-[#858585]">
                          Select your celebration and vehicle model. Live prices update from the server catalog.
                        </p>
                      </div>

                      <div>
                        <label className="block font-mono-tech text-xs uppercase tracking-widest text-[#858585] mb-3">
                          Occasion
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {catalog.occasions.map((occ) => {
                            const active = activeOccasionGroup?.id === occ.id;
                            const startingPrice = getStartingPriceForOccasion(occ, carType);
                            return (
                              <button
                                key={occ.id}
                                type="button"
                                aria-pressed={active}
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
                                <div className="text-xs text-[#858585] mt-1 font-mono-tech">
                                  {startingPrice !== null
                                    ? `From ${formatINR(startingPrice)}`
                                    : 'Select a supported vehicle'}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <label className="block font-mono-tech text-xs uppercase tracking-widest text-[#858585] mb-3">
                          Supported Vehicle Model
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {SUPPORTED_VEHICLES.map((model) => {
                            const supportedByCatalog = catalog.supportedCarTypes.includes(
                              model.id
                            );
                            const pkgPrice = getPackagePriceForVehicle(
                              selectedPackage,
                              model.id
                            );
                            const selectable = supportedByCatalog && pkgPrice !== null;
                            const active = carType === model.id;

                            return (
                              <button
                                key={model.id}
                                type="button"
                                disabled={!selectable}
                                aria-pressed={active}
                                onClick={() => {
                                  if (selectable) onCarTypeChange(model.id);
                                }}
                                className={`p-4 rounded-lg border text-left transition-all ${
                                  !selectable
                                    ? 'border-white/5 bg-[#151515]/40 text-[#858585]/60 cursor-not-allowed'
                                    : active
                                      ? 'border-[#C7A56B] bg-[#C7A56B]/10 cursor-pointer'
                                      : 'border-white/10 bg-[#151515] hover:border-white/25 cursor-pointer'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold uppercase text-sm">
                                    {model.label}
                                  </span>
                                  {pkgPrice !== null ? (
                                    <span className="font-mono-tech text-xs text-[#C7A56B]">
                                      {formatINR(pkgPrice)}
                                    </span>
                                  ) : (
                                    <span className="text-[11px] text-rose-300/80">
                                      Unavailable
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-[#858585] mt-1">
                                  {model.category} · {model.examples}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="pt-4 flex justify-end">
                        <button
                          type="button"
                          disabled={
                            !selectedPackage ||
                            getPackagePriceForVehicle(selectedPackage, carType) === null
                          }
                          onClick={() => setStep(2)}
                          className="px-6 py-3 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <span>Continue to Package</span>
                          <ArrowRight className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* STEP 2: PACKAGE & EXTRAS */}
                  {step === 2 && activeOccasionGroup && (
                    <div className="space-y-8">
                      <div>
                        <h3 className="font-serif-display text-2xl font-semibold mb-1">
                          Step 2 — Package & Optional Extras
                        </h3>
                        <p className="text-sm text-[#858585]">
                          {activeOccasionGroup.label} packages for{' '}
                          {getSupportedVehicleMeta(carType).label}.
                        </p>
                      </div>

                      <div className="space-y-3">
                        {activeOccasionGroup.packages.map((pkg) => {
                          const price = getPackagePriceForVehicle(pkg, carType);
                          const active = selectedPackage?.key === pkg.key;
                          const disabled = price === null;
                          return (
                            <button
                              key={pkg.key}
                              type="button"
                              disabled={disabled}
                              aria-pressed={active}
                              onClick={() => onPackageTierChange(pkg.tier)}
                              className={`w-full p-5 rounded-lg border text-left flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-all ${
                                disabled
                                  ? 'border-white/5 bg-[#151515]/40 opacity-60 cursor-not-allowed'
                                  : active
                                    ? 'border-[#C7A56B] bg-[#C7A56B]/10 cursor-pointer'
                                    : 'border-white/10 bg-[#151515] hover:border-white/25 cursor-pointer'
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
                                <p className="text-xs text-[#858585] mt-1">{pkg.subtitle}</p>
                                <p className="text-xs text-[#F5F1E9]/70 mt-1.5">
                                  {pkg.inclusions.slice(0, 3).join(' · ')}
                                </p>
                              </div>
                              <span className="font-mono-tech text-lg text-[#C7A56B] shrink-0">
                                {price !== null ? formatINR(price) : 'Unavailable'}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <div>
                        <label className="block font-mono-tech text-xs uppercase tracking-widest text-[#858585] mb-3">
                          Optional Add-Ons (Select Multiple)
                        </label>
                        {catalogExtras.length === 0 ? (
                          <p className="text-xs text-[#858585] p-4 rounded-lg bg-[#151515] border border-white/10">
                            No optional add-ons are currently active in the catalog.
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {catalogExtras.map((extra) => {
                              const validId = isSupportedExtraId(extra.id) ? extra.id : null;
                              const selected = validId ? activeExtraIds.includes(validId) : false;
                              return (
                                <button
                                  key={extra.dbId ?? extra.id}
                                  type="button"
                                  disabled={!validId}
                                  aria-pressed={selected}
                                  onClick={() => {
                                    if (validId) onToggleExtra(validId);
                                  }}
                                  className={`p-4 rounded-lg border text-left flex items-start justify-between gap-3 transition-all ${
                                    !validId
                                      ? 'border-white/5 bg-[#151515]/40 opacity-50 cursor-not-allowed'
                                      : selected
                                        ? 'border-[#C7A56B] bg-[#C7A56B]/10 cursor-pointer'
                                        : 'border-white/10 bg-[#151515] hover:border-white/25 cursor-pointer'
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
                        )}
                      </div>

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
                          <span>Schedule & Address</span>
                          <ArrowRight className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* STEP 3: SCHEDULE, AVAILABILITY & ADDRESS */}
                  {step === 3 && (
                    <div className="space-y-6">
                      <div>
                        <h3 className="font-serif-display text-2xl font-semibold mb-1">
                          Step 3 — Live Slot & Doorstep Address
                        </h3>
                        <p className="text-sm text-[#858585]">
                          Choose your celebration date, pick an open time slot, and enter your Ahmedabad doorstep address.
                        </p>
                      </div>

                      {submitError && (
                        <ErrorState
                          title="Please update your selection"
                          message={submitError}
                        />
                      )}

                      {/* Date Selection */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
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
                            min={getIstDateString(slotEvalNow)}
                            value={customer.bookingDate}
                            onChange={(e) =>
                              onCustomerChange({
                                ...customer,
                                bookingDate: e.target.value,
                              })
                            }
                            className="w-full rounded-lg bg-[#151515] border border-white/15 px-4 py-3 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                          />
                          {showErrors &&
                            (validationErrors.bookingDate ||
                              submitFieldErrors.bookingDate) && (
                              <p className="text-xs text-rose-400 mt-1.5 flex items-center gap-1">
                                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                                {submitFieldErrors.bookingDate ||
                                  validationErrors.bookingDate}
                              </p>
                            )}
                        </div>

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
                                distanceKm: Math.min(
                                  100,
                                  Math.max(0, Number(e.target.value) || 0)
                                ),
                              })
                            }
                            className="w-full rounded-lg bg-[#151515] border border-white/15 px-4 py-3 text-sm font-mono-tech text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                          />
                          <p className="text-[11px] text-[#858585] mt-1">
                            First 8 km free · ₹10/km thereafter (max 100 km)
                          </p>
                        </div>
                      </div>

                      {/* Live Availability Slot Picker */}
                      <div>
                        <AvailabilitySlotPicker
                          bookingDate={customer.bookingDate}
                          slots={slots}
                          selectedSlotKey={selectedSlot ? getSlotKey(selectedSlot) : null}
                          onSelectSlot={handleSelectSlot}
                          loading={slotsLoading}
                          error={slotsError}
                          now={slotEvalNow}
                          onRetry={() => {
                            setSlotEvalNow(new Date());
                            void refreshSlots();
                          }}
                        />
                        {showErrors &&
                          (validationErrors.slot || submitFieldErrors.preferredTime) && (
                            <p className="text-xs text-rose-400 mt-2 flex items-center gap-1">
                              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                              {submitFieldErrors.preferredTime || validationErrors.slot}
                            </p>
                          )}
                      </div>

                      {/* Saved Account Addresses Quick-Fill */}
                      {savedAddresses.length > 0 && (
                        <div className="space-y-2">
                          <span className="block text-xs uppercase tracking-wider text-[#858585]">
                            Saved Account Addresses
                          </span>
                          <div className="flex flex-wrap gap-2">
                            {savedAddresses.map((addr) => (
                              <button
                                key={addr.id}
                                type="button"
                                onClick={() => handleApplySavedAddress(addr)}
                                className="px-3 py-1.5 rounded-lg border border-white/15 bg-[#151515] hover:border-[#C7A56B] text-xs text-[#F5F1E9] inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <MapPin className="h-3.5 w-3.5 text-[#C7A56B]" />
                                <span>{addr.label}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Address & Landmark */}
                      <div>
                        <label
                          htmlFor="address"
                          className="block text-xs uppercase tracking-wider text-[#858585] mb-2"
                        >
                          Full Ahmedabad Address *
                        </label>
                        <textarea
                          id="address"
                          rows={3}
                          value={customer.address}
                          onChange={(e) =>
                            onCustomerChange({ ...customer, address: e.target.value })
                          }
                          placeholder="House/Flat No., Society/Apartment, Road, Area (e.g. Prahlad Nagar, Ahmedabad)"
                          className="w-full rounded-lg bg-[#151515] border border-white/15 px-4 py-3 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                        />
                        {showErrors &&
                          (validationErrors.address || submitFieldErrors.fullAddress) && (
                            <p className="text-xs text-rose-400 mt-1.5 flex items-center gap-1">
                              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                              {submitFieldErrors.fullAddress || validationErrors.address}
                            </p>
                          )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                        <div>
                          <label
                            htmlFor="landmark"
                            className="block text-xs uppercase tracking-wider text-[#858585] mb-2"
                          >
                            Landmark (Optional)
                          </label>
                          <input
                            id="landmark"
                            type="text"
                            maxLength={200}
                            value={landmark}
                            onChange={(e) => setLandmark(e.target.value)}
                            placeholder="e.g. Near Prahlad Nagar Garden"
                            className="w-full rounded-lg bg-[#151515] border border-white/15 px-4 py-3 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                          />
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
                            maxLength={200}
                            value={customer.bannerText}
                            onChange={(e) =>
                              onCustomerChange({
                                ...customer,
                                bannerText: e.target.value,
                              })
                            }
                            placeholder="e.g. Happy Birthday Riya!"
                            className="w-full rounded-lg bg-[#151515] border border-white/15 px-4 py-3 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                          />
                        </div>
                      </div>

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
                          disabled={slotsLoading || quoteLoading}
                          onClick={handleContinueFromStep3}
                          className="px-6 py-3 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                        >
                          <span>Review & Confirm</span>
                          <ArrowRight className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* STEP 4: REVIEW & AUTHORITATIVE BOOKING CREATION */}
                  {step === 4 && (
                    <div className="space-y-6">
                      <div>
                        <h3 className="font-serif-display text-2xl font-semibold mb-1">
                          Step 4 — Review & Reserve Booking
                        </h3>
                        <p className="text-sm text-[#858585]">
                          Confirm your details below. Pricing is locked authoritatively by the server at confirmation.
                        </p>
                      </div>

                      {/* Review Summary */}
                      <div className="p-5 rounded-xl bg-[#151515] border border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                        <div>
                          <span className="text-[#858585] uppercase tracking-wider">
                            Celebration & Package
                          </span>
                          <p className="text-sm text-[#F5F1E9] font-medium mt-1">
                            {activeOccasionGroup?.label} · {selectedPackage?.name}
                          </p>
                        </div>
                        <div>
                          <span className="text-[#858585] uppercase tracking-wider">
                            Vehicle & Preview Paint
                          </span>
                          <p className="text-sm text-[#F5F1E9] font-medium mt-1">
                            {getSupportedVehicleMeta(carType).label} · {carColor.name}
                          </p>
                        </div>
                        <div>
                          <span className="text-[#858585] uppercase tracking-wider">
                            Date & Reserved Slot
                          </span>
                          <p className="font-mono-tech text-sm text-[#F5F1E9] mt-1">
                            {customer.bookingDate} ·{' '}
                            {selectedSlot ? formatSlotWindow(selectedSlot) : 'Not selected'}
                          </p>
                        </div>
                        <div>
                          <span className="text-[#858585] uppercase tracking-wider">
                            Selected Add-Ons
                          </span>
                          <p className="text-sm text-[#F5F1E9] mt-1">
                            {activeExtraIds.length > 0
                              ? activeExtraIds
                                  .map(
                                    (id) =>
                                      catalogExtras.find((e) => e.id === id)?.name ?? id
                                  )
                                  .join(', ')
                              : 'None'}
                          </p>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="text-[#858585] uppercase tracking-wider">
                            Doorstep Address
                          </span>
                          <p className="text-sm text-[#F5F1E9] mt-1">
                            {customer.address.trim()}
                            {landmark.trim() ? ` (Landmark: ${landmark.trim()})` : ''} ·{' '}
                            {customer.distanceKm} km
                          </p>
                        </div>
                        {customer.bannerText.trim() && (
                          <div className="sm:col-span-2">
                            <span className="text-[#858585] uppercase tracking-wider">
                              Banner Message
                            </span>
                            <p className="text-sm text-[#F5F1E9] mt-1">
                              {customer.bannerText.trim()}
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Authentication Gate */}
                      {!authUser ? (
                        <div className="p-5 rounded-xl bg-[#C7A56B]/10 border border-[#C7A56B]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="flex items-start gap-3">
                            <Lock className="h-5 w-5 text-[#C7A56B] shrink-0 mt-0.5" />
                            <div className="text-xs space-y-1">
                              <p className="font-semibold text-[#F5F1E9] text-sm">
                                Sign in required to reserve your slot
                              </p>
                              <p className="text-[#F5F1E9]/80 leading-relaxed">
                                Creating a booking requires a verified customer account so we can lock your slot and track your order.
                              </p>
                            </div>
                          </div>
                          {onRequestLogin && (
                            <button
                              type="button"
                              onClick={onRequestLogin}
                              className="px-5 py-2.5 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-xs font-semibold shrink-0 cursor-pointer"
                            >
                              Sign In / Sign Up
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="p-4 rounded-lg bg-[#151515] border border-white/10 text-xs flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="text-[#858585]">Booking as </span>
                            <span className="text-[#F5F1E9] font-medium">
                              {authUser.fullName}
                            </span>
                            <span className="text-[#858585]"> (+91 {authUser.phone})</span>
                          </div>
                          <span className="font-mono-tech text-[11px] text-[#C7A56B]">
                            Idempotency-Protected Submission
                          </span>
                        </div>
                      )}

                      {/* Session Expired (401) Banner */}
                      {sessionExpired && (
                        <div
                          role="alert"
                          className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div className="text-xs space-y-1 text-amber-100">
                            <p className="font-semibold text-amber-200">
                              Session expired — please sign in again
                            </p>
                            <p className="text-amber-100/85">
                              {submitError ||
                                'Your session expired before the booking could be submitted. Sign in again and then click Confirm to continue.'}
                            </p>
                          </div>
                          {onRequestLogin && (
                            <button
                              type="button"
                              onClick={onRequestLogin}
                              className="px-4 py-2 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-xs font-semibold shrink-0 cursor-pointer"
                            >
                              Sign In Again
                            </button>
                          )}
                        </div>
                      )}

                      {/* Error Banner (with safe same-key retry guidance on timeout/network failure) */}
                      {submitError && !sessionExpired && (
                        <ErrorState
                          title={
                            retryableFailure
                              ? 'Connection interrupted — safe retry ready'
                              : 'Unable to complete booking'
                          }
                          message={
                            retryableFailure
                              ? `${submitError} Retrying will replay the exact same booking payload and idempotency key without creating a duplicate booking.`
                              : submitError
                          }
                          onRetry={
                            retryableFailure
                              ? () => void handleSubmitBooking(true)
                              : undefined
                          }
                        />
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => setStep(3)}
                          className="px-5 py-3 rounded-lg border border-white/15 text-sm text-[#F5F1E9] inline-flex items-center gap-2 hover:border-white/35 cursor-pointer disabled:opacity-50"
                        >
                          <ArrowLeft className="h-4 w-4" /> Edit Details
                        </button>

                        <button
                          type="button"
                          disabled={
                            submitting ||
                            !authUser ||
                            (!retryableFailure && (!quote || quoteLoading || hasValidationErrors))
                          }
                          onClick={() => void handleSubmitBooking(retryableFailure)}
                          className="px-7 py-3.5 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {submitting && (
                            <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                          )}
                          <span>
                            {submitting
                              ? 'Reserving Slot…'
                              : retryableFailure
                                ? 'Retry Booking Safely'
                                : 'Confirm & Reserve Booking'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Right: Server-Authoritative Quotation */}
            <BookingQuoteSummary
              occasionLabel={activeOccasionGroup?.label ?? occasion}
              selectedPackage={selectedPackage}
              carType={carType}
              extrasCount={activeExtraIds.length}
              bookingDate={customer.bookingDate}
              selectedSlot={selectedSlot}
              distanceKm={customer.distanceKm}
              quote={quote}
              loading={quoteLoading}
              error={quoteError}
              onRetry={refreshQuote}
            />
          </div>
        )}
      </div>
    </section>
  );
}
