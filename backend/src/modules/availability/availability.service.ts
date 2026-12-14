import type { AvailabilitySlot, Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { AvailabilityError } from '../../utils/errors';

export const OPERATING_SLOTS = [
  { startTime: '09:00', endTime: '12:00', maxBookings: 3 },
  { startTime: '12:00', endTime: '15:00', maxBookings: 3 },
  { startTime: '15:00', endTime: '18:00', maxBookings: 3 },
  { startTime: '18:00', endTime: '21:00', maxBookings: 3 },
  { startTime: '21:00', endTime: '23:59', maxBookings: 2 },
  { startTime: '00:00', endTime: '06:00', maxBookings: 2 },
] as const;

export function toDateOnlyUtc(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

export function findSlotWindowForTime(preferredTime: string): {
  startTime: string;
  endTime: string;
  maxBookings: number;
} {
  for (const s of OPERATING_SLOTS) {
    if (preferredTime >= s.startTime && preferredTime < s.endTime) {
      return { ...s };
    }
  }
  // 06:00 - 08:59 early morning window
  if (preferredTime >= '06:00' && preferredTime < '09:00') {
    return { startTime: '06:00', endTime: '09:00', maxBookings: 2 };
  }
  return { startTime: '21:00', endTime: '23:59', maxBookings: 2 };
}

export async function getAvailabilityForDate(dateStr: string) {
  const dateOnly = toDateOnlyUtc(dateStr);
  const slots = await prisma.availabilitySlot.findMany({
    where: { date: dateOnly },
    orderBy: { startTime: 'asc' },
  });

  if (slots.length === 0) {
    return OPERATING_SLOTS.map((s) => ({
      date: dateStr,
      startTime: s.startTime,
      endTime: s.endTime,
      maxBookings: s.maxBookings,
      currentBookings: 0,
      remainingCapacity: s.maxBookings,
      isActive: true,
      isBlackout: false,
      isAvailable: true,
    }));
  }

  return slots.map((s) => ({
    id: s.id,
    date: dateStr,
    startTime: s.startTime,
    endTime: s.endTime,
    maxBookings: s.maxBookings,
    currentBookings: s.currentBookings,
    remainingCapacity: Math.max(0, s.maxBookings - s.currentBookings),
    isActive: s.isActive,
    isBlackout: s.isBlackout,
    blackoutReason: s.blackoutReason,
    isAvailable: s.isActive && !s.isBlackout && s.currentBookings < s.maxBookings,
  }));
}

/**
 * Atomically reserves an availability slot inside a Prisma transaction
 * to prevent double-booking under concurrent requests.
 */
export async function reserveAvailabilitySlotTx(
  tx: Prisma.TransactionClient,
  dateStr: string,
  preferredTime: string,
  slotId?: string
): Promise<AvailabilitySlot> {
  const dateOnly = toDateOnlyUtc(dateStr);

  // Check if any blackout covers the entire date or matching window
  const existingSlots = await tx.availabilitySlot.findMany({
    where: { date: dateOnly },
    orderBy: { startTime: 'asc' },
  });

  let targetSlot: AvailabilitySlot | undefined;

  if (slotId) {
    targetSlot = existingSlots.find((s) => s.id === slotId);
    if (!targetSlot) {
      throw new AvailabilityError(
        'Selected availability slot does not exist for the requested date'
      );
    }
  } else {
    targetSlot = existingSlots.find(
      (s) => preferredTime >= s.startTime && preferredTime < s.endTime
    );

    if (!targetSlot) {
      // Check if an explicit full-day blackout marker exists (00:00-23:59)
      const fullDayBlackout = existingSlots.find(
        (s) => s.isBlackout && s.startTime === '00:00' && s.endTime === '23:59'
      );
      if (fullDayBlackout) {
        throw new AvailabilityError(
          fullDayBlackout.blackoutReason || 'Selected date is unavailable (blackout date)'
        );
      }

      const window = findSlotWindowForTime(preferredTime);
      try {
        targetSlot = await tx.availabilitySlot.create({
          data: {
            date: dateOnly,
            startTime: window.startTime,
            endTime: window.endTime,
            maxBookings: window.maxBookings,
            currentBookings: 0,
            isActive: true,
            isBlackout: false,
          },
        });
      } catch {
        targetSlot = (await tx.availabilitySlot.findFirst({
          where: {
            date: dateOnly,
            startTime: window.startTime,
            endTime: window.endTime,
          },
        })) ?? undefined;
      }
    }
  }

  if (!targetSlot) {
    throw new AvailabilityError('Unable to locate availability slot');
  }

  if (targetSlot.isBlackout) {
    throw new AvailabilityError(
      targetSlot.blackoutReason || 'Selected time slot is blacked out'
    );
  }

  if (!targetSlot.isActive) {
    throw new AvailabilityError('Selected time slot is currently closed');
  }

  // Atomic capacity increment at PostgreSQL row level
  const updatedRows = await tx.$queryRaw<AvailabilitySlot[]>`
    UPDATE "AvailabilitySlot"
    SET "currentBookings" = "currentBookings" + 1, "updatedAt" = NOW()
    WHERE "id" = ${targetSlot.id}
      AND "isActive" = true
      AND "isBlackout" = false
      AND "currentBookings" < "maxBookings"
    RETURNING *;
  `;

  if (updatedRows.length === 0) {
    throw new AvailabilityError(
      'Selected time slot is fully booked. Please choose another time.'
    );
  }

  return updatedRows[0];
}

export async function releaseAvailabilitySlotTx(
  tx: Prisma.TransactionClient,
  availabilitySlotId: string | null
): Promise<void> {
  if (!availabilitySlotId) return;
  await tx.$executeRaw`
    UPDATE "AvailabilitySlot"
    SET "currentBookings" = GREATEST(0, "currentBookings" - 1), "updatedAt" = NOW()
    WHERE "id" = ${availabilitySlotId};
  `;
}
