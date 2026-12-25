import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiClientError, bookingsApi } from '../lib/api';
import {
  createLatestRequestGuard,
  type QuoteRequestDto,
} from '../lib/booking-flow';
import type { ApiPricingBreakdown } from '../types/api';

export interface UseBookingQuoteResult {
  quote: ApiPricingBreakdown | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

/**
 * Fetches server-authoritative booking quotations from POST /api/v1/bookings/quote.
 * Protects against out-of-order stale responses and clears stale quotes on input change or error.
 */
export function useBookingQuote(
  payload: QuoteRequestDto | null
): UseBookingQuoteResult {
  const [quote, setQuote] = useState<ApiPricingBreakdown | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const guardRef = useRef(createLatestRequestGuard());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      guardRef.current.invalidate();
    };
  }, []);

  const payloadKey = useMemo(
    () => (payload ? JSON.stringify(payload) : null),
    [payload]
  );

  useEffect(() => {
    if (!payload || !payloadKey) {
      guardRef.current.invalidate();
      setQuote(null);
      setError(null);
      setLoading(false);
      return;
    }

    const reqId = guardRef.current.next();
    setLoading(true);
    setError(null);
    // Clear stale quote so an outdated price is never presented as authoritative
    setQuote(null);

    const timer = setTimeout(() => {
      bookingsApi
        .quote(payload)
        .then((res) => {
          if (!mountedRef.current || !guardRef.current.isLatest(reqId)) {
            return;
          }
          setQuote(res.pricing);
          setError(null);
        })
        .catch((err: unknown) => {
          if (!mountedRef.current || !guardRef.current.isLatest(reqId)) {
            return;
          }
          setQuote(null);
          setError(
            err instanceof ApiClientError
              ? err.message
              : 'Unable to calculate live quotation. Please retry.'
          );
        })
        .finally(() => {
          if (mountedRef.current && guardRef.current.isLatest(reqId)) {
            setLoading(false);
          }
        });
    }, 120);

    return () => {
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payloadKey, retryTick]);

  const refresh = useCallback(() => {
    setRetryTick((n) => n + 1);
  }, []);

  return { quote, loading, error, refresh };
}
