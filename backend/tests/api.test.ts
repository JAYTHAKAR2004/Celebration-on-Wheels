import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import * as pricingService from '../src/services/pricing.service';

// Stateful in-memory Prisma store for deterministic API integration tests
const db = {
  users: [] as any[],
  refreshTokens: [] as any[],
  packages: [
    {
      id: 'cpkg12345678901234567890',
      occasion: 'BIRTHDAY',
      tier: 'TIER1',
      name: 'Basic',
      subtitle: 'Essential',
      inclusions: ['Ribbon', 'Balloons'],
      isRecommended: false,
      isActive: true,
      sortOrder: 1,
      prices: [{ id: 'cpr1', packageId: 'cpkg12345678901234567890', carType: 'SEDAN', price: 1499 }],
    },
  ] as any[],
  extras: [
    {
      id: 'cext12345678901234567890',
      serviceId: 'EXTRA_BALLOON_BUNCH',
      name: 'Extra Balloon Bunch',
      description: '12 extra balloons',
      price: 299,
      isActive: true,
    },
  ] as any[],
  slots: [] as any[],
  bookings: [] as any[],
  bookingStatusHistories: [] as any[],
  bookingIdempotencies: [] as any[],
  payments: [] as any[],
  paymentRefunds: [] as any[],
  notifications: [] as any[],
  auditLogs: [] as any[],
  webhookEvents: [] as any[],
};

let seq = 1;
const nextCuid = (prefix = 'cmock') => `${prefix}${String(seq++).padStart(20, '0')}`;

const mockPrisma: any = {
  $queryRaw: jest.fn(async (strings: TemplateStringsArray, ...values: any[]) => {
    const sql = strings.join(' ');
    if (sql.includes('INSERT INTO "BookingIdempotency"')) {
      const [id, userId, key, requestHash, expiresAt] = values;
      const exists = db.bookingIdempotencies.some(
        (r) => r.userId === userId && r.key === key
      );
      if (!exists) {
        db.bookingIdempotencies.push({
          id,
          userId,
          key,
          requestHash,
          bookingId: null,
          expiresAt,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        return [{ id }];
      }
      return [];
    }
    if (sql.includes('INSERT INTO "PaymentWebhookEvent"')) {
      const [id, eventId, eventType, payloadJson] = values;
      const exists = db.webhookEvents.some((e) => e.eventId === eventId);
      if (!exists) {
        db.webhookEvents.push({
          id,
          eventId,
          eventType,
          payload: typeof payloadJson === 'string' ? JSON.parse(payloadJson) : payloadJson,
          processedAt: new Date(),
        });
        return [{ id }];
      }
      return [];
    }
    if (sql.includes('FROM "Payment"') && sql.includes('FOR UPDATE')) {
      if (sql.includes('"bookingId" =')) {
        const [paymentId, bookingId] = values;
        const p = db.payments.find((x) => x.id === paymentId && x.bookingId === bookingId);
        return p ? [p] : [];
      }
      const [paymentId] = values;
      const p = db.payments.find((x) => x.id === paymentId);
      return p ? [p] : [];
    }
    if (sql.includes('FROM "Booking"') && sql.includes('FOR UPDATE')) {
      if (sql.includes('"customerId" =')) {
        const [bookingId, customerId] = values;
        const b = db.bookings.find((x) => x.id === bookingId && x.customerId === customerId);
        return b ? [b] : [];
      }
      const [bookingId] = values;
      const b = db.bookings.find((x) => x.id === bookingId);
      return b ? [b] : [];
    }
    if (sql.includes('UPDATE "AvailabilitySlot"') && sql.includes('"currentBookings" + 1')) {
      const slotId = values[0];
      const dateOnly = values[1];
      const preferredTime = values[2];
      const slot = db.slots.find((s) => s.id === slotId);
      if (!slot) return [];
      const slotIso = slot.date.toISOString().slice(0, 10);
      const targetIso = dateOnly instanceof Date ? dateOnly.toISOString().slice(0, 10) : slotIso;
      const inWindow =
        !preferredTime ||
        (preferredTime >= slot.startTime &&
          (preferredTime < slot.endTime ||
            (slot.endTime === '23:59' && preferredTime === '23:59')));
      const hasBlackout = db.slots.some((b) => {
        if (!b.isBlackout || b.date.toISOString().slice(0, 10) !== slotIso) return false;
        if (b.startTime === '00:00' && b.endTime === '23:59') return true;
        return (
          Boolean(preferredTime) &&
          preferredTime >= b.startTime &&
          (preferredTime < b.endTime || (b.endTime === '23:59' && preferredTime === '23:59'))
        );
      });
      if (
        slotIso === targetIso &&
        inWindow &&
        !hasBlackout &&
        slot.isActive &&
        !slot.isBlackout &&
        slot.currentBookings < slot.maxBookings
      ) {
        slot.currentBookings += 1;
        return [slot];
      }
      return [];
    }
    if (sql.trim() === 'SELECT 1') return [{ '?column?': 1 }];
    return [];
  }),
  $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: any[]) => {
    const sql = strings.join(' ');
    if (sql.includes('DELETE FROM "BookingIdempotency"')) {
      const [userId, key, nowDate] = values;
      const nowMs = nowDate instanceof Date ? nowDate.getTime() : Date.now();
      let deleted = 0;
      for (let i = db.bookingIdempotencies.length - 1; i >= 0; i -= 1) {
        const rec = db.bookingIdempotencies[i];
        if (rec.userId === userId && rec.key === key && rec.expiresAt.getTime() <= nowMs) {
          db.bookingIdempotencies.splice(i, 1);
          deleted += 1;
        }
      }
      return deleted;
    }
    if (sql.includes('INSERT INTO "AvailabilitySlot"')) {
      const [id, dateOnly, startTime, endTime, maxBookings] = values;
      const targetIso = dateOnly.toISOString().slice(0, 10);
      const exists = db.slots.some(
        (s) =>
          s.date.toISOString().slice(0, 10) === targetIso &&
          s.startTime === startTime &&
          s.endTime === endTime
      );
      if (!exists) {
        db.slots.push({
          id,
          date: dateOnly,
          startTime,
          endTime,
          maxBookings,
          currentBookings: 0,
          isActive: true,
          isBlackout: false,
          blackoutReason: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        return 1;
      }
      return 0;
    }
    if (sql.includes('GREATEST(0, "currentBookings" - 1)')) {
      const slotId = values[0];
      const slot = db.slots.find((s) => s.id === slotId);
      if (slot) slot.currentBookings = Math.max(0, slot.currentBookings - 1);
    }
    return 1;
  }),
  $transaction: jest.fn(async (arg: any) => {
    if (typeof arg === 'function') {
      // Snapshot slot counts & idempotency rows so simulated errors roll back like PostgreSQL
      const slotSnapshots = db.slots.map((s) => ({ ...s }));
      const idemSnapshots = db.bookingIdempotencies.map((r) => ({ ...r }));
      try {
        return await arg(mockPrisma);
      } catch (err) {
        db.slots.length = 0;
        db.slots.push(...slotSnapshots);
        db.bookingIdempotencies.length = 0;
        db.bookingIdempotencies.push(...idemSnapshots);
        throw err;
      }
    }
    return Promise.all(arg);
  }),
  user: {
    findFirst: jest.fn(async ({ where }: any) => {
      if (where?.OR) {
        return (
          db.users.find((u) =>
            where.OR.some((c: any) =>
              (c.email && u.email === c.email) || (c.phone && u.phone === c.phone)
            )
          ) ?? null
        );
      }
      if (where?.email) return db.users.find((u) => u.email === where.email) ?? null;
      if (where?.phone) return db.users.find((u) => u.phone === where.phone) ?? null;
      return null;
    }),
    findUnique: jest.fn(async ({ where }: any) => {
      if (where.id) return db.users.find((u) => u.id === where.id) ?? null;
      if (where.email) return db.users.find((u) => u.email === where.email) ?? null;
      return null;
    }),
    findMany: jest.fn(async ({ where }: any = {}) =>
      db.users.filter((u) => {
        if (where?.role && u.role !== where.role) return false;
        if (where?.isActive !== undefined && u.isActive !== where.isActive) return false;
        return true;
      })
    ),
    count: jest.fn(async ({ where }: any = {}) =>
      db.users.filter((u) => (!where?.role || u.role === where.role)).length
    ),
    create: jest.fn(async ({ data }: any) => {
      const user = { id: nextCuid('cusr'), createdAt: new Date(), updatedAt: new Date(), ...data };
      db.users.push(user);
      return user;
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const u = db.users.find((x) => x.id === where.id);
      Object.assign(u, data, { updatedAt: new Date() });
      return u;
    }),
  },
  refreshToken: {
    create: jest.fn(async ({ data }: any) => {
      const rt = { id: nextCuid('crt'), revokedAt: null, ...data };
      db.refreshTokens.push(rt);
      return rt;
    }),
    findUnique: jest.fn(async ({ where, include }: any) => {
      const rt = db.refreshTokens.find((x) => x.token === where.token);
      if (!rt) return null;
      return include?.user
        ? { ...rt, user: db.users.find((u) => u.id === rt.userId) }
        : rt;
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const rt = db.refreshTokens.find((x) => x.id === where.id);
      Object.assign(rt, data);
      return rt;
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      let count = 0;
      for (const rt of db.refreshTokens) {
        if ((!where.token || rt.token === where.token) && (!where.userId || rt.userId === where.userId)) {
          Object.assign(rt, data);
          count++;
        }
      }
      return { count };
    }),
  },
  decorationPackage: {
    findUnique: jest.fn(async ({ where, include }: any) => {
      let pkg: any = null;
      if (where?.id) {
        pkg = db.packages.find((p) => p.id === where.id) ?? null;
      } else {
        const occ = where?.occasion_tier?.occasion;
        const tier = where?.occasion_tier?.tier;
        pkg = db.packages.find((p) => p.occasion === occ && p.tier === tier) ?? null;
      }
      if (!pkg) return null;
      const carFilter = include?.prices?.where?.carType;
      return {
        ...pkg,
        prices: carFilter ? pkg.prices.filter((pr: any) => pr.carType === carFilter) : pkg.prices,
      };
    }),
    findMany: jest.fn(async () => db.packages),
  },
  bookingIdempotency: {
    findUnique: jest.fn(async ({ where, include }: any) => {
      const rec = db.bookingIdempotencies.find(
        (r) => r.userId === where?.userId_key?.userId && r.key === where?.userId_key?.key
      );
      if (!rec) return null;
      if (!include?.booking) return rec;
      const b = db.bookings.find((x) => x.id === rec.bookingId) ?? null;
      return {
        ...rec,
        booking: b
          ? {
              ...b,
              package: db.packages.find((p) => p.id === b.packageId),
              items: b.items ?? [],
              payments: db.payments.filter((p) => p.bookingId === b.id),
            }
          : null,
      };
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const rec = db.bookingIdempotencies.find((r) => r.id === where.id);
      if (rec) Object.assign(rec, data, { updatedAt: new Date() });
      return rec;
    }),
    deleteMany: jest.fn(async ({ where }: any) => {
      let count = 0;
      const lteMs = where?.expiresAt?.lte instanceof Date ? where.expiresAt.lte.getTime() : null;
      for (let i = db.bookingIdempotencies.length - 1; i >= 0; i -= 1) {
        const rec = db.bookingIdempotencies[i];
        if (
          (!where?.userId || rec.userId === where.userId) &&
          (!where?.key || rec.key === where.key) &&
          (lteMs === null || rec.expiresAt.getTime() <= lteMs)
        ) {
          db.bookingIdempotencies.splice(i, 1);
          count += 1;
        }
      }
      return { count };
    }),
  },
  extraService: {
    findMany: jest.fn(async ({ where }: any = {}) => {
      if (where?.serviceId?.in) {
        return db.extras.filter((e) => where.serviceId.in.includes(e.serviceId));
      }
      return db.extras;
    }),
  },
  availabilitySlot: {
    findMany: jest.fn(async ({ where }: any = {}) => {
      const targetIso = where?.date?.toISOString?.()?.slice(0, 10);
      return db.slots.filter((s) => {
        if (targetIso && s.date.toISOString().slice(0, 10) !== targetIso) return false;
        if (where?.isBlackout !== undefined && s.isBlackout !== where.isBlackout) return false;
        return true;
      });
    }),
    findUnique: jest.fn(async ({ where }: any) => {
      if (where?.id) return db.slots.find((s) => s.id === where.id) ?? null;
      return null;
    }),
    findFirst: jest.fn(async ({ where }: any = {}) => {
      const targetIso = where?.date?.toISOString?.()?.slice(0, 10);
      return (
        db.slots.find((s) => {
          if (targetIso && s.date.toISOString().slice(0, 10) !== targetIso) return false;
          if (where?.startTime && s.startTime !== where.startTime) return false;
          if (where?.endTime && s.endTime !== where.endTime) return false;
          if (where?.isBlackout !== undefined && s.isBlackout !== where.isBlackout) return false;
          return true;
        }) ?? null
      );
    }),
    create: jest.fn(async ({ data }: any) => {
      const slot = { id: nextCuid('cslt'), createdAt: new Date(), updatedAt: new Date(), ...data };
      db.slots.push(slot);
      return slot;
    }),
  },
  booking: {
    findUnique: jest.fn(async ({ where, include }: any) => {
      const b = db.bookings.find(
        (x) => (where.id && x.id === where.id) || (where.bookingNumber && x.bookingNumber === where.bookingNumber)
      );
      if (!b) return null;
      if (!include) return b;
      return {
        ...b,
        customer: db.users.find((u) => u.id === b.customerId),
        package: db.packages.find((p) => p.id === b.packageId),
        payments: db.payments.filter((p) => p.bookingId === b.id),
        items: [],
        reviews: [],
      };
    }),
    findFirst: jest.fn(async ({ where }: any) =>
      db.bookings.find((x) => x.id === where.id && (!where.customerId || x.customerId === where.customerId)) ?? null
    ),
    findMany: jest.fn(async ({ where }: any = {}) =>
      db.bookings
        .filter((b) => (!where?.customerId || b.customerId === where.customerId))
        .map((b) => ({
          ...b,
          customer: db.users.find((u) => u.id === b.customerId),
          package: db.packages.find((p) => p.id === b.packageId),
          payments: db.payments.filter((p) => p.bookingId === b.id),
        }))
    ),
    count: jest.fn(async ({ where }: any = {}) =>
      db.bookings.filter((b) => {
        if (where?.customerId && b.customerId !== where.customerId) return false;
        if (where?.bookingStatus && b.bookingStatus !== where.bookingStatus) return false;
        return true;
      }).length
    ),
    create: jest.fn(async ({ data }: any) => {
      const { items: _items, payments: nestedPayments, ...rest } = data;
      const b = { id: nextCuid('cbkg'), createdAt: new Date(), updatedAt: new Date(), ...rest };
      db.bookings.push(b);
      if (nestedPayments?.create) {
        const p = { id: nextCuid('cpay'), bookingId: b.id, createdAt: new Date(), updatedAt: new Date(), ...nestedPayments.create };
        db.payments.push(p);
      }
      return {
        ...b,
        package: db.packages.find((p) => p.id === b.packageId),
        items: [],
        payments: db.payments.filter((p) => p.bookingId === b.id),
      };
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const b = db.bookings.find((x) => x.id === where.id);
      Object.assign(b, data, { updatedAt: new Date() });
      return b;
    }),
  },
  bookingStatusHistory: {
    create: jest.fn(async ({ data }: any) => {
      const h = { id: nextCuid('chst'), createdAt: new Date(), ...data };
      db.bookingStatusHistories.push(h);
      return h;
    }),
    findMany: jest.fn(async ({ where }: any = {}) =>
      db.bookingStatusHistories.filter(
        (h) => !where?.bookingId || h.bookingId === where.bookingId
      )
    ),
  },
  payment: {
    findMany: jest.fn(async ({ where }: any = {}) =>
      db.payments.filter(
        (p) => !where?.bookingId || p.bookingId === where.bookingId
      )
    ),
    findFirst: jest.fn(async ({ where }: any) =>
      db.payments.find(
        (p) =>
          (!where.id || p.id === where.id) &&
          (!where.bookingId || p.bookingId === where.bookingId) &&
          (!where.gatewayOrderId || p.gatewayOrderId === where.gatewayOrderId)
      ) ?? null
    ),
    findUnique: jest.fn(async ({ where, include }: any) => {
      const p = db.payments.find((x) => x.id === where.id);
      if (!p) return null;
      return include?.booking
        ? { ...p, booking: db.bookings.find((b) => b.id === p.bookingId) }
        : p;
    }),
    create: jest.fn(async ({ data }: any) => {
      const p = { id: nextCuid('cpay'), createdAt: new Date(), updatedAt: new Date(), ...data };
      db.payments.push(p);
      return p;
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const p = db.payments.find((x) => x.id === where.id);
      Object.assign(p, data, { updatedAt: new Date() });
      return p;
    }),
    count: jest.fn(async ({ where }: any = {}) =>
      db.payments.filter((p) => (!where?.status || p.status === where.status)).length
    ),
    aggregate: jest.fn(async () => ({ _sum: { amount: 0 } })),
  },
  paymentRefund: {
    findUnique: jest.fn(async ({ where }: any) =>
      db.paymentRefunds.find(
        (r) =>
          (where.id && r.id === where.id) ||
          (where.idempotencyKey && r.idempotencyKey === where.idempotencyKey)
      ) ?? null
    ),
    findMany: jest.fn(async ({ where }: any = {}) =>
      db.paymentRefunds.filter(
        (r) => !where?.paymentId || r.paymentId === where.paymentId
      )
    ),
    create: jest.fn(async ({ data }: any) => {
      const r = { id: nextCuid('crfd'), createdAt: new Date(), updatedAt: new Date(), ...data };
      db.paymentRefunds.push(r);
      return r;
    }),
  },
  notification: {
    findUnique: jest.fn(async ({ where }: any) =>
      db.notifications.find((n) => n.dedupeKey === where.dedupeKey) ?? null
    ),
    findFirst: jest.fn(async ({ where }: any) =>
      db.notifications.find((n) => n.id === where.id && n.userId === where.userId) ?? null
    ),
    findMany: jest.fn(async ({ where }: any) =>
      db.notifications.filter((n) => n.userId === where.userId)
    ),
    count: jest.fn(async ({ where }: any) =>
      db.notifications.filter(
        (n) => n.userId === where.userId && (where.isRead === undefined || n.isRead === where.isRead)
      ).length
    ),
    create: jest.fn(async ({ data }: any) => {
      const n = { id: nextCuid('cntf'), isRead: false, createdAt: new Date(), ...data };
      db.notifications.push(n);
      return n;
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const n = db.notifications.find((x) => x.id === where.id);
      Object.assign(n, data);
      return n;
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      let count = 0;
      for (const n of db.notifications) {
        if (n.userId === where.userId && !n.isRead) {
          Object.assign(n, data);
          count++;
        }
      }
      return { count };
    }),
    delete: jest.fn(async ({ where }: any) => {
      const idx = db.notifications.findIndex((n) => n.id === where.id);
      if (idx >= 0) db.notifications.splice(idx, 1);
    }),
  },
  auditLog: {
    create: jest.fn(async ({ data }: any) => {
      const a = { id: nextCuid('caud'), createdAt: new Date(), ...data };
      db.auditLogs.push(a);
      return a;
    }),
  },
  paymentWebhookEvent: {
    findUnique: jest.fn(async ({ where }: any) =>
      db.webhookEvents.find((e) => e.eventId === where.eventId) ?? null
    ),
    create: jest.fn(async ({ data }: any) => {
      const e = { id: nextCuid('cwhk'), processedAt: new Date(), ...data };
      db.webhookEvents.push(e);
      return e;
    }),
  },
};

jest.mock('../src/config/database', () => ({
  prisma: mockPrisma,
  connectDatabase: jest.fn(),
  disconnectDatabase: jest.fn(),
  checkDatabaseHealth: jest.fn(async () => true),
}));

import { createApp } from '../src/app';

const app = createApp();

describe('Celebration on Wheels Backend API Integration', () => {
  let customerAToken = '';
  let customerBToken = '';
  let adminToken = '';
  let bookingId = '';
  let paymentId = '';

  const futureDate = (() => {
    const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    // Shift to a Wednesday so weekday deterministic
    while (d.getDay() !== 3) d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  })();

  it('GET /api/v1/health returns ok and database connected', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.database).toBe('connected');
  });

  it('supports signup, login (email & phone), and rejects invalid credentials', async () => {
    const signupA = await request(app).post('/api/v1/auth/signup').send({
      fullName: 'Aarav Patel',
      email: 'aarav@example.com',
      phone: '9876543210',
      password: 'Password@123',
      confirmPassword: 'Password@123',
    });
    expect(signupA.status).toBe(201);
    expect(signupA.body.data.accessToken).toBeDefined();
    expect(signupA.body.data.user.passwordHash).toBeUndefined();
    customerAToken = signupA.body.data.accessToken;

    const signupB = await request(app).post('/api/v1/auth/signup').send({
      fullName: 'Riya Shah',
      email: 'riya@example.com',
      phone: '9876543211',
      password: 'Password@123',
      confirmPassword: 'Password@123',
    });
    expect(signupB.status).toBe(201);
    customerBToken = signupB.body.data.accessToken;

    // Login using phone number
    const phoneLogin = await request(app).post('/api/v1/auth/login').send({
      identifier: '9876543210',
      password: 'Password@123',
    });
    expect(phoneLogin.status).toBe(200);
    expect(phoneLogin.body.data.accessToken).toBeDefined();

    // Invalid password
    const badLogin = await request(app).post('/api/v1/auth/login').send({
      identifier: 'aarav@example.com',
      password: 'WrongPassword@1',
    });
    expect(badLogin.status).toBe(401);
  });

  it('blocks unauthorized access and enforces customer vs admin permissions', async () => {
    const unauth = await request(app).get('/api/v1/bookings');
    expect(unauth.status).toBe(401);

    const customerAdminAttempt = await request(app)
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${customerAToken}`);
    expect(customerAdminAttempt.status).toBe(403);

    // Promote an admin user in DB and login
    await request(app).post('/api/v1/auth/signup').send({
      fullName: 'Admin User',
      email: 'admin@example.com',
      phone: '9316138553',
      password: 'Password@123',
      confirmPassword: 'Password@123',
    });
    const adminRow = db.users.find((u) => u.email === 'admin@example.com');
    adminRow.role = 'ADMIN';

    const adminLogin = await request(app).post('/api/v1/auth/login').send({
      identifier: 'admin@example.com',
      password: 'Password@123',
    });
    adminToken = adminLogin.body.data.accessToken;

    const adminDashboard = await request(app)
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminDashboard.status).toBe(200);
    expect(adminDashboard.body.data.summary).toBeDefined();
  });

  it('creates a booking with server-computed pricing and enforces double-booking prevention', async () => {
    const res = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: ['extra-balloon-bunch'],
        bookingDate: futureDate,
        preferredTime: '14:00',
        fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
        distanceKm: 12, // 4 km extra -> ₹40
      });

    expect(res.status).toBe(201);
    const b = res.body.data.booking;
    bookingId = b.id;
    expect(b.bookingNumber).toMatch(/^COW-[A-Z0-9]{6}$/);
    // Birthday Basic Sedan (1499) + Extra balloon (299) + 4km*10 (40) = 1838
    expect(b.subtotal).toBe(1838);
    expect(b.totalAmount).toBe(1838);
    expect(b.advanceAmount).toBe(Math.round(1838 * 0.3));

    // Customer B cannot read Customer A's booking
    const crossRead = await request(app)
      .get(`/api/v1/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${customerBToken}`);
    expect(crossRead.status).toBe(404);

    // Exhaust remaining slot capacity (default maxBookings = 3 -> 2 more allowed, 4th rejected!)
    for (let i = 0; i < 2; i += 1) {
      const ok = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerBToken}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: futureDate,
          preferredTime: '14:00',
          fullAddress: '10 SG Highway, Near Iscon Mega Mall, Ahmedabad',
          distanceKm: 5,
        });
      expect(ok.status).toBe(201);
    }

    const overbooked = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customerBToken}`)
      .send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: futureDate,
        preferredTime: '14:00',
        fullAddress: '10 SG Highway, Near Iscon Mega Mall, Ahmedabad',
        distanceKm: 5,
      });
    expect(overbooked.status).toBe(409);
  });

  it('keeps manual UTR unverified until staff verification and verifies Razorpay HMAC signature', async () => {
    const orderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        bookingId,
        amount: 551,
        paymentMethod: 'UPI',
      });
    expect(orderRes.status).toBe(201);
    paymentId = orderRes.body.data.payment.id;

    // Manual UTR submission MUST NOT verify payment automatically
    const manualRes = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        bookingId,
        paymentId,
        upiTransactionId: 'UTR432198765432',
      });
    expect(manualRes.status).toBe(200);
    expect(manualRes.body.data.verified).toBe(false);
    expect(manualRes.body.data.verificationMode).toBe('PENDING_STAFF_VERIFICATION');

    // Invalid Razorpay signature fails
    const badSig = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        bookingId,
        paymentId,
        razorpayOrderId: 'order_test_1',
        razorpayPaymentId: 'pay_test_1',
        razorpaySignature: 'deadbeef',
      });
    expect(badSig.status).toBe(400);

    // Valid Admin manual verification succeeds and logs audit
    const staffVerify = await request(app)
      .patch(`/api/v1/admin/payments/${paymentId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verified: true, notes: 'Verified in bank statement' });
    expect(staffVerify.status).toBe(200);
    expect(staffVerify.body.data.payment.status).toBe('ADVANCE_PAID');
    expect(db.auditLogs.some((a) => a.action === 'PAYMENT_VERIFIED')).toBe(true);

    // Valid Razorpay HMAC signature also verifies
    const sig = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!)
      .update('order_test_2|pay_test_2')
      .digest('hex');
    const goodSig = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        bookingId,
        paymentId,
        razorpayOrderId: 'order_test_2',
        razorpayPaymentId: 'pay_test_2',
        razorpaySignature: sig,
      });
    expect(goodSig.status).toBe(200);
    expect(goodSig.body.data.verified).toBe(true);
  });

  it('enforces notification access control and supports booking cancellation', async () => {
    const notifsA = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${customerAToken}`);
    expect(notifsA.status).toBe(200);
    expect(notifsA.body.data.length).toBeGreaterThan(0);

    const notifAId = notifsA.body.data[0].id;
    // Customer B cannot mark Customer A's notification read
    const crossReadNotif = await request(app)
      .patch(`/api/v1/notifications/${notifAId}/read`)
      .set('Authorization', `Bearer ${customerBToken}`);
    expect(crossReadNotif.status).toBe(404);

    // Customer A cancels booking -> releases slot capacity
    const cancelRes = await request(app)
      .post(`/api/v1/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ cancellationReason: 'Plans changed due to family travel' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.booking.bookingStatus).toBe('CANCELLED');
  });

  describe('GET /api/v1/availability & OpenAPI Spec', () => {
    it('returns 400 VALIDATION_ERROR when date query parameter is missing', async () => {
      const res = await request(app).get('/api/v1/availability');
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details?.['query.date']).toContain('Required');
    });

    it('returns 400 VALIDATION_ERROR when date query parameter has an invalid format', async () => {
      for (const badDate of ['20-12-2026', '2026/12/20', 'not-a-date', '']) {
        const res = await request(app)
          .get('/api/v1/availability')
          .query({ date: badDate });
        expect(res.status).toBe(400);
        expect(res.body.success).toBe(false);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
        expect(res.body.error.details?.['query.date']).toContain(
          'Date must be in YYYY-MM-DD format'
        );
      }
    });

    it('returns 200 with operating slots when a valid YYYY-MM-DD date is provided', async () => {
      const res = await request(app)
        .get('/api/v1/availability')
        .query({ date: '2026-12-20' });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.date).toBe('2026-12-20');
      expect(Array.isArray(res.body.data.slots)).toBe(true);
      expect(res.body.data.slots.length).toBeGreaterThan(0);
      expect(res.body.data.slots[0]).toEqual(
        expect.objectContaining({
          date: '2026-12-20',
          startTime: expect.any(String),
          endTime: expect.any(String),
          maxBookings: expect.any(Number),
          currentBookings: expect.any(Number),
          remainingCapacity: expect.any(Number),
          isActive: expect.any(Boolean),
          isBlackout: expect.any(Boolean),
          isAvailable: expect.any(Boolean),
        })
      );
    });

    it('documents date as a required query parameter with format date and responses in /api/docs.json', async () => {
      const res = await request(app).get('/api/docs.json');
      expect(res.status).toBe(200);

      const availabilityGet = res.body?.paths?.['/availability']?.get;
      expect(availabilityGet).toBeDefined();

      const dateParam = availabilityGet.parameters?.find(
        (p: any) => p.name === 'date' && p.in === 'query'
      );
      expect(dateParam).toBeDefined();
      expect(dateParam.required).toBe(true);
      expect(dateParam.example).toBe('2026-12-20');
      expect(dateParam.schema).toEqual(
        expect.objectContaining({
          type: 'string',
          format: 'date',
          example: '2026-12-20',
        })
      );

      expect(availabilityGet.responses?.['200']).toBeDefined();
      expect(availabilityGet.responses?.['400']).toBeDefined();
      expect(availabilityGet.responses?.['429']).toBeDefined();
      expect(availabilityGet.responses?.['500']).toBeDefined();
    });
  });

  describe('Phase 1: Strict Validation, Customization Limits & Optional packageId/slotId', () => {
    it('rejects impossible calendar dates such as 2026-02-31 across availability, quote, and create', async () => {
      const availRes = await request(app)
        .get('/api/v1/availability')
        .query({ date: '2026-02-31' });
      expect(availRes.status).toBe(400);
      expect(availRes.body.error.details?.['query.date']).toContain('Invalid calendar date');

      const quoteRes = await request(app).post('/api/v1/bookings/quote').send({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        distanceKm: 5,
        bookingDate: '2026-02-31',
        preferredTime: '14:00',
      });
      expect(quoteRes.status).toBe(400);
      expect(quoteRes.body.error.details?.['body.bookingDate']).toContain('Invalid calendar date');

      const bookingRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: '2026-04-31',
          preferredTime: '14:00',
          fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
          distanceKm: 5,
        });
      expect(bookingRes.status).toBe(400);
      expect(bookingRes.body.error.details?.['body.bookingDate']).toContain('Invalid calendar date');
    });

    it('rejects invalid 24-hour times such as 25:99 and 24:00', async () => {
      for (const badTime of ['25:99', '24:00', '14:60']) {
        const quoteRes = await request(app).post('/api/v1/bookings/quote').send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          distanceKm: 5,
          bookingDate: futureDate,
          preferredTime: badTime,
        });
        expect(quoteRes.status).toBe(400);
        expect(quoteRes.body.error.details?.['body.preferredTime']).toContain(
          'Invalid 24-hour time (must be between 00:00 and 23:59)'
        );
      }

      const bookingRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: futureDate,
          preferredTime: '25:99',
          fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
          distanceKm: 5,
        });
      expect(bookingRes.status).toBe(400);
    });

    it('enforces maximum input lengths and safe customizationData structure limits', async () => {
      const longInputsRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: futureDate,
          preferredTime: '18:30',
          carColor: 'X'.repeat(61),
          landmark: 'L'.repeat(201),
          fullAddress: 'A'.repeat(501),
          bannerMessage: 'B'.repeat(201),
          upiTransactionId: 'U'.repeat(101),
          distanceKm: 5,
        });
      expect(longInputsRes.status).toBe(400);
      expect(longInputsRes.body.error.details?.['body.carColor']).toBeDefined();
      expect(longInputsRes.body.error.details?.['body.landmark']).toBeDefined();
      expect(longInputsRes.body.error.details?.['body.fullAddress']).toBeDefined();
      expect(longInputsRes.body.error.details?.['body.bannerMessage']).toBeDefined();
      expect(longInputsRes.body.error.details?.['body.upiTransactionId']).toBeDefined();

      // Excessive nesting depth (> 3)
      const deepCustomizationRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: futureDate,
          preferredTime: '18:30',
          fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
          distanceKm: 5,
          customizationData: { l2: { l3: { l4: { tooDeep: true } } } },
        });
      expect(deepCustomizationRes.status).toBe(400);
      expect(
        deepCustomizationRes.body.error.details?.['body.customizationData.l2.l3.l4']?.[0]
      ).toContain('maximum nesting depth');

      // Too many keys (> 30)
      const manyKeys: Record<string, string> = {};
      for (let i = 0; i < 31; i += 1) manyKeys[`k${i}`] = 'v';
      const manyKeysRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: futureDate,
          preferredTime: '18:30',
          fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
          distanceKm: 5,
          customizationData: manyKeys,
        });
      expect(manyKeysRes.status).toBe(400);
      expect(manyKeysRes.body.error.details?.['body.customizationData']?.[0]).toContain(
        'maximum of 30 keys'
      );

      // Forbidden __proto__ / constructor keys sent in raw JSON
      const protoPayload = JSON.stringify({
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: futureDate,
        preferredTime: '18:30',
        fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
        distanceKm: 5,
      }).replace(
        '"distanceKm":5',
        '"distanceKm":5,"customizationData":{"__proto__":{"polluted":true}}'
      );
      const protoRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Content-Type', 'application/json')
        .send(protoPayload);
      expect(protoRes.status).toBe(400);

      // Oversized payload (> 8192 bytes)
      const hugePayload: Record<string, string> = {};
      for (let i = 0; i < 20; i += 1) hugePayload[`field_${i}`] = 'x'.repeat(450);
      const hugeRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: futureDate,
          preferredTime: '18:30',
          fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
          distanceKm: 5,
          customizationData: hugePayload,
        });
      expect(hugeRes.status).toBe(400);
      expect(hugeRes.body.error.details?.['body.customizationData']?.[0]).toContain(
        'maximum size of 8192 bytes'
      );
    });

    it('supports optional packageId and slotId while rejecting mismatched inputs', async () => {
      // Quote using packageId without occasion/packageTier
      const quoteByPkg = await request(app).post('/api/v1/bookings/quote').send({
        packageId: 'cpkg12345678901234567890',
        carType: 'sedan',
        extras: ['extra-balloon-bunch'],
        distanceKm: 5,
        bookingDate: futureDate,
        preferredTime: '18:30',
      });
      expect(quoteByPkg.status).toBe(200);
      expect(quoteByPkg.body.data.pricing.packagePrice).toBe(1499);
      expect(quoteByPkg.body.data.pricing.extrasTotal).toBe(299);

      // Reject mismatched packageId + occasion
      const mismatchPkg = await request(app).post('/api/v1/bookings/quote').send({
        packageId: 'cpkg12345678901234567890',
        occasion: 'wedding',
        carType: 'sedan',
        distanceKm: 5,
        bookingDate: futureDate,
        preferredTime: '18:30',
      });
      expect(mismatchPkg.status).toBe(400);

      // Seed an explicit slotId on a distinct Wednesday so availability has an id
      const otherWed = (() => {
        const d = new Date(`${futureDate}T00:00:00.000Z`);
        d.setUTCDate(d.getUTCDate() + 7);
        return d.toISOString().slice(0, 10);
      })();
      const explicitSlotId = 'cslt99999999999999999999';
      db.slots.push({
        id: explicitSlotId,
        date: new Date(`${otherWed}T00:00:00.000Z`),
        startTime: '15:00',
        endTime: '18:00',
        maxBookings: 3,
        currentBookings: 0,
        isActive: true,
        isBlackout: false,
      });

      // Reject slotId with mismatched bookingDate
      const wrongDateRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          packageId: 'cpkg12345678901234567890',
          carType: 'sedan',
          extras: [],
          bookingDate: futureDate,
          slotId: explicitSlotId,
          fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
          distanceKm: 5,
        });
      expect(wrongDateRes.status).toBe(400);

      // Reject slotId with out-of-window preferredTime
      const wrongWindowRes = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          packageId: 'cpkg12345678901234567890',
          carType: 'sedan',
          extras: [],
          bookingDate: otherWed,
          slotId: explicitSlotId,
          preferredTime: '10:00',
          fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
          distanceKm: 5,
        });
      expect(wrongWindowRes.status).toBe(400);

      // Create booking using packageId + slotId without preferredTime or occasion/packageTier
      const createByIds = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          packageId: 'cpkg12345678901234567890',
          carType: 'sedan',
          carColor: 'Champagne Gold',
          extras: [],
          bookingDate: otherWed,
          slotId: explicitSlotId,
          fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
          landmark: 'Opp. Rajpath Club',
          distanceKm: 5,
          customizationData: { carColorHex: '#C7A56B', nested: { tags: ['gold'] } },
        });
      expect(createByIds.status).toBe(201);
      expect(createByIds.body.data.booking.occasion).toBe('BIRTHDAY');
      expect(createByIds.body.data.booking.bookingTime).toBe('15:00');
      expect(createByIds.body.data.booking.availabilitySlotId).toBe(explicitSlotId);
    });
  });

  describe('Phase 3: Booking Reference Collisions & Idempotency Header Validation', () => {
    const plusDays = (baseIso: string, days: number): string => {
      const d = new Date(`${baseIso}T00:00:00.000Z`);
      d.setUTCDate(d.getUTCDate() + days);
      return d.toISOString().slice(0, 10);
    };

    it('skips an existing bookingNumber during pre-check collision', async () => {
      const existingNumber = db.bookings[0].bookingNumber;
      const freshNumber = 'COW-ZZZZ99';
      const spy = jest
        .spyOn(pricingService, 'generateBookingNumber')
        .mockReturnValueOnce(existingNumber)
        .mockReturnValueOnce(freshNumber);

      try {
        const res = await request(app)
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${customerAToken}`)
          .send({
            occasion: 'birthday',
            carType: 'sedan',
            packageTier: 'tier1',
            extras: [],
            bookingDate: plusDays(futureDate, 14),
            preferredTime: '10:00',
            fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
            distanceKm: 5,
          });
        expect(res.status).toBe(201);
        expect(res.body.data.booking.bookingNumber).toBe(freshNumber);
        expect(spy).toHaveBeenCalledTimes(2);
      } finally {
        spy.mockRestore();
      }
    });

    it('retries in a new transaction on P2002 bookingNumber collision without double-consuming slot capacity', async () => {
      const retryDate = plusDays(futureDate, 15);
      const retrySlotId = 'csltretry0000000000000001';
      db.slots.push({
        id: retrySlotId,
        date: new Date(`${retryDate}T00:00:00.000Z`),
        startTime: '09:00',
        endTime: '12:00',
        maxBookings: 3,
        currentBookings: 0,
        isActive: true,
        isBlackout: false,
      });

      const originalCreate = mockPrisma.booking.create.getMockImplementation();
      let failedOnce = false;
      mockPrisma.booking.create.mockImplementationOnce(async () => {
        failedOnce = true;
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: '5.22.0',
          meta: { target: ['bookingNumber'] },
        });
      });

      try {
        const txCallsBefore = mockPrisma.$transaction.mock.calls.length;
        const res = await request(app)
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${customerAToken}`)
          .send({
            occasion: 'birthday',
            carType: 'sedan',
            packageTier: 'tier1',
            extras: [],
            bookingDate: retryDate,
            slotId: retrySlotId,
            fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
            distanceKm: 5,
          });

        expect(failedOnce).toBe(true);
        expect(res.status).toBe(201);
        expect(mockPrisma.$transaction.mock.calls.length - txCallsBefore).toBe(2);
        const slot = db.slots.find((s) => s.id === retrySlotId);
        expect(slot.currentBookings).toBe(1);
      } finally {
        if (originalCreate) mockPrisma.booking.create.mockImplementation(originalCreate);
      }
    });

    it('does not retry unrelated P2002 errors', async () => {
      mockPrisma.booking.create.mockImplementationOnce(async () => {
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: '5.22.0',
          meta: { target: ['email'] },
        });
      });

      const txCallsBefore = mockPrisma.$transaction.mock.calls.length;
      const res = await request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          occasion: 'birthday',
          carType: 'sedan',
          packageTier: 'tier1',
          extras: [],
          bookingDate: plusDays(futureDate, 16),
          preferredTime: '10:00',
          fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
          distanceKm: 5,
        });

      expect(res.status).toBe(409);
      expect(mockPrisma.$transaction.mock.calls.length - txCallsBefore).toBe(1);
    });

    it('rejects empty, whitespace-only, and oversized Idempotency-Key headers with 400', async () => {
      for (const badKey of ['', '   ', 'k'.repeat(129), 'key with spaces']) {
        const res = await request(app)
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${customerAToken}`)
          .set('Idempotency-Key', badKey)
          .send({
            occasion: 'birthday',
            carType: 'sedan',
            packageTier: 'tier1',
            extras: [],
            bookingDate: plusDays(futureDate, 17),
            preferredTime: '10:00',
            fullAddress: '42 Satellite Road, Near Star Bazaar, Ahmedabad',
            distanceKm: 5,
          });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('returns empty extras array in GET /api/v1/packages when DB catalog has no active extras', async () => {
      const savedExtras = [...db.extras];
      db.extras.length = 0;
      try {
        const res = await request(app).get('/api/v1/packages');
        expect(res.status).toBe(200);
        expect(res.body.data.source).toBe('database');
        expect(res.body.data.extras).toEqual([]);
      } finally {
        db.extras.push(...savedExtras);
      }
    });
  });
});
