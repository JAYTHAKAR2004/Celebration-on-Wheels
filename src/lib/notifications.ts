import type {
  AppNotification,
  LocalBookingRecord,
  NotificationAudience,
  NotificationType,
} from '../types/notification';

const NOTIFICATIONS_STORAGE_KEY = 'cow_notifications_v1';
const BOOKINGS_STORAGE_KEY = 'cow_bookings_v1';

function readStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorage<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadNotifications(): AppNotification[] {
  return readStorage<AppNotification[]>(NOTIFICATIONS_STORAGE_KEY, []);
}

export function saveNotifications(items: AppNotification[]): void {
  writeStorage(NOTIFICATIONS_STORAGE_KEY, items);
}

export function loadLocalBookings(): LocalBookingRecord[] {
  return readStorage<LocalBookingRecord[]>(BOOKINGS_STORAGE_KEY, []);
}

export function saveLocalBooking(record: LocalBookingRecord): LocalBookingRecord[] {
  const existing = loadLocalBookings();
  const idx = existing.findIndex((b) => b.bookingId === record.bookingId);
  const next =
    idx >= 0
      ? existing.map((b, i) => (i === idx ? record : b))
      : [record, ...existing];
  writeStorage(BOOKINGS_STORAGE_KEY, next);
  return next;
}

export function addNotification(
  existing: AppNotification[],
  input: {
    user_id: string;
    audience: NotificationAudience;
    title: string;
    message: string;
    notification_type: NotificationType;
    related_booking_id: string;
    dedupe_key?: string;
  }
): { list: AppNotification[]; created: AppNotification | null } {
  const dedupeKey =
    input.dedupe_key ??
    `${input.audience}:${input.notification_type}:${input.related_booking_id}`;

  if (existing.some((n) => n.dedupe_key === dedupeKey)) {
    return { list: existing, created: null };
  }

  const created: AppNotification = {
    notification_id: `NTF-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
    user_id: input.user_id,
    audience: input.audience,
    title: input.title,
    message: input.message,
    notification_type: input.notification_type,
    related_booking_id: input.related_booking_id,
    is_read: false,
    created_at: new Date().toISOString(),
    dedupe_key: dedupeKey,
  };

  const list = [created, ...existing];
  saveNotifications(list);
  return { list, created };
}

export function markNotificationRead(
  existing: AppNotification[],
  notificationId: string
): AppNotification[] {
  const list = existing.map((n) =>
    n.notification_id === notificationId ? { ...n, is_read: true } : n
  );
  saveNotifications(list);
  return list;
}

export function markAllNotificationsRead(
  existing: AppNotification[],
  audience: NotificationAudience
): AppNotification[] {
  const list = existing.map((n) =>
    n.audience === audience ? { ...n, is_read: true } : n
  );
  saveNotifications(list);
  return list;
}

export function deleteNotification(
  existing: AppNotification[],
  notificationId: string
): AppNotification[] {
  const list = existing.filter((n) => n.notification_id !== notificationId);
  saveNotifications(list);
  return list;
}

export function getBrowserNotificationPermission():
  | NotificationPermission
  | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    return await window.Notification.requestPermission();
  } catch {
    return window.Notification.permission;
  }
}

export function triggerAdminBrowserPush(params: {
  customerName: string;
  bookingId: string;
  occasion: string;
  onClick?: (bookingId: string) => void;
}): boolean {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    window.Notification.permission !== 'granted'
  ) {
    return false;
  }

  try {
    const notification = new window.Notification(
      `New Booking: ${params.bookingId}`,
      {
        body: `${params.customerName} submitted a ${params.occasion} booking request.`,
        tag: `booking-${params.bookingId}`,
      }
    );

    notification.onclick = () => {
      window.focus();
      params.onClick?.(params.bookingId);
      notification.close();
    };
    return true;
  } catch {
    return false;
  }
}

export function formatNotificationTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

