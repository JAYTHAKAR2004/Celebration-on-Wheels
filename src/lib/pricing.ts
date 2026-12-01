import {
  OPTIONAL_EXTRAS,
  SURCHARGE_RATES,
  TRAVEL_RULES,
  getPackageConfig,
} from '../config/pricing';
import type { PricingBreakdown, PricingInput, SurchargeItem } from '../types/booking';

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function parseLocalDateTime(
  bookingDate: string,
  preferredTime: string
): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bookingDate)) return null;
  const [y, m, d] = bookingDate.split('-').map(Number);

  let hour = 12;
  let minute = 0;
  if (/^\d{2}:\d{2}$/.test(preferredTime)) {
    const [hh, mm] = preferredTime.split(':').map(Number);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      hour = hh;
      minute = mm;
    }
  }

  const date = new Date(y, m - 1, d, hour, minute, 0, 0);
  if (
    date.getFullYear() !== y ||
    date.getMonth() !== m - 1 ||
    date.getDate() !== d
  ) {
    return null;
  }
  return date;
}

export function isWeekendDate(bookingDate: string): boolean {
  const parsed = parseLocalDateTime(bookingDate, '12:00');
  if (!parsed) return false;
  const day = parsed.getDay();
  return day === 0 || day === 6;
}

export function isLateNightTime(preferredTime: string): boolean {
  if (!/^\d{2}:\d{2}$/.test(preferredTime)) return false;
  const [hour] = preferredTime.split(':').map(Number);
  return (
    hour >= SURCHARGE_RATES.lateNightStartHour ||
    hour < SURCHARGE_RATES.lateNightEndHour
  );
}

export function isUrgentBooking(
  bookingDate: string,
  preferredTime: string,
  now: Date = new Date()
): boolean {
  if (!/^\d{2}:\d{2}$/.test(preferredTime)) return false;
  const scheduled = parseLocalDateTime(bookingDate, preferredTime);
  if (!scheduled) return false;
  const diffMs = scheduled.getTime() - now.getTime();
  const diffHours = diffMs / (1000 * 60 * 60);
  return diffHours >= 0 && diffHours < SURCHARGE_RATES.urgentThresholdHours;
}

export function calculatePricing(input: PricingInput): PricingBreakdown {
  const pkg = getPackageConfig(input.occasion, input.packageTier);
  const packagePrice = pkg.prices[input.carType];

  const uniqueExtras = Array.from(new Set(input.extras));
  const extrasTotal = uniqueExtras.reduce((sum, extraId) => {
    const found = OPTIONAL_EXTRAS.find((e) => e.id === extraId);
    return sum + (found ? found.price : 0);
  }, 0);

  const safeDistance = Number.isFinite(input.distanceKm)
    ? Math.max(0, input.distanceKm)
    : TRAVEL_RULES.defaultDistanceKm;
  const billableKm = Math.max(0, safeDistance - TRAVEL_RULES.freeKm);
  const travelCharge = Math.round(billableKm * TRAVEL_RULES.ratePerExtraKm);

  const subtotal = packagePrice + extrasTotal + travelCharge;

  const surcharges: SurchargeItem[] = [];

  if (isWeekendDate(input.bookingDate)) {
    surcharges.push({
      id: 'weekend',
      label: 'Weekend Surcharge (Sat/Sun +15%)',
      rate: SURCHARGE_RATES.weekend,
      amount: Math.round(subtotal * SURCHARGE_RATES.weekend),
    });
  }

  if (input.occasion === 'wedding') {
    surcharges.push({
      id: 'wedding',
      label: 'Wedding Ceremonial Surcharge (+15%)',
      rate: SURCHARGE_RATES.wedding,
      amount: Math.round(subtotal * SURCHARGE_RATES.wedding),
    });
  }

  const urgent = isUrgentBooking(
    input.bookingDate,
    input.preferredTime,
    input.now ?? new Date()
  );
  const lateNight = isLateNightTime(input.preferredTime);

  // Urgent and late-night charges must not stack with each other.
  if (urgent) {
    surcharges.push({
      id: 'urgent',
      label: 'Urgent Booking (<3 hrs notice, +20%)',
      rate: SURCHARGE_RATES.urgent,
      amount: Math.round(subtotal * SURCHARGE_RATES.urgent),
    });
  } else if (lateNight) {
    surcharges.push({
      id: 'late-night',
      label: 'Late-Night Slot (10 PM – 6 AM, +20%)',
      rate: SURCHARGE_RATES.lateNight,
      amount: Math.round(subtotal * SURCHARGE_RATES.lateNight),
    });
  }

  const surchargeTotal = surcharges.reduce((sum, s) => sum + s.amount, 0);
  const total = subtotal + surchargeTotal;
  const advance = Math.round(total * 0.3);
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
