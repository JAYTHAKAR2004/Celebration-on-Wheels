export type NotificationAudience = 'admin' | 'customer';

export type AdminNotificationType =
  | 'new_booking'
  | 'advance_reported'
  | 'payment_verified'
  | 'booking_confirmed'
  | 'booking_cancelled'
  | 'new_feedback';

export type CustomerNotificationType =
  | 'booking_submitted'
  | 'booking_confirmed'
  | 'payment_verified'
  | 'booking_reminder'
  | 'booking_rescheduled'
  | 'booking_cancelled';

export type NotificationType = AdminNotificationType | CustomerNotificationType;

export interface AppNotification {
  notification_id: string;
  user_id: string;
  audience: NotificationAudience;
  title: string;
  message: string;
  notification_type: NotificationType;
  related_booking_id: string;
  is_read: boolean;
  created_at: string;
  dedupe_key: string;
}

export interface LocalBookingRecord {
  bookingId: string;
  customerName: string;
  customerPhone: string;
  occasion: string;
  packageName: string;
  carType: string;
  bookingDate: string;
  preferredTime: string;
  total: number;
  advance: number;
  upiTransactionId?: string;
  whatsappConsent: boolean;
  status: 'submitted' | 'confirmed' | 'rescheduled' | 'cancelled';
  paymentVerified: boolean;
  createdAt: string;
}

