import request from 'supertest';
import { z } from 'zod';
import { createApp } from '../src/app';
import { prisma } from '../src/config/database';
import {
  reserveAvailabilitySlotTx,
  toDateOnlyUtc,
} from '../src/modules/availability/availability.service';

const app = createApp();

const TEST_USER_1 = {
  fullName: 'Phase2 PG Tester One',
  email: 'phase2-pg-user1@cow-test.local',
  phone: '9999000001',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_USER_2 = {
  fullName: 'Phase2 PG Tester Two',
  email: 'phase2-pg-user2@cow-test.local',
  phone: '9999000002',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_ADMIN = {
  fullName: 'Phase2 PG Admin',
  email: 'phase2-pg-admin@cow-test.local',
  phone: '9999000003',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_USER_EMAILS = [
  TEST_USER_1.email,
  TEST_USER_2.email,
  TEST_ADMIN.email,
];
const TEST_USER_PHONES = [
  TEST_USER_1.phone,
  TEST_USER_2.phone,
  TEST_ADMIN.phone,
];

// Unique non-colliding year window per test run; cleanup NEVER deletes by date range
const RUN_YEAR = 2100 + (Math.floor(Date.now() / 1000) % 7000);
const testDate = (day: number): string =>
  `${RUN_YEAR}-07-${String(day).padStart(2, '0')}`;

const trackedUserIds = new Set<string>();
const trackedBookingIds = new Set<string>();
const trackedSlotIds = new Set<string>();

function trackBookingResponse(res: request.Response): void {
  const b = res.body?.data?.booking;
  if (b?.id) trackedBookingIds.add(b.id);
  if (b?.availabilitySlotId) trackedSlotIds.add(b.availabilitySlotId);
}

/**
 * Deletes ONLY records owned by this test suite (explicit test users, tracked
 * bookings, and tracked empty slots). Never uses date-range deletions.
 */
async function cleanupPhase2TestData(): Promise<void> {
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

  if (bookingIdList.length > 0) {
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
    await prisma.auditLog.deleteMany({
      where: { entityType: 'Booking', entityId: { in: bookingIdList } },
    });
    await prisma.booking.deleteMany({
      where: { id: { in: bookingIdList } },
    });
  }

  if (slotIdList.length > 0) {
    await prisma.auditLog.deleteMany({
      where: { entityType: 'AvailabilitySlot', entityId: { in: slotIdList } },
    });
    // Guarded: never delete a slot if any unrelated booking still references it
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
    await prisma.auditLog.deleteMany({
      where: { adminUserId: { in: userIdList } },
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

describe('Phase 2: Real PostgreSQL Atomic Slot Reservation & Concurrency Safety', () => {
  let token1 = '';
  let token2 = '';
  let adminToken = '';

  beforeAll(async () => {
    const dbCheck = await prisma.$queryRaw<
      Array<{ current_db: string; isolation: string }>
    >`
      SELECT
        current_database() AS current_db,
        current_setting('transaction_isolation') AS isolation;
    `;
    const activeDb = dbCheck[0]?.current_db ?? '';
    if (!activeDb.endsWith('_test')) {
      throw new Error(
        `Refusing to run PostgreSQL integration tests against non-test database "${activeDb}"`
      );
    }

    await cleanupPhase2TestData();

    const pkgCount = await prisma.decorationPackage.count({ where: { isActive: true } });
    expect(pkgCount).toBeGreaterThan(0);

    const signup1 = await request(app).post('/api/v1/auth/signup').send(TEST_USER_1);
    expect(signup1.status).toBe(201);
    trackedUserIds.add(signup1.body.data.user.id);
    token1 = signup1.body.data.accessToken;

    const signup2 = await request(app).post('/api/v1/auth/signup').send(TEST_USER_2);
    expect(signup2.status).toBe(201);
    trackedUserIds.add(signup2.body.data.user.id);
    token2 = signup2.body.data.accessToken;

    const signupAdmin = await request(app).post('/api/v1/auth/signup').send(TEST_ADMIN);
    expect(signupAdmin.status).toBe(201);
    trackedUserIds.add(signupAdmin.body.data.user.id);

    await prisma.user.update({
      where: { id: signupAdmin.body.data.user.id },
      data: { role: 'ADMIN' },
    });

    const loginAdmin = await request(app).post('/api/v1/auth/login').send({
      identifier: TEST_ADMIN.email,
      password: TEST_ADMIN.password,
    });
    expect(loginAdmin.status).toBe(200);
    adminToken = loginAdmin.body.data.accessToken;
  });

  afterAll(async () => {
    await cleanupPhase2TestData();
    await prisma.$disconnect();
  });

  it('1. reserves a slot successfully and generates a Zod-CUID-compatible slot ID', async () => {
    const dateStr = testDate(1);
    const res = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token1}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: dateStr,
        preferredTime: '10:00',
        fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
        distanceKm: 5,
      });

    trackBookingResponse(res);
    expect(res.status).toBe(201);
    const booking = res.body.data.booking;
    expect(booking.availabilitySlotId).toBeTruthy();
    expect(z.string().cuid().max(64).safeParse(booking.availabilitySlotId).success).toBe(
      true
    );

    const slot = await prisma.availabilitySlot.findUnique({
      where: { id: booking.availabilitySlotId },
    });
    expect(slot).not.toBeNull();
    expect(slot!.currentBookings).toBe(1);
    expect(slot!.maxBookings).toBe(3);

    // Lazily generated slot ID can also be referenced cleanly by explicit slotId
    const secondRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token2}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: dateStr,
        slotId: slot!.id,
        fullAddress: '44 Satellite Road, Ahmedabad',
        distanceKm: 5,
      });
    trackBookingResponse(secondRes);
    expect(secondRes.status).toBe(201);
    expect(secondRes.body.data.booking.availabilitySlotId).toBe(slot!.id);

    const availRes = await request(app)
      .get('/api/v1/availability')
      .query({ date: dateStr });
    expect(availRes.status).toBe(200);
    const matched = availRes.body.data.slots.find((s: any) => s.id === slot!.id);
    expect(matched).toBeDefined();
    expect(matched.remainingCapacity).toBe(1);
  });

  it('2. allows only one winner when two concurrent requests reserve a single-capacity slot', async () => {
    const dateStr = testDate(2);
    const slot = await prisma.availabilitySlot.create({
      data: {
        date: toDateOnlyUtc(dateStr),
        startTime: '09:00',
        endTime: '12:00',
        maxBookings: 1,
        currentBookings: 0,
        isActive: true,
        isBlackout: false,
      },
    });
    trackedSlotIds.add(slot.id);

    const [resA, resB] = await Promise.all([
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token1}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: dateStr,
          preferredTime: '10:00',
          fullAddress: '10 SG Highway, Near Iscon Mega Mall, Ahmedabad',
          distanceKm: 5,
        }),
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token2}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: dateStr,
          preferredTime: '11:30',
          fullAddress: '12 CG Road, Navrangpura, Ahmedabad',
          distanceKm: 5,
        }),
    ]);

    trackBookingResponse(resA);
    trackBookingResponse(resB);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const failed = resA.status === 409 ? resA : resB;
    expect(failed.body.error.code).toBe('AVAILABILITY_ERROR');

    const freshSlot = await prisma.availabilitySlot.findUnique({ where: { id: slot.id } });
    expect(freshSlot!.currentBookings).toBe(1);

    const persistedBookings = await prisma.booking.findMany({
      where: { availabilitySlotId: slot.id },
    });
    expect(persistedBookings).toHaveLength(1);
  });

  it('2b. enforces exact last-spot lock when reserving concurrently via explicit slotId', async () => {
    const dateStr = testDate(3);
    const slot = await prisma.availabilitySlot.create({
      data: {
        date: toDateOnlyUtc(dateStr),
        startTime: '12:00',
        endTime: '15:00',
        maxBookings: 2,
        currentBookings: 0,
        isActive: true,
        isBlackout: false,
      },
    });
    trackedSlotIds.add(slot.id);

    const firstBooking = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token1}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: dateStr,
        slotId: slot.id,
        fullAddress: '11 Satellite Crossroad, Ahmedabad',
        distanceKm: 5,
      });
    trackBookingResponse(firstBooking);
    expect(firstBooking.status).toBe(201);

    const [resA, resB] = await Promise.all([
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token1}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: dateStr,
          slotId: slot.id,
          fullAddress: '14 Drive-In Road, Memnagar, Ahmedabad',
          distanceKm: 5,
        }),
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token2}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: dateStr,
          slotId: slot.id,
          preferredTime: '13:30',
          fullAddress: '16 Judges Bungalow Road, Bodakdev, Ahmedabad',
          distanceKm: 5,
        }),
    ]);

    trackBookingResponse(resA);
    trackBookingResponse(resB);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const freshSlot = await prisma.availabilitySlot.findUnique({ where: { id: slot.id } });
    expect(freshSlot!.currentBookings).toBe(2);

    const slotBookings = await prisma.booking.findMany({
      where: { availabilitySlotId: slot.id },
    });
    expect(slotBookings).toHaveLength(2);
  });

  it('3. handles two concurrent requests creating the same missing slot without 25P02 abort', async () => {
    const dateStr = testDate(5);
    expect(
      await prisma.availabilitySlot.count({ where: { date: toDateOnlyUtc(dateStr) } })
    ).toBe(0);

    const [resA, resB] = await Promise.all([
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token1}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: dateStr,
          preferredTime: '10:00',
          fullAddress: '20 Sindhu Bhavan Road, Bodakdev, Ahmedabad',
          distanceKm: 5,
        }),
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token2}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: dateStr,
          preferredTime: '11:00',
          fullAddress: '22 Science City Road, Sola, Ahmedabad',
          distanceKm: 5,
        }),
    ]);

    trackBookingResponse(resA);
    trackBookingResponse(resB);

    expect(resA.status).toBe(201);
    expect(resB.status).toBe(201);

    const slots = await prisma.availabilitySlot.findMany({
      where: { date: toDateOnlyUtc(dateStr) },
    });
    expect(slots).toHaveLength(1);
    expect(slots[0].startTime).toBe('09:00');
    expect(slots[0].endTime).toBe('12:00');
    expect(slots[0].currentBookings).toBe(2);
    expect(z.string().cuid().safeParse(slots[0].id).success).toBe(true);

    const bookings = await prisma.booking.findMany({
      where: { availabilitySlotId: slots[0].id },
    });
    expect(bookings).toHaveLength(2);
  });

  it('3b. caps N=5 simultaneous bookings for a missing late-night slot (maxBookings=2) without overbooking or 500s', async () => {
    const dateStr = testDate(6);
    const tokens = [token1, token2, token1, token2, token1];

    const responses = await Promise.all(
      tokens.map((tok, idx) =>
        request(app)
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${tok}`)
          .send({
            occasion: 'anniversary',
            carType: 'suv',
            packageTier: 'tier1',
            extras: [],
            bookingDate: dateStr,
            preferredTime: '22:30',
            fullAddress: `${30 + idx} Prahlad Nagar Garden Road, Ahmedabad`,
            distanceKm: 5,
          })
      )
    );

    responses.forEach(trackBookingResponse);

    const createdCount = responses.filter((r) => r.status === 201).length;
    const conflictCount = responses.filter((r) => r.status === 409).length;
    const serverErrorCount = responses.filter((r) => r.status >= 500).length;

    expect(serverErrorCount).toBe(0);
    expect(createdCount).toBe(2);
    expect(conflictCount).toBe(3);

    const slots = await prisma.availabilitySlot.findMany({
      where: { date: toDateOnlyUtc(dateStr) },
    });
    expect(slots).toHaveLength(1);
    expect(slots[0].currentBookings).toBe(2);

    const bookings = await prisma.booking.findMany({
      where: { availabilitySlotId: slots[0].id },
    });
    expect(bookings).toHaveLength(2);
  });

  it('4. rolls back slot reservation in PostgreSQL when a subsequent step inside the transaction fails', async () => {
    const dateStr = testDate(8);
    const slot = await prisma.availabilitySlot.create({
      data: {
        date: toDateOnlyUtc(dateStr),
        startTime: '09:00',
        endTime: '12:00',
        maxBookings: 3,
        currentBookings: 0,
        isActive: true,
        isBlackout: false,
      },
    });
    trackedSlotIds.add(slot.id);

    await expect(
      prisma.$transaction(async (tx) => {
        const reserved = await reserveAvailabilitySlotTx(tx, dateStr, '10:00', slot.id);
        expect(reserved.currentBookings).toBe(1);
        throw new Error('Simulated downstream booking persistence failure');
      })
    ).rejects.toThrow('Simulated downstream booking persistence failure');

    const afterRollback = await prisma.availabilitySlot.findUnique({
      where: { id: slot.id },
    });
    expect(afterRollback!.currentBookings).toBe(0);

    // Full-slot API failure must not leave orphaned Booking / BookingItem / Payment rows
    await prisma.availabilitySlot.update({
      where: { id: slot.id },
      data: { currentBookings: 3 },
    });

    const user = await prisma.user.findUnique({ where: { email: TEST_USER_1.email } });
    const countBefore = await prisma.booking.count({ where: { customerId: user!.id } });

    const failRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token1}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: ['extra-balloon-bunch'],
        bookingDate: dateStr,
        slotId: slot.id,
        fullAddress: '45 Vastrapur Lake Road, Ahmedabad',
        distanceKm: 5,
        upiTransactionId: 'UTR999888777',
      });

    expect(failRes.status).toBe(409);
    const countAfter = await prisma.booking.count({ where: { customerId: user!.id } });
    expect(countAfter).toBe(countBefore);

    await prisma.availabilitySlot.update({
      where: { id: slot.id },
      data: { currentBookings: 0 },
    });
  });

  it('5. reserves an existing slot by slotId and handles the 23:59 slot boundary cleanly', async () => {
    const slotDate = testDate(10);
    const existingSlot = await prisma.availabilitySlot.create({
      data: {
        date: toDateOnlyUtc(slotDate),
        startTime: '15:00',
        endTime: '18:00',
        maxBookings: 3,
        currentBookings: 0,
        isActive: true,
        isBlackout: false,
      },
    });
    trackedSlotIds.add(existingSlot.id);

    const r1 = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token1}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: slotDate,
        slotId: existingSlot.id,
        fullAddress: '50 Ambawadi Circle, Ellisbridge, Ahmedabad',
        distanceKm: 5,
      });
    trackBookingResponse(r1);
    expect(r1.status).toBe(201);
    expect(r1.body.data.booking.bookingTime).toBe('15:00');
    expect(r1.body.data.booking.availabilitySlotId).toBe(existingSlot.id);

    const lateDate = testDate(11);
    const lateSlot = await prisma.availabilitySlot.create({
      data: {
        date: toDateOnlyUtc(lateDate),
        startTime: '21:00',
        endTime: '23:59',
        maxBookings: 2,
        currentBookings: 0,
        isActive: true,
        isBlackout: false,
      },
    });
    trackedSlotIds.add(lateSlot.id);

    const r2 = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token2}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: lateDate,
        preferredTime: '23:59',
        fullAddress: '55 Law Garden Road, Navrangpura, Ahmedabad',
        distanceKm: 5,
      });
    trackBookingResponse(r2);
    expect(r2.status).toBe(201);
    expect(r2.body.data.booking.availabilitySlotId).toBe(lateSlot.id);
    const updatedLate = await prisma.availabilitySlot.findUnique({ where: { id: lateSlot.id } });
    expect(updatedLate!.currentBookings).toBe(1);
  });

  it('6. rejects closed, blacked-out, full-day blackout, and invalid slotId reservations cleanly', async () => {
    const closedDate = testDate(12);
    const closedSlot = await prisma.availabilitySlot.create({
      data: {
        date: toDateOnlyUtc(closedDate),
        startTime: '09:00',
        endTime: '12:00',
        maxBookings: 3,
        currentBookings: 0,
        isActive: false,
        isBlackout: false,
      },
    });
    trackedSlotIds.add(closedSlot.id);

    const closedRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token1}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: closedDate,
        slotId: closedSlot.id,
        fullAddress: '60 Satellite Road, Near Jodhpur Crossroad, Ahmedabad',
        distanceKm: 5,
      });
    expect(closedRes.status).toBe(409);
    expect(closedRes.body.error.code).toBe('AVAILABILITY_ERROR');
    expect(closedRes.body.error.message).toContain('closed');

    const blackoutDate = testDate(13);
    const windowBlackoutSlot = await prisma.availabilitySlot.create({
      data: {
        date: toDateOnlyUtc(blackoutDate),
        startTime: '12:00',
        endTime: '15:00',
        maxBookings: 3,
        currentBookings: 0,
        isActive: true,
        isBlackout: true,
        blackoutReason: 'Festival blackout window',
      },
    });
    trackedSlotIds.add(windowBlackoutSlot.id);

    const blackoutRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token1}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: blackoutDate,
        preferredTime: '13:00',
        fullAddress: '62 Bopal Main Road, South Bopal, Ahmedabad',
        distanceKm: 5,
      });
    expect(blackoutRes.status).toBe(409);
    expect(blackoutRes.body.error.message).toBe('Festival blackout window');

    const fullBlackoutDate = testDate(14);
    const [daySlot, fullBlackoutSlot] = await Promise.all([
      prisma.availabilitySlot.create({
        data: {
          date: toDateOnlyUtc(fullBlackoutDate),
          startTime: '09:00',
          endTime: '12:00',
          maxBookings: 3,
          currentBookings: 0,
          isActive: true,
          isBlackout: false,
        },
      }),
      prisma.availabilitySlot.create({
        data: {
          date: toDateOnlyUtc(fullBlackoutDate),
          startTime: '00:00',
          endTime: '23:59',
          maxBookings: 3,
          currentBookings: 0,
          isActive: true,
          isBlackout: true,
          blackoutReason: 'Citywide holiday blackout',
        },
      }),
    ]);
    trackedSlotIds.add(daySlot.id);
    trackedSlotIds.add(fullBlackoutSlot.id);

    const fullBlackoutSlotRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token1}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: fullBlackoutDate,
        slotId: daySlot.id,
        fullAddress: '65 Ashram Road, Usmanpura, Ahmedabad',
        distanceKm: 5,
      });
    expect(fullBlackoutSlotRes.status).toBe(409);
    expect(fullBlackoutSlotRes.body.error.message).toBe('Citywide holiday blackout');

    const badSlotRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token1}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: fullBlackoutDate,
        slotId: 'cm00000000000000000000001',
        fullAddress: '66 Ashram Road, Usmanpura, Ahmedabad',
        distanceKm: 5,
      });
    expect(badSlotRes.status).toBe(400);
    expect(badSlotRes.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('7. prevents double-decrement on concurrent customer cancellations and keeps slot/booking counts exact', async () => {
    const dateStr = testDate(15);
    const b1 = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token1}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: dateStr,
        preferredTime: '15:00',
        fullAddress: '70 Thaltej Cross Road, SG Highway, Ahmedabad',
        distanceKm: 5,
      });
    const b2 = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token2}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: dateStr,
        preferredTime: '16:00',
        fullAddress: '72 Hebatpur Road, Thaltej, Ahmedabad',
        distanceKm: 5,
      });

    trackBookingResponse(b1);
    trackBookingResponse(b2);
    expect(b1.status).toBe(201);
    expect(b2.status).toBe(201);
    const slotId = b1.body.data.booking.availabilitySlotId;
    expect(b2.body.data.booking.availabilitySlotId).toBe(slotId);

    const [cA, cB] = await Promise.all([
      request(app)
        .post(`/api/v1/bookings/${b1.body.data.booking.id}/cancel`)
        .set('Authorization', `Bearer ${token1}`)
        .send({ cancellationReason: 'Concurrent cancel safety check' }),
      request(app)
        .post(`/api/v1/bookings/${b1.body.data.booking.id}/cancel`)
        .set('Authorization', `Bearer ${token1}`)
        .send({ cancellationReason: 'Concurrent cancel safety check' }),
    ]);

    expect([cA.status, cB.status].sort((a, b) => a - b)).toEqual([200, 400]);

    const slotAfter = await prisma.availabilitySlot.findUnique({ where: { id: slotId } });
    expect(slotAfter!.currentBookings).toBe(1);

    const checkedSlots = await prisma.availabilitySlot.findMany({
      where: { id: { in: Array.from(trackedSlotIds) }, isBlackout: false },
      include: {
        bookings: {
          where: { bookingStatus: { not: 'CANCELLED' } },
          select: { id: true, bookingNumber: true },
        },
      },
    });

    const seenBookingNumbers = new Set<string>();
    for (const s of checkedSlots) {
      expect(s.currentBookings).toBeLessThanOrEqual(s.maxBookings);
      expect(s.bookings).toHaveLength(s.currentBookings);
      for (const b of s.bookings) {
        expect(seenBookingNumbers.has(b.bookingNumber)).toBe(false);
        seenBookingNumbers.add(b.bookingNumber);
      }
    }
  });

  it('8. serializes concurrent admin status changes and prevents double slot-release or cancelled booking resurrection', async () => {
    const dateStrA = testDate(16);
    const b1Res = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token1}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: dateStrA,
        preferredTime: '12:00',
        fullAddress: '80 C.G. Road, Navrangpura, Ahmedabad',
        distanceKm: 5,
      });
    const b2Res = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token2}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: dateStrA,
        preferredTime: '13:00',
        fullAddress: '82 Stadium Road, Navrangpura, Ahmedabad',
        distanceKm: 5,
      });

    trackBookingResponse(b1Res);
    trackBookingResponse(b2Res);
    expect(b1Res.status).toBe(201);
    expect(b2Res.status).toBe(201);

    const booking1Id = b1Res.body.data.booking.id;
    const sharedSlotId = b1Res.body.data.booking.availabilitySlotId;

    // Duplicate concurrent admin CANCELLED updates must release slot capacity only once
    const [adminCancel1, adminCancel2] = await Promise.all([
      request(app)
        .patch(`/api/v1/admin/bookings/${booking1Id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ bookingStatus: 'CANCELLED', cancellationReason: 'Admin concurrency check' }),
      request(app)
        .patch(`/api/v1/admin/bookings/${booking1Id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ bookingStatus: 'CANCELLED', cancellationReason: 'Admin concurrency check' }),
    ]);

    // Duplicate concurrent admin CANCELLED updates: one succeeds (200), duplicate is rejected (400),
    // and slot capacity is released strictly once.
    const adminCancelStatuses = [adminCancel1.status, adminCancel2.status].sort(
      (a, b) => a - b
    );
    expect(adminCancelStatuses).toEqual([200, 400]);

    const slotAfterAdminCancels = await prisma.availabilitySlot.findUnique({
      where: { id: sharedSlotId },
    });
    expect(slotAfterAdminCancels!.currentBookings).toBe(1);

    // Concurrent admin CANCELLED vs CONFIRMED race must never leave inconsistent status/capacity
    const dateStrB = testDate(17);
    const raceBookingRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token1}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: dateStrB,
        preferredTime: '15:00',
        fullAddress: '84 Ashram Road, Ahmedabad',
        distanceKm: 5,
      });
    trackBookingResponse(raceBookingRes);
    expect(raceBookingRes.status).toBe(201);

    const raceBookingId = raceBookingRes.body.data.booking.id;
    const raceSlotId = raceBookingRes.body.data.booking.availabilitySlotId;

    const [cancelWinOrLose, confirmWinOrLose] = await Promise.all([
      request(app)
        .patch(`/api/v1/admin/bookings/${raceBookingId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ bookingStatus: 'CANCELLED', cancellationReason: 'Concurrent cancel race' }),
      request(app)
        .patch(`/api/v1/admin/bookings/${raceBookingId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ bookingStatus: 'CONFIRMED' }),
    ]);

    // Either CANCELLED ran first (CONFIRMED rejected 400) or CONFIRMED ran first (CANCELLED ran second, both 200)
    expect([200]).toContain(cancelWinOrLose.status);
    expect([200, 400]).toContain(confirmWinOrLose.status);

    const finalBooking = await prisma.booking.findUnique({ where: { id: raceBookingId } });
    const finalSlot = await prisma.availabilitySlot.findUnique({ where: { id: raceSlotId } });
    expect(finalBooking!.bookingStatus).toBe('CANCELLED');
    expect(finalSlot!.currentBookings).toBe(0);
  });

  it('9. cleanupPhase2TestData deletes only suite-owned records and preserves unrelated records on identical dates', async () => {
    const pkg = await prisma.decorationPackage.findFirst({ where: { isActive: true } });
    expect(pkg).not.toBeNull();

    const sameDate = toDateOnlyUtc(testDate(1));
    const sentinelTag = `${Date.now()}`;

    const unrelatedUser = await prisma.user.create({
      data: {
        fullName: 'Unrelated Sentinel Customer',
        email: `unrelated-sentinel-${sentinelTag}@other.local`,
        phone: `88${sentinelTag.slice(-8).padStart(8, '0')}`,
        passwordHash: 'sentinel-hash',
        role: 'CUSTOMER',
        isActive: true,
      },
    });

    const unrelatedSlot = await prisma.availabilitySlot.create({
      data: {
        date: sameDate,
        startTime: '06:00',
        endTime: '09:00',
        maxBookings: 2,
        currentBookings: 1,
        isActive: true,
        isBlackout: false,
      },
    });

    const unrelatedBooking = await prisma.booking.create({
      data: {
        customerId: unrelatedUser.id,
        occasion: 'BIRTHDAY',
        carType: 'SEDAN',
        packageId: pkg!.id,
        bookingDate: sameDate,
        bookingTime: '07:00',
        fullAddress: '99 Unrelated Residence, Satellite, Ahmedabad',
        distanceKm: 5,
        subtotal: 1499,
        travelCharge: 0,
        surchargeTotal: 0,
        totalAmount: 1499,
        advanceAmount: 450,
        balanceAmount: 1049,
        availabilitySlotId: unrelatedSlot.id,
      },
    });

    try {
      await cleanupPhase2TestData();

      // Test users and their tracked bookings are removed
      expect(
        await prisma.user.count({ where: { email: { in: TEST_USER_EMAILS } } })
      ).toBe(0);

      // Unrelated customer, slot, and booking on the exact same test date survive completely untouched
      const survivingUser = await prisma.user.findUnique({
        where: { id: unrelatedUser.id },
      });
      const survivingSlot = await prisma.availabilitySlot.findUnique({
        where: { id: unrelatedSlot.id },
      });
      const survivingBooking = await prisma.booking.findUnique({
        where: { id: unrelatedBooking.id },
      });

      expect(survivingUser).not.toBeNull();
      expect(survivingSlot).not.toBeNull();
      expect(survivingBooking).not.toBeNull();
      expect(survivingBooking!.bookingStatus).toBe('PENDING');
    } finally {
      // Explicitly remove only the sentinel records created by this assertion
      await prisma.booking.deleteMany({ where: { id: unrelatedBooking.id } });
      await prisma.availabilitySlot.deleteMany({ where: { id: unrelatedSlot.id } });
      await prisma.user.deleteMany({ where: { id: unrelatedUser.id } });
    }
  });
});
