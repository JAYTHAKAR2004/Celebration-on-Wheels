import {
  calculatePricing,
  generateBookingNumber,
  getPackagePrice,
  validatePricingInput,
} from '../src/services/pricing.service';
import {
  isValid24HourTime,
  isValidCalendarDate,
  parseIstDateTime,
} from '../src/utils/datetime';
import { assertFutureSlot } from '../src/modules/bookings/bookings.service';

describe('Backend Pricing Service', () => {
  it('returns exact catalog prices across all occasions and car types', () => {
    expect(getPackagePrice('birthday', 'tier1', 'sedan')).toBe(1499);
    expect(getPackagePrice('birthday', 'tier3', 'suv')).toBe(4799);
    expect(getPackagePrice('anniversary', 'tier2', 'sedan')).toBe(2999);
    expect(getPackagePrice('wedding', 'tier3', 'suv')).toBe(14499);
    expect(getPackagePrice('new-baby', 'tier1', 'tata-tiago')).toBe(1699);
    expect(getPackagePrice('wedding', 'tier2', 'wagonr')).toBe(5999);
    expect(getPackagePrice('new-baby', 'tier3', 'suzuki-celerio-gl')).toBe(4299);
  });

  it('gives first 8 km travel free and charges ₹10/km beyond 8 km', () => {
    const withinFree = calculatePricing({
      occasion: 'birthday',
      carType: 'sedan',
      packageTier: 'tier1',
      extras: [],
      distanceKm: 8,
      bookingDate: '2026-12-02', // Wednesday
      preferredTime: '14:00',
      now: new Date(2026, 11, 2, 9, 0),
    });
    expect(withinFree.billableKm).toBe(0);
    expect(withinFree.travelCharge).toBe(0);

    const extraKm = calculatePricing({
      occasion: 'birthday',
      carType: 'sedan',
      packageTier: 'tier1',
      extras: ['extra-balloon-bunch', 'photographer-1hr'],
      distanceKm: 15,
      bookingDate: '2026-12-02',
      preferredTime: '14:00',
      now: new Date(2026, 11, 2, 9, 0),
    });
    expect(extraKm.billableKm).toBe(7);
    expect(extraKm.travelCharge).toBe(70);
    expect(extraKm.extrasTotal).toBe(1799);
    expect(extraKm.subtotal).toBe(1499 + 1799 + 70);
  });

  it('stacks weekend (+15%) and wedding (+15%) surcharges', () => {
    // 2026-12-05 is Saturday
    const result = calculatePricing({
      occasion: 'wedding',
      carType: 'sedan',
      packageTier: 'tier1', // 3999
      extras: [],
      distanceKm: 5,
      bookingDate: '2026-12-05',
      preferredTime: '12:00',
      now: new Date(2026, 11, 1, 10, 0),
    });
    expect(result.surcharges.map((s) => s.id)).toEqual(['weekend', 'wedding']);
    expect(result.surchargeTotal).toBe(Math.round(3999 * 0.15) * 2);
    expect(result.advance).toBe(Math.round(result.total * 0.3));
    expect(result.balance).toBe(result.total - result.advance);
  });

  it('does not stack urgent (<3 hrs) and late-night (10 PM - 6 AM) surcharges', () => {
    const result = calculatePricing({
      occasion: 'anniversary',
      carType: 'suv',
      packageTier: 'tier2', // 3499
      extras: [],
      distanceKm: 5,
      bookingDate: '2026-12-02',
      preferredTime: '23:15',
      now: new Date(2026, 11, 2, 21, 45),
    });
    expect(result.surcharges).toHaveLength(1);
    expect(result.surcharges[0].id).toBe('urgent');
    expect(result.surchargeTotal).toBe(Math.round(3499 * 0.2));
  });

  it('applies late-night (+20%) for 05:30 AM and 22:00 PM slots', () => {
    const earlyMorning = calculatePricing({
      occasion: 'birthday',
      carType: 'sedan',
      packageTier: 'tier2',
      extras: [],
      distanceKm: 5,
      bookingDate: '2026-12-02',
      preferredTime: '05:30',
      now: new Date(2026, 11, 1, 10, 0),
    });
    expect(earlyMorning.surcharges.map((s) => s.id)).toEqual(['late-night']);

    const night = calculatePricing({
      occasion: 'birthday',
      carType: 'sedan',
      packageTier: 'tier2',
      extras: [],
      distanceKm: 5,
      bookingDate: '2026-12-02',
      preferredTime: '22:00',
      now: new Date(2026, 11, 1, 10, 0),
    });
    expect(night.surcharges.map((s) => s.id)).toEqual(['late-night']);
  });

  it('generates COW-XXXXXX booking numbers', () => {
    const id = generateBookingNumber();
    expect(id).toMatch(/^COW-[A-Z0-9]{6}$/);
  });

  it('strictly validates real calendar dates and 24-hour times', () => {
    expect(isValidCalendarDate('2026-02-31')).toBe(false);
    expect(isValidCalendarDate('2026-02-29')).toBe(false); // 2026 is non-leap
    expect(isValidCalendarDate('2026-04-31')).toBe(false);
    expect(isValidCalendarDate('2026-13-01')).toBe(false);
    expect(isValidCalendarDate('2028-02-29')).toBe(true); // 2028 is leap year

    expect(isValid24HourTime('25:99')).toBe(false);
    expect(isValid24HourTime('24:00')).toBe(false);
    expect(isValid24HourTime('12:60')).toBe(false);
    expect(isValid24HourTime('00:00')).toBe(true);
    expect(isValid24HourTime('23:59')).toBe(true);

    const invalidDateAndTime = validatePricingInput({
      occasion: 'birthday',
      carType: 'sedan',
      packageTier: 'tier1',
      extras: [],
      distanceKm: 5,
      bookingDate: '2026-02-31',
      preferredTime: '25:99',
      now: new Date('2026-01-01T00:00:00.000Z'),
    });
    expect(invalidDateAndTime.valid).toBe(false);
    expect(invalidDateAndTime.errors).toContain('Invalid calendar date');
    expect(invalidDateAndTime.errors).toContain(
      'Invalid 24-hour time (must be between 00:00 and 23:59)'
    );
  });

  it('computes urgent surcharge and future-slot checks explicitly in Asia/Kolkata (UTC+05:30)', () => {
    // 2026-12-20 10:00 IST == 2026-12-20T04:30:00.000Z
    const istInstant = parseIstDateTime('2026-12-20', '10:00');
    expect(istInstant?.toISOString()).toBe('2026-12-20T04:30:00.000Z');

    // 2 hours prior in UTC -> urgent (+20%) must apply regardless of host OS timezone
    const urgentQuote = calculatePricing({
      occasion: 'birthday',
      carType: 'sedan',
      packageTier: 'tier1',
      extras: [],
      distanceKm: 5,
      bookingDate: '2026-12-20', // Sunday (+15% weekend)
      preferredTime: '10:00',
      now: new Date('2026-12-20T02:30:00.000Z'),
    });
    expect(urgentQuote.surcharges.map((s) => s.id)).toEqual(['weekend', 'urgent']);

    // 4 hours prior in UTC -> not urgent
    const normalQuote = calculatePricing({
      occasion: 'birthday',
      carType: 'sedan',
      packageTier: 'tier1',
      extras: [],
      distanceKm: 5,
      bookingDate: '2026-12-20',
      preferredTime: '10:00',
      now: new Date('2026-12-20T00:30:00.000Z'),
    });
    expect(normalQuote.surcharges.map((s) => s.id)).toEqual(['weekend']);

    // assertFutureSlot accepts 1 minute prior in IST, rejects past IST instant
    expect(() =>
      assertFutureSlot('2026-12-20', '10:00', new Date('2026-12-20T04:29:00.000Z'))
    ).not.toThrow();
    expect(() =>
      assertFutureSlot('2026-12-20', '10:00', new Date('2026-12-20T04:32:00.000Z'))
    ).toThrow('Booking date and time cannot be in the past');
  });
});
