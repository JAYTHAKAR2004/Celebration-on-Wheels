import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import type { PrismaClient } from '@prisma/client';
import { runSeed } from '../prisma/seed';
import { OPERATING_SLOTS } from '../src/modules/availability/availability.service';

interface MockPackage {
  id: string;
  occasion: string;
  tier: string;
  name: string;
  subtitle: string;
  inclusions: string[];
  isRecommended: boolean;
  isActive: boolean;
  sortOrder: number;
}

interface MockPackagePrice {
  id: string;
  packageId: string;
  carType: string;
  price: number;
}

interface MockExtraService {
  id: string;
  serviceId: string;
  name: string;
  description: string;
  price: number;
  isActive: boolean;
  sortOrder: number;
}

interface MockUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  passwordHash: string;
  role: 'CUSTOMER' | 'ADMIN';
  isVerified: boolean;
  isActive: boolean;
}

function createInMemorySeedPrisma() {
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}_${seq++}`;

  const store = {
    packages: [] as MockPackage[],
    packagePrices: [] as MockPackagePrice[],
    extras: [] as MockExtraService[],
    users: [] as MockUser[],
    availabilitySlots: [
      {
        id: 'slot_existing_1',
        date: new Date('2026-12-30T00:00:00.000Z'),
        startTime: '18:00',
        endTime: '21:00',
        maxBookings: 3,
        currentBookings: 2,
        isActive: true,
        isBlackout: true,
        blackoutReason: 'Private VIP event',
      },
    ],
  };

  const availabilitySlotMock = {
    upsert: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn(),
  };

  const client = {
    decorationPackage: {
      upsert: jest.fn(
        async (args: {
          where: { occasion_tier: { occasion: string; tier: string } };
          update: Partial<MockPackage>;
          create: Omit<MockPackage, 'id'>;
        }) => {
          const existing = store.packages.find(
            (p) =>
              p.occasion === args.where.occasion_tier.occasion &&
              p.tier === args.where.occasion_tier.tier
          );
          if (existing) {
            Object.assign(existing, args.update);
            return existing;
          }
          const created: MockPackage = { id: nextId('pkg'), ...args.create };
          store.packages.push(created);
          return created;
        }
      ),
    },
    packagePrice: {
      upsert: jest.fn(
        async (args: {
          where: { packageId_carType: { packageId: string; carType: string } };
          update: Partial<MockPackagePrice>;
          create: Omit<MockPackagePrice, 'id'>;
        }) => {
          const existing = store.packagePrices.find(
            (p) =>
              p.packageId === args.where.packageId_carType.packageId &&
              p.carType === args.where.packageId_carType.carType
          );
          if (existing) {
            Object.assign(existing, args.update);
            return existing;
          }
          const created: MockPackagePrice = { id: nextId('price'), ...args.create };
          store.packagePrices.push(created);
          return created;
        }
      ),
    },
    extraService: {
      upsert: jest.fn(
        async (args: {
          where: { serviceId: string };
          update: Partial<MockExtraService>;
          create: Omit<MockExtraService, 'id'>;
        }) => {
          const existing = store.extras.find(
            (e) => e.serviceId === args.where.serviceId
          );
          if (existing) {
            Object.assign(existing, args.update);
            return existing;
          }
          const created: MockExtraService = { id: nextId('extra'), ...args.create };
          store.extras.push(created);
          return created;
        }
      ),
    },
    availabilitySlot: availabilitySlotMock,
    user: {
      findUnique: jest.fn(
        async (args: { where: { email?: string; phone?: string } }) => {
          if (args.where.email) {
            return store.users.find((u) => u.email === args.where.email) ?? null;
          }
          if (args.where.phone) {
            return store.users.find((u) => u.phone === args.where.phone) ?? null;
          }
          return null;
        }
      ),
      create: jest.fn(async (args: { data: Omit<MockUser, 'id'> }) => {
        const created: MockUser = { id: nextId('user'), ...args.data };
        store.users.push(created);
        return created;
      }),
    },
  } as unknown as PrismaClient;

  return { client, store, availabilitySlotMock };
}

describe('Phase 7.1 — Production Seed Hardening (Unit)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.SEED_ADMIN_EMAIL;
    delete process.env.SEED_ADMIN_PASSWORD;
    delete process.env.SEED_ADMIN_PHONE;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe('S-1 — Insert-Only Catalog Protection', () => {
    it('creates initial catalog records and preserves admin-edited prices, metadata, active status, and extras on reruns', async () => {
      const { client, store } = createInMemorySeedPrisma();

      // First run populates 12 packages, 60 prices, 4 extras
      await runSeed(client);
      expect(store.packages).toHaveLength(12);
      expect(store.packagePrices).toHaveLength(60);
      expect(store.extras).toHaveLength(4);

      // Simulate production admin edits
      const bdayBasic = store.packages.find(
        (p) => p.occasion === 'BIRTHDAY' && p.tier === 'TIER1'
      )!;
      bdayBasic.name = 'Birthday Essential (Custom)';
      bdayBasic.subtitle = 'Admin customized subtitle';
      bdayBasic.inclusions = ['Custom inclusion'];
      bdayBasic.isRecommended = true;
      bdayBasic.isActive = false;
      bdayBasic.sortOrder = 99;

      const bdaySedanPrice = store.packagePrices.find(
        (p) => p.packageId === bdayBasic.id && p.carType === 'SEDAN'
      )!;
      bdaySedanPrice.price = 1899;

      const extraBalloon = store.extras.find(
        (e) => e.serviceId === 'EXTRA_BALLOON_BUNCH'
      )!;
      extraBalloon.name = 'Premium Balloon Bunch';
      extraBalloon.description = 'Admin updated description';
      extraBalloon.price = 399;
      extraBalloon.isActive = false;
      extraBalloon.sortOrder = 50;

      // Second run must NOT overwrite any existing production catalog edits
      await runSeed(client);

      expect(store.packages).toHaveLength(12);
      expect(store.packagePrices).toHaveLength(60);
      expect(store.extras).toHaveLength(4);

      expect(bdayBasic.name).toBe('Birthday Essential (Custom)');
      expect(bdayBasic.subtitle).toBe('Admin customized subtitle');
      expect(bdayBasic.inclusions).toEqual(['Custom inclusion']);
      expect(bdayBasic.isRecommended).toBe(true);
      expect(bdayBasic.isActive).toBe(false);
      expect(bdayBasic.sortOrder).toBe(99);
      expect(bdaySedanPrice.price).toBe(1899);

      expect(extraBalloon.name).toBe('Premium Balloon Bunch');
      expect(extraBalloon.description).toBe('Admin updated description');
      expect(extraBalloon.price).toBe(399);
      expect(extraBalloon.isActive).toBe(false);
      expect(extraBalloon.sortOrder).toBe(50);
    });
  });

  describe('S-2 — Availability Slot Safety & Lazy Operating Windows', () => {
    it('does not touch AvailabilitySlot records and relies on lazy OPERATING_SLOTS including 00:00-06:00', async () => {
      const { client, store, availabilitySlotMock } = createInMemorySeedPrisma();
      const snapshotBefore = JSON.stringify(store.availabilitySlots);

      await runSeed(client);

      expect(availabilitySlotMock.upsert).not.toHaveBeenCalled();
      expect(availabilitySlotMock.create).not.toHaveBeenCalled();
      expect(availabilitySlotMock.update).not.toHaveBeenCalled();
      expect(availabilitySlotMock.delete).not.toHaveBeenCalled();
      expect(availabilitySlotMock.deleteMany).not.toHaveBeenCalled();
      expect(JSON.stringify(store.availabilitySlots)).toBe(snapshotBefore);

      // Verify lazy OPERATING_SLOTS covers all 6 windows including 00:00-06:00
      expect(
        OPERATING_SLOTS.some(
          (s) => s.startTime === '00:00' && s.endTime === '06:00'
        )
      ).toBe(true);
    });
  });

  describe('S-3 — Safe Admin Bootstrap', () => {
    it('skips admin creation cleanly when no SEED_ADMIN_* env vars are provided', async () => {
      const { client, store } = createInMemorySeedPrisma();
      await runSeed(client);
      expect(store.users).toHaveLength(0);
    });

    it('rejects incomplete admin configuration instead of creating an account with hardcoded defaults', async () => {
      const { client, store } = createInMemorySeedPrisma();
      process.env.SEED_ADMIN_EMAIL = 'admin@prasang.in';
      process.env.SEED_ADMIN_PASSWORD = 'StrongPassword@2026';
      // Missing SEED_ADMIN_PHONE

      await expect(runSeed(client)).rejects.toThrow(
        /Incomplete admin seed configuration/i
      );
      expect(store.users).toHaveLength(0);
    });

    it('rejects weak admin passwords before hashing', async () => {
      const { client, store } = createInMemorySeedPrisma();
      process.env.SEED_ADMIN_EMAIL = 'admin@prasang.in';
      process.env.SEED_ADMIN_PASSWORD = 'weakpassword';
      process.env.SEED_ADMIN_PHONE = '9876543210';

      await expect(runSeed(client)).rejects.toThrow(
        /does not meet password strength requirements/i
      );
      expect(store.users).toHaveLength(0);
    });

    it('creates initial ADMIN with bcrypt hash and never overwrites password on reruns', async () => {
      const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
      try {
        const { client, store } = createInMemorySeedPrisma();
        process.env.SEED_ADMIN_EMAIL = 'Admin@Prasang.in';
        process.env.SEED_ADMIN_PASSWORD = 'StrongPassword@2026';
        process.env.SEED_ADMIN_PHONE = '9876543210';

        await runSeed(client);
        expect(store.users).toHaveLength(1);
        const created = store.users[0];
        expect(created.email).toBe('admin@prasang.in');
        expect(created.phone).toBe('9876543210');
        expect(created.role).toBe('ADMIN');
        expect(await bcrypt.compare('StrongPassword@2026', created.passwordHash)).toBe(
          true
        );

        // Simulate admin rotating password later, then re-running seed with old env password
        const rotatedHash = created.passwordHash;
        created.passwordHash = '$2a$12$rotatedHashMustNotBeOverwritten';
        created.fullName = 'Custom Admin Name';

        await runSeed(client);

        expect(store.users).toHaveLength(1);
        expect(store.users[0].passwordHash).toBe('$2a$12$rotatedHashMustNotBeOverwritten');
        expect(store.users[0].passwordHash).not.toBe(rotatedHash);
        expect(store.users[0].fullName).toBe('Custom Admin Name');
      } finally {
        logSpy.mockRestore();
      }
    });

    it('fails with actionable errors on email or phone conflicts instead of triggering P2002', async () => {
      const { client, store } = createInMemorySeedPrisma();
      store.users.push({
        id: 'existing_customer_1',
        fullName: 'Existing Customer',
        email: 'customer@prasang.in',
        phone: '9876543210',
        passwordHash: 'hash',
        role: 'CUSTOMER',
        isVerified: true,
        isActive: true,
      });

      // Phone conflict with existing customer
      process.env.SEED_ADMIN_EMAIL = 'admin@prasang.in';
      process.env.SEED_ADMIN_PASSWORD = 'StrongPassword@2026';
      process.env.SEED_ADMIN_PHONE = '9876543210';
      await expect(runSeed(client)).rejects.toThrow(
        /SEED_ADMIN_PHONE already belongs to an existing user account/i
      );

      // Email conflict with existing non-ADMIN customer
      process.env.SEED_ADMIN_EMAIL = 'customer@prasang.in';
      process.env.SEED_ADMIN_PHONE = '9876543211';
      await expect(runSeed(client)).rejects.toThrow(
        /SEED_ADMIN_EMAIL already belongs to a non-ADMIN account/i
      );

      expect(store.users).toHaveLength(1);
    });
  });

  describe('S-4 — Standard Prisma Seed Command Configuration', () => {
    it('configures prisma.seed in backend/package.json while preserving prisma:seed script', () => {
      const pkgPath = path.resolve(__dirname, '../package.json');
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        prisma?: { seed?: string };
        scripts?: Record<string, string>;
      };

      expect(pkg.prisma?.seed).toBe('tsx prisma/seed.ts');
      expect(pkg.scripts?.['prisma:seed']).toBe('tsx prisma/seed.ts');
    });
  });
});
