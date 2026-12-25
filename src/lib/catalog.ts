import type {
  ApiDecorationPackage,
  ApiExtraService,
  ApiPackageCatalogResponse,
} from '../types/api';
import type { CarType, ExtraId, OccasionId, PackageTier } from '../types/booking';

export interface SupportedVehicleMeta {
  id: CarType;
  label: string;
  category: string;
  examples: string;
}

/**
 * Strictly matches backend `carTypeSchema` in backend/src/validators/booking.validator.ts.
 * Do not add vehicle types unsupported by the backend.
 */
export const SUPPORTED_VEHICLES: readonly SupportedVehicleMeta[] = [
  {
    id: 'sedan',
    label: 'Sedan',
    category: 'Executive Sedan',
    examples: 'City, Virtus, C-Class',
  },
  {
    id: 'suv',
    label: 'SUV',
    category: 'Flagship SUV',
    examples: 'Creta, Fortuner, X5',
  },
  {
    id: 'tata-tiago',
    label: 'Tata Tiago',
    category: 'Compact Hatchback',
    examples: 'Tata Tiago / Altroz',
  },
  {
    id: 'wagonr',
    label: 'WagonR',
    category: 'Tall-Boy Hatchback',
    examples: 'Maruti Suzuki WagonR',
  },
  {
    id: 'suzuki-celerio-gl',
    label: 'Suzuki Celerio GL',
    category: 'City Hatchback',
    examples: 'Maruti Suzuki Celerio GL',
  },
] as const;

export const SUPPORTED_CAR_TYPE_IDS: readonly CarType[] = SUPPORTED_VEHICLES.map(
  (v) => v.id
);

const OCCASION_ORDER: readonly OccasionId[] = [
  'birthday',
  'anniversary',
  'wedding',
  'new-baby',
];

const TIER_ORDER: readonly PackageTier[] = ['tier1', 'tier2', 'tier3'];

const OCCASION_LABELS: Record<OccasionId, string> = {
  birthday: 'Birthday',
  anniversary: 'Anniversary',
  wedding: 'Wedding',
  'new-baby': 'New Baby',
};

const VALID_OCCASIONS = new Set<string>(OCCASION_ORDER);
const VALID_TIERS = new Set<string>(TIER_ORDER);
const VALID_CAR_TYPES = new Set<string>(SUPPORTED_CAR_TYPE_IDS);
const VALID_EXTRA_IDS = new Set<string>([
  'extra-balloon-bunch',
  'photographer-1hr',
  'cold-fire-fountain',
  'custom-banner',
]);

export function isSupportedOccasion(value: string): value is OccasionId {
  return VALID_OCCASIONS.has(value);
}

export function isSupportedTier(value: string): value is PackageTier {
  return VALID_TIERS.has(value);
}

export function isSupportedCarType(value: string): value is CarType {
  return VALID_CAR_TYPES.has(value);
}

export function isSupportedExtraId(value: string): value is ExtraId {
  return VALID_EXTRA_IDS.has(value);
}

export function getSupportedVehicleMeta(carType: CarType): SupportedVehicleMeta {
  return (
    SUPPORTED_VEHICLES.find((v) => v.id === carType) ?? SUPPORTED_VEHICLES[0]
  );
}

function toTitleCaseFallback(raw: string): string {
  return raw
    .trim()
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Formats backend occasion enums (e.g. 'NEW_BABY', 'birthday') into human-readable labels
 * without modifying underlying API values or DTOs.
 */
export function formatOccasionLabel(raw: string): string {
  const normalized = raw.trim().toLowerCase().replace(/_/g, '-');
  if (isSupportedOccasion(normalized)) {
    return OCCASION_LABELS[normalized];
  }
  return toTitleCaseFallback(raw);
}

/**
 * Formats backend vehicle enums (e.g. 'TATA_TIAGO', 'SUZUKI_CELERIO_GL', 'SEDAN')
 * into human-readable labels without modifying underlying API values or DTOs.
 */
export function formatVehicleLabel(raw: string): string {
  const normalized = raw.trim().toLowerCase().replace(/_/g, '-');
  const found = SUPPORTED_VEHICLES.find((v) => v.id === normalized);
  if (found) {
    return found.label;
  }
  return toTitleCaseFallback(raw);
}

export interface CatalogPackageView {
  /** Database CUID when catalog source is 'database'; omitted for 'defaults'. */
  id?: string;
  key: string;
  occasion: OccasionId;
  tier: PackageTier;
  name: string;
  subtitle: string;
  inclusions: string[];
  recommended: boolean;
  prices: Record<string, number>;
}

export interface CatalogOccasionGroup {
  id: OccasionId;
  label: string;
  shortTag?: string;
  headline?: string;
  description?: string;
  accentHex?: string;
  packages: CatalogPackageView[];
}

export interface CatalogView {
  source: 'database' | 'defaults';
  occasions: CatalogOccasionGroup[];
  packages: CatalogPackageView[];
  extras: ApiExtraService[];
  supportedCarTypes: CarType[];
}

function extractSupportedCarTypes(packages: CatalogPackageView[]): CarType[] {
  const present = new Set<CarType>();
  for (const pkg of packages) {
    for (const [key, value] of Object.entries(pkg.prices)) {
      if (isSupportedCarType(key) && typeof value === 'number' && Number.isFinite(value)) {
        present.add(key);
      }
    }
  }
  return SUPPORTED_CAR_TYPE_IDS.filter((id) => present.has(id));
}

function mapDbPackage(pkg: ApiDecorationPackage): CatalogPackageView | null {
  if (!isSupportedOccasion(pkg.occasion) || !isSupportedTier(pkg.tier)) {
    return null;
  }
  return {
    id: pkg.id,
    key: pkg.id,
    occasion: pkg.occasion,
    tier: pkg.tier,
    name: pkg.name,
    subtitle: pkg.subtitle,
    inclusions: pkg.inclusions,
    recommended: pkg.recommended,
    prices: pkg.prices,
  };
}

/**
 * Explicit presentation adapter for ApiPackageCatalogResponse.
 * Handles both 'database' and 'defaults' backend shapes without mutating
 * the API contract or substituting hardcoded prices.
 */
export function adaptPackageCatalog(
  response: ApiPackageCatalogResponse
): CatalogView {
  if (response.source === 'database') {
    const packages = response.packages
      .map(mapDbPackage)
      .filter((p): p is CatalogPackageView => p !== null);

    const byOccasion = new Map<OccasionId, CatalogPackageView[]>();
    for (const pkg of packages) {
      const list = byOccasion.get(pkg.occasion) ?? [];
      list.push(pkg);
      byOccasion.set(pkg.occasion, list);
    }

    const occasions: CatalogOccasionGroup[] = [];
    for (const occId of OCCASION_ORDER) {
      const occPackages = byOccasion.get(occId);
      if (!occPackages || occPackages.length === 0) continue;
      occPackages.sort(
        (a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier)
      );
      occasions.push({
        id: occId,
        label: OCCASION_LABELS[occId],
        packages: occPackages,
      });
    }

    return {
      source: 'database',
      occasions,
      packages,
      extras: response.extras,
      supportedCarTypes: extractSupportedCarTypes(packages),
    };
  }

  // Defaults response shape
  const occasions: CatalogOccasionGroup[] = [];
  const allPackages: CatalogPackageView[] = [];

  for (const occ of response.occasions) {
    if (!isSupportedOccasion(occ.id)) continue;
    const mapped: CatalogPackageView[] = [];
    for (const pkg of occ.packages) {
      if (!isSupportedTier(pkg.tier)) continue;
      const item: CatalogPackageView = {
        key: `${occ.id}:${pkg.tier}`,
        occasion: occ.id,
        tier: pkg.tier,
        name: pkg.name,
        subtitle: pkg.subtitle,
        inclusions: pkg.inclusions,
        recommended: pkg.recommended,
        prices: pkg.prices,
      };
      mapped.push(item);
      allPackages.push(item);
    }
    if (mapped.length > 0) {
      mapped.sort(
        (a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier)
      );
      occasions.push({
        id: occ.id,
        label: occ.label || OCCASION_LABELS[occ.id],
        shortTag: occ.shortTag,
        headline: occ.headline,
        description: occ.description,
        accentHex: occ.accentHex,
        packages: mapped,
      });
    }
  }

  return {
    source: 'defaults',
    occasions,
    packages: allPackages,
    extras: response.extras,
    supportedCarTypes: extractSupportedCarTypes(allPackages),
  };
}

export function getPackagePriceForVehicle(
  pkg: CatalogPackageView | null | undefined,
  carType: CarType
): number | null {
  if (!pkg) return null;
  const price = pkg.prices[carType];
  return typeof price === 'number' && Number.isFinite(price) ? price : null;
}

export function getStartingPriceForOccasion(
  occasion: CatalogOccasionGroup | undefined,
  carType: CarType
): number | null {
  if (!occasion || occasion.packages.length === 0) return null;
  let min: number | null = null;
  for (const pkg of occasion.packages) {
    const price = getPackagePriceForVehicle(pkg, carType);
    if (price !== null && (min === null || price < min)) {
      min = price;
    }
  }
  return min;
}
