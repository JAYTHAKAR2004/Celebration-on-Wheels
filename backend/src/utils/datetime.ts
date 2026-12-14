export const IST_TIMEZONE = 'Asia/Kolkata';
export const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/**
 * Validates that dateStr is YYYY-MM-DD and represents a real calendar date
 * (rejecting e.g. 2026-02-31, non-leap 2026-02-29, 2026-04-31, 2026-13-01).
 */
export function isValidCalendarDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }

  const [y, m, d] = dateStr.split('-').map(Number);
  if (y < 1970 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) {
    return false;
  }

  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Validates strict 24-hour time in HH:mm format (00:00 to 23:59).
 */
export function isValid24HourTime(timeStr: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(timeStr);
}

/**
 * Converts a valid calendar date and 24h time in Asia/Kolkata (UTC+05:30)
 * into an exact UTC Date instant, independent of server host timezone.
 */
export function parseIstDateTime(bookingDate: string, preferredTime: string): Date | null {
  if (!isValidCalendarDate(bookingDate) || !isValid24HourTime(preferredTime)) {
    return null;
  }

  const [y, m, d] = bookingDate.split('-').map(Number);
  const [hh, mm] = preferredTime.split(':').map(Number);

  return new Date(Date.UTC(y, m - 1, d, hh, mm, 0, 0) - IST_OFFSET_MS);
}

/**
 * Returns day of week (0 = Sunday .. 6 = Saturday) for a valid calendar date in IST.
 */
export function getIstDayOfWeek(bookingDate: string): number | null {
  if (!isValidCalendarDate(bookingDate)) {
    return null;
  }

  const [y, m, d] = bookingDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Returns the YYYY-MM-DD calendar date in Asia/Kolkata for the given instant.
 */
export function getTodayIstDateString(now: Date = new Date()): string {
  const istShifted = new Date(now.getTime() + IST_OFFSET_MS);
  const year = istShifted.getUTCFullYear();
  const month = String(istShifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(istShifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
