import { useState } from 'react';
import { Bell, Check, CheckCheck, Info, Trash2, X } from 'lucide-react';
import { formatNotificationTime } from '../lib/notifications';
import type { AppNotification } from '../types/notification';

interface CustomerNotificationsDrawerProps {
  notifications: AppNotification[];
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onDelete: (id: string) => void;
}

const TYPE_LABELS: Record<string, string> = {
  booking_submitted: 'Submitted',
  booking_confirmed: 'Confirmed',
  payment_verified: 'Payment Verified',
  booking_reminder: 'Reminder',
  booking_rescheduled: 'Rescheduled',
  booking_cancelled: 'Cancelled',
};

export function CustomerNotificationsDrawer({
  notifications,
  onMarkRead,
  onMarkAllRead,
  onDelete,
}: CustomerNotificationsDrawerProps) {
  const [open, setOpen] = useState(false);
  const customerItems = notifications.filter((n) => n.audience === 'customer');
  const unreadCount = customerItems.filter((n) => !n.is_read).length;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Customer notifications (${unreadCount} unread)`}
        className="relative h-9 w-9 rounded-full border border-white/15 bg-[#151515] hover:border-[#C7A56B] text-[#F5F1E9] flex items-center justify-center transition-colors cursor-pointer"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 h-4 min-w-4 px-1 rounded-full bg-[#C7A56B] text-[#0B0B0B] font-mono-tech text-[10px] font-bold flex items-center justify-center">
            {unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-3 w-80 sm:w-96 rounded-xl bg-[#151515] border border-white/15 shadow-2xl z-50 overflow-hidden">
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between bg-[#0B0B0B]">
            <div>
              <p className="text-xs font-semibold text-[#F5F1E9]">
                Your Booking Updates
              </p>
              <p className="text-[10px] text-[#858585]">
                {unreadCount} unread · Stored locally in browser
              </p>
            </div>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="text-[11px] text-[#C7A56B] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  Mark all
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
                className="p-1 text-[#858585] hover:text-[#F5F1E9] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-white/5">
            {customerItems.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#858585]">
                No booking notifications yet. Submit a booking to track updates here.
              </div>
            ) : (
              customerItems.map((n) => (
                <div
                  key={n.notification_id}
                  className={`p-4 text-xs transition-colors ${
                    n.is_read ? 'bg-[#151515]' : 'bg-[#C7A56B]/8'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-mono-tech text-[10px] uppercase tracking-wider text-[#C7A56B]">
                      {TYPE_LABELS[n.notification_type] ?? n.notification_type} ·{' '}
                      {n.related_booking_id}
                    </span>
                    <span className="text-[10px] text-[#858585]">
                      {formatNotificationTime(n.created_at)}
                    </span>
                  </div>
                  <p className="font-medium text-[#F5F1E9]">{n.title}</p>
                  <p className="text-[#858585] mt-1 leading-relaxed">{n.message}</p>
                  <div className="mt-2.5 flex items-center justify-end gap-3">
                    {!n.is_read && (
                      <button
                        type="button"
                        onClick={() => onMarkRead(n.notification_id)}
                        className="text-[11px] text-[#C7A56B] hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="h-3 w-3" /> Mark read
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDelete(n.notification_id)}
                      className="text-[11px] text-[#858585] hover:text-red-400 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" /> Delete
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="px-4 py-2.5 bg-[#0B0B0B] border-t border-white/10 flex items-start gap-2 text-[10px] text-[#858585]">
            <Info className="h-3.5 w-3.5 text-[#C7A56B] shrink-0 mt-0.5" />
            <span>
              Frontend prototype: cross-device push & verified WhatsApp delivery
              receipts require a backend with WhatsApp Cloud API.
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

