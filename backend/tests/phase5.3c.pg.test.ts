import crypto from 'crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/database';

const app = createApp();

const TEST_CUSTOMER = {
  fullName: 'Phase53c PG Customer',
  email: 'phase53c-pg-customer@cow-test.local',
  phone: '9999005321',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_ADMIN = {
  fullName: 'Phase53c PG Admin',
  email: 'phase53c-pg-admin@cow-test.local',
  phone: '9999005377',
  password: 'Password@123',
  confirmPassword: 'Password@123',
};

const TEST_EMAILS = [TEST_CUSTOMER.email, TEST_ADMIN.email];
const TEST_PHONES = [TEST_CUSTOMER.phone, TEST_ADMIN.phone];

const RUN_YEAR = 2550 + (Math.floor(Date.now() / 1000) % 3500);
const testDate = (day: number): string =>
  `${RUN_YEAR}-07-${String(day).padStart(2, '0')}`;

const trackedUserIds = new Set<string>();
const trackedBookingIds = new Set<string>();
const trackedSlotIds = new Set<string>();
const trackedWebhookEventIds = new Set<string>();
const trackedAuditEntityIds = new Set<string>();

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

async function cleanupPhase53cTestData(): Promise<void> {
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

  const allAuditEntities = Array.from(
    new Set([...paymentIdList, ...bookingIdList, ...trackedAuditEntityIds])
  );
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
  trackedAuditEntityIds.clear();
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
    fullAddress: 'Phase 5.3c Test Bungalow, Thaltej, Ahmedabad',
    ...overrides,
  };
}

describe('Phase 5.3c Real PostgreSQL — Razorpay Refund Webhook Processing', () => {
  let customerToken = '';
  let customerId = '';
  let adminId = '';

  beforeAll(async () => {
    const dbNameRows = await prisma.$queryRaw<Array<{ current_database: string }>>`
      SELECT current_database();
    `;
    const dbName = dbNameRows[0]?.current_database ?? '';
    if (!dbName.endsWith('_test')) {
      throw new Error(
        `Refusing to run Phase 5.3c PG tests against non-test database "${dbName}"`
      );
    }

    await cleanupPhase53cTestData();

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
  });

  afterAll(async () => {
    await cleanupPhase53cTestData();
    await prisma.$disconnect();
  });

  async function createCapturedPayment(day: number, suffix: string) {
    const bRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerToken}`)
      .send(buildBookingPayload({ bookingDate: testDate(day) }));
    expect(bRes.status).toBe(201);
    const booking = bRes.body.data.booking;
    trackBooking(booking);

    const gatewayPaymentId = `pay_p53c_${suffix}_${Date.now()}`;
    const payment = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        amount: booking.advanceAmount,
        paymentMethod: 'UPI',
        gatewayOrderId: `order_p53c_${suffix}_${Date.now()}`,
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

  it('processes refund.created -> refund.processed, handles concurrent duplicate delivery without double-counting, and rejects late refund.failed', async () => {
    const { booking, paymentId, gatewayPaymentId, advanceAmount } =
      await createCapturedPayment(11, 'lifecycle');

    const localRefund = await prisma.paymentRefund.create({
      data: {
        paymentId,
        bookingId: booking.id,
        amount: advanceAmount,
        mode: 'RAZORPAY_GATEWAY',
        status: 'INITIATED',
        reason: 'Full gateway refund via webhook',
        initiatedBy: adminId,
      },
    });
    const gatewayRefundId = `rfnd_p53c_lc_${Date.now()}`;

    // 1. refund.created (matches INITIATED via receipt -> PENDING)
    const createdRes = await sendWebhook(`evt_p53c_cr_${Date.now()}`, {
      event: 'refund.created',
      payload: {
        refund: {
          entity: {
            id: gatewayRefundId,
            payment_id: gatewayPaymentId,
            amount: advanceAmount * 100,
            currency: 'INR',
            status: 'pending',
            receipt: localRefund.id,
          },
        },
      },
    });
    expect(createdRes.status).toBe(200);
    expect(createdRes.body.data.processed).toBe(true);

    const afterCreated = await prisma.paymentRefund.findUnique({ where: { id: localRefund.id } });
    expect(afterCreated?.status).toBe('PENDING');
    expect(afterCreated?.gatewayRefundId).toBe(gatewayRefundId);

    // 2. Concurrent duplicate refund.processed with SAME eventId + different eventId -> no double-counting!
    const procEventId = `evt_p53c_pr_${Date.now()}`;
    const procPayload = {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: gatewayRefundId,
            payment_id: gatewayPaymentId,
            amount: advanceAmount * 100,
            currency: 'INR',
            status: 'processed',
            receipt: localRefund.id,
          },
        },
      },
    };

    const [p1, p2, p3] = await Promise.all([
      sendWebhook(procEventId, procPayload),
      sendWebhook(procEventId, procPayload),
      sendWebhook(`evt_p53c_pr_dup2_${Date.now()}`, procPayload),
    ]);

    expect(p1.status).toBe(200);
    expect(p2.status).toBe(200);
    expect(p3.status).toBe(200);

    const paymentAfter = await prisma.payment.findUnique({ where: { id: paymentId } });
    const bookingAfter = await prisma.booking.findUnique({ where: { id: booking.id } });
    expect(paymentAfter?.refundAmount).toBe(advanceAmount);
    expect(paymentAfter?.status).toBe('REFUNDED');
    expect(bookingAfter?.paymentStatus).toBe('REFUNDED');

    // Audit & notification idempotency: exactly 1 WEBHOOK_REFUND_PROCESSED and 1 customer notification
    const procAudits = await prisma.auditLog.findMany({
      where: { entityId: paymentId, action: 'WEBHOOK_REFUND_PROCESSED' },
    });
    expect(procAudits).toHaveLength(1);

    const custNotifs = await prisma.notification.findMany({
      where: {
        userId: customerId,
        relatedBookingId: booking.id,
        type: 'PAYMENT_REFUNDED',
      },
    });
    expect(custNotifs).toHaveLength(1);

    // 3. Late refund.failed must NOT reverse PROCESSED state; records conflict audit
    const lateFailRes = await sendWebhook(`evt_p53c_latefail_${Date.now()}`, {
      event: 'refund.failed',
      payload: {
        refund: {
          entity: {
            id: gatewayRefundId,
            payment_id: gatewayPaymentId,
            amount: advanceAmount * 100,
            currency: 'INR',
            status: 'failed',
            error_description: 'Stale failure event',
          },
        },
      },
    });
    expect(lateFailRes.status).toBe(200);

    const refundStillProcessed = await prisma.paymentRefund.findUnique({
      where: { id: localRefund.id },
    });
    expect(refundStillProcessed?.status).toBe('PROCESSED');

    const conflictAudits = await prisma.auditLog.findMany({
      where: { entityId: paymentId, action: 'WEBHOOK_REFUND_CONFLICTING_TERMINAL_STATE' },
    });
    expect(conflictAudits).toHaveLength(1);
  });

  it('handles refund.failed (releases capacity) followed by conflicting refund.processed without overwriting ledger', async () => {
    const { booking, paymentId, gatewayPaymentId } = await createCapturedPayment(
      12,
      'failconf'
    );

    const gwRefundId = `rfnd_p53c_fc_${Date.now()}`;
    const localRefund = await prisma.paymentRefund.create({
      data: {
        paymentId,
        bookingId: booking.id,
        amount: 150,
        mode: 'RAZORPAY_GATEWAY',
        status: 'PENDING',
        gatewayRefundId: gwRefundId,
        reason: 'Partial refund that fails',
        initiatedBy: adminId,
      },
    });

    // 1. refund.failed transitions PENDING -> FAILED
    const failRes = await sendWebhook(`evt_p53c_fl_${Date.now()}`, {
      event: 'refund.failed',
      payload: {
        refund: {
          entity: {
            id: gwRefundId,
            payment_id: gatewayPaymentId,
            amount: 15000,
            currency: 'INR',
            status: 'failed',
            error_description: 'Issuer bank rejected refund',
          },
        },
      },
    });
    expect(failRes.status).toBe(200);

    const afterFail = await prisma.paymentRefund.findUnique({ where: { id: localRefund.id } });
    expect(afterFail?.status).toBe('FAILED');
    expect(afterFail?.failureReason).toContain('Issuer bank rejected');

    // 2. Conflicting refund.processed must NOT overwrite FAILED or increment Payment.refundAmount
    const confRes = await sendWebhook(`evt_p53c_confpr_${Date.now()}`, {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: gwRefundId,
            payment_id: gatewayPaymentId,
            amount: 15000,
            currency: 'INR',
            status: 'processed',
          },
        },
      },
    });
    expect(confRes.status).toBe(200);

    const stillFailed = await prisma.paymentRefund.findUnique({ where: { id: localRefund.id } });
    const paymentStillZero = await prisma.payment.findUnique({ where: { id: paymentId } });
    expect(stillFailed?.status).toBe('FAILED');
    expect(paymentStillZero?.refundAmount).toBe(0);

    const conflictAudits = await prisma.auditLog.findMany({
      where: { entityId: paymentId, action: 'WEBHOOK_REFUND_CONFLICTING_TERMINAL_STATE' },
    });
    expect(conflictAudits).toHaveLength(1);
  });

  it('recovers timed-out INITIATED refund via notes.paymentRefundId and preserves legacy Payment.refundAmount', async () => {
    const { booking, paymentId, gatewayPaymentId } = await createCapturedPayment(
      13,
      'noteslegacy'
    );

    // Pre-existing legacy manual refund of ₹100 with zero ledger rows
    await prisma.payment.update({
      where: { id: paymentId },
      data: { refundAmount: 100 },
    });

    const timedOutRefund = await prisma.paymentRefund.create({
      data: {
        paymentId,
        bookingId: booking.id,
        amount: 200,
        mode: 'RAZORPAY_GATEWAY',
        status: 'INITIATED',
        reason: 'Timed-out gateway refund recovered via notes',
        initiatedBy: adminId,
      },
    });

    const gwRefundId = `rfnd_p53c_notes_${Date.now()}`;
    const res = await sendWebhook(`evt_p53c_notes_${Date.now()}`, {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: gwRefundId,
            payment_id: gatewayPaymentId,
            amount: 20000,
            currency: 'INR',
            status: 'processed',
            notes: { paymentRefundId: timedOutRefund.id },
          },
        },
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.data.processed).toBe(true);

    const recovered = await prisma.paymentRefund.findUnique({ where: { id: timedOutRefund.id } });
    const paymentAfter = await prisma.payment.findUnique({ where: { id: paymentId } });
    expect(recovered?.status).toBe('PROCESSED');
    expect(recovered?.gatewayRefundId).toBe(gwRefundId);
    expect(paymentAfter?.refundAmount).toBe(300); // 100 legacy + 200 processed, zero double-counting
  });

  it('safely audits unknown payment, unknown refund, amount mismatch, and currency mismatch without mutating financial state', async () => {
    const { booking, paymentId, gatewayPaymentId } = await createCapturedPayment(
      14,
      'edge'
    );

    const knownRefund = await prisma.paymentRefund.create({
      data: {
        paymentId,
        bookingId: booking.id,
        amount: 100,
        mode: 'RAZORPAY_GATEWAY',
        status: 'PENDING',
        gatewayRefundId: `rfnd_p53c_edge_${Date.now()}`,
        reason: 'Edge validation test refund',
        initiatedBy: adminId,
      },
    });

    // 1. Unknown gateway payment ID
    const unknownPayId = `pay_unknown_${Date.now()}`;
    trackedAuditEntityIds.add(unknownPayId);
    const unkPayRes = await sendWebhook(`evt_p53c_unkpay_${Date.now()}`, {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: `rfnd_unkpay_${Date.now()}`,
            payment_id: unknownPayId,
            amount: 10000,
            currency: 'INR',
            status: 'processed',
          },
        },
      },
    });
    expect(unkPayRes.status).toBe(200);
    expect(unkPayRes.body.data.processed).toBe(false);

    // 2. Unknown gateway refund ID (known payment, no matching local PaymentRefund) -> NOT auto-imported
    const unkRfndRes = await sendWebhook(`evt_p53c_unkrfnd_${Date.now()}`, {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: `rfnd_external_only_${Date.now()}`,
            payment_id: gatewayPaymentId,
            amount: 5000,
            currency: 'INR',
            status: 'processed',
          },
        },
      },
    });
    expect(unkRfndRes.status).toBe(200);
    expect(unkRfndRes.body.data.processed).toBe(false);

    // 3. Amount mismatch (local is 10000 paise, webhook sends 25000 paise)
    const amtMismatchRes = await sendWebhook(`evt_p53c_amt_${Date.now()}`, {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: knownRefund.gatewayRefundId!,
            payment_id: gatewayPaymentId,
            amount: 25000,
            currency: 'INR',
            status: 'processed',
          },
        },
      },
    });
    expect(amtMismatchRes.status).toBe(200);
    expect(amtMismatchRes.body.data.processed).toBe(false);

    // 4. Currency mismatch (USD instead of INR)
    trackedAuditEntityIds.add(gatewayPaymentId);
    const currMismatchRes = await sendWebhook(`evt_p53c_curr_${Date.now()}`, {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: knownRefund.gatewayRefundId!,
            payment_id: gatewayPaymentId,
            amount: 10000,
            currency: 'USD',
            status: 'processed',
          },
        },
      },
    });
    expect(currMismatchRes.status).toBe(200);
    expect(currMismatchRes.body.data.processed).toBe(false);

    // Verify zero financial mutation & zero auto-imported refunds
    const paymentAfter = await prisma.payment.findUnique({ where: { id: paymentId } });
    const refundsAfter = await prisma.paymentRefund.findMany({ where: { paymentId } });
    expect(paymentAfter?.refundAmount).toBe(0);
    expect(refundsAfter).toHaveLength(1);
    expect(refundsAfter[0].status).toBe('PENDING');

    const audits = await prisma.auditLog.findMany({
      where: {
        entityId: { in: [paymentId, unknownPayId, gatewayPaymentId] },
      },
    });
    const actions = audits.map((a) => a.action);
    expect(actions).toContain('WEBHOOK_REFUND_UNKNOWN_PAYMENT');
    expect(actions).toContain('WEBHOOK_REFUND_UNKNOWN');
    expect(actions).toContain('WEBHOOK_REFUND_AMOUNT_MISMATCH');
    expect(actions).toContain('WEBHOOK_REFUND_CURRENCY_MISMATCH');
  });
});
