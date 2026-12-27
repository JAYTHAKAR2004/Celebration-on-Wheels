import crypto from 'crypto';
import http, { type Server } from 'http';
import type { AddressInfo } from 'net';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/database';
import {
  createWebhookRelayServer,
  RELAY_HEALTH_PATH,
  WEBHOOK_PATH,
} from '../src/scripts/webhook-relay';

const TEST_WEBHOOK_SECRET =
  process.env.RAZORPAY_WEBHOOK_SECRET || 'test_webhook_secret_for_jest';

function signRawBody(rawBody: string, secret = TEST_WEBHOOK_SECRET): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

function listenServer(server: Server): Promise<{ port: number; origin: string }> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({ port: addr.port, origin: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

describe('Webhook Delivery & Restricted Local Relay Integration', () => {
  const app = createApp();
  let backendServer: Server;
  let backendOrigin: string;
  let relayServer: Server;
  const createdEventIds: string[] = [];

  beforeAll(async () => {
    const dbUrl = process.env.DATABASE_URL || '';
    if (!dbUrl.includes('celebration_on_wheels_test')) {
      throw new Error(
        'Safety abort: webhook-delivery tests must run exclusively against celebration_on_wheels_test'
      );
    }

    backendServer = http.createServer(app);
    const backendInfo = await listenServer(backendServer);
    backendOrigin = backendInfo.origin;

    relayServer = createWebhookRelayServer({
      backendOrigin,
      forwardTimeoutMs: 2_000,
      healthTimeoutMs: 1_500,
      silent: true,
    });
    await listenServer(relayServer);
  });

  afterAll(async () => {
    if (createdEventIds.length > 0) {
      await prisma.paymentWebhookEvent.deleteMany({
        where: { eventId: { in: createdEventIds } },
      });
    }
    await closeServer(relayServer);
    await closeServer(backendServer);
    await prisma.$disconnect();
  });

  it('forwards valid Razorpay payment.captured webhook with null optional fields through relay and verifies raw-body HMAC', async () => {
    const eventId = `evt_relay_cap_${Date.now()}`;
    createdEventIds.push(eventId);
    const rawBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_relay_nulls_1',
            order_id: 'order_relay_unknown_1',
            amount: 90000,
            currency: 'INR',
            status: 'captured',
            method: null,
            email: null,
            contact: null,
            utr: null,
          },
        },
      },
    });
    const signature = signRawBody(rawBody);

    const res = await request(relayServer)
      .post(WEBHOOK_PATH)
      .set('content-type', 'application/json')
      .set('x-razorpay-signature', signature)
      .set('x-razorpay-event-id', eventId)
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      duplicate: false,
      processed: true,
      eventId,
    });
  });

  it('deduplicates duplicate webhook deliveries identically through the relay', async () => {
    const eventId = `evt_relay_dup_${Date.now()}`;
    createdEventIds.push(eventId);
    const rawBody = JSON.stringify({
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: 'pay_relay_fail_1',
            order_id: 'order_relay_fail_unknown_1',
            amount: 90000,
            currency: 'INR',
            status: 'failed',
          },
        },
      },
    });
    const signature = signRawBody(rawBody);

    const first = await request(relayServer)
      .post(WEBHOOK_PATH)
      .set('content-type', 'application/json')
      .set('x-razorpay-signature', signature)
      .set('x-razorpay-event-id', eventId)
      .send(rawBody);

    expect(first.status).toBe(200);
    expect(first.body.data.duplicate).toBe(false);

    const second = await request(relayServer)
      .post(WEBHOOK_PATH)
      .set('content-type', 'application/json')
      .set('x-razorpay-signature', signature)
      .set('x-razorpay-event-id', eventId)
      .send(rawBody);

    expect(second.status).toBe(200);
    expect(second.body.data).toMatchObject({
      duplicate: true,
      processed: false,
      eventId,
    });
  });

  it('handles missing x-razorpay-event-id using deterministic fallback event ID deduplication', async () => {
    const paymentId = `pay_no_evtid_${Date.now()}`;
    const fallbackEventId = `payment.captured:${paymentId}:captured`;
    createdEventIds.push(fallbackEventId);

    const rawBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: 'order_no_evtid_unknown',
            amount: 50000,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    });
    const signature = signRawBody(rawBody);

    const first = await request(relayServer)
      .post(WEBHOOK_PATH)
      .set('content-type', 'application/json')
      .set('x-razorpay-signature', signature)
      .send(rawBody);

    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({
      duplicate: false,
      eventId: fallbackEventId,
    });

    const second = await request(relayServer)
      .post(WEBHOOK_PATH)
      .set('content-type', 'application/json')
      .set('x-razorpay-signature', signature)
      .send(rawBody);

    expect(second.status).toBe(200);
    expect(second.body.data.duplicate).toBe(true);
  });

  it('rejects invalid signature, missing signature, empty raw body, and malformed payloads with 400', async () => {
    const validPayload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_invalid_sig_1',
            order_id: 'order_invalid_sig_1',
            amount: 50000,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    });

    const badSigRes = await request(relayServer)
      .post(WEBHOOK_PATH)
      .set('content-type', 'application/json')
      .set('x-razorpay-signature', signRawBody(validPayload, 'wrong_secret'))
      .set('x-razorpay-event-id', `evt_badsig_${Date.now()}`)
      .send(validPayload);
    expect(badSigRes.status).toBe(400);

    const missingSigRes = await request(relayServer)
      .post(WEBHOOK_PATH)
      .set('content-type', 'application/json')
      .set('x-razorpay-event-id', `evt_nosig_${Date.now()}`)
      .send(validPayload);
    expect(missingSigRes.status).toBe(400);

    const emptyBodyRes = await request(relayServer)
      .post(WEBHOOK_PATH)
      .set('content-type', 'application/json')
      .set('x-razorpay-signature', signRawBody(''))
      .send('');
    expect(emptyBodyRes.status).toBe(400);

    const malformedBody = JSON.stringify({ event: 'payment.captured', payload: {} });
    const malformedRes = await request(relayServer)
      .post(WEBHOOK_PATH)
      .set('content-type', 'application/json')
      .set('x-razorpay-signature', signRawBody(malformedBody))
      .send(malformedBody);
    expect(malformedRes.status).toBe(400);
  });

  it('accepts all three refund webhook event types through the relay', async () => {
    for (const event of ['refund.created', 'refund.processed', 'refund.failed'] as const) {
      const eventId = `evt_relay_${event}_${Date.now()}`;
      createdEventIds.push(eventId);
      const rawBody = JSON.stringify({
        event,
        payload: {
          refund: {
            entity: {
              id: `rfnd_relay_${event}`,
              payment_id: 'pay_relay_unknown_refund',
              amount: 45000,
              currency: 'INR',
              status:
                event === 'refund.failed'
                  ? 'failed'
                  : event === 'refund.processed'
                    ? 'processed'
                    : 'pending',
            },
          },
        },
      });
      const res = await request(relayServer)
        .post(WEBHOOK_PATH)
        .set('content-type', 'application/json')
        .set('x-razorpay-signature', signRawBody(rawBody))
        .set('x-razorpay-event-id', eventId)
        .send(rawBody);

      expect(res.status).toBe(200);
      expect(res.body.data.duplicate).toBe(false);
    }
  });

  it('enforces relay route isolation: 200 on /health, 405 on GET webhook, 404 on non-webhook routes', async () => {
    const healthRes = await request(relayServer).get(RELAY_HEALTH_PATH);
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.data).toMatchObject({
      relay: 'ok',
      upstream: 'connected',
    });

    const getWebhookRes = await request(relayServer).get(WEBHOOK_PATH);
    expect(getWebhookRes.status).toBe(405);
    expect(getWebhookRes.headers.allow).toBe('POST');

    const rootRes = await request(relayServer).get('/');
    expect(rootRes.status).toBe(404);

    const adminRes = await request(relayServer).get('/api/v1/admin/dashboard');
    expect(adminRes.status).toBe(404);

    const docsRes = await request(relayServer).get('/api/docs');
    expect(docsRes.status).toBe(404);
  });

  it('returns 503 on /health and 502 on webhook POST when backend is unavailable, and 504 on backend timeout', async () => {
    const closedServer = http.createServer();
    const { origin: deadOrigin } = await listenServer(closedServer);
    await closeServer(closedServer);

    const deadRelay = createWebhookRelayServer({
      backendOrigin: deadOrigin,
      forwardTimeoutMs: 1_000,
      healthTimeoutMs: 1_000,
      silent: true,
    });
    await listenServer(deadRelay);

    try {
      const healthDown = await request(deadRelay).get(RELAY_HEALTH_PATH);
      expect(healthDown.status).toBe(503);
      expect(healthDown.body.data.upstream).toBe('unavailable');

      const webhookDown = await request(deadRelay)
        .post(WEBHOOK_PATH)
        .set('content-type', 'application/json')
        .send(JSON.stringify({ event: 'payment.captured' }));
      expect(webhookDown.status).toBe(502);
      expect(webhookDown.body.error.code).toBe('BAD_GATEWAY');
    } finally {
      await closeServer(deadRelay);
    }

    const slowSockets = new Set<import('net').Socket>();
    const hangingServer = http.createServer((_req, _res) => {
      // Intentionally never responds
    });
    hangingServer.on('connection', (socket) => {
      slowSockets.add(socket);
      socket.on('close', () => slowSockets.delete(socket));
    });
    const { origin: slowOrigin } = await listenServer(hangingServer);

    const timeoutRelay = createWebhookRelayServer({
      backendOrigin: slowOrigin,
      forwardTimeoutMs: 150,
      healthTimeoutMs: 150,
      silent: true,
    });
    await listenServer(timeoutRelay);

    try {
      const timeoutRes = await request(timeoutRelay)
        .post(WEBHOOK_PATH)
        .set('content-type', 'application/json')
        .send(JSON.stringify({ event: 'payment.captured' }));
      expect(timeoutRes.status).toBe(504);
      expect(timeoutRes.body.error.code).toBe('GATEWAY_TIMEOUT');
    } finally {
      for (const s of slowSockets) s.destroy();
      await closeServer(timeoutRelay);
      await closeServer(hangingServer);
    }
  });

  it('persists PaymentWebhookEvent and updates Payment/Booking end-to-end through Relay -> Express -> PostgreSQL (including post-verification ADVANCE_PAID replay)', async () => {
    const uniqueSuffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const syntheticEmail = `webhook-diag-${uniqueSuffix}@cow-test.local`;
    const syntheticPhone = `98${String(Date.now()).slice(-8)}`;
    const signupRes = await request(app)
      .post('/api/v1/auth/signup')
      .send({
        fullName: 'Synthetic Webhook Diagnostic',
        email: syntheticEmail,
        phone: syntheticPhone,
        password: 'Password@123',
        confirmPassword: 'Password@123',
      });
    expect(signupRes.status).toBe(201);
    const userId: string = signupRes.body.data.user.id;
    const token: string = signupRes.body.data.accessToken;

    let bookingId: string | null = null;
    let slotId: string | null = null;
    let paymentId: string | null = null;

    try {
      const bookingDate = `${2800 + (Math.floor(Date.now() / 1000) % 2000)}-09-15`;
      const bookingRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${token}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate,
          preferredTime: '15:00',
          fullAddress: 'Synthetic Relay Diagnostic Address, Ahmedabad',
          distanceKm: 4,
        });
      expect(bookingRes.status).toBe(201);
      bookingId = bookingRes.body.data.booking.id;
      slotId = bookingRes.body.data.booking.availabilitySlotId ?? null;
      const advanceAmount: number = bookingRes.body.data.booking.advanceAmount;

      const syntheticOrderId = `order_synth_diag_${uniqueSuffix}`;
      const createdPayment = await prisma.payment.create({
        data: {
          bookingId: bookingId!,
          amount: advanceAmount,
          paymentMethod: 'UPI',
          gatewayOrderId: syntheticOrderId,
          status: 'ADVANCE_PENDING',
        },
      });
      paymentId = createdPayment.id;

      // 1. Send signed synthetic payment.captured through Relay -> Express -> PostgreSQL
      const eventId1 = `evt_synth_cap_1_${uniqueSuffix}`;
      createdEventIds.push(eventId1);
      const rawPayload1 = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: `pay_synth_diag_${uniqueSuffix}`,
              order_id: syntheticOrderId,
              amount: advanceAmount * 100,
              currency: 'INR',
              status: 'captured',
              method: 'upi',
              email: null,
              contact: null,
              utr: null,
            },
          },
        },
      });

      const res1 = await request(relayServer)
        .post(WEBHOOK_PATH)
        .set('content-type', 'application/json')
        .set('x-razorpay-signature', signRawBody(rawPayload1))
        .set('x-razorpay-event-id', eventId1)
        .send(rawPayload1);

      expect(res1.status).toBe(200);
      expect(res1.body.data).toMatchObject({
        duplicate: false,
        processed: true,
        eventId: eventId1,
      });

      const [dbEvent1, dbPayment1, dbBooking1] = await Promise.all([
        prisma.paymentWebhookEvent.findUnique({ where: { eventId: eventId1 } }),
        prisma.payment.findUnique({ where: { id: paymentId } }),
        prisma.booking.findUnique({ where: { id: bookingId! } }),
      ]);
      expect(dbEvent1).not.toBeNull();
      expect(dbEvent1?.eventType).toBe('payment.captured');
      expect(dbPayment1?.status).toBe('ADVANCE_PAID');
      expect(dbPayment1?.verifiedAt).not.toBeNull();
      expect(dbBooking1?.paymentStatus).toBe('ADVANCE_PAID');

      // 2. Second distinct eventId arriving when Payment is ALREADY ADVANCE_PAID
      //    (matches COW-662X2B post-/payments/verify timing) MUST still persist PaymentWebhookEvent
      const eventId2 = `evt_synth_cap_2_${uniqueSuffix}`;
      createdEventIds.push(eventId2);
      const res2 = await request(relayServer)
        .post(WEBHOOK_PATH)
        .set('content-type', 'application/json')
        .set('x-razorpay-signature', signRawBody(rawPayload1))
        .set('x-razorpay-event-id', eventId2)
        .send(rawPayload1);

      expect(res2.status).toBe(200);
      expect(res2.body.data).toMatchObject({
        duplicate: false,
        processed: true,
        eventId: eventId2,
      });
      const dbEvent2 = await prisma.paymentWebhookEvent.findUnique({
        where: { eventId: eventId2 },
      });
      expect(dbEvent2).not.toBeNull();
    } finally {
      if (paymentId) {
        await prisma.auditLog.deleteMany({
          where: { entityType: 'Payment', entityId: paymentId },
        });
      }
      if (bookingId) {
        await prisma.notification.deleteMany({
          where: { relatedBookingId: bookingId },
        });
        await prisma.bookingStatusHistory.deleteMany({ where: { bookingId } });
        await prisma.bookingIdempotency.deleteMany({ where: { bookingId } });
        await prisma.paymentRefund.deleteMany({ where: { bookingId } });
        await prisma.payment.deleteMany({ where: { bookingId } });
        await prisma.bookingItem.deleteMany({ where: { bookingId } });
        await prisma.booking.deleteMany({ where: { id: bookingId } });
      }
      if (slotId) {
        await prisma.availabilitySlot.deleteMany({
          where: { id: slotId, bookings: { none: {} } },
        });
      }
      await prisma.notification.deleteMany({ where: { userId } });
      await prisma.refreshToken.deleteMany({ where: { userId } });
      await prisma.bookingIdempotency.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    }
  });
});
