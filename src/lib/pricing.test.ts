import { describe, expect, it } from 'vitest';
import { calculatePricing } from './pricing';
import { validateCustomerDetails } from './booking';

describe('Pricing Engine', () => {
  it('calculates base Birthday Sedan Basic within 8 km on a weekday daytime with no surcharges', () => {
    // 2026-12-02 is a Wednesday
    const result = calculatePricing({
      occasion: 'birthday',
      carType: 'sedan',
      packageTier: 'tier1',
      extras: [],
      distanceKm: 5,
      bookingDate: '2026-12-02',
      preferredTime: '14:00',
      now: new Date(2026, 11, 2, 9, 0),
    });

    expect(result.packagePrice).toBe(1499);
    expect(result.extrasTotal).toBe(0);
    expect(result.travelCharge).toBe(0);
    expect(result.subtotal).toBe(1499);
    expect(result.surcharges).toHaveLength(0);
    expect(result.total).toBe(1499);
    expect(result.advance).toBe(450); // 30% of 1499 = 449.7 -> 450
    expect(result.balance).toBe(1049);
  });

  it('charges ₹10 per km beyond the first 8 free km', () => {
    const result = calculatePricing({
      occasion: 'anniversary',
      carType: 'suv',
      packageTier: 'tier2',
      extras: ['extra-balloon-bunch', 'cold-fire-fountain'],
      distanceKm: 14,
      bookingDate: '2026-12-02',
      preferredTime: '16:00',
      now: new Date(2026, 11, 2, 10, 0),
    });

    // Anniversary Standard SUV = 3499, extras = 299 + 799 = 1098, travel = (14-8)*10 = 60
    expect(result.packagePrice).toBe(3499);
    expect(result.extrasTotal).toBe(1098);
    expect(result.billableKm).toBe(6);
    expect(result.travelCharge).toBe(60);
    expect(result.subtotal).toBe(4657);
    expect(result.total).toBe(4657);
  });

  it('applies weekend (+15%) and wedding (+15%) surcharges stacked', () => {
    // 2026-12-05 is a Saturday
    const result = calculatePricing({
      occasion: 'wedding',
      carType: 'sedan',
      packageTier: 'tier1', // Classic Sedan = 3999
      extras: [],
      distanceKm: 8,
      bookingDate: '2026-12-05',
      preferredTime: '11:00',
      now: new Date(2026, 11, 2, 10, 0),
    });

    expect(result.subtotal).toBe(3999);
    expect(result.surcharges.map((s) => s.id)).toEqual(['weekend', 'wedding']);
    const expectedSurcharge = Math.round(3999 * 0.15) * 2; // 600 + 600 = 1200
    expect(result.surchargeTotal).toBe(expectedSurcharge);
    expect(result.total).toBe(3999 + expectedSurcharge);
    expect(result.advance).toBe(Math.round(result.total * 0.3));
    expect(result.balance).toBe(result.total - result.advance);
  });

  it('does NOT stack urgent (+20%) and late-night (+20%) surcharges', () => {
    // 2026-12-02 23:00 with now = 2026-12-02 21:30 (1.5 hrs notice AND late-night)
    const result = calculatePricing({
      occasion: 'new-baby',
      carType: 'sedan',
      packageTier: 'tier1', // 1999
      extras: [],
      distanceKm: 5,
      bookingDate: '2026-12-02',
      preferredTime: '23:00',
      now: new Date(2026, 11, 2, 21, 30),
    });

    expect(result.surcharges).toHaveLength(1);
    expect(result.surcharges[0].id).toBe('urgent');
    expect(result.surchargeTotal).toBe(Math.round(1999 * 0.2));
  });

  it('applies late-night (+20%) for 10 PM to 6 AM when not urgent', () => {
    const result = calculatePricing({
      occasion: 'birthday',
      carType: 'suv',
      packageTier: 'tier3', // 4799
      extras: [],
      distanceKm: 5,
      bookingDate: '2026-12-02',
      preferredTime: '00:30',
      now: new Date(2026, 11, 1, 10, 0),
    });

    expect(result.surcharges).toHaveLength(1);
    expect(result.surcharges[0].id).toBe('late-night');
    expect(result.surchargeTotal).toBe(Math.round(4799 * 0.2));
  });

  it('stacks weekend + wedding + urgent (+15% + 15% + 20%)', () => {
    // 2026-12-06 is a Sunday
    const result = calculatePricing({
      occasion: 'wedding',
      carType: 'suv',
      packageTier: 'tier2', // Royal SUV = 8499
      extras: ['photographer-1hr'], // +1500
      distanceKm: 10, // +20
      bookingDate: '2026-12-06',
      preferredTime: '23:30',
      now: new Date(2026, 11, 6, 22, 0),
    });

    expect(result.subtotal).toBe(8499 + 1500 + 20);
    expect(result.surcharges.map((s) => s.id)).toEqual([
      'weekend',
      'wedding',
      'urgent',
    ]);
  });

  it('calculates hatchback pricing for Tata Tiago, WagonR, and Suzuki Celerio GL', () => {
    const tiago = calculatePricing({
      occasion: 'birthday',
      carType: 'tata-tiago',
      packageTier: 'tier1',
      extras: [],
      distanceKm: 5,
      bookingDate: '2026-12-02',
      preferredTime: '14:00',
      now: new Date(2026, 11, 2, 9, 0),
    });
    const wagonr = calculatePricing({
      occasion: 'wedding',
      carType: 'wagonr',
      packageTier: 'tier2',
      extras: [],
      distanceKm: 5,
      bookingDate: '2026-12-02',
      preferredTime: '14:00',
      now: new Date(2026, 11, 2, 9, 0),
    });
    const celerio = calculatePricing({
      occasion: 'new-baby',
      carType: 'suzuki-celerio-gl',
      packageTier: 'tier3',
      extras: [],
      distanceKm: 5,
      bookingDate: '2026-12-02',
      preferredTime: '14:00',
      now: new Date(2026, 11, 2, 9, 0),
    });

    expect(tiago.packagePrice).toBe(1299);
    expect(wagonr.packagePrice).toBe(5999);
    expect(celerio.packagePrice).toBe(4299);
  });
});

describe('Customer Details Validation', () => {
  it('validates Indian mobile numbers, name, past date, and address', () => {
    const errors = validateCustomerDetails(
      {
        fullName: 'A',
        whatsappNumber: '1234567890',
        bookingDate: '2020-01-01',
        preferredTime: '14:00',
        address: 'Short',
        distanceKm: 5,
        bannerText: '',
      },
      new Date(2026, 11, 1, 12, 0)
    );

    expect(errors.fullName).toBeDefined();
    expect(errors.whatsappNumber).toBeDefined();
    expect(errors.bookingDate).toBeDefined();
    expect(errors.address).toBeDefined();
  });

  it('passes valid Ahmedabad booking details', () => {
    const errors = validateCustomerDetails(
      {
        fullName: 'Aarav Patel',
        whatsappNumber: '9876543210',
        bookingDate: '2026-12-10',
        preferredTime: '19:30',
        address: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
        distanceKm: 7,
        bannerText: 'Happy 25th!',
      },
      new Date(2026, 11, 1, 12, 0)
    );

    expect(Object.keys(errors)).toHaveLength(0);
  });
});
