export type OccasionId = 'birthday' | 'anniversary' | 'wedding' | 'new-baby';

export type CarType =
  | 'sedan'
  | 'suv'
  | 'tata-tiago'
  | 'wagonr'
  | 'suzuki-celerio-gl';

export interface CarModelInfo {
  id: CarType;
  label: string;
  category: string;
  examples: string;
  targetLength: number;
}

export type PackageTier = 'tier1' | 'tier2' | 'tier3';

export type ExtraId =
  | 'extra-balloon-bunch'
  | 'photographer-1hr'
  | 'cold-fire-fountain'
  | 'custom-banner';

export interface CarColorOption {
  id: string;
  name: string;
  hex: string;
  metalness: number;
  roughness: number;
  clearcoat: number;
}

export interface PackageOption {
  tier: PackageTier;
  name: string;
  subtitle: string;
  prices: Record<CarType, number>;
  inclusions: string[];
  recommended?: boolean;
}

export interface OccasionConfig {
  id: OccasionId;
  label: string;
  shortTag: string;
  headline: string;
  description: string;
  accentHex: string;
  imageUrl: string;
  packages: PackageOption[];
}

export interface ExtraOption {
  id: ExtraId;
  name: string;
  description: string;
  price: number;
}

export interface PricingInput {
  occasion: OccasionId;
  carType: CarType;
  packageTier: PackageTier;
  extras: ExtraId[];
  distanceKm: number;
  bookingDate: string; // YYYY-MM-DD
  preferredTime: string; // HH:mm
  now?: Date;
}

export interface SurchargeItem {
  id: 'weekend' | 'wedding' | 'urgent' | 'late-night';
  label: string;
  rate: number; // e.g., 0.15 or 0.20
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

export interface CustomerDetails {
  fullName: string;
  whatsappNumber: string;
  bookingDate: string;
  preferredTime: string;
  address: string;
  distanceKm: number;
  bannerText: string;
}

export type CameraPreset = 'hero' | 'front' | 'side' | 'rear';
