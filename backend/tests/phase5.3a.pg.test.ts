import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/database';
import { recordRefund } from '../src/modules/admin/admin.service';

const app = createApp();

const TEST_CUSTOMER = {
  fullName: 'Phase53a PG Customer',
  email: 'phase53a-pg-customer@cow-test.local',
  phone: '9999005301',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_ADMIN = {
  fullName: 'Phase53a PG Admin',
  email: 'phase53a-pg-admin@cow-test.local',
  phone: '9999005399',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_EMAILS = [TEST_CUSTOMER.email, TEST_ADMIN.email];
const TEST_PHONES = [TEST_CUSTOMER.phone, TEST_ADMIN.phone];

const RUN_YEAR = 2450 + (Math.floor(Date.now() / 1000) % 4500);
const testDate = (day: number): string =>
  `${RUN_YEAR}-11-${String(day).padStart(2, '0')}`;

const trackedUserIds = new Set<string>();
const trackedBookingIds = new Set<string>();
const trackedSlotIds = new Set<string>();

function trackBooking(b: { id?: string; availabilitySlotId?: string | null } | undefined): void {
  if (b?.id) trackedBookingIds.add(b.id);
  if (b?.availabilitySlotId) trackedSlotIds.add(b.availabilitySlotId);
}

async function cleanupPhase53aTestData(): Promise<void> {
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

  const ownedPayments =
    bookingIdList.length > 0
      ? await prisma.payment.findMany({
          where: { bookingId: { in: bookingIdList } },
          select: { id: true },
        })
      : [];
  const paymentIdList = ownedPayments.map((p) => p.id);

  if (paymentIdList.length > 0) {
    await prisma.paymentRefund.deleteMany({
      where: { paymentId: { in: paymentIdList } },
    });
    await prisma.auditLog.deleteMany({
      where: { entityId: { in: paymentIdList } },
    });
  }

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
    fullAddress: 'Phase 5.3a Test Bungalow, Bopal, Ahmedabad',
    ...overrides,
  };
}

describe('Phase 5.3a Real PostgreSQL — Manual Refund Ledger Alignment & Capacity Safety', () => {
  let customerToken = '';
  let adminToken = '';
  let adminId = '';

  beforeAll(async () => {
    const dbNameRows = await prisma.$queryRaw<Array<{ current_database: string }>>`
      SELECT current_database();
    `;
    const dbName = dbNameRows[0]?.current_database ?? '';
    if (!dbName.endsWith('_test')) {
      throw new Error(
        `Refusing to run Phase 5.3a PG tests against non-test database "${dbName}"`
      );
    }

    await cleanupPhase53aTestData();

    const signup = await request(app).post('/api/v1/auth/signup').send(TEST_CUSTOMER);
    expect(signup.status).toBe(201);
    customerToken = signup.body.data.accessToken;
    trackedUserIds.add(signup.body.data.user.id);

    const signupAdmin = await request(app).post('/api/v1/auth/signup').send(TEST_ADMIN);
    expect(signupAdmin.status).toBe(201);
    adminId = signupAdmin.body.data.user.id;
    trackedUserIds.add(adminId);

    await prisma.user.update({ where: { id: adminId }, data: { role: 'ADMIN' } });

    const loginAdmin = await request(app).post('/api/v1/auth/login').send({
      identifier: TEST_ADMIN.email,
      password: TEST_ADMIN.password,
    });
    expect(loginAdmin.status).toBe(200);
    adminToken = loginAdmin.body.data.accessToken;
  });

  afterAll(async () => {
    await cleanupPhase53aTestData();
    await prisma.$disconnect();
  });

  async function createVerifiedAdvanceBooking(day: number, utr: string) {
    const bRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(day), upiTransactionId: utr }));
    expect(bRes.status).toBe(201);
    const booking = bRes.body.data.booking;
    trackBooking(booking);

    const paymentId = booking.payments[0].id as string;
    const vRes = await request(app)
      .patch(`/api/v1/admin/payments/${paymentId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verified: true });
    expect(vRes.status).toBe(200);

    return { booking, paymentId, advanceAmount: booking.advanceAmount as number };
  }

  it('creates PaymentRefund (MANUAL_LEDGER, PROCESSED) atomically across multiple partial manual refunds', async () => {
    const { booking, paymentId, advanceAmount } = await createVerifiedAdvanceBooking(
      11,
      'UTR53APARTIAL001'
    );

    const part1 = 150;
    const part2 = advanceAmount - part1;

    const r1 = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: part1, reason: 'First partial manual refund' });
    expect(r1.status).toBe(200);
    expect(r1.body.data.payment.paymentRefund.mode).toBe('MANUAL_LEDGER');
    expect(r1.body.data.payment.paymentRefund.status).toBe('PROCESSED');
    expect(r1.body.data.payment.paymentRefund.amount).toBe(part1);
    expect(r1.body.data.payment.paymentRefund.initiatedBy).toBe(adminId);
    expect(r1.body.data.payment.status).toBe('ADVANCE_PAID');
    expect(r1.body.data.payment.bookingPaymentStatus).toBe('PARTIALLY_PAID');

    const r2 = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: part2, reason: 'Final partial manual refund' });
    expect(r2.status).toBe(200);
    expect(r2.body.data.payment.status).toBe('REFUNDED');
    expect(r2.body.data.payment.refundAmount).toBe(advanceAmount);
    expect(r2.body.data.payment.bookingPaymentStatus).toBe('REFUNDED');

    const ledgerRows = await prisma.paymentRefund.findMany({
      where: { paymentId },
      orderBy: { createdAt: 'asc' },
    });
    expect(ledgerRows).toHaveLength(2);
    expect(ledgerRows.map((r) => r.amount)).toEqual([part1, part2]);
    expect(ledgerRows.every((r) => r.bookingId === booking.id)).toBe(true);
  });

  it('preserves historical Payment.refundAmount with zero and with existing PaymentRefund rows without double-counting', async () => {
    const { paymentId, advanceAmount } = await createVerifiedAdvanceBooking(
      12,
      'UTR53ALEGACY0001'
    );

    // Simulate pre-Phase-5.3 historical manual refund of ₹200 with ZERO PaymentRefund rows
    await prisma.payment.update({
      where: { id: paymentId },
      data: { refundAmount: 200 },
    });

    const remainingAfterLegacy = advanceAmount - 200;

    // Exceeding remainingAfterLegacy must be rejected
    const excess = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: remainingAfterLegacy + 1, reason: 'Exceeds legacy remainder' });
    expect(excess.status).toBe(400);

    // Record ₹100 new manual refund -> Payment.refundAmount becomes 300 (200 legacy + 100 ledger)
    const step1 = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: 100, reason: 'Post-legacy partial refund 1' });
    expect(step1.status).toBe(200);
    expect(step1.body.data.payment.refundAmount).toBe(300);
    expect(step1.body.data.payment.remainingRefundableAmount).toBe(advanceAmount - 300);

    // Record exact final remainder -> Payment.refundAmount equals advanceAmount, NO double-counting!
    const step2 = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: advanceAmount - 300, reason: 'Post-legacy final refund' });
    expect(step2.status).toBe(200);
    expect(step2.body.data.payment.refundAmount).toBe(advanceAmount);
    expect(step2.body.data.payment.status).toBe('REFUNDED');
  });

  it('reduces available manual refund capacity for in-flight INITIATED and PENDING gateway refunds', async () => {
    const { booking, paymentId, advanceAmount } = await createVerifiedAdvanceBooking(
      13,
      'UTR53AINFLIGHT01'
    );

    // Insert in-flight INITIATED (₹100) and PENDING (₹150) gateway refunds directly
    await prisma.paymentRefund.createMany({
      data: [
        {
          paymentId,
          bookingId: booking.id,
          amount: 100,
          mode: 'RAZORPAY_GATEWAY',
          status: 'INITIATED',
          reason: 'In-flight initiated refund',
        },
        {
          paymentId,
          bookingId: booking.id,
          amount: 150,
          mode: 'RAZORPAY_GATEWAY',
          status: 'PENDING',
          reason: 'In-flight pending refund',
        },
      ],
    });

    const available = advanceAmount - 250;

    // Attempting to refund more than available (even though Payment.refundAmount === 0) is rejected
    const blocked = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: available + 1, reason: 'Overlaps in-flight refunds' });
    expect(blocked.status).toBe(400);

    // Refunding exact available succeeds, updates Payment.refundAmount ONLY to finalized amount,
    // and keeps Payment.status !== REFUNDED because in-flight refunds are not yet processed
    const ok = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: available, reason: 'Valid manual refund alongside in-flight' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.payment.refundAmount).toBe(available);
    expect(ok.body.data.payment.status).toBe('ADVANCE_PAID');
    expect(ok.body.data.payment.remainingRefundableAmount).toBe(0);
  });

  it('serializes concurrent manual refund requests so only one succeeds and creates one ledger row', async () => {
    const { paymentId, advanceAmount } = await createVerifiedAdvanceBooking(
      14,
      'UTR53ACONC000001'
    );

    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/payments/${paymentId}/refund`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: advanceAmount, reason: 'Concurrent full manual refund 1' }),
      request(app)
        .post(`/api/v1/admin/payments/${paymentId}/refund`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: advanceAmount, reason: 'Concurrent full manual refund 2' }),
    ]);

    expect([r1.status, r2.status].sort((a, b) => a - b)).toEqual([200, 400]);

    const ledgerRows = await prisma.paymentRefund.findMany({ where: { paymentId } });
    expect(ledgerRows).toHaveLength(1);
    expect(ledgerRows[0].amount).toBe(advanceAmount);
  });

  it('rolls back PaymentRefund and Payment atomically if a failure occurs mid-transaction', async () => {
    const { paymentId } = await createVerifiedAdvanceBooking(15, 'UTR53AROLLBACK01');

    // Trigger a DB-level failure inside the transaction by temporarily wrapping prisma.$transaction
    const originalTx = prisma.$transaction.bind(prisma);
    const spy = jest.spyOn(prisma, '$transaction').mockImplementationOnce(((fn: any) =>
      originalTx(async (tx: any) => {
        const origAuditCreate = tx.auditLog.create.bind(tx.auditLog);
        tx.auditLog.create = async () => {
          throw new Error('Simulated mid-transaction audit failure');
        };
        try {
          return await fn(tx);
        } finally {
          tx.auditLog.create = origAuditCreate;
        }
      })) as any);

    await expect(
      recordRefund(
        paymentId,
        { amount: 100, reason: 'Should roll back atomically' },
        { adminUserId: adminId }
      )
    ).rejects.toThrow('Simulated mid-transaction audit failure');

    spy.mockRestore();

    const paymentAfter = await prisma.payment.findUnique({ where: { id: paymentId } });
    const ledgerAfter = await prisma.paymentRefund.findMany({ where: { paymentId } });
    expect(paymentAfter?.refundAmount).toBe(0);
    expect(paymentAfter?.status).toBe('ADVANCE_PAID');
    expect(ledgerAfter).toHaveLength(0);
  });

  it('prevents duplicate partial manual refund ledger entries when Idempotency-Key is replayed', async () => {
    const { paymentId } = await createVerifiedAdvanceBooking(16, 'UTR53AIDEMP00001');
    const key = `manual-refund-idem-${Date.now()}`;

    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/payments/${paymentId}/refund`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', key)
        .send({ amount: 120, reason: 'Idempotent partial manual refund' }),
      request(app)
        .post(`/api/v1/admin/payments/${paymentId}/refund`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', key)
        .send({ amount: 120, reason: 'Idempotent partial manual refund' }),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r1.body.data.payment.paymentRefund.id).toBe(
      r2.body.data.payment.paymentRefund.id
    );

    // Same key with different amount must return 409 Conflict
    const conflict = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', key)
      .send({ amount: 150, reason: 'Conflicting amount on same key' });
    expect(conflict.status).toBe(409);

    const ledgerRows = await prisma.paymentRefund.findMany({ where: { paymentId } });
    expect(ledgerRows).toHaveLength(1);
    expect(ledgerRows[0].amount).toBe(120);
  });
});
