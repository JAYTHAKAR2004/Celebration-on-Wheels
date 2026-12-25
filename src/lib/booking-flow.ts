import {
  ApiClientError,
  generateIdempotencyKey,
} from './api';
import type { CatalogPackageView } from './catalog';
import { getPackagePriceForVehicle } from './catalog';
import type {
  ApiAvailabilitySlot,
  ApiBooking,
  ApiPricingBreakdown,
} from '../types/api';
import type { CarType, ExtraId, OccasionId, PackageTier } from '../types/booking';

const IST_TIMEZONE = 'Asia/Kolkata';

const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const istTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: IST_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  hourCycle: 'h23',
});

/**
 * Returns today's calendar date (YYYY-MM-DD) in Asia/Kolkata (IST),
 * independent of the browser's local timezone.
 */
export function getIstDateString(now: Date = new Date()): string {
  return istDateFormatter.format(now);
}

/**
 * Returns the current 24-hour time (HH:mm) in Asia/Kolkata (IST),
 * independent of the browser's local timezone.
 */
export function getIstTimeString(now: Date = new Date()): string {
  const formatted = istTimeFormatter.format(now);
  // Guard against environments that format midnight as "24:xx"
  return formatted.startsWith('24:') ? `00:${formatted.slice(3)}` : formatted;
}

/**
 * Returns true if the slot's start time has already passed (or is in a past date)
 * in Asia/Kolkata (IST). Future slots on the same date return false.
 */
export function isSlotStartInPastIst(
  slot: Pick<ApiAvailabilitySlot, 'date' | 'startTime'>,
  now: Date = new Date()
): boolean {
  const todayIst = getIstDateString(now);
  if (slot.date < todayIst) {
    return true;
  }
  if (slot.date > todayIst) {
    return false;
  }
  const currentTimeIst = getIstTimeString(now);
  return slot.startTime <= currentTimeIst;
}

export function getSlotKey(slot: ApiAvailabilitySlot): string {
  return slot.id ?? `${slot.date}|${slot.startTime}|${slot.endTime}`;
}

export function isSlotSelectable(
  slot: ApiAvailabilitySlot,
  now: Date = new Date()
): boolean {
  return (
    slot.isAvailable &&
    !slot.isBlackout &&
    slot.isActive &&
    slot.remainingCapacity > 0 &&
    !isSlotStartInPastIst(slot, now)
  );
}

export function formatSlotWindow(
  slot: Pick<ApiAvailabilitySlot, 'startTime' | 'endTime'>
): string {
  return `${slot.startTime} – ${slot.endTime}`;
}

/**
 * Monotonic sequence guard to discard stale out-of-order async responses.
 */
export function createLatestRequestGuard() {
  let latestId = 0;
  return {
    next(): number {
      latestId += 1;
      return latestId;
    },
    isLatest(id: number): boolean {
      return id === latestId;
    },
    invalidate(): void {
      latestId += 1;
    },
  };
}

/**
 * Manages stable Idempotency-Key reuse for retries of the same logical booking,
 * while generating a fresh key when the customer modifies inputs or starts a new booking.
 */
export function createIdempotencyManager(prefix = 'booking') {
  let activeFingerprint: string | null = null;
  let activeKey: string | null = null;

  return {
    getKeyForPayload(fingerprint: string): string {
      if (activeFingerprint === fingerprint && activeKey) {
        return activeKey;
      }
      activeFingerprint = fingerprint;
      activeKey = generateIdempotencyKey(prefix);
      return activeKey;
    },
    getCurrentKey(): string | null {
      return activeKey;
    },
    reset(): void {
      activeFingerprint = null;
      activeKey = null;
    },
  };
}

export interface QuotePayloadInput {
  selectedPackage: CatalogPackageView | null;
  occasion: OccasionId;
  packageTier: PackageTier;
  carType: CarType;
  extras: ExtraId[];
  distanceKm: number;
  bookingDate: string;
  selectedSlot: ApiAvailabilitySlot | null;
  now?: Date;
}

export interface QuoteRequestDto {
  packageId?: string;
  occasion?: OccasionId;
  packageTier?: PackageTier;
  carType: CarType;
  extras: ExtraId[];
  distanceKm: number;
  bookingDate: string;
  slotId?: string;
  preferredTime?: string;
}

/**
 * Builds the exact POST /api/v1/bookings/quote request DTO.
 * Returns null if required fields (package, valid vehicle price, date, or selectable slot) are incomplete.
 */
export function buildQuoteRequestPayload(
  input: QuotePayloadInput
): QuoteRequestDto | null {
  if (!input.selectedPackage || !input.bookingDate || !input.selectedSlot) {
    return null;
  }
  if (!isSlotSelectable(input.selectedSlot, input.now)) {
    return null;
  }
  if (getPackagePriceForVehicle(input.selectedPackage, input.carType) === null) {
    return null;
  }

  const safeDistance =
    Number.isFinite(input.distanceKm) && input.distanceKm >= 0
      ? Math.min(100, input.distanceKm)
      : 5;

  const dto: QuoteRequestDto = {
    occasion: input.selectedPackage.occasion,
    packageTier: input.selectedPackage.tier,
    carType: input.carType,
    extras: Array.from(new Set(input.extras)),
    distanceKm: safeDistance,
    bookingDate: input.bookingDate,
    preferredTime: input.selectedSlot.startTime,
  };

  if (input.selectedPackage.id) {
    dto.packageId = input.selectedPackage.id;
  }
  if (input.selectedSlot.id) {
    dto.slotId = input.selectedSlot.id;
  }

  return dto;
}

export interface CreateBookingPayloadInput extends QuotePayloadInput {
  carColorName?: string;
  carColorHex?: string;
  fullAddress: string;
  landmark?: string;
  bannerMessage?: string;
}

export interface CreateBookingRequestDto {
  packageId?: string;
  occasion?: OccasionId;
  packageTier?: PackageTier;
  carType: CarType;
  carColor?: string;
  extras: ExtraId[];
  bookingDate: string;
  slotId?: string;
  preferredTime?: string;
  fullAddress: string;
  landmark?: string;
  distanceKm: number;
  bannerMessage?: string;
  customizationData?: Record<string, unknown>;
}

/**
 * Builds the exact POST /api/v1/bookings request DTO matching backend createBookingSchema.
 */
export function buildCreateBookingPayload(
  input: CreateBookingPayloadInput
): CreateBookingRequestDto | null {
  const base = buildQuoteRequestPayload(input);
  if (!base) return null;

  const trimmedAddress = input.fullAddress.trim();
  const trimmedLandmark = input.landmark?.trim();
  const trimmedBanner = input.bannerMessage?.trim();
  const trimmedColor = input.carColorName?.trim();

  const dto: CreateBookingRequestDto = {
    ...base,
    fullAddress: trimmedAddress,
  };

  if (trimmedColor) {
    dto.carColor = trimmedColor;
  }
  if (trimmedLandmark) {
    dto.landmark = trimmedLandmark;
  }
  if (trimmedBanner) {
    dto.bannerMessage = trimmedBanner;
  }
  if (input.carColorHex) {
    dto.customizationData = { carColorHex: input.carColorHex };
  }

  return dto;
}

/**
 * Deterministic fingerprint over the logical booking DTO so identical retries
 * reuse the exact same Idempotency-Key while modified bookings get a new key.
 */
export function computeBookingSubmissionFingerprint(
  dto: CreateBookingRequestDto
): string {
  const normalized = {
    packageId: dto.packageId ?? null,
    occasion: dto.occasion ?? null,
    packageTier: dto.packageTier ?? null,
    carType: dto.carType,
    carColor: dto.carColor ?? null,
    extras: [...dto.extras].sort(),
    bookingDate: dto.bookingDate,
    slotId: dto.slotId ?? null,
    preferredTime: dto.preferredTime ?? null,
    fullAddress: dto.fullAddress,
    landmark: dto.landmark ?? null,
    distanceKm: dto.distanceKm,
    bannerMessage: dto.bannerMessage ?? null,
    customizationData: dto.customizationData ?? null,
  };
  return JSON.stringify(normalized);
}

/**
 * Deterministic signature over explicit user-editable draft inputs.
 * Uses `selectedSlotKey` (explicit user choice) rather than the time-filtered
 * `selectedSlot` object so clock ticks crossing a slot start boundary never
 * count as a user edit or invalidate a pending ambiguous retry snapshot.
 */
export function computeUserDraftSignature(input: {
  packageKey: string | null;
  occasion: OccasionId;
  packageTier: PackageTier;
  carType: CarType;
  carColorName: string;
  carColorHex: string;
  extras: ExtraId[];
  distanceKm: number;
  bookingDate: string;
  selectedSlotKey: string | null;
  fullAddress: string;
  landmark: string;
  bannerMessage: string;
}): string {
  return JSON.stringify({
    packageKey: input.packageKey,
    occasion: input.occasion,
    packageTier: input.packageTier,
    carType: input.carType,
    carColorName: input.carColorName,
    carColorHex: input.carColorHex,
    extras: [...input.extras].sort(),
    distanceKm: input.distanceKm,
    bookingDate: input.bookingDate,
    selectedSlotKey: input.selectedSlotKey,
    fullAddress: input.fullAddress.trim(),
    landmark: input.landmark.trim(),
    bannerMessage: input.bannerMessage.trim(),
  });
}

export interface BookingFormValidationErrors {
  package?: string;
  carType?: string;
  bookingDate?: string;
  slot?: string;
  address?: string;
  distanceKm?: string;
  bannerMessage?: string;
}

export function validateBookingStepInputs(
  input: {
    selectedPackage: CatalogPackageView | null;
    carType: CarType;
    bookingDate: string;
    selectedSlot: ApiAvailabilitySlot | null;
    fullAddress: string;
    distanceKm: number;
    bannerMessage?: string;
  },
  now: Date = new Date()
): BookingFormValidationErrors {
  const errors: BookingFormValidationErrors = {};

  if (!input.selectedPackage) {
    errors.package = 'Please select an available decoration package.';
  } else if (getPackagePriceForVehicle(input.selectedPackage, input.carType) === null) {
    errors.carType = 'Selected vehicle type is not available for this package.';
  }

  const todayIst = getIstDateString(now);
  if (!input.bookingDate) {
    errors.bookingDate = 'Please select a booking date.';
  } else if (!/^\d{4}-\d{2}-\d{2}$/.test(input.bookingDate)) {
    errors.bookingDate = 'Booking date must be in YYYY-MM-DD format.';
  } else if (input.bookingDate < todayIst) {
    errors.bookingDate = 'Booking date cannot be in the past.';
  }

  if (!input.selectedSlot) {
    errors.slot = 'Please select an available time slot.';
  } else if (isSlotStartInPastIst(input.selectedSlot, now)) {
    errors.slot = 'The selected time slot has already passed. Please choose an upcoming slot.';
  } else if (!isSlotSelectable(input.selectedSlot, now)) {
    errors.slot = 'The selected time slot is no longer available. Please choose another.';
  }

  const trimmedAddr = input.fullAddress.trim();
  if (trimmedAddr.length < 10) {
    errors.address =
      'Please enter your full Ahmedabad address with landmark (at least 10 characters).';
  } else if (trimmedAddr.length > 500) {
    errors.address = 'Address cannot exceed 500 characters.';
  }

  if (!Number.isFinite(input.distanceKm) || input.distanceKm < 0 || input.distanceKm > 100) {
    errors.distanceKm = 'Distance must be between 0 and 100 km.';
  }

  if (input.bannerMessage && input.bannerMessage.trim().length > 200) {
    errors.bannerMessage = 'Banner message cannot exceed 200 characters.';
  }

  return errors;
}

export function extractApiValidationErrors(err: unknown): {
  summary: string;
  fieldErrors: Record<string, string>;
} {
  if (!(err instanceof ApiClientError)) {
    return {
      summary: 'An unexpected error occurred. Please try again.',
      fieldErrors: {},
    };
  }

  const fieldErrors: Record<string, string> = {};
  if (err.details && typeof err.details === 'object') {
    for (const [rawKey, rawVal] of Object.entries(err.details)) {
      const normalizedKey = rawKey.replace(/^body\./, '');
      if (Array.isArray(rawVal) && typeof rawVal[0] === 'string') {
        fieldErrors[normalizedKey] = rawVal[0];
      } else if (typeof rawVal === 'string') {
        fieldErrors[normalizedKey] = rawVal;
      }
    }
  }

  const firstFieldMsg = Object.values(fieldErrors)[0];
  return {
    summary:
      err.code === 'VALIDATION_ERROR' && firstFieldMsg
        ? firstFieldMsg
        : err.message,
    fieldErrors,
  };
}

export function isSlotUnavailableApiError(err: unknown): boolean {
  if (!(err instanceof ApiClientError)) return false;
  if (err.code === 'AVAILABILITY_ERROR') return true;
  if (err.status === 409) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('slot') ||
      msg.includes('blackout') ||
      msg.includes('capacity') ||
      msg.includes('booked') ||
      msg.includes('available')
    );
  }
  return false;
}

export function isRetryableNetworkError(err: unknown): boolean {
  if (!(err instanceof ApiClientError)) return false;
  return (
    err.code === 'REQUEST_TIMEOUT' ||
    err.code === 'NETWORK_ERROR' ||
    err.status === 408 ||
    err.status === 0 ||
    err.status >= 500
  );
}

export function isAuthExpiredError(err: unknown): boolean {
  return err instanceof ApiClientError && err.status === 401;
}

export function hasAuthoritativePriceChanged(
  quoted: ApiPricingBreakdown | null,
  confirmedBooking: Pick<ApiBooking, 'totalAmount' | 'advanceAmount'>
): boolean {
  if (!quoted) return false;
  return (
    quoted.total !== confirmedBooking.totalAmount ||
    quoted.advance !== confirmedBooking.advanceAmount
  );
}

export interface PendingSubmissionSnapshot {
  dto: CreateBookingRequestDto;
  idempotencyKey: string;
  fingerprint: string;
  quotedSnapshot: ApiPricingBreakdown;
  userId: string;
}

export type BookingSubmissionOutcome =
  | { status: 'ignored_duplicate' }
  | {
      status: 'confirmed';
      booking: ApiBooking;
      previousQuote: ApiPricingBreakdown;
      priceChanged: boolean;
      idempotencyReplayed: boolean;
    }
  | {
      status: 'slot_unavailable_precheck';
      message: string;
    }
  | {
      status: 'slot_unavailable';
      message: string;
    }
  | {
      status: 'auth_expired';
      message: string;
      hasPendingAmbiguousRetry: boolean;
    }
  | {
      status: 'retryable_error';
      message: string;
      idempotencyKey: string;
    }
  | {
      status: 'validation_error';
      summary: string;
      fieldErrors: Record<string, string>;
    };

export interface BookingSubmissionExecuteParams {
  userId: string;
  isRetry: boolean;
  selectedSlot: ApiAvailabilitySlot | null;
  quotedSnapshot: ApiPricingBreakdown;
  buildDtoForSlot: (slot: ApiAvailabilitySlot) => CreateBookingRequestDto | null;
  refreshSlots: () => Promise<ApiAvailabilitySlot[] | null>;
  createBooking: (
    dto: CreateBookingRequestDto,
    options: { idempotencyKey: string }
  ) => Promise<{ booking: ApiBooking; idempotencyReplayed: boolean }>;
  now?: Date;
}

/**
 * Single authoritative coordinator for booking submission, pending snapshot persistence,
 * and idempotency key lifecycle.
 *
 * - On an explicit retry of an ambiguous timeout/network/5xx failure (`isRetry: true`),
 *   replays the exact stored `dto` and `idempotencyKey` without calling `refreshSlots()`
 *   or mutating `slotId` (preventing duplicate bookings after lazy slot creation).
 * - On definite rejections (400 validation, 409 slot unavailable), clears the pending snapshot.
 * - On user change or draft change, invalidates both pending snapshot and idempotency key.
 */
export function createBookingSubmissionCoordinator(prefix = 'booking') {
  const idempotency = createIdempotencyManager(prefix);
  let pending: PendingSubmissionSnapshot | null = null;
  let inFlight = false;

  const resetAll = () => {
    pending = null;
    idempotency.reset();
  };

  return {
    getPending(): PendingSubmissionSnapshot | null {
      return pending;
    },

    isInFlight(): boolean {
      return inFlight;
    },

    reset: resetAll,

    invalidateIfUserChanged(currentUserId: string | null): boolean {
      if (pending && pending.userId !== currentUserId) {
        resetAll();
        return true;
      }
      if (!currentUserId) {
        idempotency.reset();
      }
      return false;
    },

    invalidateIfDraftChanged(currentDraftFingerprint: string | null): boolean {
      if (pending && pending.fingerprint !== currentDraftFingerprint) {
        resetAll();
        return true;
      }
      return false;
    },

    async execute(
      params: BookingSubmissionExecuteParams
    ): Promise<BookingSubmissionOutcome> {
      if (inFlight) {
        return { status: 'ignored_duplicate' };
      }

      inFlight = true;
      try {
        let snapshot: PendingSubmissionSnapshot;
        const canReplayPending =
          params.isRetry && pending !== null && pending.userId === params.userId;

        if (canReplayPending && pending) {
          // Exact replay: DO NOT refreshSlots(), DO NOT rebuild DTO, DO NOT alter slotId or key
          snapshot = pending;
        } else {
          // Fresh booking submission: verify availability before building DTO
          const evalNow = params.now ?? new Date();
          const latestSlots = await params.refreshSlots();
          let verifiedSlot = params.selectedSlot;

          if (latestSlots && params.selectedSlot) {
            const refreshedMatch = latestSlots.find(
              (s) =>
                (params.selectedSlot?.id && s.id === params.selectedSlot.id) ||
                (s.startTime === params.selectedSlot?.startTime &&
                  s.endTime === params.selectedSlot?.endTime)
            );
            if (!refreshedMatch || !isSlotSelectable(refreshedMatch, evalNow)) {
              resetAll();
              return {
                status: 'slot_unavailable_precheck',
                message:
                  'Your selected time slot just became unavailable. Please choose another open slot.',
              };
            }
            verifiedSlot = refreshedMatch;
          }

          if (!verifiedSlot || !isSlotSelectable(verifiedSlot, evalNow)) {
            resetAll();
            return {
              status: 'slot_unavailable_precheck',
              message: 'Please select an available upcoming time slot.',
            };
          }

          const dto = params.buildDtoForSlot(verifiedSlot);
          if (!dto) {
            resetAll();
            return {
              status: 'validation_error',
              summary: 'Booking details are incomplete. Please review your selections.',
              fieldErrors: {},
            };
          }

          const fingerprint = computeBookingSubmissionFingerprint(dto);
          const idempotencyKey =
            pending &&
            pending.userId === params.userId &&
            pending.fingerprint === fingerprint
              ? pending.idempotencyKey
              : idempotency.getKeyForPayload(fingerprint);

          snapshot = {
            dto,
            idempotencyKey,
            fingerprint,
            quotedSnapshot: params.quotedSnapshot,
            userId: params.userId,
          };

          // Persist exact snapshot BEFORE calling createBooking
          pending = snapshot;
        }

        const res = await params.createBooking(snapshot.dto, {
          idempotencyKey: snapshot.idempotencyKey,
        });

        const priceChanged = hasAuthoritativePriceChanged(
          snapshot.quotedSnapshot,
          res.booking
        );
        const previousQuote = snapshot.quotedSnapshot;

        resetAll();

        return {
          status: 'confirmed',
          booking: res.booking,
          previousQuote,
          priceChanged,
          idempotencyReplayed: res.idempotencyReplayed,
        };
      } catch (err: unknown) {
        if (isAuthExpiredError(err)) {
          // Keep pending snapshot if this was a retry of an ambiguous outcome so same user can safely retry after signing back in
          const hasPendingAmbiguousRetry = Boolean(
            pending && pending.userId === params.userId && params.isRetry
          );
          if (!hasPendingAmbiguousRetry) {
            resetAll();
          }
          return {
            status: 'auth_expired',
            message:
              'Your session has expired. Please sign in again to complete your booking.',
            hasPendingAmbiguousRetry,
          };
        }

        if (isSlotUnavailableApiError(err)) {
          resetAll();
          return {
            status: 'slot_unavailable',
            message:
              err instanceof Error
                ? `${err.message} Availability has been refreshed — please select another slot.`
                : 'Selected slot is no longer available. Please choose another slot.',
          };
        }

        if (isRetryableNetworkError(err)) {
          // Preserve pending snapshot & idempotency key for exact safe retry!
          const parsed = extractApiValidationErrors(err);
          return {
            status: 'retryable_error',
            message: parsed.summary,
            idempotencyKey: pending?.idempotencyKey ?? '',
          };
        }

        // Definite 400 validation or non-retryable client error
        resetAll();
        const parsed = extractApiValidationErrors(err);
        return {
          status: 'validation_error',
          summary: parsed.summary,
          fieldErrors: parsed.fieldErrors,
        };
      } finally {
        inFlight = false;
      }
    },
  };
}
