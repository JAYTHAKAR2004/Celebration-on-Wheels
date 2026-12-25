import crypto from 'crypto';
import type { AvailabilitySlot, Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { AvailabilityError, ValidationError } from '../../utils/errors';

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

export function isTimeWithinSlotWindow(
  time: string,
  startTime: string,
  endTime: string
): boolean {
  return (
    time >= startTime &&
    (time < endTime || (endTime === '23:59' && time === '23:59'))
  );
}

function generateSlotCuid(): string {
  return `c${crypto.randomBytes(12).toString('hex')}`;
}

export function findSlotWindowForTime(preferredTime: string): {
  startTime: string;
  endTime: string;
  maxBookings: number;
} {
  for (const s of OPERATING_SLOTS) {
    if (isTimeWithinSlotWindow(preferredTime, s.startTime, s.endTime)) {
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

async function diagnoseSlotReservationFailureTx(
  tx: Prisma.TransactionClient,
  dateStr: string,
  dateOnly: Date,
  preferredTime: string,
  targetSlotId: string
): Promise<never> {
  const slot = await tx.availabilitySlot.findUnique({
    where: { id: targetSlotId },
  });

  if (!slot || slot.date.toISOString().slice(0, 10) !== dateStr) {
    throw new AvailabilityError(
      'Selected availability slot does not exist for the requested date'
    );
  }

  if (!isTimeWithinSlotWindow(preferredTime, slot.startTime, slot.endTime)) {
    throw new ValidationError(
      `Preferred time ${preferredTime} is outside selected slot window (${slot.startTime}-${slot.endTime})`
    );
  }

  if (slot.isBlackout) {
    throw new AvailabilityError(
      slot.blackoutReason || 'Selected time slot is blacked out'
    );
  }

  const blackouts = await tx.availabilitySlot.findMany({
    where: { date: dateOnly, isBlackout: true },
  });

  const fullDay = blackouts.find(
    (b) => b.startTime === '00:00' && b.endTime === '23:59'
  );
  if (fullDay) {
    throw new AvailabilityError(
      fullDay.blackoutReason || 'Selected date is unavailable (blackout date)'
    );
  }

  const overlap = blackouts.find((b) =>
    isTimeWithinSlotWindow(preferredTime, b.startTime, b.endTime)
  );
  if (overlap) {
    throw new AvailabilityError(
      overlap.blackoutReason || 'Selected time slot is blacked out'
    );
  }

  if (!slot.isActive) {
    throw new AvailabilityError('Selected time slot is currently closed');
  }

  throw new AvailabilityError(
    'Selected time slot is fully booked. Please choose another time.'
  );
}

/**
 * Atomically reserves an availability slot inside a Prisma transaction
 * to prevent double-booking and 25P02 aborted transactions under concurrent requests.
 */
export async function reserveAvailabilitySlotTx(
  tx: Prisma.TransactionClient,
  dateStr: string,
  preferredTime: string,
  slotId?: string
): Promise<AvailabilitySlot> {
  const dateOnly = toDateOnlyUtc(dateStr);
  let targetSlotId: string;

  if (slotId) {
    targetSlotId = slotId;
  } else {
    const existingSlots = await tx.availabilitySlot.findMany({
      where: { date: dateOnly },
      orderBy: { startTime: 'asc' },
    });

    const fullDayBlackout = existingSlots.find(
      (s) => s.isBlackout && s.startTime === '00:00' && s.endTime === '23:59'
    );
    if (fullDayBlackout) {
      throw new AvailabilityError(
        fullDayBlackout.blackoutReason || 'Selected date is unavailable (blackout date)'
      );
    }

    const windowBlackout = existingSlots.find(
      (s) => s.isBlackout && isTimeWithinSlotWindow(preferredTime, s.startTime, s.endTime)
    );
    if (windowBlackout) {
      throw new AvailabilityError(
        windowBlackout.blackoutReason || 'Selected time slot is blacked out'
      );
    }

    let targetSlot = existingSlots.find(
      (s) => !s.isBlackout && isTimeWithinSlotWindow(preferredTime, s.startTime, s.endTime)
    );

    if (!targetSlot) {
      const window = findSlotWindowForTime(preferredTime);
      const candidateId = generateSlotCuid();

      // Conflict-safe insert: unique violations become a silent no-op without aborting the PG transaction (no 25P02)
      await tx.$executeRaw`
        INSERT INTO "AvailabilitySlot" (
          "id",
          "date",
          "startTime",
          "endTime",
          "maxBookings",
          "currentBookings",
          "isActive",
          "isBlackout",
          "createdAt",
          "updatedAt"
        )
        VALUES (
          ${candidateId},
          ${dateOnly}::date,
          ${window.startTime},
          ${window.endTime},
          ${window.maxBookings},
          0,
          true,
          false,
          NOW(),
          NOW()
        )
        ON CONFLICT ("date", "startTime", "endTime") DO NOTHING;
      `;

      // Separate statement so READ COMMITTED sees whichever concurrent transaction won the insert
      targetSlot =
        (await tx.availabilitySlot.findFirst({
          where: {
            date: dateOnly,
            startTime: window.startTime,
            endTime: window.endTime,
          },
        })) ?? undefined;

      if (!targetSlot) {
        throw new AvailabilityError('Unable to locate availability slot');
      }
    }

    if (targetSlot.isBlackout) {
      throw new AvailabilityError(
        targetSlot.blackoutReason || 'Selected time slot is blacked out'
      );
    }

    if (!targetSlot.isActive) {
      throw new AvailabilityError('Selected time slot is currently closed');
    }

    targetSlotId = targetSlot.id;
  }

  // Atomic capacity increment & blackout guard at PostgreSQL row level
  const updatedRows = await tx.$queryRaw<AvailabilitySlot[]>`
    UPDATE "AvailabilitySlot" AS s
    SET "currentBookings" = s."currentBookings" + 1,
        "updatedAt" = NOW()
    WHERE s."id" = ${targetSlotId}
      AND s."date" = ${dateOnly}::date
      AND s."isActive" = true
      AND s."isBlackout" = false
      AND s."currentBookings" < s."maxBookings"
      AND ${preferredTime} >= s."startTime"
      AND (
        ${preferredTime} < s."endTime"
        OR (s."endTime" = '23:59' AND ${preferredTime} = '23:59')
      )
      AND NOT EXISTS (
        SELECT 1
        FROM "AvailabilitySlot" AS b
        WHERE b."date" = s."date"
          AND b."isBlackout" = true
          AND (
            (b."startTime" = '00:00' AND b."endTime" = '23:59')
            OR (
              ${preferredTime} >= b."startTime"
              AND (
                ${preferredTime} < b."endTime"
                OR (b."endTime" = '23:59' AND ${preferredTime} = '23:59')
              )
            )
          )
      )
    RETURNING s.*;
  `;

  if (updatedRows.length === 0) {
    return diagnoseSlotReservationFailureTx(
      tx,
      dateStr,
      dateOnly,
      preferredTime,
      targetSlotId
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

/**
 * Ensures the target availability slot exists inside the transaction and returns its ID.
 * Conflict-safe under concurrent slot creation (never triggers 25P02).
 */
async function ensureTargetSlotIdTx(
  tx: Prisma.TransactionClient,
  dateStr: string,
  preferredTime: string,
  slotId?: string
): Promise<string> {
  if (slotId) {
    return slotId;
  }

  const dateOnly = toDateOnlyUtc(dateStr);
  const existingSlots = await tx.availabilitySlot.findMany({
    where: { date: dateOnly },
    orderBy: { startTime: 'asc' },
  });

  const fullDayBlackout = existingSlots.find(
    (s) => s.isBlackout && s.startTime === '00:00' && s.endTime === '23:59'
  );
  if (fullDayBlackout) {
    throw new AvailabilityError(
      fullDayBlackout.blackoutReason || 'Selected date is unavailable (blackout date)'
    );
  }

  const windowBlackout = existingSlots.find(
    (s) => s.isBlackout && isTimeWithinSlotWindow(preferredTime, s.startTime, s.endTime)
  );
  if (windowBlackout) {
    throw new AvailabilityError(
      windowBlackout.blackoutReason || 'Selected time slot is blacked out'
    );
  }

  let targetSlot = existingSlots.find(
    (s) => !s.isBlackout && isTimeWithinSlotWindow(preferredTime, s.startTime, s.endTime)
  );

  if (!targetSlot) {
    const window = findSlotWindowForTime(preferredTime);
    const candidateId = generateSlotCuid();

    await tx.$executeRaw`
      INSERT INTO "AvailabilitySlot" (
        "id",
        "date",
        "startTime",
        "endTime",
        "maxBookings",
        "currentBookings",
        "isActive",
        "isBlackout",
        "createdAt",
        "updatedAt"
      )
      VALUES (
        ${candidateId},
        ${dateOnly}::date,
        ${window.startTime},
        ${window.endTime},
        ${window.maxBookings},
        0,
        true,
        false,
        NOW(),
        NOW()
      )
      ON CONFLICT ("date", "startTime", "endTime") DO NOTHING;
    `;

    targetSlot =
      (await tx.availabilitySlot.findFirst({
        where: {
          date: dateOnly,
          startTime: window.startTime,
          endTime: window.endTime,
        },
      })) ?? undefined;

    if (!targetSlot) {
      throw new AvailabilityError('Unable to locate availability slot');
    }
  }

  return targetSlot.id;
}

/**
 * Atomically swaps a booking from oldSlotId to a new slot inside a transaction.
 * - Handles same-slot rescheduling without double-consuming or losing capacity.
 * - Locks affected AvailabilitySlot rows in deterministic ascending ID order to
 *   prevent PostgreSQL cross-slot swap deadlocks (40P01).
 */
export async function swapAvailabilitySlotTx(
  tx: Prisma.TransactionClient,
  oldSlotId: string | null,
  newDateStr: string,
  newPreferredTime: string,
  requestedSlotId?: string
): Promise<AvailabilitySlot> {
  const targetSlotId = await ensureTargetSlotIdTx(
    tx,
    newDateStr,
    newPreferredTime,
    requestedSlotId
  );

  const dateOnly = toDateOnlyUtc(newDateStr);

  // Same-slot reschedule: validate slot is still active, not blacked out, and matches window
  if (oldSlotId && oldSlotId === targetSlotId) {
    const lockedRows = await tx.$queryRaw<AvailabilitySlot[]>`
      SELECT s.*
      FROM "AvailabilitySlot" AS s
      WHERE s."id" = ${targetSlotId}
        AND s."date" = ${dateOnly}::date
        AND s."isActive" = true
        AND s."isBlackout" = false
        AND ${newPreferredTime} >= s."startTime"
        AND (
          ${newPreferredTime} < s."endTime"
          OR (s."endTime" = '23:59' AND ${newPreferredTime} = '23:59')
        )
        AND NOT EXISTS (
          SELECT 1
          FROM "AvailabilitySlot" AS b
          WHERE b."date" = s."date"
            AND b."isBlackout" = true
            AND (
              (b."startTime" = '00:00' AND b."endTime" = '23:59')
              OR (
                ${newPreferredTime} >= b."startTime"
                AND (
                  ${newPreferredTime} < b."endTime"
                  OR (b."endTime" = '23:59' AND ${newPreferredTime} = '23:59')
                )
              )
            )
        )
      FOR UPDATE;
    `;

    if (lockedRows.length === 0) {
      return diagnoseSlotReservationFailureTx(
        tx,
        newDateStr,
        dateOnly,
        newPreferredTime,
        targetSlotId
      );
    }

    return lockedRows[0];
  }

  // Different-slot reschedule: acquire FOR UPDATE locks in deterministic ascending ID order
  const slotIdsToLock = [oldSlotId, targetSlotId]
    .filter((id): id is string => Boolean(id))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  if (slotIdsToLock.length > 0) {
    await tx.$queryRaw`
      SELECT "id"
      FROM "AvailabilitySlot"
      WHERE "id" = ANY(${slotIdsToLock}::text[])
      ORDER BY "id" ASC
      FOR UPDATE;
    `;
  }

  const newSlot = await reserveAvailabilitySlotTx(
    tx,
    newDateStr,
    newPreferredTime,
    targetSlotId
  );

  await releaseAvailabilitySlotTx(tx, oldSlotId);
  return newSlot;
}
