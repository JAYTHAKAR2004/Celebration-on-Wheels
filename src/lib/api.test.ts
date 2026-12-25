import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  API_BASE_URL,
  ApiClientError,
  adminApi,
  authApi,
  bookingsApi,
  generateIdempotencyKey,
  getAccessToken,
  notificationsApi,
  packagesApi,
  paymentsApi,
  setAccessToken,
  tryRefreshSession,
} from './api';

function mockJsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('Phase 6.1 — Centralized Frontend API Client', () => {
  afterEach(() => {
    setAccessToken(null);
    vi.restoreAllMocks();
  });

  it('defaults API_BASE_URL to versioned localhost v1 endpoint without trailing slash', () => {
    expect(API_BASE_URL).toMatch(/\/api\/v1$/);
  });

  it('generates valid ASCII idempotency keys under 128 characters', () => {
    const key = generateIdempotencyKey('booking');
    expect(key).toMatch(/^booking-[\x21-\x7E]+$/);
    expect(key.length).toBeLessThanOrEqual(128);
  });

  it('forwards Idempotency-Key header and detects Idempotency-Replayed response on bookingsApi.create', async () => {
    setAccessToken('test-jwt-token');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse(
        {
          success: true,
          data: {
            booking: { id: 'b-1', bookingNumber: 'COW-123456' },
          },
        },
        201,
        { 'Idempotency-Replayed': 'true' }
      )
    );

    const res = await bookingsApi.create(
      {
        occasion: 'birthday',
        carType: 'sedan',
        packageTier: 'tier1',
        extras: [],
        bookingDate: '2026-12-30',
        preferredTime: '15:00',
        fullAddress: 'Prahlad Nagar, Ahmedabad',
        distanceKm: 5,
      },
      { idempotencyKey: 'booking-key-1' }
    );

    expect(res.booking.id).toBe('b-1');
    expect(res.idempotencyReplayed).toBe(true);
    const [, init] = fetchSpy.mock.calls[0];
    const sentHeaders = init?.headers as Headers;
    expect(sentHeaders.get('Idempotency-Key')).toBe('booking-key-1');
    expect(sentHeaders.get('Authorization')).toBe('Bearer test-jwt-token');
  });

  it('deduplicates concurrent 401 refresh calls using single-flight refresh', async () => {
    setAccessToken('expired-token');

    let refreshCount = 0;
    let protectedAttempt = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCount += 1;
        return mockJsonResponse({
          success: true,
          data: {
            user: { id: 'u-1', role: 'CUSTOMER' },
            accessToken: 'fresh-token',
          },
        });
      }
      protectedAttempt += 1;
      // First two parallel calls fail with 401; retried calls succeed
      if (protectedAttempt <= 2) {
        return mockJsonResponse(
          { success: false, error: { code: 'UNAUTHORIZED', message: 'Expired' } },
          401
        );
      }
      return mockJsonResponse({ success: true, data: { payments: [] } });
    });

    const [r1, r2] = await Promise.all([
      paymentsApi.listMine(),
      paymentsApi.listMine(),
    ]);

    expect(r1.payments).toEqual([]);
    expect(r2.payments).toEqual([]);
    expect(refreshCount).toBe(1);
    expect(getAccessToken()).toBe('fresh-token');
  });

  it('throws structured ApiClientError on backend error responses and network failures', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse(
        {
          success: false,
          error: {
            code: 'CONFLICT',
            message: 'Idempotency-Key conflict',
          },
        },
        409
      )
    );

    await expect(packagesApi.list()).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 409,
      code: 'CONFLICT',
      message: 'Idempotency-Key conflict',
    });

    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(notificationsApi.list()).rejects.toBeInstanceOf(ApiClientError);
  });

  it('supports Phase 5 admin gateway refund and reconciliation endpoints', async () => {
    setAccessToken('admin-token');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        mockJsonResponse(
          {
            success: true,
            data: {
              replayed: false,
              reconciliationRequired: true,
              refund: { id: 'rfnd-1', status: 'INITIATED', amount: 450 },
              bookingPaymentStatus: 'ADVANCE_PAID',
              remainingRefundableAmount: 0,
            },
          },
          202
        )
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          success: true,
          data: {
            reconciliation: {
              paymentId: 'pay-1',
              reconciledCount: 1,
              truncated: false,
            },
          },
        })
      );

    const gwRes = await adminApi.initiateGatewayRefund(
      'pay-1',
      { amount: 450, reason: 'Customer cancelled 24h prior' },
      'gw-key-123'
    );
    expect(gwRes.httpStatus).toBe(202);
    expect(gwRes.reconciliationRequired).toBe(true);

    const recRes = await adminApi.reconcilePaymentRefunds('pay-1');
    expect(recRes.reconciliation.reconciledCount).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  describe('R61-1 — Exact Package Catalog Contract', () => {
    it('preserves database-backed packages with prices as Record<string, number> and extras with dbId', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        mockJsonResponse({
          success: true,
          data: {
            source: 'database',
            packages: [
              {
                id: 'cpkg-1',
                occasion: 'birthday',
                tier: 'tier1',
                name: 'Basic',
                subtitle: 'Essential styling',
                inclusions: ['Balloons', 'Ribbons'],
                recommended: false,
                prices: {
                  sedan: 1499,
                  suv: 1799,
                  'tata-tiago': 1299,
                },
              },
            ],
            extras: [
              {
                id: 'extra-balloon-bunch',
                dbId: 'cext-1',
                name: 'Extra Balloon Bunch',
                description: '12 extra balloons',
                price: 299,
              },
            ],
          },
        })
      );

      const catalog = await packagesApi.list();
      expect(catalog.source).toBe('database');
      if (catalog.source === 'database') {
        expect(Array.isArray(catalog.packages[0].prices)).toBe(false);
        expect(catalog.packages[0].prices.sedan).toBe(1499);
        expect(catalog.packages[0].prices['tata-tiago']).toBe(1299);
        expect(catalog.packages[0].recommended).toBe(false);
        expect(catalog.extras[0].dbId).toBe('cext-1');
      }
    });

    it('preserves defaults catalog shape with occasions when database has no packages', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        mockJsonResponse({
          success: true,
          data: {
            source: 'defaults',
            occasions: [
              {
                id: 'birthday',
                label: 'Birthday',
                shortTag: 'Celebration',
                headline: 'Birthday Surprise',
                description: '',
                accentHex: '#C7A56B',
                packages: [
                  {
                    tier: 'tier1',
                    name: 'Basic',
                    subtitle: 'Essential',
                    prices: { sedan: 1499, suv: 1799 },
                    inclusions: ['Balloons'],
                    recommended: false,
                  },
                ],
              },
            ],
            extras: [
              {
                id: 'extra-balloon-bunch',
                name: 'Extra Balloon Bunch',
                description: '12 extra balloons',
                price: 299,
              },
            ],
          },
        })
      );

      const catalog = await packagesApi.list();
      expect(catalog.source).toBe('defaults');
      if (catalog.source === 'defaults') {
        expect(catalog.occasions[0].id).toBe('birthday');
        expect(catalog.occasions[0].packages[0].prices.suv).toBe(1799);
      }
    });
  });

  describe('R61-2 — Auth Session Epoch & Refresh/Logout Race Protection', () => {
    it('clears stale accessToken when /auth/refresh fails with 401', async () => {
      setAccessToken('stale-expired-token');

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        mockJsonResponse(
          { success: false, error: { code: 'UNAUTHORIZED', message: 'Refresh expired' } },
          401
        )
      );

      const refreshed = await tryRefreshSession();
      expect(refreshed).toBeNull();
      expect(getAccessToken()).toBeNull();
    });

    it('prevents an in-flight refresh response from restoring a session after logout', async () => {
      setAccessToken('initial-token');

      let resolveRefresh!: (res: Response) => void;
      const refreshDeferred = new Promise<Response>((resolve) => {
        resolveRefresh = resolve;
      });

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh')) {
          return refreshDeferred;
        }
        if (url.endsWith('/auth/logout')) {
          return mockJsonResponse({ success: true, data: { loggedOut: true } });
        }
        return mockJsonResponse({ success: true, data: {} });
      });

      // Start refresh (in flight)
      const refreshPromise = tryRefreshSession();

      // User logs out while refresh is still in flight
      await authApi.logout();
      expect(getAccessToken()).toBeNull();

      // Now the stale refresh resolves with a token -> MUST be discarded!
      resolveRefresh(
        mockJsonResponse({
          success: true,
          data: {
            user: { id: 'u-1', role: 'CUSTOMER' },
            accessToken: 'resurrected-zombie-token',
          },
        })
      );

      const result = await refreshPromise;
      expect(result).toBeNull();
      expect(getAccessToken()).toBeNull();
    });

    it('prevents an obsolete refresh (success or failure) from overwriting or clearing a newer login session', async () => {
      setAccessToken('old-session-token');

      let resolveRefresh!: (res: Response) => void;
      const refreshDeferred = new Promise<Response>((resolve) => {
        resolveRefresh = resolve;
      });

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh')) {
          return refreshDeferred;
        }
        return mockJsonResponse({ success: true, data: {} });
      });

      const obsoleteRefresh = tryRefreshSession();

      // A newer session is established before the old refresh finishes
      setAccessToken('newer-session-token');

      // Even if the obsolete refresh resolves with another token, it must NOT overwrite newer-session-token
      resolveRefresh(
        mockJsonResponse({
          success: true,
          data: {
            user: { id: 'u-old', role: 'CUSTOMER' },
            accessToken: 'obsolete-refreshed-token',
          },
        })
      );

      expect(await obsoleteRefresh).toBeNull();
      expect(getAccessToken()).toBe('newer-session-token');

      // Also verify an obsolete FAILED refresh cannot clear a newer session
      let resolveFailedRefresh!: (res: Response) => void;
      const failedDeferred = new Promise<Response>((resolve) => {
        resolveFailedRefresh = resolve;
      });
      vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => failedDeferred);

      const obsoleteFailedRefresh = tryRefreshSession();
      setAccessToken('brand-new-session-token');
      resolveFailedRefresh(
        mockJsonResponse(
          { success: false, error: { code: 'UNAUTHORIZED', message: 'Expired' } },
          401
        )
      );

      expect(await obsoleteFailedRefresh).toBeNull();
      expect(getAccessToken()).toBe('brand-new-session-token');
    });
  });
});
