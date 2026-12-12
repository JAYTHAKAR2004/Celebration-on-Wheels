import { useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  Check,
  CheckCheck,
  Info,
  Lock,
  MessageCircle,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { BRAND } from '../config/brand';
import { adminApi, type ApiBooking, type ApiUser } from '../lib/api';
import {
  buildWhatsAppUrl,
  parseBookingMessage,
  type ParsedBookingMessage,
} from '../lib/booking';
import {
  formatNotificationTime,
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
} from '../lib/notifications';
import type {
  AdminNotificationType,
  AppNotification,
  LocalBookingRecord,
} from '../types/notification';

interface AdminAndFeedbackModalProps {
  mode: 'admin' | 'feedback' | null;
  onClose: () => void;
  authUser?: ApiUser | null;
  notifications: AppNotification[];
  localBookings: LocalBookingRecord[];
  onMarkRead: (id: string) => void;
  onMarkAllAdminRead: () => void;
  onDeleteNotification: (id: string) => void;
  onStaffAction: (
    bookingId: string,
    action: 'verify_payment' | 'confirm' | 'reschedule' | 'cancel' | 'reminder'
  ) => void;
  onFeedbackSubmitted: (payload: {
    name: string;
    bookingId: string;
    rating: number;
  }) => void;
}

const ADMIN_PASSCODE = import.meta.env.VITE_ADMIN_PASSCODE || 'COW2026';

const ADMIN_CATEGORIES: { id: 'all' | AdminNotificationType; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'new_booking', label: 'New Booking' },
  { id: 'advance_reported', label: 'Advance Reported' },
  { id: 'payment_verified', label: 'Payment Verified' },
  { id: 'booking_confirmed', label: 'Confirmed' },
  { id: 'booking_cancelled', label: 'Cancelled' },
  { id: 'new_feedback', label: 'Feedback' },
];

export function AdminAndFeedbackModal({
  mode,
  onClose,
  authUser = null,
  notifications,
  localBookings,
  onMarkRead,
  onMarkAllAdminRead,
  onDeleteNotification,
  onStaffAction,
  onFeedbackSubmitted,
}: AdminAndFeedbackModalProps) {
  const [passcodeInput, setPasscodeInput] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [authError, setAuthError] = useState('');
  const [adminTab, setAdminTab] = useState<'bookings' | 'notifications'>('bookings');
  const [notifDropdownOpen, setNotifDropdownOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'all' | AdminNotificationType>('all');
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);
  const [pushPerm, setPushPerm] = useState(getBrowserNotificationPermission);
  const [serverBookings, setServerBookings] = useState<ApiBooking[] | null>(null);
  const [serverSummary, setServerSummary] = useState<{
    totalBookings: number;
    pendingBookings: number;
    confirmedBookings: number;
    verifiedRevenueInr: number;
  } | null>(null);

  const isAdminAuthenticated = authUser?.role === 'ADMIN';
  const effectiveUnlocked = unlocked || isAdminAuthenticated;

  useEffect(() => {
    if (mode !== 'admin' || !isAdminAuthenticated) return;
    adminApi
      .dashboard()
      .then((res) => setServerSummary(res.summary))
      .catch(() => {});
    adminApi
      .listBookings()
      .then((items) => setServerBookings(items))
      .catch(() => {});
  }, [mode, isAdminAuthenticated]);

  // WhatsApp Parser state
  const [rawMessage, setRawMessage] = useState('');
  const [parsed, setParsed] = useState<ParsedBookingMessage | null>(null);

  // Feedback state
  const [rating, setRating] = useState(5);
  const [fbName, setFbName] = useState('');
  const [fbBookingId, setFbBookingId] = useState('');
  const [fbComments, setFbComments] = useState('');

  if (!mode) return null;

  const adminNotifications = notifications.filter((n) => n.audience === 'admin');
  const unreadAdminCount = adminNotifications.filter((n) => !n.is_read).length;
  const filteredAdminNotifications = adminNotifications.filter(
    (n) => categoryFilter === 'all' || n.notification_type === categoryFilter
  );

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (passcodeInput.trim() === ADMIN_PASSCODE) {
      setUnlocked(true);
      setAuthError('');
    } else {
      setAuthError('Invalid passcode.');
    }
  };

  const handleEnableBrowserPush = async () => {
    const result = await requestBrowserNotificationPermission();
    setPushPerm(result);
  };

  const handleParse = () => {
    setParsed(parseBookingMessage(rawMessage));
  };

  const cleanCustomerPhone = parsed?.customerPhone?.replace(/\D/g, '') || '';
  const whatsappTargetPhone = cleanCustomerPhone.startsWith('91')
    ? cleanCustomerPhone
    : cleanCustomerPhone.length === 10
      ? `91${cleanCustomerPhone}`
      : BRAND.whatsappNumber;

  const confirmReplyUrl = parsed
    ? buildWhatsAppUrl(
        `Hello ${parsed.customerName || 'there'}, your ${BRAND.name} booking (${
          parsed.bookingId || 'COW'
        }) for ${parsed.date || 'your selected date'} at ${
          parsed.time || 'your slot'
        } is *CONFIRMED*! Our doorstep styling team will reach you on time.`,
        whatsappTargetPhone
      )
    : '#';

  const feedbackRequestUrl = parsed
    ? buildWhatsAppUrl(
        `Hello ${parsed.customerName || 'there'}, thank you for celebrating with ${
          BRAND.name
        } (${parsed.bookingId || 'COW'})! We would love your 5-star feedback—please share how your car decoration experience went.`,
        whatsappTargetPhone
      )
    : '#';

  const feedbackSubmitUrl = buildWhatsAppUrl(
    `*CUSTOMER FEEDBACK — ${BRAND.name.toUpperCase()}*\n• Rating: ${'★'.repeat(
      rating
    )}${'☆'.repeat(5 - rating)} (${rating}/5)\n• Name: ${
      fbName.trim() || 'Not provided'
    }\n• Booking ID: ${fbBookingId.trim() || 'Not provided'}\n• Comments: ${
      fbComments.trim() || 'No additional comments'
    }`
  );

  const selectedLocalBooking = localBookings.find(
    (b) => b.bookingId === selectedBookingId
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl bg-[#151515] border border-white/15 rounded-xl p-6 md:p-8 text-[#F5F1E9] max-h-[90vh] overflow-y-auto"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between pb-4 border-b border-white/10 mb-6 gap-4">
          <div>
            <p className="font-mono-tech text-[11px] uppercase tracking-[0.2em] text-[#C7A56B]">
              {mode === 'admin' ? 'Staff Dispatch & Notification Desk' : 'Share Your Experience'}
            </p>
            <h3 className="font-serif-display text-2xl font-semibold mt-0.5">
              {mode === 'admin' ? 'Admin Dashboard' : 'Customer Feedback'}
            </h3>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Admin Notification Bell + Dropdown */}
            {mode === 'admin' && effectiveUnlocked && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifDropdownOpen((v) => !v)}
                  aria-label={`Admin notifications (${unreadAdminCount} unread)`}
                  className="relative h-9 w-9 rounded-full bg-[#0B0B0B] border border-white/15 hover:border-[#C7A56B] flex items-center justify-center cursor-pointer"
                >
                  <Bell className="h-4 w-4 text-[#F5F1E9]" />
                  {unreadAdminCount > 0 && (
                    <span className="absolute -top-1 -right-1 h-4 min-w-4 px-1 rounded-full bg-[#C7A56B] text-[#0B0B0B] font-mono-tech text-[10px] font-bold flex items-center justify-center">
                      {unreadAdminCount}
                    </span>
                  )}
                </button>

                {notifDropdownOpen && (
                  <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl bg-[#0B0B0B] border border-white/15 shadow-2xl z-50 overflow-hidden">
                    <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
                      <span className="text-xs font-semibold">
                        Recent Alerts ({unreadAdminCount} unread)
                      </span>
                      <div className="flex items-center gap-3">
                        {unreadAdminCount > 0 && (
                          <button
                            type="button"
                            onClick={onMarkAllAdminRead}
                            className="text-[11px] text-[#C7A56B] hover:underline cursor-pointer"
                          >
                            Mark all read
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setNotifDropdownOpen(false);
                            setAdminTab('notifications');
                          }}
                          className="text-[11px] text-[#858585] hover:text-[#F5F1E9] cursor-pointer"
                        >
                          Full history
                        </button>
                      </div>
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-white/5">
                      {adminNotifications.length === 0 ? (
                        <div className="p-5 text-center text-xs text-[#858585]">
                          No admin notifications yet.
                        </div>
                      ) : (
                        adminNotifications.slice(0, 6).map((n) => (
                          <div
                            key={n.notification_id}
                            onClick={() => {
                              onMarkRead(n.notification_id);
                              setSelectedBookingId(n.related_booking_id);
                              setNotifDropdownOpen(false);
                            }}
                            className={`p-3.5 text-xs cursor-pointer hover:bg-white/5 ${
                              n.is_read ? '' : 'bg-[#C7A56B]/8'
                            }`}
                          >
                            <div className="flex justify-between text-[10px] text-[#C7A56B] font-mono-tech">
                              <span>{n.related_booking_id}</span>
                              <span className="text-[#858585]">
                                {formatNotificationTime(n.created_at)}
                              </span>
                            </div>
                            <div className="font-medium mt-0.5">{n.title}</div>
                            <div className="text-[#858585] mt-0.5 line-clamp-2">
                              {n.message}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="h-9 w-9 rounded-full bg-[#0B0B0B] border border-white/10 flex items-center justify-center hover:border-[#C7A56B] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {mode === 'admin' ? (
          !effectiveUnlocked ? (
            <form onSubmit={handleUnlock} className="space-y-4">
              <div className="p-4 rounded-lg bg-[#0B0B0B] border border-white/10 text-xs text-[#858585] flex items-start gap-3">
                <Lock className="h-4 w-4 text-[#C7A56B] shrink-0 mt-0.5" />
                <span>
                  Frontend prototype: stores notifications & locally submitted bookings in{' '}
                  <code>localStorage</code>. Cross-device persistence, automated WhatsApp
                  Cloud API delivery receipts, and payment gateway webhooks require a
                  backend. Default demo passcode:{' '}
                  <code className="text-[#F5F1E9]">COW2026</code>
                </span>
              </div>
              <div>
                <label className="block text-xs uppercase tracking-wider text-[#858585] mb-2">
                  Admin Passcode
                </label>
                <input
                  type="password"
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Enter passcode"
                  className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-4 py-3 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                />
                {authError && <p className="text-xs text-red-400 mt-1.5">{authError}</p>}
              </div>
              <button
                type="submit"
                className="px-6 py-3 rounded-lg bg-[#C7A56B] text-[#0B0B0B] text-sm font-semibold cursor-pointer"
              >
                Unlock Admin Desk
              </button>
            </form>
          ) : (
            <div className="space-y-6">
              {/* Top Bar: Tabs + Browser Push Permission */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-lg bg-[#0B0B0B] p-1 border border-white/10">
                  <button
                    type="button"
                    onClick={() => setAdminTab('bookings')}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                      adminTab === 'bookings'
                        ? 'bg-[#C7A56B] text-[#0B0B0B]'
                        : 'text-[#858585] hover:text-[#F5F1E9]'
                    }`}
                  >
                    Bookings & Parser ({localBookings.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdminTab('notifications')}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                      adminTab === 'notifications'
                        ? 'bg-[#C7A56B] text-[#0B0B0B]'
                        : 'text-[#858585] hover:text-[#F5F1E9]'
                    }`}
                  >
                    Notification History ({adminNotifications.length})
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleEnableBrowserPush}
                  disabled={pushPerm === 'granted' || pushPerm === 'unsupported'}
                  className={`px-3.5 py-2 rounded-lg border text-xs inline-flex items-center gap-2 ${
                    pushPerm === 'granted'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : pushPerm === 'denied' || pushPerm === 'unsupported'
                        ? 'border-white/10 text-[#858585]'
                        : 'border-[#C7A56B] text-[#C7A56B] hover:bg-[#C7A56B]/10 cursor-pointer'
                  }`}
                >
                  <BellRing className="h-3.5 w-3.5" />
                  <span>
                    {pushPerm === 'granted'
                      ? 'Browser Alerts Enabled'
                      : pushPerm === 'denied'
                        ? 'Browser Alerts Blocked'
                        : pushPerm === 'unsupported'
                          ? 'Push Unsupported'
                          : 'Enable Browser Alerts'}
                  </span>
                </button>
              </div>

              {adminTab === 'notifications' ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {ADMIN_CATEGORIES.map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setCategoryFilter(cat.id)}
                          className={`px-2.5 py-1 rounded-full text-[11px] cursor-pointer ${
                            categoryFilter === cat.id
                              ? 'bg-[#C7A56B] text-[#0B0B0B] font-medium'
                              : 'bg-[#0B0B0B] text-[#858585] border border-white/10'
                          }`}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>

                    {unreadAdminCount > 0 && (
                      <button
                        type="button"
                        onClick={onMarkAllAdminRead}
                        className="text-xs text-[#C7A56B] hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        Mark all as read
                      </button>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    {filteredAdminNotifications.length === 0 ? (
                      <div className="p-6 rounded-lg bg-[#0B0B0B] border border-white/10 text-center text-xs text-[#858585]">
                        No notifications in this category yet.
                      </div>
                    ) : (
                      filteredAdminNotifications.map((n) => (
                        <div
                          key={n.notification_id}
                          className={`p-4 rounded-lg border text-xs ${
                            n.is_read
                              ? 'bg-[#0B0B0B] border-white/10'
                              : 'bg-[#C7A56B]/8 border-[#C7A56B]/40'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                            <span className="font-mono-tech text-[10px] uppercase tracking-wider text-[#C7A56B]">
                              {n.notification_type.replace('_', ' ')} ·{' '}
                              {n.related_booking_id}
                            </span>
                            <span className="text-[11px] text-[#858585]">
                              {formatNotificationTime(n.created_at)}
                            </span>
                          </div>
                          <div className="font-semibold text-sm text-[#F5F1E9]">
                            {n.title}
                          </div>
                          <p className="text-[#858585] mt-1">{n.message}</p>
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedBookingId(n.related_booking_id);
                                setAdminTab('bookings');
                              }}
                              className="text-[11px] text-[#F5F1E9] underline cursor-pointer"
                            >
                              View Booking
                            </button>
                            <div className="flex items-center gap-3">
                              {!n.is_read && (
                                <button
                                  type="button"
                                  onClick={() => onMarkRead(n.notification_id)}
                                  className="text-[11px] text-[#C7A56B] hover:underline inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Check className="h-3 w-3" /> Mark as read
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onDeleteNotification(n.notification_id)}
                                className="text-[11px] text-[#858585] hover:text-red-400 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" /> Delete
                              </button>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-6">
                  {/* Live Database Bookings & KPIs (when signed in as ADMIN) */}
                  {isAdminAuthenticated && serverSummary && (
                    <div className="space-y-3">
                      <h4 className="font-mono-tech text-xs uppercase tracking-widest text-[#C7A56B]">
                        PostgreSQL Admin Overview
                      </h4>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div className="p-3 rounded-lg bg-[#0B0B0B] border border-white/10">
                          <div className="text-[#858585]">Total</div>
                          <div className="font-mono-tech text-lg mt-0.5">
                            {serverSummary.totalBookings}
                          </div>
                        </div>
                        <div className="p-3 rounded-lg bg-[#0B0B0B] border border-white/10">
                          <div className="text-[#858585]">Pending</div>
                          <div className="font-mono-tech text-lg text-amber-300 mt-0.5">
                            {serverSummary.pendingBookings}
                          </div>
                        </div>
                        <div className="p-3 rounded-lg bg-[#0B0B0B] border border-white/10">
                          <div className="text-[#858585]">Confirmed</div>
                          <div className="font-mono-tech text-lg text-emerald-300 mt-0.5">
                            {serverSummary.confirmedBookings}
                          </div>
                        </div>
                        <div className="p-3 rounded-lg bg-[#0B0B0B] border border-white/10">
                          <div className="text-[#858585]">Verified Revenue</div>
                          <div className="font-mono-tech text-lg text-[#C7A56B] mt-0.5">
                            ₹{serverSummary.verifiedRevenueInr}
                          </div>
                        </div>
                      </div>

                      {serverBookings && serverBookings.length > 0 && (
                        <div className="space-y-2.5 pt-2">
                          {serverBookings.slice(0, 8).map((sb) => (
                            <div
                              key={sb.id}
                              className="p-3.5 rounded-lg bg-[#0B0B0B] border border-white/10 text-xs space-y-2"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <span className="font-mono-tech text-[#C7A56B] font-semibold">
                                    {sb.bookingNumber}
                                  </span>{' '}
                                  · {sb.customer?.fullName} ({sb.customer?.phone})
                                </div>
                                <span className="px-2 py-0.5 rounded bg-white/10 font-mono-tech text-[10px]">
                                  {sb.bookingStatus} · {sb.paymentStatus}
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {sb.bookingStatus === 'PENDING' && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const res = await adminApi.updateBookingStatus(sb.id, {
                                        bookingStatus: 'CONFIRMED',
                                      });
                                      setServerBookings((prev) =>
                                        prev
                                          ? prev.map((item) =>
                                              item.id === sb.id ? { ...item, ...res.booking } : item
                                            )
                                          : prev
                                      );
                                    }}
                                    className="px-3 py-1 rounded bg-[#C7A56B] text-[#0B0B0B] font-semibold cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                )}
                                {sb.payments?.some((p) => p.status === 'ADVANCE_PENDING') && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const pendingP = sb.payments!.find(
                                        (p) => p.status === 'ADVANCE_PENDING'
                                      );
                                      if (!pendingP) return;
                                      await adminApi.verifyPayment(pendingP.id, { verified: true });
                                      const refreshed = await adminApi.listBookings();
                                      setServerBookings(refreshed);
                                    }}
                                    className="px-3 py-1 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 cursor-pointer"
                                  >
                                    Verify Payment
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Locally Recorded Bookings (from this browser) */}
                  {localBookings.length > 0 && (
                    <div className="space-y-3">
                      <h4 className="font-mono-tech text-xs uppercase tracking-widest text-[#C7A56B]">
                        Submitted Bookings (This Browser)
                      </h4>
                      <div className="space-y-3">
                        {localBookings.map((b) => {
                          const isHighlighted = selectedLocalBooking?.bookingId === b.bookingId;
                          return (
                            <div
                              key={b.bookingId}
                              className={`p-4 rounded-lg bg-[#0B0B0B] border text-xs space-y-3 ${
                                isHighlighted ? 'border-[#C7A56B]' : 'border-white/10'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <span className="font-mono-tech text-[#C7A56B] font-semibold">
                                    {b.bookingId}
                                  </span>{' '}
                                  · <span className="font-medium">{b.customerName}</span> (
                                  {b.customerPhone})
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="px-2 py-0.5 rounded bg-white/10 uppercase font-mono-tech text-[10px]">
                                    {b.status}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 rounded font-mono-tech text-[10px] ${
                                      b.paymentVerified
                                        ? 'bg-emerald-500/20 text-emerald-300'
                                        : 'bg-amber-500/15 text-amber-300'
                                    }`}
                                  >
                                    {b.paymentVerified
                                      ? 'Staff Verified'
                                      : 'Payment Unverified'}
                                  </span>
                                </div>
                              </div>

                              <div className="text-[#858585]">
                                {b.occasion} · {b.packageName} ({b.carType.toUpperCase()}) ·{' '}
                                {b.bookingDate} {b.preferredTime} · Advance ₹{b.advance}
                                {b.upiTransactionId ? ` · UTR: ${b.upiTransactionId}` : ''}
                              </div>

                              <div className="flex flex-wrap gap-2 pt-1">
                                {!b.paymentVerified && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onStaffAction(b.bookingId, 'verify_payment')
                                    }
                                    className="px-3 py-1.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/30 cursor-pointer"
                                  >
                                    Verify Payment (Staff)
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onStaffAction(b.bookingId, 'confirm')}
                                  className="px-3 py-1.5 rounded bg-[#C7A56B] text-[#0B0B0B] font-semibold cursor-pointer"
                                >
                                  Confirm Booking
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onStaffAction(b.bookingId, 'reminder')}
                                  className="px-3 py-1.5 rounded border border-white/15 hover:border-[#C7A56B] cursor-pointer"
                                >
                                  Queue Reminder
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onStaffAction(b.bookingId, 'reschedule')}
                                  className="px-3 py-1.5 rounded border border-white/15 hover:border-[#C7A56B] cursor-pointer"
                                >
                                  Mark Rescheduled
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onStaffAction(b.bookingId, 'cancel')}
                                  className="px-3 py-1.5 rounded border border-red-500/30 text-red-300 hover:bg-red-500/10 cursor-pointer"
                                >
                                  Cancel Booking
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* WhatsApp Message Parser */}
                  <div className="space-y-4 pt-2 border-t border-white/10">
                    <div>
                      <label className="block text-xs uppercase tracking-wider text-[#858585] mb-2">
                        Paste Incoming WhatsApp Booking Message
                      </label>
                      <textarea
                        rows={4}
                        value={rawMessage}
                        onChange={(e) => setRawMessage(e.target.value)}
                        placeholder="Paste the COW-XXXXXX booking message here..."
                        className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-4 py-3 text-xs font-mono-tech text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleParse}
                      className="px-5 py-2.5 rounded-lg bg-[#C7A56B] text-[#0B0B0B] text-xs font-semibold uppercase tracking-wider cursor-pointer"
                    >
                      Extract Booking Details
                    </button>

                    {parsed && (
                      <div className="p-5 rounded-lg bg-[#0B0B0B] border border-white/10 space-y-3 text-xs">
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <span className="text-[#858585]">Booking ID:</span>{' '}
                            <span className="font-mono-tech text-[#C7A56B]">
                              {parsed.bookingId || '—'}
                            </span>
                          </div>
                          <div>
                            <span className="text-[#858585]">Customer:</span>{' '}
                            <span>{parsed.customerName || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[#858585]">Phone:</span>{' '}
                            <span>{parsed.customerPhone || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[#858585]">Occasion:</span>{' '}
                            <span>
                              {parsed.occasion || '—'} ({parsed.packageName || '—'})
                            </span>
                          </div>
                          <div>
                            <span className="text-[#858585]">Slot:</span>{' '}
                            <span>
                              {parsed.date || '—'} {parsed.time || ''}
                            </span>
                          </div>
                          <div>
                            <span className="text-[#858585]">Total / Advance:</span>{' '}
                            <span>
                              {parsed.total || '—'} / {parsed.advance || '—'}
                            </span>
                          </div>
                        </div>

                        <div className="pt-3 border-t border-white/10 flex flex-wrap gap-3">
                          <a
                            href={confirmReplyUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-4 py-2.5 rounded-lg bg-[#25D366] text-[#0B0B0B] font-semibold inline-flex items-center gap-1.5"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            Open WhatsApp Confirmation
                          </a>
                          <a
                            href={feedbackRequestUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-4 py-2.5 rounded-lg border border-white/20 text-[#F5F1E9] hover:border-[#C7A56B] inline-flex items-center gap-1.5"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            Open Feedback Request
                          </a>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="p-3.5 rounded-lg bg-[#0B0B0B] border border-white/10 flex items-start gap-2.5 text-[11px] text-[#858585]">
                <Info className="h-4 w-4 text-[#C7A56B] shrink-0 mt-0.5" />
                <span>
                  Backend Integration Note: This frontend prototype persists bookings &
                  notifications in <code>localStorage</code>. Automated WhatsApp Cloud API
                  delivery receipts, scheduled reminders, and payment gateway webhook
                  verification require a backend server and database.
                </span>
              </div>
            </div>
          )
        ) : (
          <div className="space-y-5">
            <p className="text-xs text-[#858585]">
              Submit your review directly to {BRAND.name} via WhatsApp (no automated
              database storage is claimed).
            </p>

            <div>
              <label className="block text-xs uppercase tracking-wider text-[#858585] mb-2">
                Rating
              </label>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    className="p-1 cursor-pointer"
                    aria-label={`Rate ${star} stars`}
                  >
                    <Star
                      className={`h-6 w-6 ${
                        star <= rating
                          ? 'fill-[#C7A56B] text-[#C7A56B]'
                          : 'text-[#858585]'
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs uppercase tracking-wider text-[#858585] mb-1.5">
                  Your Name
                </label>
                <input
                  type="text"
                  value={fbName}
                  onChange={(e) => setFbName(e.target.value)}
                  placeholder="Full name"
                  className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-3.5 py-2.5 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                />
              </div>
              <div>
                <label className="block text-xs uppercase tracking-wider text-[#858585] mb-1.5">
                  Booking ID (Optional)
                </label>
                <input
                  type="text"
                  value={fbBookingId}
                  onChange={(e) => setFbBookingId(e.target.value)}
                  placeholder="COW-XXXXXX"
                  className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-3.5 py-2.5 text-sm font-mono-tech text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs uppercase tracking-wider text-[#858585] mb-1.5">
                Comments
              </label>
              <textarea
                rows={3}
                value={fbComments}
                onChange={(e) => setFbComments(e.target.value)}
                placeholder="Tell us about your doorstep car decoration experience..."
                className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-3.5 py-2.5 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
              />
            </div>

            <a
              href={feedbackSubmitUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                onFeedbackSubmitted({
                  name: fbName.trim() || 'Customer',
                  bookingId: fbBookingId.trim() || 'FEEDBACK',
                  rating,
                })
              }
              className="w-full py-3 rounded-lg bg-[#25D366] hover:bg-[#22C35E] text-[#0B0B0B] text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
            >
              <MessageCircle className="h-4 w-4" />
              <span>Submit Feedback via WhatsApp</span>
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
