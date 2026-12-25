import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/database';
import {
  GatewayTimeoutError,
  razorpayRefundGatewayProvider,
  type RazorpayRefundGateway,
  type RazorpayRemoteRefund,
} from '../src/modules/payments/razorpay-refund.service';

const app = createApp();

const TEST_CUSTOMER = {
  fullName: 'Phase53b PG Customer',
  email: 'phase53b-pg-customer@cow-test.local',
  phone: '9999005311',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_ADMIN = {
  fullName: 'Phase53b PG Admin',
  email: 'phase53b-pg-admin@cow-test.local',
  phone: '9999005388',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_EMAILS = [TEST_CUSTOMER.email, TEST_ADMIN.email];
const TEST_PHONES = [TEST_CUSTOMER.phone, TEST_ADMIN.phone];

const RUN_YEAR = 2500 + (Math.floor(Date.now() / 1000) % 4000);
const testDate = (day: number): string =>
  `${RUN_YEAR}-12-${String(day).padStart(2, '0')}`;

const trackedUserIds = new Set<string>();
const trackedBookingIds = new Set<string>();
const trackedSlotIds = new Set<string>();

function trackBooking(b: { id?: string; availabilitySlotId?: string | null } | undefined): void {
  if (b?.id) trackedBookingIds.add(b.id);
  if (b?.availabilitySlotId) trackedSlotIds.add(b.availabilitySlotId);
}

async function cleanupPhase53bTestData(): Promise<void> {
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
    fullAddress: 'Phase 5.3b Test House, Bodakdev, Ahmedabad',
    ...overrides,
  };
}

describe('Phase 5.3b Real PostgreSQL — Razorpay Gateway Refunds, History & Reconciliation', () => {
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
        `Refusing to run Phase 5.3b PG tests against non-test database "${dbName}"`
      );
    }

    await cleanupPhase53bTestData();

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

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await cleanupPhase53bTestData();
    await prisma.$disconnect();
  });

  async function createCapturedGatewayPayment(day: number, suffix: string) {
    const bRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(day) }));
    expect(bRes.status).toBe(201);
    const booking = bRes.body.data.booking;
    trackBooking(booking);

    const gatewayPaymentId = `pay_p53b_${suffix}_${Date.now()}`;
    const payment = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
        gatewayOrderId: `order_p53b_${suffix}_${Date.now()}`,
        gatewayPaymentId,
        status: 'ADVANCE_PAID',
        verifiedAt: new Date(),
        verifiedBy: adminId,
      },
    });

    await prisma.booking.update({
      where: { id: booking.id },
      data: { paymentStatus: 'ADVANCE_PAID' },
    });

    return {
      booking,
      paymentId: payment.id,
      gatewayPaymentId,
      advanceAmount: booking.advanceAmount as number,
    };
  }

  function mockGateway(impl: Partial<RazorpayRefundGateway>) {
    const gateway: RazorpayRefundGateway = {
      createRefund:
        impl.createRefund ??
        jest.fn(async (gpId, params) => ({
          id: `rfnd_mock_${Date.now()}`,
          payment_id: gpId,
          amount: params.amount,
          currency: 'INR',
          status: 'pending',
          receipt: params.receipt,
          notes: params.notes,
        })),
      fetchPaymentRefunds: impl.fetchPaymentRefunds ?? jest.fn(async () => []),
    };
    jest.spyOn(razorpayRefundGatewayProvider, 'getGateway').mockReturnValue(gateway);
    return gateway;
  }

  it('initiates partial pending & immediate processed gateway refunds with paise conversion, idempotency replay, and history endpoint', async () => {
    const { booking, paymentId, gatewayPaymentId, advanceAmount } =
      await createCapturedGatewayPayment(11, 'flow');

    const createRefundMock = jest
      .fn<
        Promise<RazorpayRemoteRefund>,
        Parameters<RazorpayRefundGateway['createRefund']>
      >()
      .mockImplementationOnce(async (gpId, params) => ({
        id: `rfnd_pend_${Date.now()}`,
        payment_id: gpId,
        amount: params.amount,
        currency: 'INR',
        status: 'pending',
        receipt: params.receipt,
        notes: params.notes,
      }))
      .mockImplementationOnce(async (gpId, params) => ({
        id: `rfnd_proc_${Date.now()}`,
        payment_id: gpId,
        amount: params.amount,
        currency: 'INR',
        status: 'processed',
        receipt: params.receipt,
        notes: params.notes,
      }));
    mockGateway({ createRefund: createRefundMock });

    // Customer cannot access admin refund endpoints (403)
    const custForbidden = await request(app)
      .get(`/api/v1/admin/payments/${paymentId}/refunds`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(custForbidden.status).toBe(403);

    // Missing Idempotency-Key returns 400
    const missingKey = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: 100, reason: 'Missing idempotency header test' });
    expect(missingKey.status).toBe(400);

    // 1. Partial pending gateway refund (₹150 -> 15000 paise)
    const key1 = `gw-key-1-${Date.now()}`;
    const res1 = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', key1)
      .send({ amount: 150, reason: 'Partial gateway refund 1', speed: 'normal' });

    expect(res1.status).toBe(200);
    expect(res1.body.data.refund.status).toBe('PENDING');
    expect(res1.body.data.paymentRefundAmount).toBe(0); // pending does NOT finalize Payment.refundAmount
    expect(res1.body.data.remainingRefundableAmount).toBe(advanceAmount - 150);
    expect(createRefundMock).toHaveBeenCalledTimes(1);
    expect(createRefundMock.mock.calls[0][0]).toBe(gatewayPaymentId);
    expect(createRefundMock.mock.calls[0][1].amount).toBe(15000);
    expect(createRefundMock.mock.calls[0][1].receipt).toBe(res1.body.data.refund.id);

    // 2. Replay same Idempotency-Key -> returns existing refund, ZERO second SDK call
    const replay = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', key1)
      .send({ amount: 150, reason: 'Partial gateway refund 1' });

    expect(replay.status).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(replay.body.data.refund.id).toBe(res1.body.data.refund.id);
    expect(createRefundMock).toHaveBeenCalledTimes(1);

    // 3. Same key with conflicting amount -> 409 Conflict
    const conflict = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', key1)
      .send({ amount: 200, reason: 'Conflicting amount' });
    expect(conflict.status).toBe(409);

    // 4. Second partial refund processed immediately (₹100)
    const key2 = `gw-key-2-${Date.now()}`;
    const res2 = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', key2)
      .send({ amount: 100, reason: 'Immediate processed partial refund', speed: 'optimum' });

    expect(res2.status).toBe(200);
    expect(res2.body.data.refund.status).toBe('PROCESSED');
    expect(res2.body.data.paymentRefundAmount).toBe(100);
    expect(res2.body.data.bookingPaymentStatus).toBe('PARTIALLY_PAID');

    // 5. GET /refunds history returns accurate summary and strips gatewayPayload
    const histRes = await request(app)
      .get(`/api/v1/admin/payments/${paymentId}/refunds`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.data.totalFinalizedRefundAmount).toBe(100);
    expect(histRes.body.data.inFlightReservedAmount).toBe(150);
    expect(histRes.body.data.remainingRefundableAmount).toBe(advanceAmount - 250);
    expect(histRes.body.data.refunds).toHaveLength(2);
    expect(histRes.body.data.refunds[0].gatewayPayload).toBeUndefined();
    expect(histRes.body.data.bookingId).toBe(booking.id);
  });

  it('handles definite 4xx rejection (releases capacity) vs timeout/ECONNRESET/5xx (keeps INITIATED & reserved)', async () => {
    const { paymentId, advanceAmount } = await createCapturedGatewayPayment(12, 'errs');

    // 1. Definite 4xx rejection -> marks FAILED & releases full capacity
    mockGateway({
      createRefund: jest.fn(async () => {
        throw {
          statusCode: 400,
          error: { description: 'Razorpay rejected invalid refund' },
        };
      }),
    });

    const rejected = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `gw-4xx-${Date.now()}`)
      .send({ amount: 200, reason: 'Definite 4xx test' });
    expect(rejected.status).toBe(400);

    const histAfter4xx = await request(app)
      .get(`/api/v1/admin/payments/${paymentId}/refunds`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(histAfter4xx.body.data.remainingRefundableAmount).toBe(advanceAmount);
    expect(histAfter4xx.body.data.refunds[0].status).toBe('FAILED');

    // 2. Network timeout -> HTTP 202, stays INITIATED, reserves ₹100
    mockGateway({
      createRefund: jest.fn(async () => {
        throw new GatewayTimeoutError();
      }),
    });

    const timedOut = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `gw-timeout-${Date.now()}`)
      .send({ amount: 100, reason: 'Timeout test' });
    expect(timedOut.status).toBe(202);
    expect(timedOut.body.data.reconciliationRequired).toBe(true);
    expect(timedOut.body.data.refund.status).toBe('INITIATED');
    expect(timedOut.body.data.remainingRefundableAmount).toBe(advanceAmount - 100);

    // 3. ECONNRESET -> HTTP 202, stays INITIATED, reserves ₹50
    mockGateway({
      createRefund: jest.fn(async () => {
        throw { code: 'ECONNRESET' };
      }),
    });
    const resetRes = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `gw-reset-${Date.now()}`)
      .send({ amount: 50, reason: 'Connection reset test' });
    expect(resetRes.status).toBe(202);
    expect(resetRes.body.data.refund.status).toBe('INITIATED');

    // 4. 502 Server error -> HTTP 202, stays INITIATED, reserves ₹50
    mockGateway({
      createRefund: jest.fn(async () => {
        throw { statusCode: 502 };
      }),
    });
    const err5xx = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `gw-5xx-${Date.now()}`)
      .send({ amount: 50, reason: 'Server 502 test' });
    expect(err5xx.status).toBe(202);
    expect(err5xx.body.data.refund.status).toBe('INITIATED');
    expect(err5xx.body.data.remainingRefundableAmount).toBe(advanceAmount - 200);
  });

  it('prevents concurrent gateway & manual refund reservations from exceeding captured payment amount', async () => {
    const { paymentId, advanceAmount } = await createCapturedGatewayPayment(13, 'conc');

    mockGateway({
      createRefund: jest.fn(async (gpId, params) => ({
        id: `rfnd_conc_${Math.random().toString(36).slice(2, 8)}`,
        payment_id: gpId,
        amount: params.amount,
        currency: 'INR',
        status: 'pending',
        receipt: params.receipt,
        notes: params.notes,
      })),
    });

    // Race a full gateway refund vs a full manual refund concurrently
    const [gwRes, manualRes] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/payments/${paymentId}/refund/gateway`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', `gw-conc-${Date.now()}`)
        .send({ amount: advanceAmount, reason: 'Concurrent gateway refund' }),
      request(app)
        .post(`/api/v1/admin/payments/${paymentId}/refund`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: advanceAmount, reason: 'Concurrent manual refund' }),
    ]);

    expect([gwRes.status, manualRes.status].sort((a, b) => a - b)).toEqual([200, 400]);

    const rows = await prisma.paymentRefund.findMany({ where: { paymentId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].amount).toBe(advanceAmount);
  });

  it('reconciles timed-out INITIATED refund via receipt, detects amount mismatch & remote-only refunds, and preserves legacy refundAmount', async () => {
    const { paymentId, gatewayPaymentId, advanceAmount } =
      await createCapturedGatewayPayment(14, 'reconcile');

    // Simulate ₹100 legacy pre-ledger manual refund
    await prisma.payment.update({
      where: { id: paymentId },
      data: { refundAmount: 100 },
    });

    // Create a timed-out INITIATED refund (₹150, no gatewayRefundId yet) and a mismatch refund (₹100)
    const timedOutRow = await prisma.paymentRefund.create({
      data: {
        paymentId,
        bookingId: (await prisma.payment.findUnique({ where: { id: paymentId } }))!.bookingId,
        amount: 150,
        mode: 'RAZORPAY_GATEWAY',
        status: 'INITIATED',
        reason: 'Timed-out gateway refund',
        initiatedBy: adminId,
      },
    });

    const mismatchRow = await prisma.paymentRefund.create({
      data: {
        paymentId,
        bookingId: timedOutRow.bookingId,
        amount: 100,
        mode: 'RAZORPAY_GATEWAY',
        status: 'PENDING',
        gatewayRefundId: `rfnd_mismatch_${Date.now()}`,
        reason: 'Amount mismatch test',
        initiatedBy: adminId,
      },
    });

    const matchedRemoteId = `rfnd_recovered_${Date.now()}`;
    const remoteOnlyId = `rfnd_external_${Date.now()}`;

    mockGateway({
      fetchPaymentRefunds: jest.fn(async () => [
        {
          id: matchedRemoteId,
          payment_id: gatewayPaymentId,
          amount: 15000, // exact match for timedOutRow
          currency: 'INR',
          status: 'processed',
          receipt: timedOutRow.id,
        },
        {
          id: mismatchRow.gatewayRefundId!,
          payment_id: gatewayPaymentId,
          amount: 99900, // mismatch! local is 10000 paise
          currency: 'INR',
          status: 'processed',
        },
        {
          id: remoteOnlyId,
          payment_id: gatewayPaymentId,
          amount: 5000,
          currency: 'INR',
          status: 'processed',
          receipt: null,
        },
      ]),
    });

    const recRes = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refunds/reconcile`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(recRes.status).toBe(200);
    const report = recRes.body.data.reconciliation;

    // 1. Timed-out refund recovered and finalized (100 legacy + 150 processed = 250)
    expect(report.reconciledCount).toBe(1);
    expect(report.reconciledRefunds[0].localRefundId).toBe(timedOutRow.id);
    expect(report.reconciledRefunds[0].gatewayRefundId).toBe(matchedRemoteId);
    expect(report.reconciledRefunds[0].newStatus).toBe('PROCESSED');
    expect(report.paymentRefundAmount).toBe(250);
    expect(report.remainingRefundableAmount).toBe(advanceAmount - 250 - 100); // 100 still reserved in PENDING mismatchRow

    // 2. Amount mismatch reported and NOT silently overwritten
    expect(report.discrepancies.amountMismatches).toHaveLength(1);
    expect(report.discrepancies.amountMismatches[0].localRefundId).toBe(mismatchRow.id);

    // 3. Remote-only refund detected and NOT auto-imported
    expect(report.discrepancies.remoteOnlyRefunds).toHaveLength(1);
    expect(report.discrepancies.remoteOnlyRefunds[0].gatewayRefundId).toBe(remoteOnlyId);

    const dbRefunds = await prisma.paymentRefund.findMany({ where: { paymentId } });
    expect(dbRefunds).toHaveLength(2); // remoteOnlyId was NOT auto-imported
  });

  it('releases capacity on HTTP 200 gateway status=failed and handles concurrent same Idempotency-Key safely', async () => {
    const { paymentId, advanceAmount } = await createCapturedGatewayPayment(15, 'fail200');

    // 1. Gateway returns HTTP 200 with status: 'failed' -> marks FAILED & releases capacity
    mockGateway({
      createRefund: jest.fn(async (gpId, params) => ({
        id: `rfnd_fail200_${Date.now()}`,
        payment_id: gpId,
        amount: params.amount,
        currency: 'INR',
        status: 'failed',
        receipt: params.receipt,
        error_description: 'Bank declined instant refund',
      })),
    });

    const fail200Res = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `gw-fail200-${Date.now()}`)
      .send({ amount: 150, reason: 'Gateway 200 failed test' });

    expect(fail200Res.status).toBe(200);
    expect(fail200Res.body.data.refund.status).toBe('FAILED');
    expect(fail200Res.body.data.paymentRefundAmount).toBe(0);
    expect(fail200Res.body.data.remainingRefundableAmount).toBe(advanceAmount);

    // 2. Concurrent requests using the exact same Idempotency-Key -> createRefund called ONCE
    const createRefundSpy = jest.fn(async (gpId: string, params: { amount: number; receipt: string; notes: Record<string, string | number> }) => ({
      id: `rfnd_idem_conc_${Date.now()}`,
      payment_id: gpId,
      amount: params.amount,
      currency: 'INR',
      status: 'pending',
      receipt: params.receipt,
      notes: params.notes,
    }));
    mockGateway({ createRefund: createRefundSpy });

    const sharedKey = `gw-same-key-conc-${Date.now()}`;
    const [c1, c2] = await Promise.all([
      request(app)
        .post(`/api/v1/admin/payments/${paymentId}/refund/gateway`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', sharedKey)
        .send({ amount: 120, reason: 'Concurrent same-key gateway refund' }),
      request(app)
        .post(`/api/v1/admin/payments/${paymentId}/refund/gateway`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', sharedKey)
        .send({ amount: 120, reason: 'Concurrent same-key gateway refund' }),
    ]);

    expect([200, 202]).toContain(c1.status);
    expect([200, 202]).toContain(c2.status);
    expect([c1.status, c2.status]).toContain(200);
    expect(c1.body.data.refund.id).toBe(c2.body.data.refund.id);
    expect(createRefundSpy).toHaveBeenCalledTimes(1);
    const replayedHeaders = [
      c1.headers['idempotency-replayed'],
      c2.headers['idempotency-replayed'],
    ].filter(Boolean);
    expect(replayedHeaders).toEqual(['true']);
  });

  it('reports FAILED local refund confirmed PROCESSED remotely under conflictingTerminalStates without overwriting ledger, and supports multi-page reconciliation', async () => {
    const { paymentId, gatewayPaymentId } = await createCapturedGatewayPayment(16, 'termconf');
    const bookingId = (await prisma.payment.findUnique({ where: { id: paymentId } }))!.bookingId;

    const failedLocal = await prisma.paymentRefund.create({
      data: {
        paymentId,
        bookingId,
        amount: 100,
        mode: 'RAZORPAY_GATEWAY',
        status: 'FAILED',
        gatewayRefundId: `rfnd_term_conflict_${Date.now()}`,
        reason: 'Previously failed local refund',
        failureReason: 'Initial failure',
        initiatedBy: adminId,
      },
    });

    const page2TimedOut = await prisma.paymentRefund.create({
      data: {
        paymentId,
        bookingId,
        amount: 50,
        mode: 'RAZORPAY_GATEWAY',
        status: 'INITIATED',
        reason: 'Timed-out refund appearing on page 2',
        initiatedBy: adminId,
      },
    });

    const page2GatewayId = `rfnd_page2_match_${Date.now()}`;
    const fetchMock = jest.fn(async (_gpId: string, params?: { count: number; skip: number }) => {
      const skip = params?.skip ?? 0;
      if (skip === 0) {
        // 100 items on page 1 (99 unrelated + failedLocal conflict)
        const filler: RazorpayRemoteRefund[] = Array.from({ length: 99 }, (_, i) => ({
          id: `rfnd_other_p1_${i}`,
          payment_id: 'pay_unrelated_ignore',
          amount: 1000,
          currency: 'INR',
          status: 'processed',
        }));
        return [
          ...filler,
          {
            id: failedLocal.gatewayRefundId!,
            payment_id: gatewayPaymentId,
            amount: 10000,
            currency: 'INR',
            status: 'processed',
          },
        ];
      }
      // Page 2 (skip === 100) has < 100 items and contains page2TimedOut
      return [
        {
          id: page2GatewayId,
          payment_id: gatewayPaymentId,
          amount: 5000,
          currency: 'INR',
          status: 'processed',
          receipt: page2TimedOut.id,
        },
      ];
    });
    mockGateway({ fetchPaymentRefunds: fetchMock });

    const recRes = await request(app)
      .post(`/api/v1/admin/payments/${paymentId}/refunds/reconcile`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(recRes.status).toBe(200);
    const report = recRes.body.data.reconciliation;

    // Multi-page verification
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(report.truncated).toBe(false);
    expect(report.pagination.pagesFetched).toBe(2);
    expect(report.reconciledCount).toBe(1);
    expect(report.reconciledRefunds[0].localRefundId).toBe(page2TimedOut.id);

    // Conflicting terminal state reported cleanly and NOT overwritten
    expect(report.discrepancies.conflictingTerminalStates).toHaveLength(1);
    expect(report.discrepancies.conflictingTerminalStates[0]).toEqual({
      localRefundId: failedLocal.id,
      gatewayRefundId: failedLocal.gatewayRefundId,
      localStatus: 'FAILED',
      remoteStatus: 'processed',
      localAmountPaise: 10000,
      remoteAmountPaise: 10000,
    });
    expect(report.discrepancies.unconfirmedLocalProcessed).toHaveLength(0);

    // Local FAILED refund & Payment.refundAmount (only ₹50 from page2TimedOut, NOT ₹100 from failedLocal) preserved!
    const failedAfter = await prisma.paymentRefund.findUnique({ where: { id: failedLocal.id } });
    const paymentAfter = await prisma.payment.findUnique({ where: { id: paymentId } });
    expect(failedAfter?.status).toBe('FAILED');
    expect(paymentAfter?.refundAmount).toBe(50);
  });
});
