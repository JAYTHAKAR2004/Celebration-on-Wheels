import crypto from 'crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/database';

const app = createApp();

const TEST_CUSTOMER = {
  fullName: 'Phase5 PG Customer',
  email: 'phase5-pg-customer@cow-test.local',
  phone: '9999000501',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_ADMIN = {
  fullName: 'Phase5 PG Admin',
  email: 'phase5-pg-admin@cow-test.local',
  phone: '9999000599',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_EMAILS = [TEST_CUSTOMER.email, TEST_ADMIN.email];
const TEST_PHONES = [TEST_CUSTOMER.phone, TEST_ADMIN.phone];

const RUN_YEAR = 2400 + (Math.floor(Date.now() / 1000) % 5000);
const testDate = (day: number): string =>
  `${RUN_YEAR}-10-${String(day).padStart(2, '0')}`;

const trackedUserIds = new Set<string>();
const trackedBookingIds = new Set<string>();
const trackedSlotIds = new Set<string>();
const trackedWebhookEventIds = new Set<string>();

function signWebhookBody(payload: Record<string, unknown>): {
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

async function cleanupPhase5TestData(): Promise<void> {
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

  if (paymentIdList.length > 0) {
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
    fullAddress: 'Phase 5 PG Test Villa, Satellite, Ahmedabad',
    ...overrides,
  };
}

describe('Phase 5.2 Real PostgreSQL — Payment & Webhook Hardening', () => {
  let customerToken = '';
  let customerId = '';

  beforeAll(async () => {
    const dbNameRows = await prisma.$queryRaw<Array<{ current_database: string }>>`
      SELECT current_database();
    `;
    const dbName = dbNameRows[0]?.current_database ?? '';
    if (!dbName.endsWith('_test')) {
      throw new Error(
        `Refusing to run Phase 5.2 PG tests against non-test database "${dbName}"`
      );
    }

    await cleanupPhase5TestData();

    const signup = await request(app).post('/api/v1/auth/signup').send(TEST_CUSTOMER);
    expect(signup.status).toBe(201);
    customerToken = signup.body.data.accessToken;
    customerId = signup.body.data.user.id;
    trackedUserIds.add(customerId);

    const signupAdmin = await request(app).post('/api/v1/auth/signup').send(TEST_ADMIN);
    expect(signupAdmin.status).toBe(201);
    const adminId = signupAdmin.body.data.user.id;
    trackedUserIds.add(adminId);
    await prisma.user.update({ where: { id: adminId }, data: { role: 'ADMIN' } });
  });

  afterAll(async () => {
    await cleanupPhase5TestData();
    await prisma.$disconnect();
  });

  it('handles duplicate and concurrent payment.captured webhooks safely without 25P02 or duplicate notifications/audits', async () => {
    const bRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(11) }));
    expect(bRes.status).toBe(201);
    const booking = bRes.body.data.booking;
    trackBooking(booking);

    const orderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ bookingId: booking.id, amount: booking.advanceAmount, paymentMethod: 'UPI' });
    expect(orderRes.status).toBe(201);
    const paymentId = orderRes.body.data.payment.id;

    const gatewayOrderId = `order_p5_conc_${Date.now()}`;
    await prisma.payment.update({
      where: { id: paymentId },
      data: { gatewayOrderId },
    });

    const eventId = `evt_p5_conc_${Date.now()}`;
    trackedWebhookEventIds.add(eventId);
    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_p5_conc_${Date.now()}`,
            order_id: gatewayOrderId,
            amount: booking.advanceAmount * 100,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    };
    const { raw, signature } = signWebhookBody(payload);

    // Concurrent duplicate webhook deliveries
    const [w1, w2] = await Promise.all([
      request(app)
        .post('/api/v1/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', signature)
        .set('x-razorpay-event-id', eventId)
        .send(raw),
      request(app)
        .post('/api/v1/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', signature)
        .set('x-razorpay-event-id', eventId)
        .send(raw),
    ]);

    expect(w1.status).toBe(200);
    expect(w2.status).toBe(200);
    const dupFlags = [w1.body.data.duplicate, w2.body.data.duplicate].sort();
    expect(dupFlags).toEqual([false, true]);

    // Sequential duplicate webhook delivery
    const w3 = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signature)
      .set('x-razorpay-event-id', eventId)
      .send(raw);
    expect(w3.status).toBe(200);
    expect(w3.body.data.duplicate).toBe(true);

    // Verify payment & booking state + exactly 1 audit log + 1 customer PAYMENT_VERIFIED notification
    const updatedPayment = await prisma.payment.findUnique({ where: { id: paymentId } });
    const updatedBooking = await prisma.booking.findUnique({ where: { id: booking.id } });
    expect(updatedPayment?.status).toBe('ADVANCE_PAID');
    expect(updatedBooking?.paymentStatus).toBe('ADVANCE_PAID');

    const audits = await prisma.auditLog.findMany({
      where: { entityId: paymentId, action: 'WEBHOOK_PAYMENT_CAPTURED' },
    });
    expect(audits.length).toBe(1);

    const custNotifs = await prisma.notification.findMany({
      where: {
        userId: customerId,
        relatedBookingId: booking.id,
        type: 'PAYMENT_VERIFIED',
      },
    });
    expect(custNotifs.length).toBe(1);
  });

  it('prevents out-of-order payment.failed webhook, invalid signature, and manual UTR from downgrading a verified payment', async () => {
    const bRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(12) }));
    expect(bRes.status).toBe(201);
    const booking = bRes.body.data.booking;
    trackBooking(booking);

    const orderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ bookingId: booking.id, amount: booking.advanceAmount, paymentMethod: 'UPI' });
    expect(orderRes.status).toBe(201);
    const paymentId = orderRes.body.data.payment.id;

    const gatewayOrderId = `order_p5_guard_${Date.now()}`;
    await prisma.payment.update({ where: { id: paymentId }, data: { gatewayOrderId } });

    // 1. Capture payment via webhook
    const capEvtId = `evt_p5_cap_${Date.now()}`;
    trackedWebhookEventIds.add(capEvtId);
    const capPayload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_p5_cap_${Date.now()}`,
            order_id: gatewayOrderId,
            amount: booking.advanceAmount * 100,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    };
    const capSigned = signWebhookBody(capPayload);
    const capRes = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', capSigned.signature)
      .set('x-razorpay-event-id', capEvtId)
      .send(capSigned.raw);
    expect(capRes.status).toBe(200);

    // 2. Out-of-order payment.failed webhook must NOT downgrade ADVANCE_PAID
    const failEvtId = `evt_p5_fail_late_${Date.now()}`;
    trackedWebhookEventIds.add(failEvtId);
    const failPayload = {
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: `pay_p5_fail_${Date.now()}`,
            order_id: gatewayOrderId,
            amount: booking.advanceAmount * 100,
            currency: 'INR',
            status: 'failed',
          },
        },
      },
    };
    const failSigned = signWebhookBody(failPayload);
    const failRes = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', failSigned.signature)
      .set('x-razorpay-event-id', failEvtId)
      .send(failSigned.raw);
    expect(failRes.status).toBe(200);

    // 3. Invalid Razorpay signature in verifyCustomerPayment must NOT downgrade ADVANCE_PAID
    const badVerify = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: booking.id,
        paymentId,
        razorpayOrderId: gatewayOrderId,
        razorpayPaymentId: 'pay_fake_999',
        razorpaySignature: '0'.repeat(64),
      });
    expect(badVerify.status).toBe(400);

    // 4. Manual UTR submission after verified payment must be rejected and NOT downgrade
    const utrRes = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        bookingId: booking.id,
        paymentId,
        upiTransactionId: 'UTRLATEDOWNGRADE1',
      });
    expect(utrRes.status).toBe(400);

    const finalPayment = await prisma.payment.findUnique({ where: { id: paymentId } });
    const finalBooking = await prisma.booking.findUnique({ where: { id: booking.id } });
    expect(finalPayment?.status).toBe('ADVANCE_PAID');
    expect(finalBooking?.paymentStatus).toBe('ADVANCE_PAID');
  });

  it('recomputes Booking.paymentStatus to PAID across multiple captured payments and blocks concurrent overpayment orders', async () => {
    const bRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(13) }));
    expect(bRes.status).toBe(201);
    const booking = bRes.body.data.booking;
    trackBooking(booking);

    // 1. Create advance order and capture via webhook -> Booking.paymentStatus = ADVANCE_PAID
    const advOrder = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ bookingId: booking.id, amount: booking.advanceAmount, paymentMethod: 'UPI' });
    expect(advOrder.status).toBe(201);
    const advPaymentId = advOrder.body.data.payment.id;
    const advGatewayOrderId = `order_p5_adv_${Date.now()}`;
    await prisma.payment.update({
      where: { id: advPaymentId },
      data: { gatewayOrderId: advGatewayOrderId },
    });

    const advEvtId = `evt_p5_adv_${Date.now()}`;
    trackedWebhookEventIds.add(advEvtId);
    const advSigned = signWebhookBody({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_p5_adv_${Date.now()}`,
            order_id: advGatewayOrderId,
            amount: booking.advanceAmount * 100,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    });
    expect(
      (
        await request(app)
          .post('/api/v1/payments/webhook')
          .set('Content-Type', 'application/json')
          .set('x-razorpay-signature', advSigned.signature)
          .set('x-razorpay-event-id', advEvtId)
          .send(advSigned.raw)
      ).status
    ).toBe(200);

    // 2. Concurrent balance orders for remaining balance -> ONLY ONE succeeds (201), second rejected (400)
    const [bal1, bal2] = await Promise.all([
      request(app)
        .post('/api/v1/payments/orders')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ bookingId: booking.id, amount: booking.balanceAmount, paymentMethod: 'UPI' }),
      request(app)
        .post('/api/v1/payments/orders')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ bookingId: booking.id, amount: booking.balanceAmount, paymentMethod: 'UPI' }),
    ]);

    const orderStatuses = [bal1.status, bal2.status].sort((a, b) => a - b);
    expect(orderStatuses).toEqual([201, 400]);

    const winningOrder = bal1.status === 201 ? bal1 : bal2;
    const balPaymentId = winningOrder.body.data.payment.id;
    const balGatewayOrderId = `order_p5_bal_${Date.now()}`;
    await prisma.payment.update({
      where: { id: balPaymentId },
      data: { gatewayOrderId: balGatewayOrderId },
    });

    // 3. Capture balance payment via webhook -> Booking.paymentStatus becomes PAID!
    const balEvtId = `evt_p5_bal_${Date.now()}`;
    trackedWebhookEventIds.add(balEvtId);
    const balSigned = signWebhookBody({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_p5_bal_${Date.now()}`,
            order_id: balGatewayOrderId,
            amount: booking.balanceAmount * 100,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    });
    expect(
      (
        await request(app)
          .post('/api/v1/payments/webhook')
          .set('Content-Type', 'application/json')
          .set('x-razorpay-signature', balSigned.signature)
          .set('x-razorpay-event-id', balEvtId)
          .send(balSigned.raw)
      ).status
    ).toBe(200);

    const paidBooking = await prisma.booking.findUnique({ where: { id: booking.id } });
    expect(paidBooking?.paymentStatus).toBe('PAID');
  });

  it('accepts refund.processed webhook schema without payment.entity and acknowledges safely in Phase 5.2', async () => {
    const evtId = `evt_p5_rfnd_ack_${Date.now()}`;
    trackedWebhookEventIds.add(evtId);
    const signed = signWebhookBody({
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: `rfnd_p5_ack_${Date.now()}`,
            payment_id: 'pay_p5_any',
            amount: 45000,
            currency: 'INR',
            status: 'processed',
          },
        },
      },
    });

    const res = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signed.signature)
      .set('x-razorpay-event-id', evtId)
      .send(signed.raw);

    expect(res.status).toBe(200);
    expect(res.body.data.duplicate).toBe(false);
    expect(res.body.data.processed).toBe(false);
  });
});
