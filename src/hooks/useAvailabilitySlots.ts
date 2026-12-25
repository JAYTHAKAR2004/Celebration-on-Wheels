import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError, availabilityApi } from '../lib/api';
import { createLatestRequestGuard } from '../lib/booking-flow';
import type { ApiAvailabilitySlot } from '../types/api';

export interface UseAvailabilitySlotsResult {
  slots: ApiAvailabilitySlot[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<ApiAvailabilitySlot[] | null>;
}

export function useAvailabilitySlots(bookingDate: string): UseAvailabilitySlotsResult {
  const [slots, setSlots] = useState<ApiAvailabilitySlot[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const guardRef = useRef(createLatestRequestGuard());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      guardRef.current.invalidate();
    };
  }, []);

  const fetchSlots = useCallback(async (targetDate: string): Promise<ApiAvailabilitySlot[] | null> => {
    if (!targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      guardRef.current.invalidate();
      setSlots([]);
      setError(null);
      setLoading(false);
      return null;
    }

    const reqId = guardRef.current.next();
    setLoading(true);
    setError(null);

    try {
      const res = await availabilityApi.getSlots(targetDate);
      if (!mountedRef.current || !guardRef.current.isLatest(reqId)) {
        return null;
      }
      setSlots(res.slots);
      return res.slots;
    } catch (err: unknown) {
      if (!mountedRef.current || !guardRef.current.isLatest(reqId)) {
        return null;
      }
      setSlots([]);
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to check live slot availability. Please try again.'
      );
      return null;
    } finally {
      if (mountedRef.current && guardRef.current.isLatest(reqId)) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void fetchSlots(bookingDate);
  }, [bookingDate, fetchSlots]);

  const refresh = useCallback(() => fetchSlots(bookingDate), [bookingDate, fetchSlots]);

  return { slots, loading, error, refresh };
}
