import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AvailabilitySlotPicker } from '../components/booking/AvailabilitySlotPicker';
import { BookingConfirmationCard } from '../components/booking/BookingConfirmationCard';
import { BookingQuoteSummary } from '../components/booking/BookingQuoteSummary';
import {
  ApiClientError,
  bookingsApi,
  setAccessToken,
} from './api';
import {
  buildCreateBookingPayload,
  buildQuoteRequestPayload,
  computeBookingSubmissionFingerprint,
  computeUserDraftSignature,
  createBookingSubmissionCoordinator,
  createIdempotencyManager,
  createLatestRequestGuard,
  extractApiValidationErrors,
  getIstDateString,
  getIstTimeString,
  getSlotKey,
  hasAuthoritativePriceChanged,
  isRetryableNetworkError,
  isSlotSelectable,
  isSlotStartInPastIst,
  isSlotUnavailableApiError,
  validateBookingStepInputs,
} from './booking-flow';
import {
  formatOccasionLabel,
  formatVehicleLabel,
  type CatalogPackageView,
} from './catalog';
import type {
  ApiAvailabilitySlot,
  ApiBooking,
  ApiPricingBreakdown,
} from '../types/api';

const SAMPLE_DB_PACKAGE: CatalogPackageView = {
  id: 'cpkg123456789012345678901',
  key: 'cpkg123456789012345678901',
  occasion: 'birthday',
  tier: 'tier2',
  name: 'Standard',
  subtitle: 'Balanced birthday surprise',
  inclusions: ['Balloons', 'LED lights'],
  recommended: true,
  prices: {
    sedan: 2499,
    suv: 2999,
    'tata-tiago': 2199,
  },
};

const OPEN_SLOT: ApiAvailabilitySlot = {
  id: 'cslot12345678901234567890',
  date: '2026-12-30',
  startTime: '15:00',
  endTime: '18:00',
  maxBookings: 3,
  currentBookings: 1,
  remainingCapacity: 2,
  isActive: true,
  isBlackout: false,
  isAvailable: true,
};

const FULL_SLOT: ApiAvailabilitySlot = {
  id: 'cslot99999999999999999999',
  date: '2026-12-30',
  startTime: '18:00',
  endTime: '21:00',
  maxBookings: 3,
  currentBookings: 3,
  remainingCapacity: 0,
  isActive: true,
  isBlackout: false,
  isAvailable: false,
};

const BLACKOUT_SLOT: ApiAvailabilitySlot = {
  date: '2026-12-30',
  startTime: '21:00',
  endTime: '23:59',
  maxBookings: 2,
  currentBookings: 0,
  remainingCapacity: 2,
  isActive: true,
  isBlackout: true,
  blackoutReason: 'Private event blackout',
  isAvailable: false,
};

const SAMPLE_QUOTE: ApiPricingBreakdown = {
  packagePrice: 2499,
  extrasTotal: 299,
  travelCharge: 20,
  billableKm: 2,
  subtotal: 2818,
  surcharges: [
    {
      id: 'weekend',
      label: 'Weekend Surcharge (+15%)',
      rate: 0.15,
      amount: 423,
    },
  ],
  surchargeTotal: 423,
  total: 3241,
  advance: 972,
  balance: 2269,
};

const SAMPLE_BOOKING: ApiBooking = {
  id: 'cbook12345678901234567890',
  bookingNumber: 'COW-7X9K2P',
  occasion: 'birthday',
  carType: 'sedan',
  bookingDate: '2026-12-30T00:00:00.000Z',
  bookingTime: '15:00',
  fullAddress: '12 Prahlad Nagar Road, Ahmedabad',
  landmark: 'Near Garden',
  distanceKm: 10,
  subtotal: 2818,
  travelCharge: 20,
  surchargeTotal: 423,
  totalAmount: 3241,
  advanceAmount: 972,
  balanceAmount: 2269,
  bookingStatus: 'PENDING',
  paymentStatus: 'UNPAID',
  createdAt: '2026-12-25T18:00:00.000Z',
};

function mockJsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('Phase 6.2 — Availability, Server Quotes & Booking Creation', () => {
  afterEach(() => {
    setAccessToken(null);
    vi.restoreAllMocks();
  });

  describe('Availability Slots', () => {
    it('classifies open, fully booked, and blackout slots accurately and renders states', () => {
      expect(isSlotSelectable(OPEN_SLOT)).toBe(true);
      expect(isSlotSelectable(FULL_SLOT)).toBe(false);
      expect(isSlotSelectable(BLACKOUT_SLOT)).toBe(false);

      const html = renderToStaticMarkup(
        createElement(AvailabilitySlotPicker, {
          bookingDate: '2026-12-30',
          slots: [OPEN_SLOT, FULL_SLOT, BLACKOUT_SLOT],
          selectedSlotKey: getSlotKey(OPEN_SLOT),
          onSelectSlot: vi.fn(),
          loading: false,
          error: null,
          onRetry: vi.fn(),
        })
      );

      expect(html).toContain('15:00 – 18:00');
      expect(html).toContain('2 of 3 open');
      expect(html).toContain('Fully booked');
      expect(html).toContain('Private event blackout');
      expect(html).toContain('disabled=""');
    });

    it('renders loading and API failure retry states for availability', () => {
      const loadingHtml = renderToStaticMarkup(
        createElement(AvailabilitySlotPicker, {
          bookingDate: '2026-12-30',
          slots: [],
          selectedSlotKey: null,
          onSelectSlot: vi.fn(),
          loading: true,
          error: null,
          onRetry: vi.fn(),
        })
      );
      expect(loadingHtml).toContain('Checking live slot availability');

      const errorHtml = renderToStaticMarkup(
        createElement(AvailabilitySlotPicker, {
          bookingDate: '2026-12-30',
          slots: [],
          selectedSlotKey: null,
          onSelectSlot: vi.fn(),
          loading: false,
          error: 'Availability service unreachable',
          onRetry: vi.fn(),
        })
      );
      expect(errorHtml).toContain('Could not load slot availability');
      expect(errorHtml).toContain('Availability service unreachable');
      expect(errorHtml).toContain('Retry');
    });
  });

  describe('Server-Authoritative Pricing & Stale Quote Protection', () => {
    it('builds updated quote DTOs when package, vehicle, extras, or date/slot change', () => {
      const q1 = buildQuoteRequestPayload({
        selectedPackage: SAMPLE_DB_PACKAGE,
        occasion: 'birthday',
        packageTier: 'tier2',
        carType: 'sedan',
        extras: ['extra-balloon-bunch', 'extra-balloon-bunch'],
        distanceKm: 10,
        bookingDate: '2026-12-30',
        selectedSlot: OPEN_SLOT,
      });

      expect(q1).toEqual({
        packageId: SAMPLE_DB_PACKAGE.id,
        occasion: 'birthday',
        packageTier: 'tier2',
        carType: 'sedan',
        extras: ['extra-balloon-bunch'],
        distanceKm: 10,
        bookingDate: '2026-12-30',
        slotId: OPEN_SLOT.id,
        preferredTime: '15:00',
      });

      // Vehicle change updates carType
      const q2 = buildQuoteRequestPayload({
        selectedPackage: SAMPLE_DB_PACKAGE,
        occasion: 'birthday',
        packageTier: 'tier2',
        carType: 'suv',
        extras: ['extra-balloon-bunch', 'photographer-1hr'],
        distanceKm: 12,
        bookingDate: '2026-12-31',
        selectedSlot: { ...OPEN_SLOT, id: undefined, date: '2026-12-31', startTime: '18:00', endTime: '21:00' },
      });

      expect(q2?.carType).toBe('suv');
      expect(q2?.extras).toEqual(['extra-balloon-bunch', 'photographer-1hr']);
      expect(q2?.bookingDate).toBe('2026-12-31');
      expect(q2?.preferredTime).toBe('18:00');
      expect(q2?.slotId).toBeUndefined();

      // Unavailable slot or unsupported vehicle returns null (no invalid quote request)
      expect(
        buildQuoteRequestPayload({
          selectedPackage: SAMPLE_DB_PACKAGE,
          occasion: 'birthday',
          packageTier: 'tier2',
          carType: 'sedan',
          extras: [],
          distanceKm: 5,
          bookingDate: '2026-12-30',
          selectedSlot: FULL_SLOT,
        })
      ).toBeNull();

      expect(
        buildQuoteRequestPayload({
          selectedPackage: SAMPLE_DB_PACKAGE,
          occasion: 'birthday',
          packageTier: 'tier2',
          carType: 'wagonr',
          extras: [],
          distanceKm: 5,
          bookingDate: '2026-12-30',
          selectedSlot: OPEN_SLOT,
        })
      ).toBeNull();
    });

    it('protects against out-of-order stale quote responses using LatestRequestGuard', async () => {
      const guard = createLatestRequestGuard();
      let displayedTotal: number | null = null;

      let resolveSlowFirst!: (total: number) => void;
      const slowFirst = new Promise<number>((resolve) => {
        resolveSlowFirst = resolve;
      });
      let resolveFastSecond!: (total: number) => void;
      const fastSecond = new Promise<number>((resolve) => {
        resolveFastSecond = resolve;
      });

      const req1 = guard.next();
      const p1 = slowFirst.then((val) => {
        if (guard.isLatest(req1)) displayedTotal = val;
      });

      const req2 = guard.next();
      const p2 = fastSecond.then((val) => {
        if (guard.isLatest(req2)) displayedTotal = val;
      });

      // Second (newer) quote resolves first
      resolveFastSecond(2999);
      await p2;
      expect(displayedTotal).toBe(2999);

      // First (stale) quote resolves later — MUST be discarded
      resolveSlowFirst(1499);
      await p1;
      expect(displayedTotal).toBe(2999);
    });

    it('renders authoritative quote breakdown and shows error state without stale prices on failure', () => {
      const okHtml = renderToStaticMarkup(
        createElement(BookingQuoteSummary, {
          occasionLabel: 'Birthday',
          selectedPackage: SAMPLE_DB_PACKAGE,
          carType: 'sedan',
          extrasCount: 1,
          bookingDate: '2026-12-30',
          selectedSlot: OPEN_SLOT,
          distanceKm: 10,
          quote: SAMPLE_QUOTE,
          loading: false,
          error: null,
          onRetry: vi.fn(),
        })
      );

      expect(okHtml).toContain('3,241');
      expect(okHtml).toContain('972');
      expect(okHtml).toContain('2,269');
      expect(okHtml).toContain('Weekend Surcharge (+15%)');

      const errHtml = renderToStaticMarkup(
        createElement(BookingQuoteSummary, {
          occasionLabel: 'Birthday',
          selectedPackage: SAMPLE_DB_PACKAGE,
          carType: 'sedan',
          extrasCount: 1,
          bookingDate: '2026-12-30',
          selectedSlot: OPEN_SLOT,
          distanceKm: 10,
          quote: null,
          loading: false,
          error: 'Selected decoration package is currently inactive',
          onRetry: vi.fn(),
        })
      );

      expect(errHtml).toContain('Quotation unavailable');
      expect(errHtml).toContain('Selected decoration package is currently inactive');
      expect(errHtml).toContain('Retry');
      expect(errHtml).not.toContain('3,241');
    });
  });

  describe('Booking Creation, Validation, Auth, Idempotency & Confirmation', () => {
    it('validates booking form inputs and rejects missing slot, past date, or short address', () => {
      const now = new Date('2026-12-25T10:00:00.000Z');
      const errors = validateBookingStepInputs(
        {
          selectedPackage: SAMPLE_DB_PACKAGE,
          carType: 'wagonr',
          bookingDate: '2026-12-20',
          selectedSlot: FULL_SLOT,
          fullAddress: 'Short',
          distanceKm: 150,
          bannerMessage: 'x'.repeat(201),
        },
        now
      );

      expect(errors.carType).toBeDefined();
      expect(errors.bookingDate).toContain('past');
      expect(errors.slot).toContain('no longer available');
      expect(errors.address).toContain('at least 10 characters');
      expect(errors.distanceKm).toContain('0 and 100');
      expect(errors.bannerMessage).toContain('200');
    });

    it('reuses the exact same Idempotency-Key on retry after timeout, and generates a new key on payload change or reset', async () => {
      setAccessToken('customer-jwt-token');
      const manager = createIdempotencyManager('booking');

      const dto = buildCreateBookingPayload({
        selectedPackage: SAMPLE_DB_PACKAGE,
        occasion: 'birthday',
        packageTier: 'tier2',
        carType: 'sedan',
        carColorName: 'Pearl White',
        carColorHex: '#F4F1EA',
        extras: ['extra-balloon-bunch'],
        distanceKm: 10,
        bookingDate: '2026-12-30',
        selectedSlot: OPEN_SLOT,
        fullAddress: '12 Prahlad Nagar Road, Ahmedabad',
        landmark: 'Near Garden',
        bannerMessage: 'Happy Birthday!',
      });
      expect(dto).not.toBeNull();

      const fp1 = computeBookingSubmissionFingerprint(dto!);
      const key1 = manager.getKeyForPayload(fp1);

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        // First attempt times out (AbortError -> ApiClientError 408 REQUEST_TIMEOUT)
        .mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))
        // Retry with same key succeeds with Idempotency-Replayed header
        .mockResolvedValueOnce(
          mockJsonResponse(
            { success: true, data: { booking: SAMPLE_BOOKING } },
            201,
            { 'Idempotency-Replayed': 'true' }
          )
        );

      let firstErr: unknown;
      try {
        await bookingsApi.create(dto!, { idempotencyKey: key1 });
      } catch (err) {
        firstErr = err;
      }
      expect(isRetryableNetworkError(firstErr)).toBe(true);

      // Retry same logical booking -> must receive identical key
      const keyRetry = manager.getKeyForPayload(fp1);
      expect(keyRetry).toBe(key1);

      const retryRes = await bookingsApi.create(dto!, { idempotencyKey: keyRetry });
      expect(retryRes.booking.bookingNumber).toBe('COW-7X9K2P');
      expect(retryRes.idempotencyReplayed).toBe(true);

      const sentKey1 = (fetchSpy.mock.calls[0][1]?.headers as Headers).get('Idempotency-Key');
      const sentKey2 = (fetchSpy.mock.calls[1][1]?.headers as Headers).get('Idempotency-Key');
      expect(sentKey1).toBe(key1);
      expect(sentKey2).toBe(key1);

      // Changing payload generates a brand-new key
      const fpModified = computeBookingSubmissionFingerprint({
        ...dto!,
        distanceKm: 15,
      });
      const keyModified = manager.getKeyForPayload(fpModified);
      expect(keyModified).not.toBe(key1);

      // Resetting after confirmation generates a brand-new key for next booking
      manager.reset();
      const keyAfterReset = manager.getKeyForPayload(fp1);
      expect(keyAfterReset).not.toBe(key1);
    });

    it('handles authentication-required (401), server validation (400), and slot-unavailable (409) errors cleanly', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        mockJsonResponse(
          { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } },
          401
        )
      );
      // Mock refresh failure as well
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        mockJsonResponse(
          { success: false, error: { code: 'UNAUTHORIZED', message: 'No session' } },
          401
        )
      );

      await expect(
        bookingsApi.create({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier2',
          extras: [],
          bookingDate: '2026-12-30',
          preferredTime: '15:00',
          fullAddress: '12 Prahlad Nagar Road, Ahmedabad',
          distanceKm: 5,
        })
      ).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });

      const validationErr = new ApiClientError('Validation failed', 400, 'VALIDATION_ERROR', {
        'body.fullAddress': ['Address must be at least 10 characters'],
        'body.preferredTime': ['Preferred time is outside selected slot window'],
      });
      const extracted = extractApiValidationErrors(validationErr);
      expect(extracted.summary).toBe('Address must be at least 10 characters');
      expect(extracted.fieldErrors.fullAddress).toBe('Address must be at least 10 characters');
      expect(extracted.fieldErrors.preferredTime).toBe(
        'Preferred time is outside selected slot window'
      );

      const slotErr = new ApiClientError(
        'Selected availability slot is fully booked',
        409,
        'AVAILABILITY_ERROR'
      );
      expect(isSlotUnavailableApiError(slotErr)).toBe(true);
    });

    it('renders booking confirmation with status badges, authoritative totals, and price-change notice', () => {
      const updatedBooking: ApiBooking = {
        ...SAMPLE_BOOKING,
        totalAmount: 3500,
        advanceAmount: 1050,
        balanceAmount: 2450,
      };
      expect(hasAuthoritativePriceChanged(SAMPLE_QUOTE, SAMPLE_BOOKING)).toBe(false);
      expect(hasAuthoritativePriceChanged(SAMPLE_QUOTE, updatedBooking)).toBe(true);

      const html = renderToStaticMarkup(
        createElement(BookingConfirmationCard, {
          booking: updatedBooking,
          previousQuote: SAMPLE_QUOTE,
          priceChanged: true,
          idempotencyReplayed: false,
          onOpenAccount: vi.fn(),
          onBookAnother: vi.fn(),
        })
      );

      expect(html).toContain('COW-7X9K2P');
      expect(html).toContain('Pending');
      expect(html).toContain('Unpaid');
      expect(html).toContain('3,500');
      expect(html).toContain('1,050');
      expect(html).toContain('2,450');
      expect(html).toContain('Authoritative price updated at confirmation');
      expect(html).toContain('View in My Bookings');
    });
  });

  describe('Phase 6.2 Review Fixes — R62-1 through R62-4 Regressions', () => {
    it('R62-1: reuses exact original DTO (slotId: undefined) and Idempotency-Key across lazy-slot timeout retry without re-fetching availability', async () => {
      const coordinator = createBookingSubmissionCoordinator('booking');
      const lazySlotBeforeCommit: ApiAvailabilitySlot = {
        // No DB id before first booking commits
        date: '2026-12-30',
        startTime: '15:00',
        endTime: '18:00',
        maxBookings: 3,
        currentBookings: 0,
        remainingCapacity: 3,
        isActive: true,
        isBlackout: false,
        isAvailable: true,
      };
      const hydratedSlotAfterCommit: ApiAvailabilitySlot = {
        ...lazySlotBeforeCommit,
        id: 'cslot_123',
        currentBookings: 1,
        remainingCapacity: 2,
      };

      const refreshSlots = vi
        .fn<() => Promise<ApiAvailabilitySlot[] | null>>()
        .mockResolvedValueOnce([lazySlotBeforeCommit])
        // If retry mistakenly called refreshSlots(), it would receive id: 'cslot_123'
        .mockResolvedValueOnce([hydratedSlotAfterCommit]);

      const createBooking = vi
        .fn<
          (
            dto: ReturnType<typeof buildCreateBookingPayload> & object,
            options: { idempotencyKey: string }
          ) => Promise<{ booking: ApiBooking; idempotencyReplayed: boolean }>
        >()
        // Attempt 1: backend commits lazily creating cslot_123, but client times out
        .mockRejectedValueOnce(
          new ApiClientError('Request timed out.', 408, 'REQUEST_TIMEOUT')
        )
        // Attempt 2: safe retry returns idempotent replay
        .mockResolvedValueOnce({
          booking: SAMPLE_BOOKING,
          idempotencyReplayed: true,
        });

      const evalNow = new Date('2026-12-25T10:00:00.000Z');
      const buildDto = (slot: ApiAvailabilitySlot) =>
        buildCreateBookingPayload({
          selectedPackage: SAMPLE_DB_PACKAGE,
          occasion: 'birthday',
          packageTier: 'tier2',
          carType: 'sedan',
          extras: ['extra-balloon-bunch'],
          distanceKm: 10,
          bookingDate: '2026-12-30',
          selectedSlot: slot,
          fullAddress: '12 Prahlad Nagar Road, Ahmedabad',
          now: evalNow,
        });

      // Attempt 1 — fresh submission times out
      const firstOutcome = await coordinator.execute({
        userId: 'user-1',
        isRetry: false,
        selectedSlot: lazySlotBeforeCommit,
        quotedSnapshot: SAMPLE_QUOTE,
        buildDtoForSlot: buildDto,
        refreshSlots,
        createBooking,
        now: evalNow,
      });

      expect(firstOutcome.status).toBe('retryable_error');
      const keyA =
        firstOutcome.status === 'retryable_error' ? firstOutcome.idempotencyKey : '';
      expect(keyA).toMatch(/^booking-/);
      expect(coordinator.getPending()?.dto.slotId).toBeUndefined();
      expect(coordinator.getPending()?.idempotencyKey).toBe(keyA);
      expect(refreshSlots).toHaveBeenCalledTimes(1);

      // Attempt 2 — explicit safe retry even though availability now has hydrated id 'cslot_123'
      const retryOutcome = await coordinator.execute({
        userId: 'user-1',
        isRetry: true,
        selectedSlot: hydratedSlotAfterCommit,
        quotedSnapshot: SAMPLE_QUOTE,
        buildDtoForSlot: buildDto,
        refreshSlots,
        createBooking,
        now: evalNow,
      });

      expect(retryOutcome.status).toBe('confirmed');
      if (retryOutcome.status === 'confirmed') {
        expect(retryOutcome.idempotencyReplayed).toBe(true);
        expect(retryOutcome.booking.bookingNumber).toBe('COW-7X9K2P');
      }

      // Critical assertions: NO second refreshSlots call, exact same DTO (slotId: undefined) and key A
      expect(refreshSlots).toHaveBeenCalledTimes(1);
      expect(createBooking).toHaveBeenCalledTimes(2);
      const [firstDto, firstOpts] = createBooking.mock.calls[0];
      const [retryDto, retryOpts] = createBooking.mock.calls[1];
      expect(firstDto.slotId).toBeUndefined();
      expect(retryDto.slotId).toBeUndefined();
      expect(retryDto).toEqual(firstDto);
      expect(retryOpts.idempotencyKey).toBe(keyA);
      expect(firstOpts.idempotencyKey).toBe(keyA);
      // Pending snapshot cleared after confirmed booking
      expect(coordinator.getPending()).toBeNull();
    });

    it('R62-1: prevents duplicate concurrent submissions using a deferred promise, and clears pending on definite 400/409 errors', async () => {
      const coordinator = createBookingSubmissionCoordinator('booking');
      const evalNow = new Date('2026-12-25T10:00:00.000Z');
      const refreshSlots = vi.fn().mockResolvedValue([OPEN_SLOT]);

      let resolveBooking!: (res: { booking: ApiBooking; idempotencyReplayed: boolean }) => void;
      const deferred = new Promise<{ booking: ApiBooking; idempotencyReplayed: boolean }>(
        (resolve) => {
          resolveBooking = resolve;
        }
      );
      const createBooking = vi.fn().mockImplementationOnce(() => deferred);

      const buildDto = (slot: ApiAvailabilitySlot) =>
        buildCreateBookingPayload({
          selectedPackage: SAMPLE_DB_PACKAGE,
          occasion: 'birthday',
          packageTier: 'tier2',
          carType: 'sedan',
          extras: [],
          distanceKm: 5,
          bookingDate: '2026-12-30',
          selectedSlot: slot,
          fullAddress: '12 Prahlad Nagar Road, Ahmedabad',
          now: evalNow,
        });

      const p1 = coordinator.execute({
        userId: 'user-1',
        isRetry: false,
        selectedSlot: OPEN_SLOT,
        quotedSnapshot: SAMPLE_QUOTE,
        buildDtoForSlot: buildDto,
        refreshSlots,
        createBooking,
        now: evalNow,
      });

      // Second simultaneous click while p1 is still in flight -> ignored immediately
      const secondOutcome = await coordinator.execute({
        userId: 'user-1',
        isRetry: false,
        selectedSlot: OPEN_SLOT,
        quotedSnapshot: SAMPLE_QUOTE,
        buildDtoForSlot: buildDto,
        refreshSlots,
        createBooking,
        now: evalNow,
      });
      expect(secondOutcome.status).toBe('ignored_duplicate');

      resolveBooking({ booking: SAMPLE_BOOKING, idempotencyReplayed: false });
      expect((await p1).status).toBe('confirmed');
      expect(createBooking).toHaveBeenCalledTimes(1);

      // Definite 400 validation error does NOT remain retryable and clears pending snapshot
      const err400 = await coordinator.execute({
        userId: 'user-1',
        isRetry: false,
        selectedSlot: OPEN_SLOT,
        quotedSnapshot: SAMPLE_QUOTE,
        buildDtoForSlot: buildDto,
        refreshSlots,
        createBooking: vi.fn().mockRejectedValueOnce(
          new ApiClientError('Validation failed', 400, 'VALIDATION_ERROR', {
            'body.fullAddress': ['Address is too short'],
          })
        ),
        now: evalNow,
      });
      expect(err400.status).toBe('validation_error');
      expect(coordinator.getPending()).toBeNull();

      // Definite 409 slot-unavailable error triggers slot recovery and clears pending snapshot
      const err409 = await coordinator.execute({
        userId: 'user-1',
        isRetry: false,
        selectedSlot: OPEN_SLOT,
        quotedSnapshot: SAMPLE_QUOTE,
        buildDtoForSlot: buildDto,
        refreshSlots,
        createBooking: vi.fn().mockRejectedValueOnce(
          new ApiClientError('Slot fully booked', 409, 'AVAILABILITY_ERROR')
        ),
        now: evalNow,
      });
      expect(err409.status).toBe('slot_unavailable');
      expect(coordinator.getPending()).toBeNull();
    });

    it('R62-2: computes IST date/time independent of browser timezone and disables same-day past slots while keeping future slots open', () => {
      // 2026-12-25T19:00:00.000Z == 2026-12-26 00:30 IST (already next day in Asia/Kolkata!)
      const utcMidnightCross = new Date('2026-12-25T19:00:00.000Z');
      expect(getIstDateString(utcMidnightCross)).toBe('2026-12-26');
      expect(getIstTimeString(utcMidnightCross)).toBe('00:30');

      // 2026-12-30T10:30:00.000Z == 2026-12-30 16:00 IST
      const afternoonIst = new Date('2026-12-30T10:30:00.000Z');
      expect(getIstDateString(afternoonIst)).toBe('2026-12-30');
      expect(getIstTimeString(afternoonIst)).toBe('16:00');

      const pastSameDaySlot: ApiAvailabilitySlot = {
        ...OPEN_SLOT,
        date: '2026-12-30',
        startTime: '15:00',
        endTime: '18:00',
      };
      const futureSameDaySlot: ApiAvailabilitySlot = {
        ...OPEN_SLOT,
        id: 'cslot-future',
        date: '2026-12-30',
        startTime: '18:00',
        endTime: '21:00',
      };

      expect(isSlotStartInPastIst(pastSameDaySlot, afternoonIst)).toBe(true);
      expect(isSlotSelectable(pastSameDaySlot, afternoonIst)).toBe(false);
      expect(isSlotStartInPastIst(futureSameDaySlot, afternoonIst)).toBe(false);
      expect(isSlotSelectable(futureSameDaySlot, afternoonIst)).toBe(true);

      const pickerHtml = renderToStaticMarkup(
        createElement(AvailabilitySlotPicker, {
          bookingDate: '2026-12-30',
          slots: [pastSameDaySlot, futureSameDaySlot],
          selectedSlotKey: getSlotKey(futureSameDaySlot),
          onSelectSlot: vi.fn(),
          loading: false,
          error: null,
          onRetry: vi.fn(),
          now: afternoonIst,
        })
      );

      expect(pickerHtml).toContain('Slot time passed');
      expect(pickerHtml).toContain('2 of 3 open');
    });

    it('R62-3: formats Prisma UPPER_SNAKE_CASE enums into human-readable confirmation labels', () => {
      expect(formatOccasionLabel('NEW_BABY')).toBe('New Baby');
      expect(formatOccasionLabel('BIRTHDAY')).toBe('Birthday');
      expect(formatVehicleLabel('TATA_TIAGO')).toBe('Tata Tiago');
      expect(formatVehicleLabel('SUZUKI_CELERIO_GL')).toBe('Suzuki Celerio GL');
      expect(formatVehicleLabel('SEDAN')).toBe('Sedan');

      const enumBooking: ApiBooking = {
        ...SAMPLE_BOOKING,
        occasion: 'NEW_BABY',
        carType: 'SUZUKI_CELERIO_GL',
      };

      const html = renderToStaticMarkup(
        createElement(BookingConfirmationCard, {
          booking: enumBooking,
          previousQuote: SAMPLE_QUOTE,
          priceChanged: false,
          idempotencyReplayed: false,
          onBookAnother: vi.fn(),
        })
      );

      expect(html).toContain('New Baby · Suzuki Celerio GL');
      expect(html).not.toContain('NEW_BABY');
      expect(html).not.toContain('SUZUKI_CELERIO_GL');
    });

    it('R62-4: handles 401 session expiry without auto-resubmitting and invalidates pending submission when user changes', async () => {
      const coordinator = createBookingSubmissionCoordinator('booking');
      const evalNow = new Date('2026-12-25T10:00:00.000Z');
      const refreshSlots = vi.fn().mockResolvedValue([OPEN_SLOT]);
      const buildDto = (slot: ApiAvailabilitySlot) =>
        buildCreateBookingPayload({
          selectedPackage: SAMPLE_DB_PACKAGE,
          occasion: 'birthday',
          packageTier: 'tier2',
          carType: 'sedan',
          extras: [],
          distanceKm: 5,
          bookingDate: '2026-12-30',
          selectedSlot: slot,
          fullAddress: '12 Prahlad Nagar Road, Ahmedabad',
          now: evalNow,
        });

      // Step 1: User A hits a timeout (ambiguous outcome -> pending snapshot preserved)
      const timeoutOutcome = await coordinator.execute({
        userId: 'user-A',
        isRetry: false,
        selectedSlot: OPEN_SLOT,
        quotedSnapshot: SAMPLE_QUOTE,
        buildDtoForSlot: buildDto,
        refreshSlots,
        createBooking: vi
          .fn()
          .mockRejectedValueOnce(new ApiClientError('Timeout', 408, 'REQUEST_TIMEOUT')),
        now: evalNow,
      });
      expect(timeoutOutcome.status).toBe('retryable_error');
      const userAKey = coordinator.getPending()?.idempotencyKey;
      expect(userAKey).toBeDefined();

      // Step 2: User A retries, but session expired (401) -> auth_expired preserves pending retry for User A
      const authExpiredOutcome = await coordinator.execute({
        userId: 'user-A',
        isRetry: true,
        selectedSlot: OPEN_SLOT,
        quotedSnapshot: SAMPLE_QUOTE,
        buildDtoForSlot: buildDto,
        refreshSlots,
        createBooking: vi
          .fn()
          .mockRejectedValueOnce(new ApiClientError('Session expired', 401, 'UNAUTHORIZED')),
        now: evalNow,
      });
      expect(authExpiredOutcome.status).toBe('auth_expired');
      if (authExpiredOutcome.status === 'auth_expired') {
        expect(authExpiredOutcome.hasPendingAmbiguousRetry).toBe(true);
      }
      expect(coordinator.getPending()?.userId).toBe('user-A');

      // Step 3: Different user (User B) logs in -> pending snapshot from User A MUST be invalidated
      const invalidated = coordinator.invalidateIfUserChanged('user-B');
      expect(invalidated).toBe(true);
      expect(coordinator.getPending()).toBeNull();
    });

    it('R62-L1: preserves pending submission snapshot across slot-start clock boundary while still invalidating on explicit user slot change', async () => {
      const coordinator = createBookingSubmissionCoordinator('booking');
      const slot1500: ApiAvailabilitySlot = {
        date: '2026-12-30',
        startTime: '15:00',
        endTime: '18:00',
        maxBookings: 3,
        currentBookings: 0,
        remainingCapacity: 3,
        isActive: true,
        isBlackout: false,
        isAvailable: true,
      };
      const slot1800: ApiAvailabilitySlot = {
        ...slot1500,
        startTime: '18:00',
        endTime: '21:00',
      };
      const explicitSlotKey = getSlotKey(slot1500);

      // 1. At 14:59 IST (09:29 UTC), slot1500 is selectable and submission times out
      const beforeBoundary = new Date('2026-12-30T09:29:00.000Z');
      expect(isSlotSelectable(slot1500, beforeBoundary)).toBe(true);

      const baseDraft = {
        packageKey: SAMPLE_DB_PACKAGE.key,
        occasion: 'birthday' as const,
        packageTier: 'tier2' as const,
        carType: 'sedan' as const,
        carColorName: 'Pearl White',
        carColorHex: '#F4F1EA',
        extras: ['extra-balloon-bunch'] as ['extra-balloon-bunch'],
        distanceKm: 10,
        bookingDate: '2026-12-30',
        selectedSlotKey: explicitSlotKey,
        fullAddress: '12 Prahlad Nagar Road, Ahmedabad',
        landmark: 'Near Garden',
        bannerMessage: 'Happy Birthday!',
      };
      const sigBefore = computeUserDraftSignature(baseDraft);

      const timeoutOutcome = await coordinator.execute({
        userId: 'user-1',
        isRetry: false,
        selectedSlot: slot1500,
        quotedSnapshot: SAMPLE_QUOTE,
        refreshSlots: vi.fn().mockResolvedValue([slot1500, slot1800]),
        buildDtoForSlot: (slot) =>
          buildCreateBookingPayload({
            selectedPackage: SAMPLE_DB_PACKAGE,
            occasion: 'birthday',
            packageTier: 'tier2',
            carType: 'sedan',
            extras: ['extra-balloon-bunch'],
            distanceKm: 10,
            bookingDate: '2026-12-30',
            selectedSlot: slot,
            fullAddress: '12 Prahlad Nagar Road, Ahmedabad',
            now: beforeBoundary,
          }),
        createBooking: vi
          .fn()
          .mockRejectedValueOnce(new ApiClientError('Timeout', 408, 'REQUEST_TIMEOUT')),
        now: beforeBoundary,
      });

      expect(timeoutOutcome.status).toBe('retryable_error');
      const originalPending = coordinator.getPending();
      expect(originalPending).not.toBeNull();
      const originalKey = originalPending!.idempotencyKey;

      // 2. Clock advances to 15:01 IST (09:31 UTC) — slot1500 is now elapsed/unavailable
      const afterBoundary = new Date('2026-12-30T09:31:00.000Z');
      expect(isSlotSelectable(slot1500, afterBoundary)).toBe(false);

      // 3. User's explicit selectedSlotKey has NOT changed -> draft signature is IDENTICAL
      const sigAfterClockTick = computeUserDraftSignature(baseDraft);
      expect(sigAfterClockTick).toBe(sigBefore);

      // 4. Pending submission snapshot and idempotency key remain completely intact
      expect(coordinator.getPending()?.idempotencyKey).toBe(originalKey);
      expect(coordinator.getPending()?.dto).toEqual(originalPending!.dto);

      // 5. Explicit user slot change (user picks slot1800) changes draft signature and invalidates pending snapshot
      const sigAfterUserSlotChange = computeUserDraftSignature({
        ...baseDraft,
        selectedSlotKey: getSlotKey(slot1800),
      });
      expect(sigAfterUserSlotChange).not.toBe(sigBefore);

      coordinator.reset();
      expect(coordinator.getPending()).toBeNull();
    });
  });
});
