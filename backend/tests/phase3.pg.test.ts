import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/database';
import { toDateOnlyUtc } from '../src/modules/availability/availability.service';
import { computeBookingRequestHash } from '../src/validators/booking.validator';

const app = createApp();

const TEST_USER_1 = {
  fullName: 'Phase3 PG Tester One',
  email: 'phase3-pg-user1@cow-test.local',
  phone: '9999000301',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_USER_2 = {
  fullName: 'Phase3 PG Tester Two',
  email: 'phase3-pg-user2@cow-test.local',
  phone: '9999000302',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_USER_EMAILS = [TEST_USER_1.email, TEST_USER_2.email];
const TEST_USER_PHONES = [TEST_USER_1.phone, TEST_USER_2.phone];

// Isolated future year window per run (cleanup strictly by tracked IDs, never by date range)
const RUN_YEAR = 2200 + (Math.floor(Date.now() / 1000) % 6000);
const testDate = (day: number): string =>
  `${RUN_YEAR}-08-${String(day).padStart(2, '0')}`;

const trackedUserIds = new Set<string>();
const trackedBookingIds = new Set<string>();
const trackedSlotIds = new Set<string>();

function trackBookingResponse(res: request.Response): void {
  const b = res.body?.data?.booking;
  if (b?.id) trackedBookingIds.add(b.id);
  if (b?.availabilitySlotId) trackedSlotIds.add(b.availabilitySlotId);
}

async function cleanupPhase3TestData(): Promise<void> {
  const matchedUsers = await prisma.user.findMany({
    where: {
      OR: [
        { email: { in: TEST_USER_EMAILS } },
        { phone: { in: TEST_USER_PHONES } },
      ],
    },
    select: { id: true },
  });

  const userIdList = Array.from(
    new Set([...trackedUserIds, ...matchedUsers.map((u) => u.id)])
  );

  const ownedBookings =
    userIdList.length > 0
      ? await prisma.booking.findMany({
          where: { customerId: { in: userIdList } },
          select: { id: true, availabilitySlotId: true },
        })
      : [];

  const bookingIdList = Array.from(
    new Set([...trackedBookingIds, ...ownedBookings.map((b) => b.id)])
  );

  const slotIdList = Array.from(
    new Set([
      ...trackedSlotIds,
      ...ownedBookings
        .map((b) => b.availabilitySlotId)
        .filter((id): id is string => Boolean(id)),
    ])
  );

  if (userIdList.length > 0) {
    await prisma.bookingIdempotency.deleteMany({
      where: { userId: { in: userIdList } },
    });
  }

  if (bookingIdList.length > 0) {
    await prisma.bookingIdempotency.deleteMany({
      where: { bookingId: { in: bookingIdList } },
    });
    await prisma.review.deleteMany({
      where: { bookingId: { in: bookingIdList } },
    });
    await prisma.bookingItem.deleteMany({
      where: { bookingId: { in: bookingIdList } },
    });
    await prisma.payment.deleteMany({
      where: { bookingId: { in: bookingIdList } },
    });
    await prisma.notification.deleteMany({
      where: { relatedBookingId: { in: bookingIdList } },
    });
    await prisma.booking.deleteMany({
      where: { id: { in: bookingIdList } },
    });
  }

  if (slotIdList.length > 0) {
    await prisma.availabilitySlot.deleteMany({
      where: {
        id: { in: slotIdList },
        bookings: { none: {} },
      },
    });
  }

  if (userIdList.length > 0) {
    await prisma.notification.deleteMany({
      where: { userId: { in: userIdList } },
    });
    await prisma.refreshToken.deleteMany({
      where: { userId: { in: userIdList } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: userIdList } },
    });
  }

  trackedBookingIds.clear();
  trackedSlotIds.clear();
  trackedUserIds.clear();
}

describe('Phase 3: Real PostgreSQL Strict Pricing, Idempotency & Booking Reference Safety', () => {
  let token1 = '';
  let token2 = '';
  let user1Id = '';

  beforeAll(async () => {
    const dbCheck = await prisma.$queryRaw<Array<{ current_db: string }>>`
      SELECT current_database() AS current_db;
    `;
    const activeDb = dbCheck[0]?.current_db ?? '';
    if (!activeDb.endsWith('_test')) {
      throw new Error(
        `Refusing to run Phase 3 PostgreSQL tests against non-test database "${activeDb}"`
      );
    }

    await cleanupPhase3TestData();

    const signup1 = await request(app).post('/api/v1/auth/signup').send(TEST_USER_1);
    expect(signup1.status).toBe(201);
    user1Id = signup1.body.data.user.id;
    trackedUserIds.add(user1Id);
    token1 = signup1.body.data.accessToken;

    const signup2 = await request(app).post('/api/v1/auth/signup').send(TEST_USER_2);
    expect(signup2.status).toBe(201);
    trackedUserIds.add(signup2.body.data.user.id);
    token2 = signup2.body.data.accessToken;
  });

  afterAll(async () => {
    await cleanupPhase3TestData();
    await prisma.$disconnect();
  });

  describe('Objective 1: Strict Database-Backed Pricing', () => {
    it('rejects inactive DecorationPackage in both quote and booking creation', async () => {
      const pkg = await prisma.decorationPackage.findUnique({
        where: { occasion_tier: { occasion: 'NEW_BABY', tier: 'TIER3' } },
      });
      expect(pkg).not.toBeNull();

      await prisma.decorationPackage.update({
        where: { id: pkg!.id },
        data: { isActive: false },
      });

      try {
        const quoteRes = await request(app).post('/api/v1/bookings/quote').send({
          occasion: 'new-baby',
          carType: 'sedan',
          packageTier: 'tier3',
          extras: [],
          distanceKm: 5,
          bookingDate: testDate(1),
          preferredTime: '10:00',
        });
        expect(quoteRes.status).toBe(400);
        expect(quoteRes.body.error.message).toContain('inactive');

        const createByTierRes = await request(app)
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${token1}`)
          .send({
            occasion: 'new-baby',
            carType: 'sedan',
            packageTier: 'tier3',
            extras: [],
            bookingDate: testDate(1),
            preferredTime: '10:00',
            fullAddress: '42 Satellite Road, Ahmedabad',
            distanceKm: 5,
          });
        expect(createByTierRes.status).toBe(400);
        expect(createByTierRes.body.error.message).toContain('inactive');

        const createByIdRes = await request(app)
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${token1}`)
          .send({
            packageId: pkg!.id,
            carType: 'sedan',
            extras: [],
            bookingDate: testDate(1),
            preferredTime: '10:00',
            fullAddress: '42 Satellite Road, Ahmedabad',
            distanceKm: 5,
          });
        expect(createByIdRes.status).toBe(400);
        expect(createByIdRes.body.error.message).toContain('inactive');
      } finally {
        await prisma.decorationPackage.update({
          where: { id: pkg!.id },
          data: { isActive: true },
        });
      }
    });

    it('rejects missing PackagePrice for selected carType instead of falling back to hardcoded prices', async () => {
      const pkg = await prisma.decorationPackage.findUnique({
        where: { occasion_tier: { occasion: 'NEW_BABY', tier: 'TIER2' } },
        include: { prices: { where: { carType: 'WAGONR' } } },
      });
      expect(pkg).not.toBeNull();
      const origPrice = pkg!.prices[0];
      expect(origPrice).toBeDefined();

      await prisma.packagePrice.delete({ where: { id: origPrice.id } });

      try {
        const quoteRes = await request(app).post('/api/v1/bookings/quote').send({
          occasion: 'new-baby',
          carType: 'wagonr',
          packageTier: 'tier2',
          extras: [],
          distanceKm: 5,
          bookingDate: testDate(2),
          preferredTime: '11:00',
        });
        expect(quoteRes.status).toBe(400);
        expect(quoteRes.body.error.message).toContain('pricing configured');

        const createRes = await request(app)
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${token1}`)
          .send({
            occasion: 'new-baby',
            carType: 'wagonr',
            packageTier: 'tier2',
            extras: [],
            bookingDate: testDate(2),
            preferredTime: '11:00',
            fullAddress: '42 Satellite Road, Ahmedabad',
            distanceKm: 5,
          });
        expect(createRes.status).toBe(400);
      } finally {
        await prisma.packagePrice.create({
          data: {
            packageId: pkg!.id,
            carType: 'WAGONR',
            price: origPrice.price,
          },
        });
      }
    });

    it('rejects inactive ExtraService and never advertises inactive extras in GET /api/v1/packages', async () => {
      const coldFire = await prisma.extraService.findUnique({
        where: { serviceId: 'COLD_FIRE_FOUNTAIN' },
      });
      expect(coldFire).not.toBeNull();

      await prisma.extraService.update({
        where: { id: coldFire!.id },
        data: { isActive: false },
      });

      try {
        const quoteRes = await request(app).post('/api/v1/bookings/quote').send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: ['extra-balloon-bunch', 'cold-fire-fountain'],
          distanceKm: 5,
          bookingDate: testDate(3),
          preferredTime: '14:00',
        });
        expect(quoteRes.status).toBe(400);
        expect(quoteRes.body.error.message).toContain('inactive');

        const createRes = await request(app)
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${token1}`)
          .send({
            occasion: 'birthday',
            carType: 'sedan',
            packageTier: 'tier1',
            extras: ['extra-balloon-bunch', 'cold-fire-fountain'],
            bookingDate: testDate(3),
            preferredTime: '14:00',
            fullAddress: '42 Satellite Road, Ahmedabad',
            distanceKm: 5,
          });
        expect(createRes.status).toBe(400);

        const catalogRes = await request(app).get('/api/v1/packages');
        expect(catalogRes.status).toBe(200);
        expect(catalogRes.body.data.source).toBe('database');
        expect(
          catalogRes.body.data.extras.some(
            (ex: { id: string }) => ex.id === 'cold-fire-fountain'
          )
        ).toBe(false);
      } finally {
        await prisma.extraService.update({
          where: { id: coldFire!.id },
          data: { isActive: true },
        });
      }
    });

    it('uses admin-updated DB prices identically in quote and booking creation and reconciles BookingItem totals', async () => {
      const pkg = await prisma.decorationPackage.findUnique({
        where: { occasion_tier: { occasion: 'WEDDING', tier: 'TIER2' } },
        include: { prices: { where: { carType: 'TATA_TIAGO' } } },
      });
      const extra = await prisma.extraService.findUnique({
        where: { serviceId: 'CUSTOM_BANNER' },
      });
      expect(pkg).not.toBeNull();
      expect(extra).not.toBeNull();

      const originalPkgPrice = pkg!.prices[0].price;
      const originalExtraPrice = extra!.price;
      const customPkgPrice = 6543;
      const customExtraPrice = 678;

      await prisma.packagePrice.update({
        where: { id: pkg!.prices[0].id },
        data: { price: customPkgPrice },
      });
      await prisma.extraService.update({
        where: { id: extra!.id },
        data: { price: customExtraPrice },
      });

      try {
        const bookingDate = testDate(4);
        const quoteRes = await request(app).post('/api/v1/bookings/quote').send({
          occasion: 'wedding',
          carType: 'tata-tiago',
          packageTier: 'tier2',
          extras: ['custom-banner'],
          distanceKm: 12, // 4 km billable -> ₹40
          bookingDate,
          preferredTime: '14:00',
        });
        expect(quoteRes.status).toBe(200);
        const quoted = quoteRes.body.data.pricing;
        expect(quoted.packagePrice).toBe(customPkgPrice);
        expect(quoted.extrasTotal).toBe(customExtraPrice);
        expect(quoted.travelCharge).toBe(40);
        expect(quoted.subtotal).toBe(customPkgPrice + customExtraPrice + 40);

        const createRes = await request(app)
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${token1}`)
          .send({
            occasion: 'wedding',
            carType: 'tata-tiago',
            packageTier: 'tier2',
            extras: ['custom-banner'],
            distanceKm: 12,
            bookingDate,
            preferredTime: '14:00',
            fullAddress: '42 Satellite Road, Ahmedabad',
          });
        trackBookingResponse(createRes);
        expect(createRes.status).toBe(201);
        const booking = createRes.body.data.booking;

        expect(booking.subtotal).toBe(quoted.subtotal);
        expect(booking.totalAmount).toBe(quoted.total);
        expect(booking.advanceAmount).toBe(quoted.advance);
        expect(booking.balanceAmount).toBe(quoted.balance);

        // Reconcile persisted BookingItem sum with Booking.subtotal
        const itemsSum = booking.items.reduce(
          (sum: number, item: { totalPrice: number }) => sum + item.totalPrice,
          0
        );
        expect(itemsSum).toBe(customExtraPrice);
        expect(customPkgPrice + itemsSum + booking.travelCharge).toBe(booking.subtotal);
      } finally {
        await prisma.packagePrice.update({
          where: { id: pkg!.prices[0].id },
          data: { price: originalPkgPrice },
        });
        await prisma.extraService.update({
          where: { id: extra!.id },
          data: { price: originalExtraPrice },
        });
      }
    });
  });

  describe('Objective 2: PostgreSQL-Backed Idempotency', () => {
    it('replays sequential same-key retry with Idempotency-Replayed header and no duplicate slot, payment, or notification', async () => {
      const dateStr = testDate(6);
      const slot = await prisma.availabilitySlot.create({
        data: {
          date: toDateOnlyUtc(dateStr),
          startTime: '09:00',
          endTime: '12:00',
          maxBookings: 2,
          currentBookings: 0,
          isActive: true,
          isBlackout: false,
        },
      });
      trackedSlotIds.add(slot.id);

      const idemKey = `seq-retry-${Date.now()}`;
      const payload = {
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: ['extra-balloon-bunch'],
        bookingDate: dateStr,
        slotId: slot.id,
        fullAddress: '10 SG Highway, Ahmedabad',
        distanceKm: 5,
        upiTransactionId: 'UTR1234567890',
      };

      const first = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token1}`)
        .set('Idempotency-Key', idemKey)
        .send(payload);
      trackBookingResponse(first);
      expect(first.status).toBe(201);
      expect(first.headers['idempotency-replayed']).toBeUndefined();

      const second = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token1}`)
        .set('Idempotency-Key', idemKey)
        .send(payload);
      expect(second.status).toBe(201);
      expect(second.headers['idempotency-replayed']).toBe('true');
      expect(second.body.data.booking.id).toBe(first.body.data.booking.id);
      expect(second.body.data.booking.bookingNumber).toBe(
        first.body.data.booking.bookingNumber
      );

      const freshSlot = await prisma.availabilitySlot.findUnique({ where: { id: slot.id } });
      expect(freshSlot!.currentBookings).toBe(1);

      const bookingCount = await prisma.booking.count({
        where: { availabilitySlotId: slot.id },
      });
      expect(bookingCount).toBe(1);

      const paymentCount = await prisma.payment.count({
        where: { bookingId: first.body.data.booking.id },
      });
      expect(paymentCount).toBe(1);

      const customerNotifCount = await prisma.notification.count({
        where: { relatedBookingId: first.body.data.booking.id, audience: 'CUSTOMER' },
      });
      expect(customerNotifCount).toBe(1);
    });

    it('handles 5 simultaneous same-key requests on a single-capacity slot atomically', async () => {
      const dateStr = testDate(7);
      const slot = await prisma.availabilitySlot.create({
        data: {
          date: toDateOnlyUtc(dateStr),
          startTime: '12:00',
          endTime: '15:00',
          maxBookings: 1,
          currentBookings: 0,
          isActive: true,
          isBlackout: false,
        },
      });
      trackedSlotIds.add(slot.id);

      const idemKey = `concurrent-burst-${Date.now()}`;
      const payload = {
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: dateStr,
        slotId: slot.id,
        fullAddress: '20 Sindhu Bhavan Road, Ahmedabad',
        distanceKm: 5,
      };

      const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
          request(app)
            .post('/api/v1/bookings')
            .set('Authorization', `Bearer ${token1}`)
            .set('Idempotency-Key', idemKey)
            .send(payload)
        )
      );

      responses.forEach(trackBookingResponse);

      for (const r of responses) {
        expect(r.status).toBe(201);
      }

      const uniqueBookingIds = new Set(responses.map((r) => r.body.data.booking.id));
      expect(uniqueBookingIds.size).toBe(1);

      const replayedCount = responses.filter(
        (r) => r.headers['idempotency-replayed'] === 'true'
      ).length;
      expect(replayedCount).toBe(4);

      const freshSlot = await prisma.availabilitySlot.findUnique({ where: { id: slot.id } });
      expect(freshSlot!.currentBookings).toBe(1);

      const bookingCount = await prisma.booking.count({
        where: { availabilitySlotId: slot.id },
      });
      expect(bookingCount).toBe(1);
    });

    it('returns 409 Conflict when same Idempotency-Key is reused with a different payload, and isolates keys per user', async () => {
      const dateStr = testDate(8);
      const idemKey = `conflict-and-scope-${Date.now()}`;

      const first = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token1}`)
        .set('Idempotency-Key', idemKey)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: dateStr,
          preferredTime: '15:00',
          fullAddress: '30 Prahlad Nagar Road, Ahmedabad',
          distanceKm: 5,
        });
      trackBookingResponse(first);
      expect(first.status).toBe(201);

      // Same user, same key, different distanceKm -> 409 Conflict
      const conflictRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token1}`)
        .set('Idempotency-Key', idemKey)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: dateStr,
          preferredTime: '15:00',
          fullAddress: '30 Prahlad Nagar Road, Ahmedabad',
          distanceKm: 15,
        });
      expect(conflictRes.status).toBe(409);
      expect(conflictRes.body.error.code).toBe('CONFLICT');

      // Different user, same key -> independent booking succeeds
      const otherUserRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token2}`)
        .set('Idempotency-Key', idemKey)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: dateStr,
          preferredTime: '15:00',
          fullAddress: '32 Prahlad Nagar Road, Ahmedabad',
          distanceKm: 5,
        });
      trackBookingResponse(otherUserRes);
      expect(otherUserRes.status).toBe(201);
      expect(otherUserRes.body.data.booking.id).not.toBe(first.body.data.booking.id);
    });

    it('rolls back idempotency record when booking fails and guards against corrupt null-bookingId rows', async () => {
      const dateStr = testDate(9);
      const fullSlot = await prisma.availabilitySlot.create({
        data: {
          date: toDateOnlyUtc(dateStr),
          startTime: '09:00',
          endTime: '12:00',
          maxBookings: 1,
          currentBookings: 1,
          isActive: true,
          isBlackout: false,
        },
      });
      trackedSlotIds.add(fullSlot.id);

      const failKey = `rollback-on-full-${Date.now()}`;
      const failedRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token1}`)
        .set('Idempotency-Key', failKey)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: dateStr,
          slotId: fullSlot.id,
          fullAddress: '40 Vastrapur Road, Ahmedabad',
          distanceKm: 5,
        });
      expect(failedRes.status).toBe(409);

      // Idempotency record must have been rolled back
      const leftover = await prisma.bookingIdempotency.findUnique({
        where: { userId_key: { userId: user1Id, key: failKey } },
      });
      expect(leftover).toBeNull();

      // Integrity guard: a committed row with bookingId=null must never create a second booking
      const corruptKey = `corrupt-null-${Date.now()}`;
      const corruptPayload = {
        occasion: 'birthday' as const,
        carType: 'sedan' as const,
        packageTier: 'tier1' as const,
        extras: [],
        bookingDate: testDate(10),
        preferredTime: '10:00',
        fullAddress: '44 Vastrapur Road, Ahmedabad',
        distanceKm: 5,
      };
      await prisma.bookingIdempotency.create({
        data: {
          userId: user1Id,
          key: corruptKey,
          requestHash: computeBookingRequestHash(corruptPayload),
          bookingId: null,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });

      const corruptRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token1}`)
        .set('Idempotency-Key', corruptKey)
        .send(corruptPayload);
      expect(corruptRes.status).toBe(500);
      expect(corruptRes.body.error.code).toBe('IDEMPOTENCY_INTEGRITY_ERROR');

      // Expired key (expiresAt in the past) IS purged and allows a fresh booking
      const expiredKey = `expired-key-${Date.now()}`;
      await prisma.bookingIdempotency.create({
        data: {
          userId: user1Id,
          key: expiredKey,
          requestHash: 'old-expired-hash',
          bookingId: null,
          expiresAt: new Date(Date.now() - 60 * 60 * 1000),
        },
      });
      const expiredRetryRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token1}`)
        .set('Idempotency-Key', expiredKey)
        .send(corruptPayload);
      trackBookingResponse(expiredRetryRes);
      expect(expiredRetryRes.status).toBe(201);
      expect(expiredRetryRes.headers['idempotency-replayed']).toBeUndefined();

      // CORS preflight allows Idempotency-Key and exposes Idempotency-Replayed
      const preflight = await request(app)
        .options('/api/v1/bookings')
        .set('Origin', 'http://localhost:5173')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'Authorization, Content-Type, Idempotency-Key');
      expect(preflight.status).toBe(204);
      expect(String(preflight.headers['access-control-allow-headers']).toLowerCase()).toContain(
        'idempotency-key'
      );
      expect(
        String(preflight.headers['access-control-expose-headers']).toLowerCase()
      ).toContain('idempotency-replayed');
    });
  });
});
