import type {
  CarType as PrismaCarType,
  ExtraServiceId as PrismaExtraServiceId,
  OccasionType as PrismaOccasionType,
  PackageTier as PrismaPackageTier,
} from '@prisma/client';
import type {
  CarType,
  ExtraServiceId,
  OccasionType,
  PackageTier,
} from '../services/pricing.service';

export const OCCASION_TO_PRISMA: Record<OccasionType, PrismaOccasionType> = {
  birthday: 'BIRTHDAY',
  anniversary: 'ANNIVERSARY',
  wedding: 'WEDDING',
  'new-baby': 'NEW_BABY',
};

export const PRISMA_TO_OCCASION: Record<PrismaOccasionType, OccasionType> = {
  BIRTHDAY: 'birthday',
  ANNIVERSARY: 'anniversary',
  WEDDING: 'wedding',
  NEW_BABY: 'new-baby',
};

export const CAR_TYPE_TO_PRISMA: Record<CarType, PrismaCarType> = {
  sedan: 'SEDAN',
  suv: 'SUV',
  'tata-tiago': 'TATA_TIAGO',
  wagonr: 'WAGONR',
  'suzuki-celerio-gl': 'SUZUKI_CELERIO_GL',
};

export const PRISMA_TO_CAR_TYPE: Record<PrismaCarType, CarType> = {
  SEDAN: 'sedan',
  SUV: 'suv',
  TATA_TIAGO: 'tata-tiago',
  WAGONR: 'wagonr',
  SUZUKI_CELERIO_GL: 'suzuki-celerio-gl',
};

export const TIER_TO_PRISMA: Record<PackageTier, PrismaPackageTier> = {
  tier1: 'TIER1',
  tier2: 'TIER2',
  tier3: 'TIER3',
};

export const PRISMA_TO_TIER: Record<PrismaPackageTier, PackageTier> = {
  TIER1: 'tier1',
  TIER2: 'tier2',
  TIER3: 'tier3',
};

export const EXTRA_TO_PRISMA: Record<ExtraServiceId, PrismaExtraServiceId> = {
  'extra-balloon-bunch': 'EXTRA_BALLOON_BUNCH',
  'photographer-1hr': 'PHOTOGRAPHER_1HR',
  'cold-fire-fountain': 'COLD_FIRE_FOUNTAIN',
  'custom-banner': 'CUSTOM_BANNER',
};

export const PRISMA_TO_EXTRA: Record<PrismaExtraServiceId, ExtraServiceId> = {
  EXTRA_BALLOON_BUNCH: 'extra-balloon-bunch',
  PHOTOGRAPHER_1HR: 'photographer-1hr',
  COLD_FIRE_FOUNTAIN: 'cold-fire-fountain',
  CUSTOM_BANNER: 'custom-banner',
};
