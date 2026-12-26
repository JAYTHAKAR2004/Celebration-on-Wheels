import 'dotenv/config';
import {
  PrismaClient,
  type CarType,
  type ExtraServiceId,
  type OccasionType,
  type PackageTier,
} from '@prisma/client';
import bcrypt from 'bcryptjs';
import {
  EXTRA_SERVICE_DESCRIPTIONS,
  EXTRA_SERVICE_NAMES,
  EXTRA_SERVICE_PRICES,
  PACKAGE_INCLUSIONS,
  PACKAGE_PRICES,
  PACKAGE_TIER_NAMES,
  PACKAGE_TIER_SUBTITLES,
} from '../src/constants/pricing';
import {
  CAR_TYPE_TO_PRISMA,
  EXTRA_TO_PRISMA,
  OCCASION_TO_PRISMA,
  TIER_TO_PRISMA,
} from '../src/utils/mappers';
import { validatePasswordStrength } from '../src/utils/password';

const prisma = new PrismaClient();

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ADMIN_BCRYPT_ROUNDS = 12;

export async function runSeed(client: PrismaClient = prisma): Promise<void> {
  // 1. Seed DecorationPackages + PackagePrices (insert-only: update: {} protects live admin edits)
  const occasions = ['birthday', 'anniversary', 'wedding', 'new-baby'] as const;
  const tiers = ['tier1', 'tier2', 'tier3'] as const;
  const carTypes = ['sedan', 'suv', 'tata-tiago', 'wagonr', 'suzuki-celerio-gl'] as const;

  let sortOrder = 1;
  for (const occ of occasions) {
    for (const tier of tiers) {
      const prismaOcc: OccasionType = OCCASION_TO_PRISMA[occ];
      const prismaTier: PackageTier = TIER_TO_PRISMA[tier];

      const pkg = await client.decorationPackage.upsert({
        where: {
          occasion_tier: {
            occasion: prismaOcc,
            tier: prismaTier,
          },
        },
        update: {},
        create: {
          occasion: prismaOcc,
          tier: prismaTier,
          name: PACKAGE_TIER_NAMES[occ][tier],
          subtitle: PACKAGE_TIER_SUBTITLES[occ][tier],
          inclusions: PACKAGE_INCLUSIONS[occ][tier],
          isRecommended: tier === 'tier2',
          isActive: true,
          sortOrder,
        },
      });
      sortOrder += 1;

      for (const car of carTypes) {
        const prismaCar: CarType = CAR_TYPE_TO_PRISMA[car];
        const price = PACKAGE_PRICES[occ][tier][car];
        await client.packagePrice.upsert({
          where: {
            packageId_carType: {
              packageId: pkg.id,
              carType: prismaCar,
            },
          },
          update: {},
          create: {
            packageId: pkg.id,
            carType: prismaCar,
            price,
          },
        });
      }
    }
  }

  // 2. Seed ExtraServices (insert-only: update: {} protects live admin edits)
  const extraIds = Object.keys(EXTRA_SERVICE_PRICES) as Array<keyof typeof EXTRA_TO_PRISMA>;
  for (let i = 0; i < extraIds.length; i += 1) {
    const slug = extraIds[i];
    const serviceId: ExtraServiceId = EXTRA_TO_PRISMA[slug];
    await client.extraService.upsert({
      where: { serviceId },
      update: {},
      create: {
        serviceId,
        name: EXTRA_SERVICE_NAMES[slug],
        description: EXTRA_SERVICE_DESCRIPTIONS[slug],
        price: EXTRA_SERVICE_PRICES[slug],
        isActive: true,
        sortOrder: i + 1,
      },
    });
  }

  // Note: AvailabilitySlots are intentionally NOT pre-seeded.
  // availability.service.ts lazily creates slots on demand for all OPERATING_SLOTS
  // (including 00:00-06:00) using authoritative IST date handling, without touching
  // existing availability records.

  // 3. Optional initial Admin user when configured via environment
  const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase() ?? '';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD?.trim() ?? '';
  const adminPhone = process.env.SEED_ADMIN_PHONE?.trim() ?? '';

  const hasAnyAdminVar = Boolean(adminEmail || adminPassword || adminPhone);
  if (hasAnyAdminVar) {
    if (!adminEmail || !adminPassword || !adminPhone) {
      throw new Error(
        'Incomplete admin seed configuration: SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD, and SEED_ADMIN_PHONE must all be provided together.'
      );
    }

    if (!EMAIL_REGEX.test(adminEmail)) {
      throw new Error('Invalid SEED_ADMIN_EMAIL format.');
    }

    if (!INDIAN_MOBILE_REGEX.test(adminPhone)) {
      throw new Error(
        'Invalid SEED_ADMIN_PHONE: must be a valid 10-digit Indian mobile number starting with 6-9.'
      );
    }

    const passwordCheck = validatePasswordStrength(adminPassword);
    if (!passwordCheck.valid) {
      throw new Error(
        `SEED_ADMIN_PASSWORD does not meet password strength requirements: ${passwordCheck.errors.join('; ')}`
      );
    }

    const [existingByEmail, existingByPhone] = await Promise.all([
      client.user.findUnique({ where: { email: adminEmail } }),
      client.user.findUnique({ where: { phone: adminPhone } }),
    ]);

    if (existingByEmail) {
      if (existingByPhone && existingByPhone.id !== existingByEmail.id) {
        throw new Error(
          'Admin seed conflict: SEED_ADMIN_PHONE already belongs to a different user account.'
        );
      }
      if (existingByEmail.role !== 'ADMIN') {
        throw new Error(
          'Admin seed conflict: SEED_ADMIN_EMAIL already belongs to a non-ADMIN account.'
        );
      }
      // Existing ADMIN found — never overwrite password or account data
      return;
    }

    if (existingByPhone) {
      throw new Error(
        'Admin seed conflict: SEED_ADMIN_PHONE already belongs to an existing user account.'
      );
    }

    const passwordHash = await bcrypt.hash(adminPassword, ADMIN_BCRYPT_ROUNDS);
    await client.user.create({
      data: {
        fullName: 'Celebration on Wheels Admin',
        email: adminEmail,
        phone: adminPhone,
        passwordHash,
        role: 'ADMIN',
        isVerified: true,
        isActive: true,
      },
    });
    console.log(`✅ Seeded initial ADMIN account: ${adminEmail}`);
  }
}

if (require.main === module) {
  runSeed()
    .then(() => {
      console.log('✅ Database seed completed successfully');
    })
    .catch((err) => {
      console.error('❌ Database seed failed:', err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
