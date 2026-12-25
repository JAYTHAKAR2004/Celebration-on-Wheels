import crypto from 'crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/database';
import {
  GatewayTimeoutError,
  razorpayRefundGatewayProvider,
  type RazorpayRefundGateway,
} from '../src/modules/payments/razorpay-refund.service';

const app = createApp();

const TEST_CUSTOMER = {
  fullName: 'Phase54 E2E Customer',
  email: 'phase54-e2e-customer@cow-test.local',
  phone: '9999005401',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_ADMIN = {
  fullName: 'Phase54 E2E Admin',
  email: 'phase54-e2e-admin@cow-test.local',
  phone: '9999005499',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_EMAILS = [TEST_CUSTOMER.email, TEST_ADMIN.email];
const TEST_PHONES = [TEST_CUSTOMER.phone, TEST_ADMIN.phone];

const RUN_YEAR = 2600 + (Math.floor(Date.now() / 1000) % 3000);
const testDate = (day: number): string =>
  `${RUN_YEAR}-06-${String(day).padStart(2, '0')}`;

const trackedUserIds = new Set<string>();
const trackedBookingIds = new Set<string>();
const trackedSlotIds = new Set<string>();
const trackedWebhookEventIds = new Set<string>();

function signWebhook(payload: Record<string, unknown>): {
  raw: string;
  signature: string;
} {
  const raw = JSON.stringify(payload);
  const signature = crypto
    .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET || 'test_webhook_secret_123')
    .update(raw)
    .digest('hex');
  return { raw, signature };
}

function trackBooking(b: { id?: string; availabilitySlotId?: string | null } | undefined): void {
  if (b?.id) trackedBookingIds.add(b.id);
  if (b?.availabilitySlotId) trackedSlotIds.add(b.availabilitySlotId);
}

async function cleanupPhase54TestData(): Promise<void> {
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

  if (trackedWebhookEventIds.size > 0) {
    await prisma.paymentWebhookEvent.deleteMany({
      where: { eventId: { in: Array.from(trackedWebhookEventIds) } },
    });
  }

  const allAuditEntities = Array.from(new Set([...paymentIdList, ...bookingIdList]));
  if (allAuditEntities.length > 0) {
    await prisma.auditLog.deleteMany({
      where: { entityId: { in: allAuditEntities } },
    });
  }

  if (paymentIdList.length > 0) {
    await prisma.paymentRefund.deleteMany({
      where: { paymentId: { in: paymentIdList } },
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
  trackedWebhookEventIds.clear();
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
    fullAddress: 'Phase 5.4 E2E Villa, Sindhu Bhavan Road, Ahmedabad',
    ...overrides,
  };
}

describe('Phase 5.4 Real PostgreSQL — End-to-End Payment & Refund Lifecycle Hardening', () => {
  let customerToken = '';
  let customerId = '';
  let adminToken = '';
  let adminId = '';

  beforeAll(async () => {
    const dbNameRows = await prisma.$queryRaw<Array<{ current_database: string }>>`
      SELECT current_database();
    `;
    const dbName = dbNameRows[0]?.current_database ?? '';
    if (!dbName.endsWith('_test')) {
      throw new Error(
        `Refusing to run Phase 5.4 E2E PG tests against non-test database "${dbName}"`
      );
    }

    await cleanupPhase54TestData();

    const signup = await request(app).post('/api/v1/auth/signup').send(TEST_CUSTOMER);
    expect(signup.status).toBe(201);
    customerToken = signup.body.data.accessToken;
    customerId = signup.body.data.user.id;
    trackedUserIds.add(customerId);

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
    await cleanupPhase54TestData();
    await prisma.$disconnect();
  });

  async function sendWebhook(eventId: string, payload: Record<string, unknown>) {
    trackedWebhookEventIds.add(eventId);
    const { raw, signature } = signWebhook(payload);
    return request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signature)
      .set('x-razorpay-event-id', eventId)
      .send(raw);
  }

  function mockGateway(impl: Partial<RazorpayRefundGateway>) {
    const gateway: RazorpayRefundGateway = {
      createRefund:
        impl.createRefund ??
        jest.fn(async (gpId, params) => ({
          id: `rfnd_e2e_${Date.now()}`,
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

  it('executes full multi-payment lifecycle (advance -> balance -> PAID) followed by partial refund keeping Booking PARTIALLY_PAID', async () => {
    const bRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(11) }));
    expect(bRes.status).toBe(201);
    const booking = bRes.body.data.booking;
    trackBooking(booking);

    // 1. Advance order + capture webhook
    const advOrder = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ bookingId: booking.id, amount: booking.advanceAmount, paymentMethod: 'UPI' });
    expect(advOrder.status).toBe(201);
    const advPaymentId = advOrder.body.data.payment.id;
    const advOrderId = `order_e2e_adv_${Date.now()}`;
    await prisma.payment.update({ where: { id: advPaymentId }, data: { gatewayOrderId: advOrderId } });

    expect(
      (
        await sendWebhook(`evt_e2e_adv_${Date.now()}`, {
          event: 'payment.captured',
          payload: {
            payment: {
              entity: {
                id: `pay_e2e_adv_${Date.now()}`,
                order_id: advOrderId,
                amount: booking.advanceAmount * 100,
                currency: 'INR',
                status: 'captured',
              },
            },
          },
        })
      ).status
    ).toBe(200);

    // 2. Balance order + capture webhook -> Booking becomes PAID
    const balOrder = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ bookingId: booking.id, amount: booking.balanceAmount, paymentMethod: 'UPI' });
    expect(balOrder.status).toBe(201);
    const balPaymentId = balOrder.body.data.payment.id;
    const balOrderId = `order_e2e_bal_${Date.now()}`;
    await prisma.payment.update({ where: { id: balPaymentId }, data: { gatewayOrderId: balOrderId } });

    expect(
      (
        await sendWebhook(`evt_e2e_bal_${Date.now()}`, {
          event: 'payment.captured',
          payload: {
            payment: {
              entity: {
                id: `pay_e2e_bal_${Date.now()}`,
                order_id: balOrderId,
                amount: booking.balanceAmount * 100,
                currency: 'INR',
                status: 'captured',
              },
            },
          },
        })
      ).status
    ).toBe(200);

    const paidBooking = await prisma.booking.findUnique({ where: { id: booking.id } });
    expect(paidBooking?.paymentStatus).toBe('PAID');

    // 3. Partial manual refund against advance payment -> Booking transitions PAID -> PARTIALLY_PAID
    const partialManual = await request(app)
      .post(`/api/v1/admin/payments/${advPaymentId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `e2e-manual-part-${Date.now()}`)
      .send({ amount: 100, reason: 'Partial goodwill adjustment' });
    expect(partialManual.status).toBe(200);
    expect(partialManual.body.data.payment.bookingPaymentStatus).toBe('PARTIALLY_PAID');

    const bookingAfterPartial = await prisma.booking.findUnique({ where: { id: booking.id } });
    expect(bookingAfterPartial?.paymentStatus).toBe('PARTIALLY_PAID');
  });

  it('races refund.processed webhook against admin reconcile endpoint for the same pending refund: exactly one finalization & one notification', async () => {
    const bRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(12) }));
    expect(bRes.status).toBe(201);
    const booking = bRes.body.data.booking;
    trackBooking(booking);

    const gatewayPaymentId = `pay_e2e_race_${Date.now()}`;
    const payment = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
        gatewayOrderId: `order_e2e_race_${Date.now()}`,
        gatewayPaymentId,
        status: 'ADVANCE_PAID',
        verifiedAt: new Date(),
        verifiedBy: adminId,
      },
    });
    await prisma.booking.update({ where: { id: booking.id }, data: { paymentStatus: 'ADVANCE_PAID' } });

    const gwRefundId = `rfnd_e2e_race_${Date.now()}`;
    mockGateway({
      createRefund: jest.fn(async (gpId, params) => ({
        id: gwRefundId,
        payment_id: gpId,
        amount: params.amount,
        currency: 'INR',
        status: 'pending',
        receipt: params.receipt,
      })),
      fetchPaymentRefunds: jest.fn(async () => [
        {
          id: gwRefundId,
          payment_id: gatewayPaymentId,
          amount: booking.advanceAmount * 100,
          currency: 'INR',
          status: 'processed',
        },
      ]),
    });

    // Initiate gateway refund -> PENDING
    const initRes = await request(app)
      .post(`/api/v1/admin/payments/${payment.id}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `e2e-race-init-${Date.now()}`)
      .send({ amount: booking.advanceAmount, reason: 'Race test full refund' });
    expect(initRes.status).toBe(200);
    expect(initRes.body.data.refund.status).toBe('PENDING');

    // Race refund.processed webhook vs POST /admin/payments/:id/refunds/reconcile simultaneously!
    const [whRes, recRes] = await Promise.all([
      sendWebhook(`evt_e2e_race_wh_${Date.now()}`, {
        event: 'refund.processed',
        payload: {
          refund: {
            entity: {
              id: gwRefundId,
              payment_id: gatewayPaymentId,
              amount: booking.advanceAmount * 100,
              currency: 'INR',
              status: 'processed',
            },
          },
        },
      }),
      request(app)
        .post(`/api/v1/admin/payments/${payment.id}/refunds/reconcile`)
        .set('Authorization', `Bearer ${adminToken}`),
    ]);

    expect(whRes.status).toBe(200);
    expect(recRes.status).toBe(200);

    // Final financial state: finalized ONCE, Payment & Booking REFUNDED, 1 customer notification
    const histRes = await request(app)
      .get(`/api/v1/admin/payments/${payment.id}/refunds`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.data.totalFinalizedRefundAmount).toBe(booking.advanceAmount);
    expect(histRes.body.data.inFlightReservedAmount).toBe(0);
    expect(histRes.body.data.remainingRefundableAmount).toBe(0);
    expect(histRes.body.data.paymentStatus).toBe('REFUNDED');

    const bookingFinal = await prisma.booking.findUnique({ where: { id: booking.id } });
    expect(bookingFinal?.paymentStatus).toBe('REFUNDED');

    const custNotifs = await prisma.notification.findMany({
      where: {
        userId: customerId,
        relatedBookingId: booking.id,
        type: 'PAYMENT_REFUNDED',
      },
    });
    expect(custNotifs).toHaveLength(1);
  });

  it('restores remainingRefundableAmount in GET /refunds after refund.failed webhook and allows follow-up refund', async () => {
    const bRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(13) }));
    expect(bRes.status).toBe(201);
    const booking = bRes.body.data.booking;
    trackBooking(booking);

    const gatewayPaymentId = `pay_e2e_fail_${Date.now()}`;
    const payment = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
        gatewayOrderId: `order_e2e_fail_${Date.now()}`,
        gatewayPaymentId,
        status: 'ADVANCE_PAID',
        verifiedAt: new Date(),
        verifiedBy: adminId,
      },
    });
    await prisma.booking.update({ where: { id: booking.id }, data: { paymentStatus: 'ADVANCE_PAID' } });

    const gwRefund1 = `rfnd_e2e_fail1_${Date.now()}`;
    const gwRefund2 = `rfnd_e2e_ok2_${Date.now()}`;
    mockGateway({
      createRefund: jest
        .fn()
        .mockImplementationOnce(async (gpId, params) => ({
          id: gwRefund1,
          payment_id: gpId,
          amount: params.amount,
          currency: 'INR',
          status: 'pending',
          receipt: params.receipt,
        }))
        .mockImplementationOnce(async (gpId, params) => ({
          id: gwRefund2,
          payment_id: gpId,
          amount: params.amount,
          currency: 'INR',
          status: 'processed',
          receipt: params.receipt,
        })),
    });

    // 1. Initiate full refund -> PENDING reserves entire advanceAmount
    const initRes = await request(app)
      .post(`/api/v1/admin/payments/${payment.id}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `e2e-fail-init-${Date.now()}`)
      .send({ amount: booking.advanceAmount, reason: 'Initial gateway refund' });
    expect(initRes.status).toBe(200);

    const histPending = await request(app)
      .get(`/api/v1/admin/payments/${payment.id}/refunds`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(histPending.body.data.remainingRefundableAmount).toBe(0);
    expect(histPending.body.data.inFlightReservedAmount).toBe(booking.advanceAmount);

    // 2. Deliver refund.failed webhook -> capacity restored to full advanceAmount
    const failWh = await sendWebhook(`evt_e2e_fail_wh_${Date.now()}`, {
      event: 'refund.failed',
      payload: {
        refund: {
          entity: {
            id: gwRefund1,
            payment_id: gatewayPaymentId,
            amount: booking.advanceAmount * 100,
            currency: 'INR',
            status: 'failed',
            error_description: 'Temporary bank failure',
          },
        },
      },
    });
    expect(failWh.status).toBe(200);

    const histRestored = await request(app)
      .get(`/api/v1/admin/payments/${payment.id}/refunds`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(histRestored.body.data.remainingRefundableAmount).toBe(booking.advanceAmount);
    expect(histRestored.body.data.inFlightReservedAmount).toBe(0);

    // 3. Follow-up gateway refund succeeds now that capacity is restored
    const retryRes = await request(app)
      .post(`/api/v1/admin/payments/${payment.id}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `e2e-fail-retry-${Date.now()}`)
      .send({ amount: booking.advanceAmount, reason: 'Retry after failed gateway refund' });
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.data.refund.status).toBe('PROCESSED');
    expect(retryRes.body.data.paymentRefundAmount).toBe(booking.advanceAmount);
  });

  it('recovers from gateway timeout via reconciliation + late refund.processed webhook, and executes customer cancel -> eligibility -> gateway refund', async () => {
    const bRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(14) }));
    expect(bRes.status).toBe(201);
    const booking = bRes.body.data.booking;
    trackBooking(booking);

    const gatewayPaymentId = `pay_e2e_cancel_${Date.now()}`;
    const payment = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
        gatewayOrderId: `order_e2e_cancel_${Date.now()}`,
        gatewayPaymentId,
        status: 'ADVANCE_PAID',
        verifiedAt: new Date(),
        verifiedBy: adminId,
      },
    });
    await prisma.booking.update({ where: { id: booking.id }, data: { paymentStatus: 'ADVANCE_PAID' } });

    // 1. Customer cancels (>24h away -> 100% refund eligibility)
    const cancelRes = await request(app)
      .post(`/api/v1/bookings/${booking.id}/cancel`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ cancellationReason: 'Customer E2E cancellation flow' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.booking.refundEligibilityPercent).toBe(100);
    expect(cancelRes.body.data.booking.eligibleRefundAmount).toBe(booking.advanceAmount);
    expect(cancelRes.body.data.booking.refundEligibility.isRefundProcessed).toBe(false);

    // 2. Payment order creation is blocked on cancelled booking
    const blockedOrder = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ bookingId: booking.id, amount: 100, paymentMethod: 'UPI' });
    expect(blockedOrder.status).toBe(400);

    // 3. Admin initiates gateway refund for eligibleRefundAmount -> times out (202 INITIATED)
    mockGateway({
      createRefund: jest.fn(async () => {
        throw new GatewayTimeoutError();
      }),
    });

    const timeoutRes = await request(app)
      .post(`/api/v1/admin/payments/${payment.id}/refund/gateway`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `e2e-cancel-to-${Date.now()}`)
      .send({
        amount: cancelRes.body.data.booking.eligibleRefundAmount,
        reason: 'Eligible cancellation refund',
      });
    expect(timeoutRes.status).toBe(202);
    const localRefundId = timeoutRes.body.data.refund.id;

    // 4. Reconciliation recovers timed-out refund via receipt -> PROCESSED
    const recoveredGwId = `rfnd_e2e_rec_${Date.now()}`;
    mockGateway({
      fetchPaymentRefunds: jest.fn(async () => [
        {
          id: recoveredGwId,
          payment_id: gatewayPaymentId,
          amount: booking.advanceAmount * 100,
          currency: 'INR',
          status: 'processed',
          receipt: localRefundId,
        },
      ]),
    });

    const recRes = await request(app)
      .post(`/api/v1/admin/payments/${payment.id}/refunds/reconcile`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(recRes.status).toBe(200);
    expect(recRes.body.data.reconciliation.reconciledCount).toBe(1);
    expect(recRes.body.data.reconciliation.paymentRefundAmount).toBe(booking.advanceAmount);
    expect(recRes.body.data.reconciliation.bookingPaymentStatus).toBe('REFUNDED');

    // 5. Late refund.processed webhook arrives after reconciliation -> no double-counting, 1 notification
    const lateWh = await sendWebhook(`evt_e2e_late_wh_${Date.now()}`, {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: recoveredGwId,
            payment_id: gatewayPaymentId,
            amount: booking.advanceAmount * 100,
            currency: 'INR',
            status: 'processed',
            receipt: localRefundId,
          },
        },
      },
    });
    expect(lateWh.status).toBe(200);

    const paymentAfter = await prisma.payment.findUnique({ where: { id: payment.id } });
    expect(paymentAfter?.refundAmount).toBe(booking.advanceAmount);
    expect(paymentAfter?.status).toBe('REFUNDED');

    const custNotifs = await prisma.notification.findMany({
      where: {
        userId: customerId,
        relatedBookingId: booking.id,
        type: 'PAYMENT_REFUNDED',
      },
    });
    expect(custNotifs).toHaveLength(1);
  });
});
