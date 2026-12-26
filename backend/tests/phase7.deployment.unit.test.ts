import request from 'supertest';
import { createApp } from '../src/app';
import * as databaseConfig from '../src/config/database';
import {
  getCorsOrigins,
  getSocketCorsOrigins,
  isOriginAllowed,
  resetEnvConfigCache,
} from '../src/config/env';
import { isRazorpayConfigured } from '../src/modules/payments/payments.service';
import { createGracefulShutdownHandler } from '../src/server';

describe('Phase 7.0 — Render Deployment Configuration (Unit)', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    resetEnvConfigCache();
  });

  describe('Multi-Origin CORS & Socket.IO Parsing', () => {
    it('parses comma-separated FRONTEND_URL, normalizes trailing slashes, and strips wildcards', () => {
      process.env.FRONTEND_URL =
        'https://app.vercel.app/, https://custom.prasang.in , *, http://localhost:5173/';
      delete process.env.SOCKET_CORS_ORIGIN;
      resetEnvConfigCache();

      const corsOrigins = getCorsOrigins();
      expect(corsOrigins).toEqual([
        'https://app.vercel.app',
        'https://custom.prasang.in',
        'http://localhost:5173',
      ]);
      expect(corsOrigins).not.toContain('*');

      // Socket.IO falls back to FRONTEND_URL when SOCKET_CORS_ORIGIN is omitted
      expect(getSocketCorsOrigins()).toEqual(corsOrigins);
    });

    it('uses explicit comma-separated SOCKET_CORS_ORIGIN when configured', () => {
      process.env.FRONTEND_URL = 'https://app.vercel.app';
      process.env.SOCKET_CORS_ORIGIN =
        'https://app.vercel.app/, https://admin.vercel.app, *';
      resetEnvConfigCache();

      expect(getSocketCorsOrigins()).toEqual([
        'https://app.vercel.app',
        'https://admin.vercel.app',
      ]);
    });

    it('allows approved origins and non-browser requests, and rejects unapproved origins', () => {
      const allowed = ['https://app.vercel.app', 'https://custom.prasang.in'];
      expect(isOriginAllowed(undefined, allowed)).toBe(true);
      expect(isOriginAllowed('https://app.vercel.app', allowed)).toBe(true);
      expect(isOriginAllowed('https://custom.prasang.in/', allowed)).toBe(true);
      expect(isOriginAllowed('https://evil.example.com', allowed)).toBe(false);
    });
  });

  describe('Express CORS Headers & Swagger Production Gating', () => {
    it('grants CORS with credentials to multiple allowed origins and rejects unapproved origins', async () => {
      process.env.FRONTEND_URL =
        'https://app.vercel.app, https://staging.vercel.app, *';
      resetEnvConfigCache();

      const app = createApp();

      const ok1 = await request(app)
        .options('/api/v1/health')
        .set('Origin', 'https://app.vercel.app')
        .set('Access-Control-Request-Method', 'GET');
      expect(ok1.headers['access-control-allow-origin']).toBe('https://app.vercel.app');
      expect(ok1.headers['access-control-allow-credentials']).toBe('true');

      const ok2 = await request(app)
        .options('/api/v1/health')
        .set('Origin', 'https://staging.vercel.app')
        .set('Access-Control-Request-Method', 'GET');
      expect(ok2.headers['access-control-allow-origin']).toBe('https://staging.vercel.app');
      expect(ok2.headers['access-control-allow-credentials']).toBe('true');

      const rejected = await request(app)
        .options('/api/v1/health')
        .set('Origin', 'https://evil.example.com')
        .set('Access-Control-Request-Method', 'GET');
      expect(rejected.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('disables Swagger endpoints in production and keeps them enabled in test/development', async () => {
      process.env.NODE_ENV = 'test';
      resetEnvConfigCache();
      const testApp = createApp();
      const devRes = await request(testApp).get('/api/docs.json');
      expect(devRes.status).toBe(200);

      process.env.NODE_ENV = 'production';
      resetEnvConfigCache();
      const prodApp = createApp();
      const prodJsonRes = await request(prodApp).get('/api/docs.json');
      const prodUiRes = await request(prodApp).get('/api/docs');
      expect(prodJsonRes.status).toBe(404);
      expect(prodUiRes.status).toBe(404);
    });
  });

  describe('Production vs Development Refresh Cookie Attributes', () => {
    it('uses SameSite=Lax without Secure in non-production and SameSite=None; Secure; HttpOnly in production', async () => {
      process.env.NODE_ENV = 'test';
      resetEnvConfigCache();
      const devApp = createApp();
      const devLogout = await request(devApp).post('/api/v1/auth/logout').send({});
      expect(devLogout.status).toBe(200);
      const devCookie = String(devLogout.headers['set-cookie']?.[0] ?? '');
      expect(devCookie).toContain('HttpOnly');
      expect(devCookie).toContain('SameSite=Lax');
      expect(devCookie).not.toContain('Secure');

      process.env.NODE_ENV = 'production';
      resetEnvConfigCache();
      const prodApp = createApp();
      const prodLogout = await request(prodApp).post('/api/v1/auth/logout').send({});
      expect(prodLogout.status).toBe(200);
      const prodCookie = String(prodLogout.headers['set-cookie']?.[0] ?? '');
      expect(prodCookie).toContain('HttpOnly');
      expect(prodCookie).toContain('SameSite=None');
      expect(prodCookie).toContain('Secure');
      expect(prodCookie).toContain('Path=/api/v1/auth');
    });
  });

  describe('R7-H1 — Offline Razorpay Test Isolation', () => {
    it('keeps RAZORPAY_KEY_ID empty in Jest so dotenv/config never re-loads local .env keys or makes outbound calls', () => {
      resetEnvConfigCache();
      expect(process.env.RAZORPAY_KEY_ID).toBe('');
      expect(isRazorpayConfigured()).toBe(false);
    });
  });

  describe('R7-M1 — Graceful Shutdown', () => {
    it('handles SIGTERM when Socket.IO closes the attached HTTP server first and disconnects Prisma cleanly', async () => {
      const server = {
        listening: true,
        close: jest.fn((cb?: (err?: Error) => void) => cb?.()),
      };
      const closeSocket = jest.fn(async () => {
        // Socket.IO v4 closes the attached http.Server internally
        server.listening = false;
      });
      const disconnectDatabase = jest.fn(async () => {});
      const exit = jest.fn();

      const shutdown = createGracefulShutdownHandler({
        server,
        closeSocket,
        disconnectDatabase,
        exit,
      });

      await shutdown('SIGTERM');

      expect(closeSocket).toHaveBeenCalledTimes(1);
      // Must NOT call server.close() when Socket.IO already closed it
      expect(server.close).not.toHaveBeenCalled();
      expect(disconnectDatabase).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledWith(0);
    });

    it('handles SIGINT when HTTP server is still listening and treats ERR_SERVER_NOT_RUNNING as clean', async () => {
      const notRunningErr = Object.assign(new Error('Server is not running'), {
        code: 'ERR_SERVER_NOT_RUNNING',
      });
      const server = {
        listening: true,
        close: jest.fn((cb?: (err?: Error) => void) => cb?.(notRunningErr)),
      };
      const closeSocket = jest.fn(async () => {});
      const disconnectDatabase = jest.fn(async () => {});
      const exit = jest.fn();

      const shutdown = createGracefulShutdownHandler({
        server,
        closeSocket,
        disconnectDatabase,
        exit,
      });

      await shutdown('SIGINT');

      expect(closeSocket).toHaveBeenCalledTimes(1);
      expect(server.close).toHaveBeenCalledTimes(1);
      expect(disconnectDatabase).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledWith(0);
    });

    it('still disconnects Prisma even if Socket.IO shutdown throws an error', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const server = {
          listening: true,
          close: jest.fn((cb?: (err?: Error) => void) => cb?.()),
        };
        const closeSocket = jest.fn(async () => {
          throw new Error('Socket close failure');
        });
        const disconnectDatabase = jest.fn(async () => {});
        const exit = jest.fn();

        const shutdown = createGracefulShutdownHandler({
          server,
          closeSocket,
          disconnectDatabase,
          exit,
        });

        await shutdown('SIGTERM');

        expect(server.close).toHaveBeenCalledTimes(1);
        expect(disconnectDatabase).toHaveBeenCalledTimes(1);
        expect(exit).toHaveBeenCalledWith(1);
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('ignores duplicate concurrent shutdown signals', async () => {
      let releaseSocket!: () => void;
      const socketDeferred = new Promise<void>((resolve) => {
        releaseSocket = resolve;
      });
      const server = {
        listening: false,
        close: jest.fn(),
      };
      const closeSocket = jest.fn(() => socketDeferred);
      const disconnectDatabase = jest.fn(async () => {});
      const exit = jest.fn();

      const shutdown = createGracefulShutdownHandler({
        server,
        closeSocket,
        disconnectDatabase,
        exit,
      });

      const first = shutdown('SIGTERM');
      const duplicate = shutdown('SIGINT');
      releaseSocket();
      await Promise.all([first, duplicate]);

      expect(closeSocket).toHaveBeenCalledTimes(1);
      expect(disconnectDatabase).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledWith(0);
    });

    it('forces exit(1) when graceful shutdown exceeds the bounded timeout', async () => {
      jest.useFakeTimers();
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const neverResolves = new Promise<void>(() => {});
        const server = {
          listening: true,
          close: jest.fn(),
        };
        const closeSocket = jest.fn(() => neverResolves);
        const disconnectDatabase = jest.fn(async () => {});
        const exit = jest.fn();

        const shutdown = createGracefulShutdownHandler({
          server,
          closeSocket,
          disconnectDatabase,
          exit,
          timeoutMs: 10_000,
        });

        void shutdown('SIGTERM');
        expect(exit).not.toHaveBeenCalled();

        jest.advanceTimersByTime(10_000);
        expect(exit).toHaveBeenCalledTimes(1);
        expect(exit).toHaveBeenCalledWith(1);
      } finally {
        errorSpy.mockRestore();
        jest.useRealTimers();
      }
    });
  });

  describe('Render Health-Check Rate-Limit Exemption', () => {
    it('exempts GET and HEAD /api/v1/health without consuming quota while rate-limiting regular API routes and non-GET health requests', async () => {
      const dbHealthSpy = jest
        .spyOn(databaseConfig, 'checkDatabaseHealth')
        .mockResolvedValue(true);

      try {
        process.env.NODE_ENV = 'production';
        process.env.RATE_LIMIT_MAX_REQUESTS = '3';
        process.env.RATE_LIMIT_WINDOW_MS = '900000';
        resetEnvConfigCache();

        const app = createApp();

        // 6 consecutive GET /api/v1/health probes must never be rate-limited
        for (let i = 0; i < 6; i += 1) {
          const res = await request(app).get('/api/v1/health');
          expect(res.status).toBe(200);
          expect(res.body.data.status).toBe('ok');
        }

        // HEAD /api/v1/health must also be exempt
        const headRes = await request(app).head('/api/v1/health');
        expect(headRes.status).toBe(200);

        // Previous health checks must NOT have consumed any of the 3-request API quota
        for (let i = 0; i < 3; i += 1) {
          const res = await request(app).get('/api/v1/rate-limit-probe');
          expect(res.status).toBe(404);
        }

        // 4th regular API request must be rate-limited with 429
        const blockedApiRes = await request(app).get('/api/v1/rate-limit-probe');
        expect(blockedApiRes.status).toBe(429);
        expect(blockedApiRes.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

        // Non-GET/HEAD method on /api/v1/health must NOT be exempt
        const blockedPostHealth = await request(app).post('/api/v1/health');
        expect(blockedPostHealth.status).toBe(429);
        expect(blockedPostHealth.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

        // Even after API quota is exhausted, GET /api/v1/health remains exempt
        const postExhaustionHealth = await request(app).get('/api/v1/health');
        expect(postExhaustionHealth.status).toBe(200);
      } finally {
        dbHealthSpy.mockRestore();
      }
    });
  });
});
