import type {
  ApiAddress,
  ApiAvailabilitySlot,
  ApiBooking,
  ApiDecorationPackage,
  ApiExtraService,
  ApiNotification,
  ApiOccasionCatalog,
  ApiPackageCatalogResponse,
  ApiPaymentRefund,
  ApiPaymentRefundHistory,
  ApiPaymentSummary,
  ApiPricingBreakdown,
  ApiReconciliationReport,
  ApiUser,
  BookingStatus,
  PaymentStatus,
} from '../types/api';

export type {
  ApiAddress,
  ApiAvailabilitySlot,
  ApiBooking,
  ApiDecorationPackage,
  ApiExtraService,
  ApiNotification,
  ApiOccasionCatalog,
  ApiPackageCatalogResponse,
  ApiPaymentRefund,
  ApiPaymentRefundHistory,
  ApiPaymentSummary,
  ApiPricingBreakdown,
  ApiReconciliationReport,
  ApiUser,
  BookingStatus,
  PaymentStatus,
};

export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || 'http://localhost:4000/api/v1'
).replace(/\/+$/, '');

export const SOCKET_BASE_URL = (
  import.meta.env.VITE_SOCKET_URL ||
  API_BASE_URL.replace(/\/api\/v1\/?$/, '')
).replace(/\/+$/, '');

const DEFAULT_TIMEOUT_MS = 20_000;

export class ApiClientError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function generateIdempotencyKey(prefix = 'cow'): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'cow';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${safePrefix}-${crypto.randomUUID()}`;
  }
  return `${safePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

let accessToken: string | null = null;
let authSessionEpoch = 0;
let refreshInFlight: Promise<{ user: ApiUser; accessToken: string } | null> | null =
  null;

export function setAccessToken(token: string | null): void {
  authSessionEpoch += 1;
  accessToken = token;
  refreshInFlight = null;
}

export function getAccessToken(): string | null {
  return accessToken;
}

interface RawResponseEnvelope {
  success?: boolean;
  data?: unknown;
  unreadCount?: number;
  error?: {
    code?: string;
    message?: string;
    details?: Record<string, unknown>;
  };
}

async function requestEnvelope(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {},
  retryOnAuth = true
): Promise<{
  json: RawResponseEnvelope;
  status: number;
  headers: Headers;
}> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers);

  if (!headers.has('Content-Type') && fetchOptions.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      ...fetchOptions,
      headers,
      credentials: 'include',
      signal: fetchOptions.signal ?? controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiClientError(
        'Request timed out. Please check your connection and try again.',
        408,
        'REQUEST_TIMEOUT'
      );
    }
    throw new ApiClientError(
      'Unable to reach server. Please check your internet connection.',
      0,
      'NETWORK_ERROR'
    );
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401 && retryOnAuth && !path.startsWith('/auth/')) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return requestEnvelope(path, options, false);
    }
  }

  const json = (await res.json().catch(() => null)) as RawResponseEnvelope | null;

  if (!res.ok || !json?.success) {
    throw new ApiClientError(
      json?.error?.message || `Request failed (${res.status})`,
      res.status,
      json?.error?.code || 'REQUEST_FAILED',
      json?.error?.details
    );
  }

  return { json, status: res.status, headers: res.headers };
}

async function request<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {},
  retryOnAuth = true
): Promise<T> {
  const { json } = await requestEnvelope(path, options, retryOnAuth);
  return json.data as T;
}

/**
 * Single-flight refresh helper with monotonic session epoch protection:
 * - Concurrent 401 responses share one /auth/refresh request.
 * - Any logout or new session established while refresh is in flight invalidates
 *   the obsolete refresh response so it can never restore or clear a newer session.
 * - Failed refresh clears the stale access token only if the epoch still matches.
 */
export async function tryRefreshSession(): Promise<{
  user: ApiUser;
  accessToken: string;
} | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  const capturedEpoch = authSessionEpoch;
  let currentPromise: Promise<{ user: ApiUser; accessToken: string } | null> | null =
    null;

  currentPromise = (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });

        // Session was invalidated (logout) or replaced (new login) while refresh was in flight
        if (capturedEpoch !== authSessionEpoch) {
          return null;
        }

        if (!res.ok) {
          accessToken = null;
          return null;
        }

        const json = (await res.json().catch(() => null)) as RawResponseEnvelope | null;

        if (capturedEpoch !== authSessionEpoch) {
          return null;
        }

        const data = json?.data as { user: ApiUser; accessToken: string } | undefined;
        if (json?.success && data?.accessToken) {
          accessToken = data.accessToken;
          return data;
        }

        accessToken = null;
        return null;
      } catch {
        if (capturedEpoch === authSessionEpoch) {
          accessToken = null;
        }
        return null;
      } finally {
        if (refreshInFlight === currentPromise) {
          refreshInFlight = null;
        }
      }
    })();

  refreshInFlight = currentPromise;
  return currentPromise;
}

export const authApi = {
  signup: async (body: {
    fullName: string;
    email: string;
    phone: string;
    password: string;
    confirmPassword: string;
  }) => {
    const data = await request<{ user: ApiUser; accessToken: string }>('/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    setAccessToken(data.accessToken);
    return data;
  },

  login: async (body: { identifier: string; password: string }) => {
    const data = await request<{ user: ApiUser; accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    setAccessToken(data.accessToken);
    return data;
  },

  logout: async () => {
    // Capture Authorization header before invalidating local session state & any in-flight refresh
    const tokenForLogout = accessToken;
    authSessionEpoch += 1;
    accessToken = null;
    refreshInFlight = null;

    try {
      const headers: Record<string, string> = {};
      if (tokenForLogout) {
        headers['Authorization'] = `Bearer ${tokenForLogout}`;
      }
      await request(
        '/auth/logout',
        { method: 'POST', headers, body: JSON.stringify({}) },
        false
      );
    } finally {
      if (accessToken === tokenForLogout) {
        accessToken = null;
      }
    }
  },

  forgotPassword: (email: string) =>
    request<{ accepted: boolean }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
};

export const usersApi = {
  getMe: () => request<{ user: ApiUser & { addresses: ApiAddress[] } }>('/users/me'),
  updateMe: (body: { fullName?: string; phone?: string; email?: string }) =>
    request<{ user: ApiUser }>('/users/me', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  listAddresses: () => request<{ addresses: ApiAddress[] }>('/users/addresses'),
  createAddress: (body: {
    label: string;
    fullAddress: string;
    landmark?: string;
    isDefault?: boolean;
  }) =>
    request<{ address: ApiAddress }>('/users/addresses', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteAddress: (id: string) =>
    request<{ deleted: boolean }>(`/users/addresses/${id}`, { method: 'DELETE' }),
};

export const packagesApi = {
  list: () => request<ApiPackageCatalogResponse>('/packages'),
};

export const availabilityApi = {
  getSlots: (date: string) =>
    request<{ date: string; slots: ApiAvailabilitySlot[] }>(
      `/availability?date=${encodeURIComponent(date)}`
    ),
};

export const bookingsApi = {
  quote: (body: {
    packageId?: string;
    occasion?: string;
    carType: string;
    packageTier?: string;
    extras: string[];
    distanceKm: number;
    bookingDate: string;
    slotId?: string;
    preferredTime?: string;
  }) =>
    request<{ pricing: ApiPricingBreakdown }>('/bookings/quote', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  create: async (
    body: {
      packageId?: string;
      occasion?: string;
      carType: string;
      carColor?: string;
      packageTier?: string;
      extras: string[];
      bookingDate: string;
      slotId?: string;
      preferredTime?: string;
      fullAddress: string;
      landmark?: string;
      distanceKm: number;
      bannerMessage?: string;
      customizationData?: Record<string, unknown>;
      upiTransactionId?: string;
    },
    options?: { idempotencyKey?: string }
  ) => {
    const headers: Record<string, string> = {};
    if (options?.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }
    const { json, headers: resHeaders } = await requestEnvelope('/bookings', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const data = json.data as { booking: ApiBooking };
    return {
      ...data,
      idempotencyReplayed: resHeaders.get('idempotency-replayed') === 'true',
    };
  },

  listMine: () => request<ApiBooking[]>('/bookings'),

  getById: (id: string) =>
    request<{ booking: ApiBooking }>(`/bookings/${encodeURIComponent(id)}`),

  cancel: (id: string, cancellationReason: string) =>
    request<{ booking: ApiBooking }>(`/bookings/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ cancellationReason }),
    }),

  reschedule: (
    id: string,
    body: {
      newBookingDate: string;
      slotId?: string;
      newPreferredTime?: string;
      reason?: string;
    }
  ) =>
    request<{ booking: ApiBooking }>(
      `/bookings/${encodeURIComponent(id)}/reschedule`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
};

export const paymentsApi = {
  listMine: () => request<{ payments: ApiPaymentSummary[] }>('/payments/my'),

  createOrder: (body: {
    bookingId: string;
    amount: number;
    paymentMethod?: string;
  }) =>
    request<{
      payment: ApiPaymentSummary;
      gatewayConfigured: boolean;
      razorpayKeyId: string | null;
      gatewayOrderId: string | null;
      upiDetails: {
        upiId: string;
        payeeName: string;
        amount: number;
        upiDeepLink: string;
      };
    }>('/payments/orders', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  verify: (body: {
    bookingId: string;
    paymentId: string;
    upiTransactionId?: string;
    razorpayPaymentId?: string;
    razorpayOrderId?: string;
    razorpaySignature?: string;
  }) =>
    request<{
      payment: ApiPaymentSummary;
      verified: boolean;
      verificationMode: 'GATEWAY' | 'PENDING_STAFF_VERIFICATION';
    }>('/payments/verify', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

export const notificationsApi = {
  list: async () => {
    const { json } = await requestEnvelope('/notifications');
    return {
      items: (json.data ?? []) as ApiNotification[],
      unreadCount: Number(json.unreadCount || 0),
    };
  },
  markRead: (id: string) =>
    request(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
  markAllRead: () => request('/notifications/read-all', { method: 'POST' }),
  delete: (id: string) =>
    request(`/notifications/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

export const reviewsApi = {
  listPublic: () =>
    request<
      Array<{
        id: string;
        rating: number;
        comment: string | null;
        createdAt: string;
        customer: { fullName: string };
        booking: { occasion: string; carType: string };
      }>
    >('/reviews'),
  submit: (body: { bookingId: string; rating: number; comment?: string }) =>
    request('/reviews', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

export const adminApi = {
  dashboard: () =>
    request<{
      summary: {
        totalBookings: number;
        pendingBookings: number;
        confirmedBookings: number;
        completedBookings: number;
        cancelledBookings: number;
        totalCustomers: number;
        pendingManualPayments: number;
        verifiedRevenueInr: number;
      };
      upcomingBookings: ApiBooking[];
    }>('/admin/dashboard'),

  listBookings: (search?: string) =>
    request<ApiBooking[]>(
      `/admin/bookings${search ? `?search=${encodeURIComponent(search)}` : ''}`
    ),

  updateBookingStatus: (
    id: string,
    body: {
      bookingStatus: BookingStatus | string;
      assignedTeamId?: string;
      cancellationReason?: string;
    }
  ) =>
    request<{ booking: ApiBooking }>(
      `/admin/bookings/${encodeURIComponent(id)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      }
    ),

  verifyPayment: (id: string, body: { verified: boolean; notes?: string }) =>
    request<{ payment: ApiPaymentSummary }>(
      `/admin/payments/${encodeURIComponent(id)}/verify`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      }
    ),

  recordManualRefund: async (
    paymentId: string,
    body: { amount: number; reason: string },
    options?: { idempotencyKey?: string }
  ) => {
    const headers: Record<string, string> = {};
    if (options?.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }
    const { json, headers: resHeaders } = await requestEnvelope(
      `/admin/payments/${encodeURIComponent(paymentId)}/refund`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }
    );
    return {
      ...(json.data as { payment: ApiPaymentSummary & { paymentRefund?: ApiPaymentRefund } }),
      idempotencyReplayed: resHeaders.get('idempotency-replayed') === 'true',
    };
  },

  initiateGatewayRefund: async (
    paymentId: string,
    body: { amount: number; reason: string; speed?: 'normal' | 'optimum' },
    idempotencyKey: string
  ) => {
    const { json, status, headers: resHeaders } = await requestEnvelope(
      `/admin/payments/${encodeURIComponent(paymentId)}/refund/gateway`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(body),
      }
    );
    return {
      ...(json.data as {
        replayed: boolean;
        reconciliationRequired: boolean;
        message?: string;
        refund: ApiPaymentRefund;
        paymentStatus?: PaymentStatus;
        paymentRefundAmount?: number;
        bookingPaymentStatus: PaymentStatus;
        remainingRefundableAmount: number;
      }),
      httpStatus: status,
      idempotencyReplayed: resHeaders.get('idempotency-replayed') === 'true',
    };
  },

  getPaymentRefunds: (paymentId: string) =>
    request<ApiPaymentRefundHistory>(
      `/admin/payments/${encodeURIComponent(paymentId)}/refunds`
    ),

  reconcilePaymentRefunds: (paymentId: string) =>
    request<{ reconciliation: ApiReconciliationReport }>(
      `/admin/payments/${encodeURIComponent(paymentId)}/refunds/reconcile`,
      { method: 'POST', body: JSON.stringify({}) }
    ),
};
