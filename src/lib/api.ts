export const API_BASE_URL =
  import.meta.env.VITE_API_URL || 'http://localhost:4000/api/v1';

export const SOCKET_BASE_URL =
  import.meta.env.VITE_SOCKET_URL ||
  API_BASE_URL.replace(/\/api\/v1\/?$/, '');

export interface ApiUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: 'CUSTOMER' | 'ADMIN';
  isVerified: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface ApiAddress {
  id: string;
  label: string;
  fullAddress: string;
  landmark?: string | null;
  isDefault: boolean;
}

export interface ApiBooking {
  id: string;
  bookingNumber: string;
  occasion: string;
  carType: string;
  carColor?: string | null;
  bookingDate: string;
  bookingTime: string;
  fullAddress: string;
  distanceKm: number;
  subtotal: number;
  travelCharge: number;
  surchargeTotal: number;
  totalAmount: number;
  advanceAmount: number;
  balanceAmount: number;
  bookingStatus: 'PENDING' | 'CONFIRMED' | 'ASSIGNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  paymentStatus: 'UNPAID' | 'ADVANCE_PENDING' | 'ADVANCE_PAID' | 'PARTIALLY_PAID' | 'PAID' | 'REFUNDED' | 'FAILED';
  createdAt: string;
  customer?: { id: string; fullName: string; email?: string; phone: string };
  package?: { id: string; name: string; occasion: string };
  payments?: Array<{
    id: string;
    amount: number;
    status: string;
    transactionId?: string | null;
    paymentMethod: string;
    createdAt: string;
  }>;
}

export interface ApiAvailabilitySlot {
  id?: string;
  date: string;
  startTime: string;
  endTime: string;
  maxBookings: number;
  currentBookings: number;
  remainingCapacity: number;
  isActive: boolean;
  isBlackout: boolean;
  isAvailable: boolean;
}

export class ApiClientError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(message: string, status: number, code: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  retryOnAuth = true
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && retryOnAuth && !path.startsWith('/auth/')) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return request<T>(path, options, false);
    }
  }

  const json = await res.json().catch(() => null);

  if (!res.ok || !json?.success) {
    throw new ApiClientError(
      json?.error?.message || `Request failed (${res.status})`,
      res.status,
      json?.error?.code || 'REQUEST_FAILED',
      json?.error?.details
    );
  }

  return json.data as T;
}

export async function tryRefreshSession(): Promise<{ user: ApiUser; accessToken: string } | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (json?.success && json.data?.accessToken) {
      accessToken = json.data.accessToken;
      return json.data as { user: ApiUser; accessToken: string };
    }
    return null;
  } catch {
    return null;
  }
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
    accessToken = data.accessToken;
    return data;
  },

  login: async (body: { identifier: string; password: string }) => {
    const data = await request<{ user: ApiUser; accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    accessToken = data.accessToken;
    return data;
  },

  logout: async () => {
    try {
      await request('/auth/logout', { method: 'POST', body: JSON.stringify({}) }, false);
    } finally {
      accessToken = null;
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

export const availabilityApi = {
  getSlots: (date: string) =>
    request<{ date: string; slots: ApiAvailabilitySlot[] }>(
      `/availability?date=${encodeURIComponent(date)}`
    ),
};

export const bookingsApi = {
  quote: (body: {
    occasion: string;
    carType: string;
    packageTier: string;
    extras: string[];
    distanceKm: number;
    bookingDate: string;
    preferredTime: string;
  }) => request<{ pricing: Record<string, unknown> }>('/bookings/quote', {
    method: 'POST',
    body: JSON.stringify(body),
  }),
  create: (body: {
    occasion: string;
    carType: string;
    carColor?: string;
    packageTier: string;
    extras: string[];
    bookingDate: string;
    preferredTime: string;
    fullAddress: string;
    landmark?: string;
    distanceKm: number;
    bannerMessage?: string;
    customizationData?: Record<string, unknown>;
    upiTransactionId?: string;
  }) =>
    request<{ booking: ApiBooking }>('/bookings', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  listMine: () => request<ApiBooking[]>('/bookings'),
  cancel: (id: string, cancellationReason: string) =>
    request<{ booking: ApiBooking }>(`/bookings/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ cancellationReason }),
    }),
  reschedule: (
    id: string,
    body: { newBookingDate: string; newPreferredTime: string; reason?: string }
  ) =>
    request<{ booking: ApiBooking }>(`/bookings/${id}/reschedule`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

export const paymentsApi = {
  createOrder: (body: { bookingId: string; amount: number; paymentMethod?: string }) =>
    request<{
      payment: { id: string; amount: number; status: string };
      gatewayConfigured: boolean;
      razorpayKeyId: string | null;
      gatewayOrderId: string | null;
      upiDetails: { upiId: string; payeeName: string; amount: number; upiDeepLink: string };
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
    request<{ verified: boolean; verificationMode: string }>('/payments/verify', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

export const notificationsApi = {
  list: async () => {
    const headers = new Headers();
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    const res = await fetch(`${API_BASE_URL}/notifications`, {
      headers,
      credentials: 'include',
    });
    const json = await res.json();
    if (!res.ok || !json?.success) throw new Error(json?.error?.message || 'Failed');
    return { items: json.data as Array<{
      id: string;
      userId: string;
      title: string;
      message: string;
      type: string;
      audience: 'CUSTOMER' | 'ADMIN';
      relatedBookingId: string | null;
      isRead: boolean;
      createdAt: string;
    }>, unreadCount: Number(json.unreadCount || 0) };
  },
  markRead: (id: string) =>
    request(`/notifications/${id}/read`, { method: 'PATCH' }),
  markAllRead: () =>
    request('/notifications/read-all', { method: 'POST' }),
  delete: (id: string) =>
    request(`/notifications/${id}`, { method: 'DELETE' }),
};

export const reviewsApi = {
  listPublic: () =>
    request<Array<{
      id: string;
      rating: number;
      comment: string | null;
      createdAt: string;
      customer: { fullName: string };
      booking: { occasion: string; carType: string };
    }>>('/reviews'),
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
    body: { bookingStatus: string; assignedTeamId?: string; cancellationReason?: string }
  ) =>
    request<{ booking: ApiBooking }>(`/admin/bookings/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  verifyPayment: (id: string, body: { verified: boolean; notes?: string }) =>
    request(`/admin/payments/${id}/verify`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
};
