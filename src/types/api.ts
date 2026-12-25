/**
 * Authoritative TypeScript contracts matching the Celebration on Wheels backend (/api/v1).
 * Do not invent fields not returned by the backend.
 */

export type BookingStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED';

export type PaymentStatus =
  | 'UNPAID'
  | 'ADVANCE_PENDING'
  | 'ADVANCE_PAID'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'REFUNDED'
  | 'FAILED';

export type RefundMode = 'MANUAL_LEDGER' | 'RAZORPAY_GATEWAY';
export type RefundStatus = 'INITIATED' | 'PENDING' | 'PROCESSED' | 'FAILED';

export interface ApiUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: 'CUSTOMER' | 'ADMIN';
  isVerified: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface ApiAddress {
  id: string;
  label: string;
  fullAddress: string;
  landmark?: string | null;
  isDefault: boolean;
}

export interface ApiSurchargeItem {
  id: 'weekend' | 'wedding' | 'urgent' | 'late-night';
  label: string;
  rate: number;
  amount: number;
}

export interface ApiPricingBreakdown {
  packagePrice: number;
  extrasTotal: number;
  travelCharge: number;
  billableKm: number;
  subtotal: number;
  surcharges: ApiSurchargeItem[];
  surchargeTotal: number;
  total: number;
  advance: number;
  balance: number;
}

export interface ApiDecorationPackage {
  id: string;
  occasion: string;
  tier: string;
  name: string;
  subtitle: string;
  inclusions: string[];
  recommended: boolean;
  prices: Record<string, number>;
}

export interface ApiDefaultPackageOption {
  tier: string;
  name: string;
  subtitle: string;
  prices: Record<string, number>;
  inclusions: string[];
  recommended: boolean;
}

export interface ApiOccasionCatalog {
  id: string;
  label: string;
  shortTag: string;
  headline: string;
  description: string;
  accentHex: string;
  packages: ApiDefaultPackageOption[];
}

export interface ApiExtraService {
  id: string;
  dbId?: string;
  name: string;
  description: string;
  price: number;
}

export type ApiPackageCatalogResponse =
  | {
      source: 'database';
      packages: ApiDecorationPackage[];
      extras: ApiExtraService[];
    }
  | {
      source: 'defaults';
      occasions: ApiOccasionCatalog[];
      extras: ApiExtraService[];
    };

export interface ApiAvailabilitySlot {
  id?: string;
  date: string;
  startTime: string;
  endTime: string;
  maxBookings: number;
  currentBookings: number;
  remainingCapacity: number;
  isActive: boolean;
  isBlackout: boolean;
  blackoutReason?: string | null;
  isAvailable: boolean;
}

export interface ApiRefundEligibility {
  applicableScheduledAt: string;
  hoursBeforeBooking: number;
  refundEligibilityPercent: 0 | 50 | 100;
  verifiedPaidAmount: number;
  previouslyRecordedRefunds: number;
  remainingRefundableAmount: number;
  eligibleRefundAmount: number;
  isRefundProcessed: false;
}

export interface ApiPaymentSummary {
  id: string;
  bookingId?: string;
  amount: number;
  status: PaymentStatus | string;
  transactionId?: string | null;
  gatewayOrderId?: string | null;
  gatewayPaymentId?: string | null;
  paymentMethod: string;
  refundAmount?: number;
  refundReason?: string | null;
  refundedAt?: string | null;
  verifiedAt?: string | null;
  createdAt: string;
  booking?: {
    id: string;
    bookingNumber: string;
    occasion: string;
    totalAmount: number;
    advanceAmount: number;
    paymentStatus: PaymentStatus;
  };
}

export interface ApiPaymentRefund {
  id: string;
  amount: number;
  mode: RefundMode;
  status: RefundStatus;
  gatewayRefundId: string | null;
  reason: string;
  initiatedBy: string | null;
  failureReason: string | null;
  createdAt: string;
  processedAt: string | null;
}

export interface ApiPaymentRefundHistory {
  paymentId: string;
  bookingId: string;
  paymentAmount: number;
  paymentStatus: PaymentStatus;
  totalFinalizedRefundAmount: number;
  inFlightReservedAmount: number;
  remainingRefundableAmount: number;
  refunds: ApiPaymentRefund[];
}

export interface ApiReconciliationReport {
  paymentId: string;
  bookingId: string;
  gatewayPaymentId: string;
  remoteRefundCount: number;
  reconciledCount: number;
  truncated: boolean;
  pagination: {
    pageSize: number;
    pagesFetched: number;
    maxPages: number;
    truncated: boolean;
  };
  reconciledRefunds: Array<{
    localRefundId: string;
    gatewayRefundId: string;
    previousStatus: RefundStatus;
    newStatus: RefundStatus;
    amount: number;
  }>;
  discrepancies: {
    remoteOnlyRefunds: Array<{
      gatewayRefundId: string;
      amountPaise: number;
      status: string;
      receipt: string | null;
    }>;
    amountMismatches: Array<{
      localRefundId: string;
      gatewayRefundId: string;
      localAmountPaise: number;
      remoteAmountPaise: number;
    }>;
    unconfirmedLocalProcessed: Array<{
      localRefundId: string;
      gatewayRefundId: string | null;
      remoteStatus: string | null;
    }>;
    conflictingTerminalStates: Array<{
      localRefundId: string;
      gatewayRefundId: string;
      localStatus: RefundStatus;
      remoteStatus: string;
      localAmountPaise: number;
      remoteAmountPaise: number;
    }>;
    uncertainInitiatedRefunds: Array<{
      localRefundId: string;
      amount: number;
      createdAt: string;
    }>;
  };
  paymentStatus: PaymentStatus;
  paymentRefundAmount: number;
  bookingPaymentStatus: PaymentStatus;
  remainingRefundableAmount: number;
}

export interface ApiBooking {
  id: string;
  bookingNumber: string;
  occasion: string;
  carType: string;
  carColor?: string | null;
  packageId?: string;
  bookingDate: string;
  bookingTime: string;
  originalBookingDate?: string | null;
  originalBookingTime?: string | null;
  fullAddress: string;
  landmark?: string | null;
  distanceKm: number;
  bannerMessage?: string | null;
  subtotal: number;
  travelCharge: number;
  surchargeTotal: number;
  totalAmount: number;
  advanceAmount: number;
  balanceAmount: number;
  bookingStatus: BookingStatus;
  paymentStatus: PaymentStatus;
  assignedTeamId?: string | null;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  refundEligibilityPercent?: number | null;
  eligibleRefundAmount?: number | null;
  refundEligibility?: ApiRefundEligibility;
  createdAt: string;
  customer?: { id: string; fullName: string; email?: string; phone: string };
  package?: { id: string; name: string; occasion: string };
  payments?: ApiPaymentSummary[];
}

export interface ApiNotification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: string;
  audience: 'CUSTOMER' | 'ADMIN';
  relatedBookingId: string | null;
  isRead: boolean;
  createdAt: string;
}
