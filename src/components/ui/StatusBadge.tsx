import type { BookingStatus, PaymentStatus, RefundStatus } from '../../types/api';

const BOOKING_STATUS_STYLES: Record<BookingStatus, { label: string; className: string }> = {
  PENDING: {
    label: 'Pending',
    className: 'border-[#C7A56B]/40 bg-[#C7A56B]/10 text-[#C7A56B]',
  },
  CONFIRMED: {
    label: 'Confirmed',
    className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  },
  ASSIGNED: {
    label: 'Team Assigned',
    className: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
  },
  IN_PROGRESS: {
    label: 'In Progress',
    className: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  },
  COMPLETED: {
    label: 'Completed',
    className: 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200',
  },
  CANCELLED: {
    label: 'Cancelled',
    className: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  },
};

const PAYMENT_STATUS_STYLES: Record<PaymentStatus, { label: string; className: string }> = {
  UNPAID: {
    label: 'Unpaid',
    className: 'border-white/20 bg-white/5 text-[#858585]',
  },
  ADVANCE_PENDING: {
    label: 'Advance Pending',
    className: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  },
  ADVANCE_PAID: {
    label: 'Advance Paid',
    className: 'border-[#C7A56B]/50 bg-[#C7A56B]/15 text-[#C7A56B]',
  },
  PARTIALLY_PAID: {
    label: 'Partially Paid',
    className: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
  },
  PAID: {
    label: 'Paid in Full',
    className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  },
  REFUNDED: {
    label: 'Refunded',
    className: 'border-purple-400/40 bg-purple-500/10 text-purple-200',
  },
  FAILED: {
    label: 'Payment Failed',
    className: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  },
};

const REFUND_STATUS_STYLES: Record<RefundStatus, { label: string; className: string }> = {
  INITIATED: {
    label: 'Initiated',
    className: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  },
  PENDING: {
    label: 'Processing',
    className: 'border-[#C7A56B]/40 bg-[#C7A56B]/10 text-[#C7A56B]',
  },
  PROCESSED: {
    label: 'Refunded',
    className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  },
  FAILED: {
    label: 'Refund Failed',
    className: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  },
};

const BASE_BADGE =
  'inline-flex items-center border px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-[0.14em]';

export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  const meta = BOOKING_STATUS_STYLES[status] ?? {
    label: status,
    className: 'border-white/20 bg-white/5 text-[#F5F1E9]',
  };
  return (
    <span className={`${BASE_BADGE} ${meta.className}`} data-status={status}>
      {meta.label}
    </span>
  );
}

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  const meta = PAYMENT_STATUS_STYLES[status] ?? {
    label: status,
    className: 'border-white/20 bg-white/5 text-[#F5F1E9]',
  };
  return (
    <span className={`${BASE_BADGE} ${meta.className}`} data-status={status}>
      {meta.label}
    </span>
  );
}

export function RefundStatusBadge({ status }: { status: RefundStatus }) {
  const meta = REFUND_STATUS_STYLES[status] ?? {
    label: status,
    className: 'border-white/20 bg-white/5 text-[#F5F1E9]',
  };
  return (
    <span className={`${BASE_BADGE} ${meta.className}`} data-status={status}>
      {meta.label}
    </span>
  );
}
