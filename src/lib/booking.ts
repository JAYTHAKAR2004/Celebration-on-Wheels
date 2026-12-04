import { BRAND } from '../config/brand';
import {
  OPTIONAL_EXTRAS,
  getCarModelInfo,
  getOccasionConfig,
  getPackageConfig,
} from '../config/pricing';
import type {
  CarType,
  CustomerDetails,
  ExtraId,
  OccasionId,
  PackageTier,
  PricingBreakdown,
} from '../types/booking';
import { formatINR, parseLocalDateTime } from './pricing';

export interface CustomerValidationErrors {
  fullName?: string;
  whatsappNumber?: string;
  bookingDate?: string;
  preferredTime?: string;
  address?: string;
  distanceKm?: string;
}

export function getTodayDateString(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function validateCustomerDetails(
  details: CustomerDetails,
  now: Date = new Date()
): CustomerValidationErrors {
  const errors: CustomerValidationErrors = {};

  if (details.fullName.trim().length < 2) {
    errors.fullName = 'Full name must contain at least 2 characters.';
  }

  const digits = details.whatsappNumber.replace(/\D/g, '');
  if (!/^[6-9]\d{9}$/.test(digits)) {
    errors.whatsappNumber =
      'Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.';
  }

  const todayStr = getTodayDateString(now);
  if (!details.bookingDate) {
    errors.bookingDate = 'Please select a booking date.';
  } else if (details.bookingDate < todayStr) {
    errors.bookingDate = 'Booking date cannot be in the past.';
  }

  if (!details.preferredTime) {
    errors.preferredTime = 'Please select a preferred time.';
  } else if (details.bookingDate === todayStr) {
    const scheduled = parseLocalDateTime(
      details.bookingDate,
      details.preferredTime
    );
    if (scheduled && scheduled.getTime() < now.getTime()) {
      errors.preferredTime = 'Selected time cannot be in the past.';
    }
  }

  if (details.address.trim().length < 10) {
    errors.address =
      'Please enter your full Ahmedabad address with landmark (at least 10 characters).';
  }

  if (!Number.isFinite(details.distanceKm) || details.distanceKm < 0) {
    errors.distanceKm = 'Distance must be 0 km or more.';
  }

  return errors;
}

export function generateBookingId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return `COW-${code}`;
}

export function buildUpiDeepLink(amount: number, bookingId: string): string {
  const params = new URLSearchParams({
    pa: BRAND.upiId,
    pn: BRAND.name,
    am: String(amount),
    cu: 'INR',
    tn: `Advance for ${bookingId}`,
  });
  return `upi://pay?${params.toString()}`;
}

export function buildWhatsAppBookingMessage(params: {
  bookingId: string;
  occasion: OccasionId;
  carType: CarType;
  carColorName: string;
  packageTier: PackageTier;
  extras: ExtraId[];
  customer: CustomerDetails;
  pricing: PricingBreakdown;
  upiTransactionId?: string;
}): string {
  const occasion = getOccasionConfig(params.occasion);
  const pkg = getPackageConfig(params.occasion, params.packageTier);
  const extrasNames = params.extras
    .map((id) => OPTIONAL_EXTRAS.find((e) => e.id === id)?.name)
    .filter(Boolean);

  const surchargeLines =
    params.pricing.surcharges.length > 0
      ? params.pricing.surcharges
          .map((s) => `• ${s.label}: ${formatINR(s.amount)}`)
          .join('\n')
      : '• None';

  const lines = [
    `*NEW BOOKING REQUEST — ${BRAND.name.toUpperCase()}*`,
    `Booking ID: *${params.bookingId}*`,
    ``,
    `*Celebration & Vehicle*`,
    `• Occasion: ${occasion.label}`,
    `• Package: ${pkg.name}`,
    `• Vehicle Type: ${getCarModelInfo(params.carType).label}`,
    `• Studio Paint Preview: ${params.carColorName}`,
    `• Extras: ${extrasNames.length > 0 ? extrasNames.join(', ') : 'None'}`,
    params.customer.bannerText.trim()
      ? `• Banner / Custom Text: ${params.customer.bannerText.trim()}`
      : null,
    ``,
    `*Schedule & Doorstep Location*`,
    `• Customer: ${params.customer.fullName.trim()}`,
    `• WhatsApp: +91 ${params.customer.whatsappNumber.replace(/\D/g, '')}`,
    `• Date: ${params.customer.bookingDate}`,
    `• Time: ${params.customer.preferredTime}`,
    `• Address: ${params.customer.address.trim()}`,
    `• Distance from City Centre: ${params.customer.distanceKm} km`,
    ``,
    `*Pricing Summary*`,
    `• Package Price: ${formatINR(params.pricing.packagePrice)}`,
    `• Extras: ${formatINR(params.pricing.extrasTotal)}`,
    `• Travel (${params.customer.distanceKm} km, first 8 km free): ${formatINR(params.pricing.travelCharge)}`,
    `• Subtotal: ${formatINR(params.pricing.subtotal)}`,
    surchargeLines,
    `• *Total Amount: ${formatINR(params.pricing.total)}*`,
    `• *30% Advance: ${formatINR(params.pricing.advance)}*`,
    `• Remaining Balance (at doorstep): ${formatINR(params.pricing.balance)}`,
    params.upiTransactionId?.trim()
      ? `• UPI Transaction ID: ${params.upiTransactionId.trim()}`
      : `• UPI Transaction ID: (Will share screenshot / UTR)`,
    ``,
    `_Please confirm slot availability for my booking._`,
  ];

  return lines.filter((l) => l !== null).join('\n');
}

export function buildWhatsAppUrl(
  message: string,
  phone: string = BRAND.whatsappNumber
): string {
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

export interface ParsedBookingMessage {
  bookingId?: string;
  customerName?: string;
  customerPhone?: string;
  occasion?: string;
  packageName?: string;
  date?: string;
  time?: string;
  total?: string;
  advance?: string;
}

export function parseBookingMessage(raw: string): ParsedBookingMessage {
  const extract = (pattern: RegExp) => {
    const match = raw.match(pattern);
    return match?.[1]?.replace(/\*/g, '').trim();
  };

  return {
    bookingId: extract(/Booking ID:\s*\*?([A-Z0-9-]+)\*?/i),
    customerName: extract(/Customer:\s*(.+)/i),
    customerPhone: extract(/WhatsApp:\s*(.+)/i),
    occasion: extract(/Occasion:\s*(.+)/i),
    packageName: extract(/Package:\s*(.+)/i),
    date: extract(/Date:\s*(.+)/i),
    time: extract(/Time:\s*(.+)/i),
    total: extract(/Total Amount:\s*\*?([^\n*]+)\*?/i),
    advance: extract(/30% Advance:\s*\*?([^\n*]+)\*?/i),
  };
}
