import 'dotenv/config';
import { PrismaClient, type CarType, type OccasionType, type PackageTier, type ExtraServiceId } from '@prisma/client';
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

const prisma = new PrismaClient();

const DEFAULT_TIME_SLOTS = [
  { startTime: '09:00', endTime: '12:00', maxBookings: 3 },
  { startTime: '12:00', endTime: '15:00', maxBookings: 3 },
  { startTime: '15:00', endTime: '18:00', maxBookings: 3 },
  { startTime: '18:00', endTime: '21:00', maxBookings: 3 },
  { startTime: '21:00', endTime: '23:59', maxBookings: 2 },
];

export async function runSeed(client: PrismaClient = prisma): Promise<void> {
  // 1. Seed DecorationPackages + PackagePrices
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
        update: {
          name: PACKAGE_TIER_NAMES[occ][tier],
          subtitle: PACKAGE_TIER_SUBTITLES[occ][tier],
          inclusions: PACKAGE_INCLUSIONS[occ][tier],
          isRecommended: tier === 'tier2',
          isActive: true,
          sortOrder,
        },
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
          update: { price },
          create: {
            packageId: pkg.id,
            carType: prismaCar,
            price,
          },
        });
      }
    }
  }

  // 2. Seed ExtraServices
  const extraIds = Object.keys(EXTRA_SERVICE_PRICES) as Array<keyof typeof EXTRA_TO_PRISMA>;
  for (let i = 0; i < extraIds.length; i += 1) {
    const slug = extraIds[i];
    const serviceId: ExtraServiceId = EXTRA_TO_PRISMA[slug];
    await client.extraService.upsert({
      where: { serviceId },
      update: {
        name: EXTRA_SERVICE_NAMES[slug],
        description: EXTRA_SERVICE_DESCRIPTIONS[slug],
        price: EXTRA_SERVICE_PRICES[slug],
        isActive: true,
        sortOrder: i + 1,
      },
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

  // 3. Seed AvailabilitySlots for next 14 days
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let dayOffset = 0; dayOffset < 14; dayOffset += 1) {
    const slotDate = new Date(today);
    slotDate.setDate(today.getDate() + dayOffset);

    for (const slot of DEFAULT_TIME_SLOTS) {
      await client.availabilitySlot.upsert({
        where: {
          date_startTime_endTime: {
            date: slotDate,
            startTime: slot.startTime,
            endTime: slot.endTime,
          },
        },
        update: {},
        create: {
          date: slotDate,
          startTime: slot.startTime,
          endTime: slot.endTime,
          maxBookings: slot.maxBookings,
          currentBookings: 0,
          isActive: true,
          isBlackout: false,
        },
      });
    }
  }

  // 4. Optional initial Admin user when configured via environment
  const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD?.trim();
  if (adminEmail && adminPassword) {
    const existingAdmin = await client.user.findUnique({ where: { email: adminEmail } });
    if (!existingAdmin) {
      const passwordHash = await bcrypt.hash(adminPassword, 12);
      await client.user.create({
        data: {
          fullName: 'Celebration on Wheels Admin',
          email: adminEmail,
          phone: '9316138553',
          passwordHash,
          role: 'ADMIN',
          isVerified: true,
          isActive: true,
        },
      });
      console.log(`✅ Seeded initial ADMIN account: ${adminEmail}`);
    }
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
