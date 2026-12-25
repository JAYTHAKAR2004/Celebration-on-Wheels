import { AlertCircle, CheckCircle2, Inbox, Loader2, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';

export function LoadingState({
  label = 'Loading…',
  compact = false,
}: {
  label?: string;
  compact?: boolean;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center justify-center gap-3 text-[#F5F1E9]/80 ${
        compact ? 'py-4 text-xs' : 'border border-white/10 bg-[#151515] px-6 py-10 text-sm'
      }`}
    >
      <Loader2 className="h-4 w-4 animate-spin text-[#C7A56B]" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="border border-rose-500/30 bg-rose-950/20 px-5 py-4 text-sm text-rose-100"
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
        <div className="flex-1 space-y-1">
          <p className="font-medium text-rose-200">{title}</p>
          <p className="text-xs text-rose-200/80">{message}</p>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 border border-rose-400/40 px-3 py-1.5 text-xs uppercase tracking-[0.14em] text-rose-100 transition hover:bg-rose-500/20"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        )}
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center border border-white/10 bg-[#151515] px-6 py-10 text-center">
      <Inbox className="mb-3 h-6 w-6 text-[#C7A56B]/70" aria-hidden="true" />
      <p className="text-sm font-medium text-[#F5F1E9]">{title}</p>
      {description && (
        <p className="mt-1 max-w-md text-xs text-[#858585]">{description}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function SuccessBanner({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-start gap-3 border border-emerald-500/35 bg-emerald-950/25 px-5 py-4 text-sm text-emerald-100"
    >
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
      <div className="space-y-0.5">
        <p className="font-medium text-emerald-200">{title}</p>
        {description && (
          <p className="text-xs text-emerald-200/80">{description}</p>
        )}
      </div>
    </div>
  );
}
