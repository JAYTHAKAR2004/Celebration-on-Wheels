import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/database';
import { toDateOnlyUtc } from '../src/modules/availability/availability.service';
import { getTodayIstDateString } from '../src/utils/datetime';

const app = createApp();

const TEST_CUSTOMER = {
  fullName: 'Phase4 PG Customer',
  email: 'phase4-pg-customer@cow-test.local',
  phone: '9999000401',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_CUSTOMER_2 = {
  fullName: 'Phase4 PG Customer Two',
  email: 'phase4-pg-customer2@cow-test.local',
  phone: '9999000402',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_ADMIN = {
  fullName: 'Phase4 PG Admin',
  email: 'phase4-pg-admin@cow-test.local',
  phone: '9999000499',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_EMAILS = [TEST_CUSTOMER.email, TEST_CUSTOMER_2.email, TEST_ADMIN.email];
const TEST_PHONES = [TEST_CUSTOMER.phone, TEST_CUSTOMER_2.phone, TEST_ADMIN.phone];

// Isolated future year window per run (cleanup strictly by tracked IDs, never by date range)
const RUN_YEAR = 2300 + (Math.floor(Date.now() / 1000) % 5000);
const testDate = (day: number): string =>
  `${RUN_YEAR}-09-${String(day).padStart(2, '0')}`;

/** Finds a weekday (Mon-Thu) and a Saturday in the isolated future year */
function findWeekdayAndWeekendDates(): { weekday: string; weekend: string } {
  let weekday = '';
  let weekend = '';
  for (let d = 1; d <= 28; d++) {
    const str = testDate(d);
    const dow = new Date(`${str}T00:00:00.000Z`).getUTCDay();
    if (!weekday && dow >= 1 && dow <= 4) weekday = str;
    if (!weekend && dow === 6) weekend = str;
    if (weekday && weekend) break;
  }
  return { weekday, weekend };
}

const trackedUserIds = new Set<string>();
const trackedBookingIds = new Set<string>();
const trackedSlotIds = new Set<string>();

function trackBooking(b: { id?: string; availabilitySlotId?: string | null } | undefined): void {
  if (b?.id) trackedBookingIds.add(b.id);
  if (b?.availabilitySlotId) trackedSlotIds.add(b.availabilitySlotId);
}

async function cleanupPhase4TestData(): Promise<void> {
  const matchedUsers = await prisma.user.findMany({
    where: {
      OR: [{ email: { in: TEST_EMAILS } }, { phone: { in: TEST_PHONES } }],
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
    await prisma.bookingStatusHistory.deleteMany({
      where: { bookingId: { in: bookingIdList } },
    });
    await prisma.bookingIdempotency.deleteMany({
      where: { bookingId: { in: bookingIdList } },
    });
    await prisma.notification.deleteMany({
      where: { relatedBookingId: { in: bookingIdList } },
    });
    await prisma.payment.deleteMany({
      where: { bookingId: { in: bookingIdList } },
    });
    await prisma.bookingItem.deleteMany({
      where: { bookingId: { in: bookingIdList } },
    });
    await prisma.review.deleteMany({
      where: { bookingId: { in: bookingIdList } },
    });
    await prisma.auditLog.deleteMany({
      where: { entityId: { in: bookingIdList } },
    });
    await prisma.booking.deleteMany({
      where: { id: { in: bookingIdList } },
    });
  }

  if (userIdList.length > 0) {
    await prisma.auditLog.deleteMany({
      where: { adminUserId: { in: userIdList } },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIdList } },
    });
    await prisma.refreshToken.deleteMany({
      where: { userId: { in: userIdList } },
    });
    await prisma.bookingIdempotency.deleteMany({
      where: { userId: { in: userIdList } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: userIdList } },
    });
  }

  if (slotIdList.length > 0) {
    await prisma.availabilitySlot.deleteMany({
      where: { id: { in: slotIdList } },
    });
  }

  trackedBookingIds.clear();
  trackedSlotIds.clear();
  trackedUserIds.clear();
}

function buildBookingPayload(overrides: Record<string, unknown> = {}) {
  return {
    occasion: 'birthday',
    carType: 'sedan',
    packageTier: 'tier1',
    extras: [],
    distanceKm: 5,
    bookingDate: testDate(10),
    preferredTime: '15:00',
    fullAddress: 'Phase 4 PG Test Bungalow, Prahlad Nagar, Ahmedabad',
    ...overrides,
  };
}

describe('Phase 4 Real PostgreSQL — Lifecycle, Cancellation, Refunds & Rescheduling', () => {
  let customerToken = '';
  let customerId = '';
  let customer2Token = '';
  let adminToken = '';
  let adminId = '';

  beforeAll(async () => {
    const dbNameRows = await prisma.$queryRaw<Array<{ current_database: string }>>`
      SELECT current_database();
    `;
    const dbName = dbNameRows[0]?.current_database ?? '';
    if (!dbName.endsWith('_test')) {
      throw new Error(
        `Refusing to run Phase 4 PG tests against non-test database "${dbName}"`
      );
    }

    await cleanupPhase4TestData();

    const signup1 = await request(app).post('/api/v1/auth/signup').send(TEST_CUSTOMER);
    expect(signup1.status).toBe(201);
    customerToken = signup1.body.data.accessToken;
    customerId = signup1.body.data.user.id;
    trackedUserIds.add(customerId);

    const signup2 = await request(app).post('/api/v1/auth/signup').send(TEST_CUSTOMER_2);
    expect(signup2.status).toBe(201);
    customer2Token = signup2.body.data.accessToken;
    trackedUserIds.add(signup2.body.data.user.id);

    const signupAdmin = await request(app).post('/api/v1/auth/signup').send(TEST_ADMIN);
    expect(signupAdmin.status).toBe(201);
    adminId = signupAdmin.body.data.user.id;
    trackedUserIds.add(adminId);

    await prisma.user.update({
      where: { id: adminId },
      data: { role: 'ADMIN' },
    });

    const adminLogin = await request(app).post('/api/v1/auth/login').send({
      identifier: TEST_ADMIN.email,
      password: TEST_ADMIN.password,
    });
    expect(adminLogin.status).toBe(200);
    adminToken = adminLogin.body.data.accessToken;
  });

  afterAll(async () => {
    await cleanupPhase4TestData();
    await prisma.$disconnect();
  });

  it('cancels customer booking with verified payment, persists 100% refund eligibility snapshot & history, and releases slot once', async () => {
    const createRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(
        buildBookingPayload({
          bookingDate: testDate(11),
          preferredTime: '15:00',
          upiTransactionId: 'UTRPHASE4CANCEL001',
        })
      );
    expect(createRes.status).toBe(201);
    const booking = createRes.body.data.booking;
    trackBooking(booking);

    // Verify the advance payment as admin
    const paymentId = booking.payments[0].id;
    const verifyRes = await request(app)
      .patch(`/api/v1/admin/payments/${paymentId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verified: true });
    expect(verifyRes.status).toBe(200);

    // Cancel as customer (>24h away -> 100% refund eligibility)
    const cancelRes = await request(app)
      .post(`/api/v1/bookings/${booking.id}/cancel`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ cancellationReason: 'Plans changed for family celebration' });

    expect(cancelRes.status).toBe(200);
    const cancelledBooking = cancelRes.body.data.booking;
    expect(cancelledBooking.bookingStatus).toBe('CANCELLED');
    expect(cancelledBooking.refundEligibilityPercent).toBe(100);
    expect(cancelledBooking.eligibleRefundAmount).toBe(booking.advanceAmount);
    expect(cancelledBooking.refundEligibility.isRefundProcessed).toBe(false);

    // Slot released exactly once
    const slot = await prisma.availabilitySlot.findUnique({
      where: { id: booking.availabilitySlotId },
    });
    expect(slot?.currentBookings).toBe(0);

    // BookingStatusHistory recorded both PENDING creation and CANCELLED
    const history = await prisma.bookingStatusHistory.findMany({
      where: { bookingId: booking.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(history.map((h) => h.newStatus)).toEqual(['PENDING', 'CANCELLED']);
    expect(history[1].actorType).toBe('CUSTOMER');
    expect(history[1].actorId).toBe(customerId);
  });

  it('rejects customer self-cancellation of a past scheduled booking', async () => {
    const createRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(12), preferredTime: '15:00' }));
    expect(createRes.status).toBe(201);
    const booking = createRes.body.data.booking;
    trackBooking(booking);

    // Move bookingDate into the past directly in DB to simulate an elapsed booking
    await prisma.booking.update({
      where: { id: booking.id },
      data: { bookingDate: new Date('2020-01-10T00:00:00.000Z'), bookingTime: '10:00' },
    });

    const cancelRes = await request(app)
      .post(`/api/v1/bookings/${booking.id}/cancel`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ cancellationReason: 'Trying to cancel past event' });

    expect(cancelRes.status).toBe(400);
    expect(cancelRes.body.error.code).toBe('BOOKING_ERROR');
  });

  it('handles concurrent customer cancellations safely and releases slot capacity exactly once', async () => {
    const slot = await prisma.availabilitySlot.create({
      data: {
        date: toDateOnlyUtc(testDate(13)),
        startTime: '15:00',
        endTime: '18:00',
        maxBookings: 2,
        currentBookings: 0,
      },
    });
    trackedSlotIds.add(slot.id);

    const b1 = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(13), slotId: slot.id, preferredTime: '15:00' }));
    const b2 = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer2Token}`)
      .send(buildBookingPayload({ bookingDate: testDate(13), slotId: slot.id, preferredTime: '15:30' }));
    expect(b1.status).toBe(201);
    expect(b2.status).toBe(201);
    trackBooking(b1.body.data.booking);
    trackBooking(b2.body.data.booking);

    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/bookings/${b1.body.data.booking.id}/cancel`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ cancellationReason: 'Concurrent cancel request 1' }),
      request(app)
        .post(`/api/v1/bookings/${b1.body.data.booking.id}/cancel`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ cancellationReason: 'Concurrent cancel request 2' }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 400]);

    // Slot had 2 bookings; cancelling b1 twice must leave currentBookings === 1
    const updatedSlot = await prisma.availabilitySlot.findUnique({ where: { id: slot.id } });
    expect(updatedSlot?.currentBookings).toBe(1);
  });

  it('enforces strict admin transition matrix, blocks reopening COMPLETED/CANCELLED, and records history', async () => {
    const createRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(14), preferredTime: '15:00' }));
    expect(createRes.status).toBe(201);
    const booking = createRes.body.data.booking;
    trackBooking(booking);

    // Invalid: PENDING -> COMPLETED
    const skipRes = await request(app)
      .patch(`/api/v1/admin/bookings/${booking.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bookingStatus: 'COMPLETED' });
    expect(skipRes.status).toBe(400);

    // Valid: PENDING -> CONFIRMED
    const confirmRes = await request(app)
      .patch(`/api/v1/admin/bookings/${booking.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bookingStatus: 'CONFIRMED' });
    expect(confirmRes.status).toBe(200);

    // Invalid validator: ASSIGNED without assignedTeamId
    const missingTeamRes = await request(app)
      .patch(`/api/v1/admin/bookings/${booking.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bookingStatus: 'ASSIGNED' });
    expect(missingTeamRes.status).toBe(400);

    // Valid: CONFIRMED -> ASSIGNED
    const assignRes = await request(app)
      .patch(`/api/v1/admin/bookings/${booking.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bookingStatus: 'ASSIGNED', assignedTeamId: 'TEAM-ALPHA' });
    expect(assignRes.status).toBe(200);

    // Valid metadata-only reassignment while remaining ASSIGNED
    const reassignRes = await request(app)
      .patch(`/api/v1/admin/bookings/${booking.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bookingStatus: 'ASSIGNED', assignedTeamId: 'TEAM-BETA' });
    expect(reassignRes.status).toBe(200);
    expect(reassignRes.body.data.booking.assignedTeamId).toBe('TEAM-BETA');

    // Valid: ASSIGNED -> IN_PROGRESS -> COMPLETED
    expect(
      (
        await request(app)
          .patch(`/api/v1/admin/bookings/${booking.id}/status`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ bookingStatus: 'IN_PROGRESS' })
      ).status
    ).toBe(200);

    expect(
      (
        await request(app)
          .patch(`/api/v1/admin/bookings/${booking.id}/status`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ bookingStatus: 'COMPLETED' })
      ).status
    ).toBe(200);

    // Invalid: COMPLETED -> CANCELLED (must NOT reopen or release slot)
    const reopenRes = await request(app)
      .patch(`/api/v1/admin/bookings/${booking.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bookingStatus: 'CANCELLED', cancellationReason: 'Invalid reopen attempt' });
    expect(reopenRes.status).toBe(400);

    const slot = await prisma.availabilitySlot.findUnique({
      where: { id: booking.availabilitySlotId },
    });
    expect(slot?.currentBookings).toBe(1);

    const history = await prisma.bookingStatusHistory.findMany({
      where: { bookingId: booking.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(history.map((h) => h.newStatus)).toEqual([
      'PENDING',
      'CONFIRMED',
      'ASSIGNED',
      'ASSIGNED',
      'IN_PROGRESS',
      'COMPLETED',
    ]);
  });

  it('prevents invalid/duplicate refunds, supports partial & multi-payment refunds, and serializes concurrent verify/refund', async () => {
    const createRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(
        buildBookingPayload({
          bookingDate: testDate(15),
          preferredTime: '15:00',
          upiTransactionId: 'UTRPHASE4REFUND01',
        })
      );
    expect(createRes.status).toBe(201);
    const booking = createRes.body.data.booking;
    trackBooking(booking);

    const advancePaymentId = booking.payments[0].id;

    // Cannot refund ADVANCE_PENDING payment
    const unverifiedRefund = await request(app)
      .post(`/api/v1/admin/payments/${advancePaymentId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: 100, reason: 'Attempt refund before verification' });
    expect(unverifiedRefund.status).toBe(400);

    // Concurrent verifyManualPayment -> exactly one succeeds
    const [v1, v2] = await Promise.all([
      request(app)
        .patch(`/api/v1/admin/payments/${advancePaymentId}/verify`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ verified: true }),
      request(app)
        .patch(`/api/v1/admin/payments/${advancePaymentId}/verify`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ verified: true }),
    ]);
    expect([v1.status, v2.status].sort((a, b) => a - b)).toEqual([200, 400]);

    // Add a second verified balance payment directly to test multi-payment refund semantics
    const balancePayment = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        amount: booking.balanceAmount,
        paymentMethod: 'UPI',
        status: 'PAID',
        verifiedAt: new Date(),
        verifiedBy: adminId,
      },
    });

    // Partial refund on advancePayment
    const partialAmount = Math.floor(booking.advanceAmount / 2);
    const rPartial = await request(app)
      .post(`/api/v1/admin/payments/${advancePaymentId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: partialAmount, reason: 'Partial goodwill refund' });
    expect(rPartial.status).toBe(200);
    expect(rPartial.body.data.payment.isManualLedgerRefund).toBe(true);
    expect(rPartial.body.data.payment.bookingPaymentStatus).toBe('PARTIALLY_PAID');

    // Refunding more than remaining refundable on advancePayment is rejected
    const remainingAdvance = booking.advanceAmount - partialAmount;
    const rExcess = await request(app)
      .post(`/api/v1/admin/payments/${advancePaymentId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: remainingAdvance + 1, reason: 'Excess refund attempt' });
    expect(rExcess.status).toBe(400);

    // Concurrent final refund of remainingAdvance -> exactly one succeeds
    const [rf1, rf2] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/payments/${advancePaymentId}/refund`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: remainingAdvance, reason: 'Final advance refund 1' }),
      request(app)
        .post(`/api/v1/admin/payments/${advancePaymentId}/refund`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: remainingAdvance, reason: 'Final advance refund 2' }),
    ]);
    expect([rf1.status, rf2.status].sort((a, b) => a - b)).toEqual([200, 400]);

    // Booking must NOT be marked REFUNDED yet because balancePayment is still unrefunded
    const bookingMid = await prisma.booking.findUnique({ where: { id: booking.id } });
    expect(bookingMid?.paymentStatus).toBe('PARTIALLY_PAID');

    // Refund balancePayment -> now Booking.paymentStatus becomes REFUNDED
    const rBal = await request(app)
      .post(`/api/v1/admin/payments/${balancePayment.id}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: booking.balanceAmount, reason: 'Full balance refund' });
    expect(rBal.status).toBe(200);
    expect(rBal.body.data.payment.bookingPaymentStatus).toBe('REFUNDED');
  });

  it('recalculates surcharges on reschedule, preserves original date, supports same-slot & rollback, and enforces 6h cutoff', async () => {
    const { weekday, weekend } = findWeekdayAndWeekendDates();

    // 1. Book on a weekday afternoon (0% surcharge)
    const createRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: weekday, preferredTime: '15:00' }));
    expect(createRes.status).toBe(201);
    const booking = createRes.body.data.booking;
    trackBooking(booking);
    expect(booking.surchargeTotal).toBe(0);
    const originalSlotId = booking.availabilitySlotId;

    // 2. Reschedule to Saturday late-night (22:30 -> +15% weekend + +20% late-night = +35%)
    const reschedRes = await request(app)
      .post(`/api/v1/bookings/${booking.id}/reschedule`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        newBookingDate: weekend,
        newPreferredTime: '22:30',
        reason: 'Moved to Saturday late night celebration',
      });
    expect(reschedRes.status).toBe(200);
    const rescheduled = reschedRes.body.data.booking;
    trackBooking(rescheduled);

    expect(rescheduled.surchargeTotal).toBeGreaterThan(0);
    expect(rescheduled.totalAmount).toBeGreaterThan(booking.totalAmount);
    expect(rescheduled.originalBookingDate.slice(0, 10)).toBe(weekday);
    expect(rescheduled.originalBookingTime).toBe('15:00');

    // Old slot released, new slot reserved
    const oldSlot = await prisma.availabilitySlot.findUnique({ where: { id: originalSlotId } });
    const newSlot = await prisma.availabilitySlot.findUnique({
      where: { id: rescheduled.availabilitySlotId },
    });
    expect(oldSlot?.currentBookings).toBe(0);
    expect(newSlot?.currentBookings).toBe(1);

    // 3. Same-slot reschedule (22:30 -> 23:00 inside 21:00-23:59) preserves capacity === 1
    const sameSlotRes = await request(app)
      .post(`/api/v1/bookings/${booking.id}/reschedule`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        newBookingDate: weekend,
        newPreferredTime: '23:00',
        reason: 'Minor time tweak in same slot',
      });
    expect(sameSlotRes.status).toBe(200);
    const sameSlotAfter = await prisma.availabilitySlot.findUnique({
      where: { id: rescheduled.availabilitySlotId },
    });
    expect(sameSlotAfter?.currentBookings).toBe(1);

    // 4. Rollback on blackout target slot
    const blackoutSlot = await prisma.availabilitySlot.create({
      data: {
        date: toDateOnlyUtc(testDate(20)),
        startTime: '15:00',
        endTime: '18:00',
        maxBookings: 3,
        currentBookings: 0,
        isBlackout: true,
        blackoutReason: 'Maintenance blackout',
      },
    });
    trackedSlotIds.add(blackoutSlot.id);

    const failResched = await request(app)
      .post(`/api/v1/bookings/${booking.id}/reschedule`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        newBookingDate: testDate(20),
        slotId: blackoutSlot.id,
        newPreferredTime: '15:30',
        reason: 'Should roll back cleanly',
      });
    expect(failResched.status).toBe(409);

    const slotStillHeld = await prisma.availabilitySlot.findUnique({
      where: { id: rescheduled.availabilitySlotId },
    });
    expect(slotStillHeld?.currentBookings).toBe(1);

    // 5. Original 6-hour cutoff enforcement: set originalBookingDate/Time to 2 hours from now in IST
    const twoHoursFromNow = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const istDateStr = getTodayIstDateString(twoHoursFromNow);
    const istShifted = new Date(twoHoursFromNow.getTime() + 5.5 * 60 * 60 * 1000);
    const istTimeStr = `${String(istShifted.getUTCHours()).padStart(2, '0')}:${String(
      istShifted.getUTCMinutes()
    ).padStart(2, '0')}`;

    await prisma.booking.update({
      where: { id: booking.id },
      data: {
        originalBookingDate: new Date(`${istDateStr}T00:00:00.000Z`),
        originalBookingTime: istTimeStr,
      },
    });

    const cutoffRes = await request(app)
      .post(`/api/v1/bookings/${booking.id}/reschedule`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        newBookingDate: testDate(21),
        newPreferredTime: '15:00',
        reason: 'Attempt reschedule inside 6h cutoff',
      });
    expect(cutoffRes.status).toBe(400);
    expect(cutoffRes.body.error.code).toBe('BOOKING_ERROR');
  });

  it('handles concurrent cross-slot rescheduling (A <-> B) without PostgreSQL deadlocks', async () => {
    const slotA = await prisma.availabilitySlot.create({
      data: {
        date: toDateOnlyUtc(testDate(22)),
        startTime: '12:00',
        endTime: '15:00',
        maxBookings: 2,
        currentBookings: 0,
      },
    });
    const slotB = await prisma.availabilitySlot.create({
      data: {
        date: toDateOnlyUtc(testDate(23)),
        startTime: '12:00',
        endTime: '15:00',
        maxBookings: 2,
        currentBookings: 0,
      },
    });
    trackedSlotIds.add(slotA.id);
    trackedSlotIds.add(slotB.id);

    const bA = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(22), slotId: slotA.id, preferredTime: '12:00' }));
    const bB = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer2Token}`)
      .send(buildBookingPayload({ bookingDate: testDate(23), slotId: slotB.id, preferredTime: '12:00' }));
    expect(bA.status).toBe(201);
    expect(bB.status).toBe(201);
    trackBooking(bA.body.data.booking);
    trackBooking(bB.body.data.booking);

    // Simultaneously swap A -> B and B -> A
    const [swap1, swap2] = await Promise.all([
      request(app)
        .post(`/api/v1/bookings/${bA.body.data.booking.id}/reschedule`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ newBookingDate: testDate(23), slotId: slotB.id, newPreferredTime: '12:30' }),
      request(app)
        .post(`/api/v1/bookings/${bB.body.data.booking.id}/reschedule`)
        .set('Authorization', `Bearer ${customer2Token}`)
        .send({ newBookingDate: testDate(22), slotId: slotA.id, newPreferredTime: '12:30' }),
    ]);

    expect(swap1.status).toBe(200);
    expect(swap2.status).toBe(200);

    const [afterA, afterB] = await Promise.all([
      prisma.availabilitySlot.findUnique({ where: { id: slotA.id } }),
      prisma.availabilitySlot.findUnique({ where: { id: slotB.id } }),
    ]);
    expect(afterA?.currentBookings).toBe(1);
    expect(afterB?.currentBookings).toBe(1);
  });

  it('serializes concurrent admin cancellation vs customer cancellation cleanly', async () => {
    const createRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(24), preferredTime: '15:00' }));
    expect(createRes.status).toBe(201);
    const booking = createRes.body.data.booking;
    trackBooking(booking);

    const [adminRes, custRes] = await Promise.all([
      request(app)
        .patch(`/api/v1/admin/bookings/${booking.id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ bookingStatus: 'CANCELLED', cancellationReason: 'Admin emergency cancel' }),
      request(app)
        .post(`/api/v1/bookings/${booking.id}/cancel`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ cancellationReason: 'Customer cancel race' }),
    ]);

    expect([adminRes.status, custRes.status].sort((a, b) => a - b)).toEqual([200, 400]);

    const slot = await prisma.availabilitySlot.findUnique({
      where: { id: booking.availabilitySlotId },
    });
    expect(slot?.currentBookings).toBe(0);
  });

  it('persists 50% refund eligibility in PostgreSQL when customer cancels in the 6–24h IST window', async () => {
    const createRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(
        buildBookingPayload({
          bookingDate: testDate(25),
          preferredTime: '15:00',
          upiTransactionId: 'UTRPHASE4FIFTY001',
        })
      );
    expect(createRes.status).toBe(201);
    const booking = createRes.body.data.booking;
    trackBooking(booking);

    // Verify advance payment
    const verifyRes = await request(app)
      .patch(`/api/v1/admin/payments/${booking.payments[0].id}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verified: true });
    expect(verifyRes.status).toBe(200);

    // Move booking's scheduled IST datetime to exactly 12 hours from now (safely inside 6–24h window)
    const twelveHoursFromNow = new Date(Date.now() + 12 * 60 * 60 * 1000);
    const istDateStr = getTodayIstDateString(twelveHoursFromNow);
    const istShifted = new Date(twelveHoursFromNow.getTime() + 5.5 * 60 * 60 * 1000);
    const istTimeStr = `${String(istShifted.getUTCHours()).padStart(2, '0')}:${String(
      istShifted.getUTCMinutes()
    ).padStart(2, '0')}`;

    await prisma.booking.update({
      where: { id: booking.id },
      data: {
        bookingDate: new Date(`${istDateStr}T00:00:00.000Z`),
        bookingTime: istTimeStr,
        originalBookingDate: new Date(`${istDateStr}T00:00:00.000Z`),
        originalBookingTime: istTimeStr,
      },
    });

    const cancelRes = await request(app)
      .post(`/api/v1/bookings/${booking.id}/cancel`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ cancellationReason: 'Cancelling 12 hours before event' });

    expect(cancelRes.status).toBe(200);
    const expectedEligible = Math.round((booking.advanceAmount * 50) / 100);
    expect(cancelRes.body.data.booking.refundEligibilityPercent).toBe(50);
    expect(cancelRes.body.data.booking.eligibleRefundAmount).toBe(expectedEligible);

    const persisted = await prisma.booking.findUnique({ where: { id: booking.id } });
    expect(persisted?.refundEligibilityPercent).toBe(50);
    expect(persisted?.eligibleRefundAmount).toBe(expectedEligible);
  });

  it('persists refund eligibility snapshot on admin cancellation when verified payment exists', async () => {
    const createRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(
        buildBookingPayload({
          bookingDate: testDate(26),
          preferredTime: '15:00',
          upiTransactionId: 'UTRPHASE4ADMCNC01',
        })
      );
    expect(createRes.status).toBe(201);
    const booking = createRes.body.data.booking;
    trackBooking(booking);

    const verifyRes = await request(app)
      .patch(`/api/v1/admin/payments/${booking.payments[0].id}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verified: true });
    expect(verifyRes.status).toBe(200);

    const adminCancelRes = await request(app)
      .patch(`/api/v1/admin/bookings/${booking.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        bookingStatus: 'CANCELLED',
        cancellationReason: 'Operational cancellation by admin',
      });

    expect(adminCancelRes.status).toBe(200);
    expect(adminCancelRes.body.data.booking.refundEligibilityPercent).toBe(100);
    expect(adminCancelRes.body.data.booking.eligibleRefundAmount).toBe(
      booking.advanceAmount
    );

    const persisted = await prisma.booking.findUnique({ where: { id: booking.id } });
    expect(persisted?.refundEligibilityPercent).toBe(100);
    expect(persisted?.eligibleRefundAmount).toBe(booking.advanceAmount);
  });

  it('creates distinct notifications for A -> B -> A back-and-forth reschedules (history-based dedupeKey)', async () => {
    const dateA = testDate(27);
    const dateB = testDate(28);

    const createRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: dateA, preferredTime: '15:00' }));
    expect(createRes.status).toBe(201);
    const booking = createRes.body.data.booking;
    trackBooking(booking);

    // Move A -> B
    const moveB = await request(app)
      .post(`/api/v1/bookings/${booking.id}/reschedule`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ newBookingDate: dateB, newPreferredTime: '15:00', reason: 'Move to B' });
    expect(moveB.status).toBe(200);
    trackBooking(moveB.body.data.booking);

    // Move B -> A
    const moveBackA = await request(app)
      .post(`/api/v1/bookings/${booking.id}/reschedule`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ newBookingDate: dateA, newPreferredTime: '15:00', reason: 'Move back to A' });
    expect(moveBackA.status).toBe(200);
    trackBooking(moveBackA.body.data.booking);

    const rescheduleNotifs = await prisma.notification.findMany({
      where: {
        userId: customerId,
        relatedBookingId: booking.id,
        type: 'BOOKING_RESCHEDULED',
      },
    });
    expect(rescheduleNotifs.length).toBe(2);
  });
});
