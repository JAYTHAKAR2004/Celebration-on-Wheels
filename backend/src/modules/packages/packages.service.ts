import { prisma } from '../../config/database';
import {
  getAllExtraServices,
  getAllOccasionConfigs,
} from '../../services/pricing.service';
import {
  PRISMA_TO_CAR_TYPE,
  PRISMA_TO_EXTRA,
  PRISMA_TO_OCCASION,
  PRISMA_TO_TIER,
} from '../../utils/mappers';

export async function getCatalog() {
  const [dbPackages, dbExtras] = await Promise.all([
    prisma.decorationPackage.findMany({
      where: { isActive: true },
      include: { prices: true },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.extraService.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    }),
  ]);

  if (dbPackages.length === 0) {
    return {
      occasions: getAllOccasionConfigs(),
      extras: getAllExtraServices(),
      source: 'defaults',
    };
  }

  const packages = dbPackages.map((pkg) => {
    const prices: Record<string, number> = {};
    for (const p of pkg.prices) {
      prices[PRISMA_TO_CAR_TYPE[p.carType]] = p.price;
    }
    return {
      id: pkg.id,
      occasion: PRISMA_TO_OCCASION[pkg.occasion],
      tier: PRISMA_TO_TIER[pkg.tier],
      name: pkg.name,
      subtitle: pkg.subtitle,
      inclusions: pkg.inclusions,
      recommended: pkg.isRecommended,
      prices,
    };
  });

  const extras =
    dbExtras.length > 0
      ? dbExtras.map((ex) => ({
          id: PRISMA_TO_EXTRA[ex.serviceId],
          dbId: ex.id,
          name: ex.name,
          description: ex.description,
          price: ex.price,
        }))
      : getAllExtraServices();

  return {
    packages,
    extras,
    source: 'database',
  };
}
