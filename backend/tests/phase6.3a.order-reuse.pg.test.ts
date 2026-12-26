import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/database';
import { resetEnvConfigCache } from '../src/config/env';
import {
  ORDER_GATEWAY_TIMEOUT_MS,
  STALE_INFLIGHT_ORDER_TTL_MS,
  orderCreationTimingConfig,
  razorpayOrderClientProvider,
  type RazorpayOrderClient,
} from '../src/modules/payments/payments.service';

const app = createApp();

const TEST_CUSTOMER = {
  fullName: 'Phase63A Order Reuse Customer',
  email: 'phase63a-customer@cow-test.local',
  phone: '9999006301',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const RUN_YEAR = 2700 + (Math.floor(Date.now() / 1000) % 2500);
const testDate = (day: number): string =>
  `${RUN_YEAR}-08-${String(day).padStart(2, '0')}`;

const trackedUserIds = new Set<string>();
const trackedBookingIds = new Set<string>();
const trackedSlotIds = new Set<string>();

function trackBooking(
  b: { id?: string; availabilitySlotId?: string | null } | undefined
): void {
  if (b?.id) trackedBookingIds.add(b.id);
  if (b?.availabilitySlotId) trackedSlotIds.add(b.availabilitySlotId);
}

async function cleanupPhase63ATestData(): Promise<void> {
  const matchedUsers = await prisma.user.findMany({
    where: {
      OR: [{ email: TEST_CUSTOMER.email }, { phone: TEST_CUSTOMER.phone }],
    },
    select: { id: true },
  });

  const userIds = Array.from(
    new Set([...trackedUserIds, ...matchedUsers.map((u) => u.id)])
  );

  const ownedBookings =
    userIds.length > 0 || trackedBookingIds.size > 0
      ? await prisma.booking.findMany({
          where: {
            OR: [
              ...(userIds.length > 0 ? [{ customerId: { in: userIds } }] : []),
              ...(trackedBookingIds.size > 0
                ? [{ id: { in: Array.from(trackedBookingIds) } }]
                : []),
            ],
          },
          select: { id: true, availabilitySlotId: true },
        })
      : [];

  const bookingIds = Array.from(
    new Set([...trackedBookingIds, ...ownedBookings.map((b) => b.id)])
  );
  const slotIds = Array.from(
    new Set([
      ...trackedSlotIds,
      ...ownedBookings
        .map((b) => b.availabilitySlotId)
        .filter((id): id is string => Boolean(id)),
    ])
  );

  if (bookingIds.length > 0) {
    await prisma.notification.deleteMany({
      where: { relatedBookingId: { in: bookingIds } },
    });
    await prisma.bookingStatusHistory.deleteMany({
      where: { bookingId: { in: bookingIds } },
    });
    await prisma.bookingIdempotency.deleteMany({
      where: { bookingId: { in: bookingIds } },
    });
    await prisma.paymentRefund.deleteMany({
      where: { bookingId: { in: bookingIds } },
    });
    await prisma.payment.deleteMany({
      where: { bookingId: { in: bookingIds } },
    });
    await prisma.bookingItem.deleteMany({
      where: { bookingId: { in: bookingIds } },
    });
    await prisma.booking.deleteMany({
      where: { id: { in: bookingIds } },
    });
  }

  if (slotIds.length > 0) {
    await prisma.availabilitySlot.deleteMany({
      where: { id: { in: slotIds }, bookings: { none: {} } },
    });
  }

  if (userIds.length > 0) {
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.refreshToken.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.bookingIdempotency.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }

  trackedUserIds.clear();
  trackedBookingIds.clear();
  trackedSlotIds.clear();
}

describe('Phase 6.3A Real PostgreSQL — Safe Razorpay Payment Order Reuse', () => {
  const originalKeyId = process.env.RAZORPAY_KEY_ID;
  let customerToken = '';

  beforeAll(async () => {
    const dbUrl = process.env.DATABASE_URL || '';
    if (!dbUrl.includes('celebration_on_wheels_test')) {
      throw new Error(
        'Safety abort: Phase 6.3A PG tests must run exclusively against celebration_on_wheels_test'
      );
    }

    await cleanupPhase63ATestData();

    const signupRes = await request(app)
      .post('/api/v1/auth/signup')
      .send(TEST_CUSTOMER);
    expect(signupRes.status).toBe(201);
    customerToken = signupRes.body.data.accessToken;
    trackedUserIds.add(signupRes.body.data.user.id);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env.RAZORPAY_KEY_ID = originalKeyId;
    orderCreationTimingConfig.gatewayTimeoutMs = ORDER_GATEWAY_TIMEOUT_MS;
    orderCreationTimingConfig.staleInFlightTtlMs = STALE_INFLIGHT_ORDER_TTL_MS;
    resetEnvConfigCache();
  });

  afterAll(async () => {
    await cleanupPhase63ATestData();
    await prisma.$disconnect();
  });

  async function createTestBooking(day: number) {
    const res = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: testDate(day),
        preferredTime: '15:00',
        fullAddress: 'Phase 6.3A Test Address, Prahlad Nagar, Ahmedabad',
        distanceKm: 5,
      });
    expect(res.status).toBe(201);
    const booking = res.body.data.booking;
    trackBooking(booking);
    return booking as {
      id: string;
      bookingNumber: string;
      totalAmount: number;
      advanceAmount: number;
      balanceAmount: number;
    };
  }

  function mockRazorpayOrders(
    impl?: RazorpayOrderClient['orders']['create']
  ): jest.Mock {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_phase63a_public';
    resetEnvConfigCache();
    let seq = 1;
    const createMock = jest.fn(
      impl ??
        (async (params) => ({
          id: `order_p63a_${Date.now()}_${seq++}`,
          amount: params.amount,
          currency: params.currency,
          receipt: params.receipt,
          status: 'created',
        }))
    );
    jest.spyOn(razorpayOrderClientProvider, 'getClient').mockReturnValue({
      orders: { create: createMock },
    });
    return createMock;
  }

  it('creates one order on first call, reuses it on repeat without reducing remainingBalance, and isolates different bookings & amounts', async () => {
    const createOrderMock = mockRazorpayOrders();
    const bookingA = await createTestBooking(10);
    const bookingB = await createTestBooking(11);

    // 1. First request creates one Payment and one Razorpay order
    const first = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: bookingA.id,
        amount: bookingA.advanceAmount,
        paymentMethod: 'UPI',
      });
    expect(first.status).toBe(201);
    expect(first.body.data.gatewayConfigured).toBe(true);
    expect(first.body.data.razorpayKeyId).toBe('rzp_test_phase63a_public');
    expect(first.body.data.gatewayOrderId).toBeTruthy();
    expect(createOrderMock).toHaveBeenCalledTimes(1);

    // 2. Repeated request for same booking + amount reuses exact Payment and gatewayOrderId
    const second = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: bookingA.id,
        amount: bookingA.advanceAmount,
        paymentMethod: 'UPI',
      });
    expect(second.status).toBe(201);
    expect(second.body.data.payment.id).toBe(first.body.data.payment.id);
    expect(second.body.data.gatewayOrderId).toBe(first.body.data.gatewayOrderId);
    expect(second.body.data.razorpayKeyId).toBe('rzp_test_phase63a_public');
    expect(createOrderMock).toHaveBeenCalledTimes(1);

    const paymentsAfterReuse = await prisma.payment.findMany({
      where: { bookingId: bookingA.id },
    });
    expect(paymentsAfterReuse).toHaveLength(1);

    // 3. Repeated request did NOT double-deduct remainingBalance: full balanceAmount order still succeeds
    const balanceOrder = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: bookingA.id,
        amount: bookingA.balanceAmount,
        paymentMethod: 'UPI',
      });
    expect(balanceOrder.status).toBe(201);
    expect(balanceOrder.body.data.payment.id).not.toBe(first.body.data.payment.id);
    expect(balanceOrder.body.data.gatewayOrderId).not.toBe(
      first.body.data.gatewayOrderId
    );
    expect(createOrderMock).toHaveBeenCalledTimes(2);

    // 4. Insufficient remaining balance (now 0) is still rejected
    const overpay = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: bookingA.id,
        amount: 100,
        paymentMethod: 'UPI',
      });
    expect(overpay.status).toBe(400);

    // 5. Different booking does NOT reuse bookingA's order
    const otherBookingOrder = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: bookingB.id,
        amount: bookingB.advanceAmount,
        paymentMethod: 'UPI',
      });
    expect(otherBookingOrder.status).toBe(201);
    expect(otherBookingOrder.body.data.payment.id).not.toBe(
      first.body.data.payment.id
    );
    expect(otherBookingOrder.body.data.gatewayOrderId).not.toBe(
      first.body.data.gatewayOrderId
    );
    expect(createOrderMock).toHaveBeenCalledTimes(3);
  });

  it('does not reuse FAILED or captured (ADVANCE_PAID) payments and still blocks CANCELLED bookings', async () => {
    const createOrderMock = mockRazorpayOrders();
    const booking = await createTestBooking(12);

    const p1 = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
      });
    expect(p1.status).toBe(201);

    // Mark p1 FAILED -> next request for same amount MUST create a new order
    await prisma.payment.update({
      where: { id: p1.body.data.payment.id },
      data: { status: 'FAILED', failureReason: 'Bank declined' },
    });

    const p2 = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
      });
    expect(p2.status).toBe(201);
    expect(p2.body.data.payment.id).not.toBe(p1.body.data.payment.id);
    expect(p2.body.data.gatewayOrderId).not.toBe(p1.body.data.gatewayOrderId);
    expect(createOrderMock).toHaveBeenCalledTimes(2);

    // Mark p2 captured (ADVANCE_PAID) -> next request for same amount (since balance > advanceAmount) creates a NEW order, never reuses p2
    await prisma.payment.update({
      where: { id: p2.body.data.payment.id },
      data: { status: 'ADVANCE_PAID', verifiedAt: new Date() },
    });

    const p3 = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
      });
    expect(p3.status).toBe(201);
    expect(p3.body.data.payment.id).not.toBe(p2.body.data.payment.id);
    expect(createOrderMock).toHaveBeenCalledTimes(3);

    // Cancelled booking remains blocked
    const cancelledBooking = await createTestBooking(13);
    await prisma.booking.update({
      where: { id: cancelledBooking.id },
      data: { bookingStatus: 'CANCELLED', cancelledAt: new Date() },
    });
    const cancelledRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: cancelledBooking.id,
        amount: cancelledBooking.advanceAmount,
        paymentMethod: 'UPI',
      });
    expect(cancelledRes.status).toBe(400);
  });

  it('prevents concurrent duplicate reservations with 409 Conflict while first order is in flight, then reuses once created', async () => {
    let releaseGateway!: (val: { id: string }) => void;
    const gatewayDeferred = new Promise<{ id: string }>((resolve) => {
      releaseGateway = resolve;
    });
    let gatewayStartedResolve!: () => void;
    const gatewayStarted = new Promise<void>((resolve) => {
      gatewayStartedResolve = resolve;
    });

    const createOrderMock = mockRazorpayOrders(async () => {
      gatewayStartedResolve();
      return gatewayDeferred;
    });

    const booking = await createTestBooking(14);

    // Start Request 1 (.then() forces supertest to dispatch immediately) and wait until it enters Razorpay call
    const req1Promise = request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
      })
      .then((res) => res);

    await gatewayStarted;

    // Concurrent Request 2 for same booking + amount arrives while Request 1 is still in flight
    const req2Res = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
      });
    expect(req2Res.status).toBe(409);

    // Complete Request 1's Razorpay order
    releaseGateway({ id: `order_p63a_conc_${Date.now()}` });
    const req1Res = await req1Promise;
    expect(req1Res.status).toBe(201);
    expect(createOrderMock).toHaveBeenCalledTimes(1);

    // Only ONE Payment row exists in PostgreSQL
    const dbPayments = await prisma.payment.findMany({
      where: { bookingId: booking.id },
    });
    expect(dbPayments).toHaveLength(1);

    // Subsequent retry now reuses the exact created order cleanly
    const req3Res = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
      });
    expect(req3Res.status).toBe(201);
    expect(req3Res.body.data.payment.id).toBe(req1Res.body.data.payment.id);
    expect(req3Res.body.data.gatewayOrderId).toBe(req1Res.body.data.gatewayOrderId);
    expect(createOrderMock).toHaveBeenCalledTimes(1);
  });

  it('R63A-L2: marks payment FAILED and recomputes Booking.paymentStatus to UNPAID when gateway rejects, then allows clean retry', async () => {
    let callCount = 0;
    const createOrderMock = mockRazorpayOrders(async (params) => {
      callCount += 1;
      if (callCount === 1) {
        throw new Error('Razorpay upstream 502');
      }
      return {
        id: `order_p63a_retry_${Date.now()}`,
        amount: params.amount,
        currency: params.currency,
      };
    });

    const booking = await createTestBooking(15);

    // 1. Gateway rejects -> 400, payment marked FAILED, booking reverts to UNPAID
    const failedRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
      });
    expect(failedRes.status).toBe(400);

    const paymentsAfterFail = await prisma.payment.findMany({
      where: { bookingId: booking.id },
    });
    expect(paymentsAfterFail).toHaveLength(1);
    expect(paymentsAfterFail[0].status).toBe('FAILED');
    expect(paymentsAfterFail[0].gatewayOrderId).toBeNull();

    const bookingAfterFail = await prisma.booking.findUnique({
      where: { id: booking.id },
    });
    expect(bookingAfterFail?.paymentStatus).toBe('FAILED');

    // 2. Subsequent retry succeeds cleanly with only 1 active ADVANCE_PENDING reservation
    const retryRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
      });
    expect(retryRes.status).toBe(201);
    expect(retryRes.body.data.gatewayOrderId).toBeTruthy();
    expect(createOrderMock).toHaveBeenCalledTimes(2);

    const activePending = await prisma.payment.findMany({
      where: { bookingId: booking.id, status: 'ADVANCE_PENDING' },
    });
    expect(activePending).toHaveLength(1);
  });

  it('R63A-L1 & R63A-M1: enforces bounded gateway timeout and recovers genuinely stale abandoned in-flight orders', async () => {
    // Part A: Bounded timeout (50ms in test) cleanly fails hung Razorpay order call without blind retry
    orderCreationTimingConfig.gatewayTimeoutMs = 50;
    const hungMock = mockRazorpayOrders(() => new Promise(() => {}));

    const timeoutBooking = await createTestBooking(16);
    const timeoutRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: timeoutBooking.id,
        amount: timeoutBooking.advanceAmount,
        paymentMethod: 'UPI',
      });
    expect(timeoutRes.status).toBe(400);
    expect(timeoutRes.body.error.message).toMatch(/timed out/i);
    expect(hungMock).toHaveBeenCalledTimes(1);

    const timedOutPayments = await prisma.payment.findMany({
      where: { bookingId: timeoutBooking.id },
    });
    expect(timedOutPayments).toHaveLength(1);
    expect(timedOutPayments[0].status).toBe('FAILED');
    expect(timedOutPayments[0].failureReason).toMatch(/timed out/i);

    const bookingAfterTimeout = await prisma.booking.findUnique({
      where: { id: timeoutBooking.id },
    });
    expect(bookingAfterTimeout?.paymentStatus).toBe('FAILED');

    // Part B: Stale abandoned in-flight Razorpay reservation (e.g. after SIGKILL/OOM crash) is recovered
    jest.restoreAllMocks();
    orderCreationTimingConfig.gatewayTimeoutMs = ORDER_GATEWAY_TIMEOUT_MS;
    const recoveryMock = mockRazorpayOrders();

    const crashedBooking = await createTestBooking(17);
    const staleCreatedAt = new Date(Date.now() - STALE_INFLIGHT_ORDER_TTL_MS - 30_000);
    const stalePayment = await prisma.payment.create({
      data: {
        bookingId: crashedBooking.id,
        amount: crashedBooking.totalAmount, // 100% locked up by crashed attempt!
        paymentMethod: 'UPI',
        gatewayOrderId: null,
        status: 'ADVANCE_PENDING',
        metadata: { mode: 'RAZORPAY_GATEWAY', gatewayConfigured: true },
        createdAt: staleCreatedAt,
      },
    });
    await prisma.booking.update({
      where: { id: crashedBooking.id },
      data: { paymentStatus: 'ADVANCE_PENDING' },
    });

    const recoveredOrderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: crashedBooking.id,
        amount: crashedBooking.advanceAmount,
        paymentMethod: 'UPI',
      });
    expect(recoveredOrderRes.status).toBe(201);
    expect(recoveredOrderRes.body.data.gatewayOrderId).toBeTruthy();
    expect(recoveryMock).toHaveBeenCalledTimes(1);

    const oldRow = await prisma.payment.findUnique({ where: { id: stalePayment.id } });
    expect(oldRow?.status).toBe('FAILED');
    expect(oldRow?.failureReason).toMatch(/Abandoned in-flight/i);

    const activeRows = await prisma.payment.findMany({
      where: { bookingId: crashedBooking.id, status: 'ADVANCE_PENDING' },
    });
    expect(activeRows).toHaveLength(1);
  });
});
