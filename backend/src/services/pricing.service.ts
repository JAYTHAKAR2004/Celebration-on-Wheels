import crypto from 'crypto';
import {
  TRAVEL_RULES,
  SURCHARGE_RATES,
  PACKAGE_PRICES,
  EXTRA_SERVICE_PRICES,
  EXTRA_SERVICE_NAMES,
  EXTRA_SERVICE_DESCRIPTIONS,
  PACKAGE_TIER_NAMES,
  PACKAGE_TIER_SUBTITLES,
  PACKAGE_INCLUSIONS,
  CAR_TYPE_INFO,
  OCCASION_INFO,
  ADVANCE_PERCENT,
} from '../constants/pricing';
import { Prisma } from '@prisma/client';
import {
  getIstDayOfWeek,
  getTodayIstDateString,
  isValid24HourTime,
  isValidCalendarDate,
  parseIstDateTime,
} from '../utils/datetime';

export type OccasionType = 'birthday' | 'anniversary' | 'wedding' | 'new-baby';
export type CarType = 'sedan' | 'suv' | 'tata-tiago' | 'wagonr' | 'suzuki-celerio-gl';
export type PackageTier = 'tier1' | 'tier2' | 'tier3';
export type ExtraServiceId = 'extra-balloon-bunch' | 'photographer-1hr' | 'cold-fire-fountain' | 'custom-banner';

export interface PricingInput {
  occasion: OccasionType;
  carType: CarType;
  packageTier: PackageTier;
  extras: ExtraServiceId[];
  distanceKm: number;
  bookingDate: string; // YYYY-MM-DD
  preferredTime: string; // HH:mm
  now?: Date; // For testing urgent booking calculation
}

export interface SurchargeItem {
  id: 'weekend' | 'wedding' | 'urgent' | 'late-night';
  label: string;
  rate: number;
  amount: number;
}

export interface PricingBreakdown {
  packagePrice: number;
  extrasTotal: number;
  travelCharge: number;
  billableKm: number;
  subtotal: number;
  surcharges: SurchargeItem[];
  surchargeTotal: number;
  total: number;
  advance: number;
  balance: number;
}

export interface PackageDetails {
  tier: PackageTier;
  name: string;
  subtitle: string;
  prices: Record<CarType, number>;
  inclusions: string[];
  recommended?: boolean;
}

export interface OccasionConfig {
  id: OccasionType;
  label: string;
  shortTag: string;
  headline: string;
  description: string;
  accentHex: string;
  packages: PackageDetails[];
}

export interface ExtraServiceOption {
  id: ExtraServiceId;
  name: string;
  description: string;
  price: number;
}

export interface CarModelInfo {
  id: CarType;
  label: string;
  category: string;
  examples: string;
}

/**
 * Check if booking date is weekend (Saturday or Sunday) in IST
 */
function isWeekendDate(bookingDate: string): boolean {
  const day = getIstDayOfWeek(bookingDate);
  if (day === null) return false;
  return day === 0 || day === 6; // 0 = Sunday, 6 = Saturday
}

/**
 * Check if preferred time is late night (10 PM - 6 AM)
 */
function isLateNightTime(preferredTime: string): boolean {
  if (!isValid24HourTime(preferredTime)) return false;
  const [hour] = preferredTime.split(':').map(Number);
  return (
    hour >= SURCHARGE_RATES.LATE_NIGHT_START_HOUR ||
    hour < SURCHARGE_RATES.LATE_NIGHT_END_HOUR
  );
}

/**
 * Check if booking is urgent (< 3 hours notice) in Asia/Kolkata
 */
function isUrgentBooking(
  bookingDate: string,
  preferredTime: string,
  now: Date = new Date()
): boolean {
  if (!isValid24HourTime(preferredTime)) return false;
  const scheduled = parseIstDateTime(bookingDate, preferredTime);
  if (!scheduled) return false;
  const diffMs = scheduled.getTime() - now.getTime();
  const diffHours = diffMs / (1000 * 60 * 60);
  return diffHours >= 0 && diffHours < SURCHARGE_RATES.URGENT_THRESHOLD_HOURS;
}

/**
 * Get package price for occasion, tier, and car type
 */
export function getPackagePrice(
  occasion: OccasionType,
  tier: PackageTier,
  carType: CarType
): number {
  const occasionPrices = PACKAGE_PRICES[occasion];
  if (!occasionPrices) {
    throw new Error(`Invalid occasion: ${occasion}`);
  }
  const tierPrices = occasionPrices[tier];
  if (!tierPrices) {
    throw new Error(`Invalid tier: ${tier} for occasion: ${occasion}`);
  }
  const price = tierPrices[carType];
  if (price === undefined) {
    throw new Error(`Invalid car type: ${carType} for occasion: ${occasion}, tier: ${tier}`);
  }
  return price;
}

/**
 * Get package details for occasion and tier
 */
export function getPackageDetails(occasion: OccasionType, tier: PackageTier): PackageDetails {
  const prices = PACKAGE_PRICES[occasion]?.[tier];
  if (!prices) {
    throw new Error(`Package not found for occasion: ${occasion}, tier: ${tier}`);
  }

  return {
    tier,
    name: PACKAGE_TIER_NAMES[occasion][tier],
    subtitle: PACKAGE_TIER_SUBTITLES[occasion][tier],
    prices: prices as Record<CarType, number>,
    inclusions: PACKAGE_INCLUSIONS[occasion][tier] || [],
    recommended: tier === 'tier2',
  };
}

/**
 * Get occasion configuration with all packages
 */
export function getOccasionConfig(occasion: OccasionType): OccasionConfig {
  const packages: PackageDetails[] = ['tier1', 'tier2', 'tier3'].map((tier) =>
    getPackageDetails(occasion, tier as PackageTier)
  );

  return {
    id: occasion,
    label: OCCASION_INFO[occasion].label,
    shortTag: OCCASION_INFO[occasion].shortTag,
    headline: OCCASION_INFO[occasion].headline,
    description: '', // Can be added if needed
    accentHex: OCCASION_INFO[occasion].accentHex,
    packages,
  };
}

/**
 * Get all occasion configurations
 */
export function getAllOccasionConfigs(): OccasionConfig[] {
  return ['birthday', 'anniversary', 'wedding', 'new-baby'].map((occasion) =>
    getOccasionConfig(occasion as OccasionType)
  );
}

/**
 * Get extra service price
 */
export function getExtraServicePrice(extraId: ExtraServiceId): number {
  return EXTRA_SERVICE_PRICES[extraId] || 0;
}

/**
 * Get extra service details
 */
export function getExtraServiceDetails(extraId: ExtraServiceId): ExtraServiceOption | null {
  const price = EXTRA_SERVICE_PRICES[extraId];
  if (!price) return null;

  return {
    id: extraId,
    name: EXTRA_SERVICE_NAMES[extraId],
    description: EXTRA_SERVICE_DESCRIPTIONS[extraId],
    price,
  };
}

/**
 * Get all extra services
 */
export function getAllExtraServices(): ExtraServiceOption[] {
  return Object.keys(EXTRA_SERVICE_PRICES).map((id) => ({
    id: id as ExtraServiceId,
    name: EXTRA_SERVICE_NAMES[id as ExtraServiceId],
    description: EXTRA_SERVICE_DESCRIPTIONS[id as ExtraServiceId],
    price: EXTRA_SERVICE_PRICES[id as ExtraServiceId],
  }));
}

/**
 * Get car model info
 */
export function getCarModelInfo(carType: CarType): CarModelInfo {
  const info = CAR_TYPE_INFO[carType] || CAR_TYPE_INFO.sedan;
  return {
    id: CAR_TYPE_INFO[carType] ? carType : 'sedan',
    ...info,
  };
}

export interface RateBasedPricingInput {
  packagePrice: number;
  extrasTotal: number;
  occasion: OccasionType;
  distanceKm: number;
  bookingDate: string; // YYYY-MM-DD
  preferredTime: string; // HH:mm
  now?: Date;
}

/**
 * Pure rate-based pricing calculation using authoritative package & extras totals.
 * Preserves travel, surcharge stacking, IST timezone, and 30% advance rules.
 */
export function calculatePricingFromRates(input: RateBasedPricingInput): PricingBreakdown {
  const { packagePrice, extrasTotal, occasion, distanceKm, bookingDate, preferredTime, now } = input;

  // 1. Travel charge
  const safeDistance = Number.isFinite(distanceKm) ? Math.max(0, distanceKm) : TRAVEL_RULES.DEFAULT_DISTANCE_KM;
  const billableKm = Math.max(0, safeDistance - TRAVEL_RULES.FREE_KM);
  const travelCharge = Math.round(billableKm * TRAVEL_RULES.RATE_PER_EXTRA_KM);

  // 2. Subtotal
  const subtotal = packagePrice + extrasTotal + travelCharge;

  // 3. Surcharges
  const surcharges: SurchargeItem[] = [];

  // Weekend surcharge
  if (isWeekendDate(bookingDate)) {
    surcharges.push({
      id: 'weekend',
      label: 'Weekend Surcharge (Sat/Sun +15%)',
      rate: SURCHARGE_RATES.WEEKEND,
      amount: Math.round(subtotal * SURCHARGE_RATES.WEEKEND),
    });
  }

  // Wedding surcharge
  if (occasion === 'wedding') {
    surcharges.push({
      id: 'wedding',
      label: 'Wedding Ceremonial Surcharge (+15%)',
      rate: SURCHARGE_RATES.WEDDING,
      amount: Math.round(subtotal * SURCHARGE_RATES.WEDDING),
    });
  }

  // Urgent and late-night (mutually exclusive)
  const urgent = isUrgentBooking(bookingDate, preferredTime, now ?? new Date());
  const lateNight = isLateNightTime(preferredTime);

  if (urgent) {
    surcharges.push({
      id: 'urgent',
      label: 'Urgent Booking (<3 hrs notice, +20%)',
      rate: SURCHARGE_RATES.URGENT,
      amount: Math.round(subtotal * SURCHARGE_RATES.URGENT),
    });
  } else if (lateNight) {
    surcharges.push({
      id: 'late-night',
      label: 'Late-Night Slot (10 PM – 6 AM, +20%)',
      rate: SURCHARGE_RATES.LATE_NIGHT,
      amount: Math.round(subtotal * SURCHARGE_RATES.LATE_NIGHT),
    });
  }

  // 4. Totals
  const surchargeTotal = surcharges.reduce((sum, s) => sum + s.amount, 0);
  const total = subtotal + surchargeTotal;
  const advance = Math.round(total * ADVANCE_PERCENT);
  const balance = total - advance;

  return {
    packagePrice,
    extrasTotal,
    travelCharge,
    billableKm,
    subtotal,
    surcharges,
    surchargeTotal,
    total,
    advance,
    balance,
  };
}

/**
 * Calculate complete pricing breakdown from catalog constants (for seeding & unit tests)
 */
export function calculatePricing(input: PricingInput): PricingBreakdown {
  const { occasion, carType, packageTier, extras, distanceKm, bookingDate, preferredTime, now } = input;

  // 1. Package price
  const packagePrice = getPackagePrice(occasion, packageTier, carType);

  // 2. Extras total (deduplicate extras)
  const uniqueExtras = [...new Set(extras)];
  const extrasTotal = uniqueExtras.reduce((sum, extraId) => {
    return sum + getExtraServicePrice(extraId);
  }, 0);

  return calculatePricingFromRates({
    packagePrice,
    extrasTotal,
    occasion,
    distanceKm,
    bookingDate,
    preferredTime,
    now,
  });
}

/**
 * Generate cryptographically secure unique booking number (COW-XXXXXX)
 */
export function generateBookingNumber(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return `COW-${code}`;
}

/**
 * Validate pricing input
 */
export function validatePricingInput(input: PricingInput): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!['birthday', 'anniversary', 'wedding', 'new-baby'].includes(input.occasion)) {
    errors.push('Invalid occasion');
  }

  if (!['sedan', 'suv', 'tata-tiago', 'wagonr', 'suzuki-celerio-gl'].includes(input.carType)) {
    errors.push('Invalid car type');
  }

  if (!['tier1', 'tier2', 'tier3'].includes(input.packageTier)) {
    errors.push('Invalid package tier');
  }

  const validExtras: ExtraServiceId[] = ['extra-balloon-bunch', 'photographer-1hr', 'cold-fire-fountain', 'custom-banner'];
  for (const extra of input.extras) {
    if (!validExtras.includes(extra)) {
      errors.push(`Invalid extra service: ${extra}`);
    }
  }

  if (!Number.isFinite(input.distanceKm) || input.distanceKm < 0) {
    errors.push('Distance must be a non-negative number');
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.bookingDate)) {
    errors.push('Booking date must be in YYYY-MM-DD format');
  } else if (!isValidCalendarDate(input.bookingDate)) {
    errors.push('Invalid calendar date');
  } else if (input.bookingDate < getTodayIstDateString(input.now ?? new Date())) {
    errors.push('Booking date cannot be in the past');
  }

  if (!/^\d{2}:\d{2}$/.test(input.preferredTime)) {
    errors.push('Preferred time must be in HH:mm format');
  } else if (!isValid24HourTime(input.preferredTime)) {
    errors.push('Invalid 24-hour time (must be between 00:00 and 23:59)');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Convert pricing breakdown to Prisma JSON for storage
 */
export function pricingToJson(breakdown: PricingBreakdown): Prisma.JsonObject {
  return {
    packagePrice: breakdown.packagePrice,
    extrasTotal: breakdown.extrasTotal,
    travelCharge: breakdown.travelCharge,
    billableKm: breakdown.billableKm,
    subtotal: breakdown.subtotal,
    surcharges: breakdown.surcharges as unknown as Prisma.JsonArray,
    surchargeTotal: breakdown.surchargeTotal,
    total: breakdown.total,
    advance: breakdown.advance,
    balance: breakdown.balance,
  };
}