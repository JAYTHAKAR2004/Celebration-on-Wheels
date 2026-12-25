import { Prisma, type BookingStatus } from '@prisma/client';
import {
  ALLOWED_BOOKING_TRANSITIONS,
  aggregateVerifiedPayments,
  assertCustomerCancellationAllowed,
  assertCustomerRescheduleCutoff,
  assertValidBookingTransition,
  calculateRefundEligibility,
  computeBookingPaymentStatusFromPayments,
} from '../src/services/booking-lifecycle.service';
import { adminUpdateBookingStatusSchema } from '../src/validators/admin.validator';
import {
  createNotification,
  safeNotify,
} from '../src/modules/notifications/notification.service';
import { prisma } from '../src/config/database';
import { BookingError } from '../src/utils/errors';

describe('Phase 4 Unit — Booking Lifecycle & Refund Eligibility', () => {
  describe('Booking Status Transition Matrix', () => {
    const ALL_STATUSES: BookingStatus[] = [
      'PENDING',
      'CONFIRMED',
      'ASSIGNED',
      'IN_PROGRESS',
      'COMPLETED',
      'CANCELLED',
    ];

    it('allows every transition in ALLOWED_BOOKING_TRANSITIONS and rejects all others', () => {
      for (const from of ALL_STATUSES) {
        const allowed = ALLOWED_BOOKING_TRANSITIONS[from];
        for (const to of ALL_STATUSES) {
          if (allowed.includes(to)) {
            expect(assertValidBookingTransition(from, to)).toEqual({
              isStatusChange: true,
            });
          } else {
            expect(() => assertValidBookingTransition(from, to)).toThrow(
              BookingError
            );
          }
        }
      }
    });

    it('allows ASSIGNED -> ASSIGNED only when assignment metadata changes', () => {
      expect(
        assertValidBookingTransition('ASSIGNED', 'ASSIGNED', {
          hasAssignmentMetadataChange: true,
        })
      ).toEqual({ isStatusChange: false });

      expect(() =>
        assertValidBookingTransition('ASSIGNED', 'ASSIGNED', {
          hasAssignmentMetadataChange: false,
        })
      ).toThrow(BookingError);
    });

    it('blocks all transitions out of terminal COMPLETED and CANCELLED states', () => {
      for (const to of ALL_STATUSES) {
        expect(() => assertValidBookingTransition('COMPLETED', to)).toThrow(
          BookingError
        );
        expect(() => assertValidBookingTransition('CANCELLED', to)).toThrow(
          BookingError
        );
      }
    });
  });

  describe('Refund Eligibility Boundaries (Asia/Kolkata)', () => {
    // Scheduled: 2026-12-30 18:00 IST === 2026-12-30T12:30:00.000Z
    const bookingDate = '2026-12-30';
    const bookingTime = '18:00';
    const verifiedPayment = [
      {
        amount: 1001,
        status: 'ADVANCE_PAID' as const,
        refundAmount: 0,
        verifiedAt: new Date('2026-12-20T00:00:00.000Z'),
      },
    ];

    it('grants 100% refund at exactly 24 hours before booking in IST', () => {
      const cancelledAt = new Date('2026-12-29T12:30:00.000Z'); // exactly 24h before
      const res = calculateRefundEligibility({
        bookingDate,
        bookingTime,
        cancelledAt,
        payments: verifiedPayment,
      });
      expect(res.hoursBeforeBooking).toBe(24);
      expect(res.refundEligibilityPercent).toBe(100);
      expect(res.eligibleRefundAmount).toBe(1001);
      expect(res.isRefundProcessed).toBe(false);
    });

    it('grants 50% refund just under 24 hours (23h 59m 59s) and rounds to nearest rupee', () => {
      const cancelledAt = new Date('2026-12-29T12:30:01.000Z');
      const res = calculateRefundEligibility({
        bookingDate,
        bookingTime,
        cancelledAt,
        payments: verifiedPayment,
      });
      expect(res.refundEligibilityPercent).toBe(50);
      expect(res.eligibleRefundAmount).toBe(Math.round(1001 * 0.5)); // 501
    });

    it('grants 50% refund at exactly 6 hours before booking in IST', () => {
      const cancelledAt = new Date('2026-12-30T06:30:00.000Z'); // exactly 6h before
      const res = calculateRefundEligibility({
        bookingDate,
        bookingTime,
        cancelledAt,
        payments: verifiedPayment,
      });
      expect(res.hoursBeforeBooking).toBe(6);
      expect(res.refundEligibilityPercent).toBe(50);
      expect(res.eligibleRefundAmount).toBe(501);
    });

    it('grants 0% refund just under 6 hours (5h 59m 59s) before booking', () => {
      const cancelledAt = new Date('2026-12-30T06:30:01.000Z');
      const res = calculateRefundEligibility({
        bookingDate,
        bookingTime,
        cancelledAt,
        payments: verifiedPayment,
      });
      expect(res.refundEligibilityPercent).toBe(0);
      expect(res.eligibleRefundAmount).toBe(0);
    });

    it('handles Asia/Kolkata midnight boundary accurately (00:00 IST === 18:30 UTC previous day)', () => {
      // 2026-12-31 00:00 IST === 2026-12-30T18:30:00.000Z
      // 24h before is 2026-12-29T18:30:00.000Z (2026-12-30 00:00 IST)
      const exact24 = calculateRefundEligibility({
        bookingDate: '2026-12-31',
        bookingTime: '00:00',
        cancelledAt: new Date('2026-12-29T18:30:00.000Z'),
        payments: verifiedPayment,
      });
      expect(exact24.refundEligibilityPercent).toBe(100);

      // 6h before is 2026-12-30T12:30:00.000Z (2026-12-30 18:00 IST)
      const exact6 = calculateRefundEligibility({
        bookingDate: '2026-12-31',
        bookingTime: '00:00',
        cancelledAt: new Date('2026-12-30T12:30:00.000Z'),
        payments: verifiedPayment,
      });
      expect(exact6.refundEligibilityPercent).toBe(50);
    });

    it('uses original scheduled datetime so rescheduling later cannot inflate refund tier', () => {
      // Original booking is 4 hours away (0% tier), rescheduled to 5 days later
      const res = calculateRefundEligibility({
        bookingDate: '2027-01-04',
        bookingTime: '18:00',
        originalBookingDate: '2026-12-30',
        originalBookingTime: '18:00',
        cancelledAt: new Date('2026-12-30T08:30:00.000Z'), // 4h before original
        payments: verifiedPayment,
      });
      expect(res.refundEligibilityPercent).toBe(0);
      expect(res.eligibleRefundAmount).toBe(0);
    });
  });

  describe('Verified Payment Aggregation, Previous Refund Deduction & Bounds', () => {
    it('ignores UNPAID, ADVANCE_PENDING, and FAILED payments and sums verified payments', () => {
      const agg = aggregateVerifiedPayments([
        { amount: 900, status: 'UNPAID', refundAmount: 0 },
        { amount: 900, status: 'ADVANCE_PENDING', refundAmount: 0 },
        { amount: 900, status: 'FAILED', refundAmount: 0 },
        { amount: 1000, status: 'ADVANCE_PAID', refundAmount: 200 },
        { amount: 1500, status: 'PAID', refundAmount: 0 },
      ]);
      expect(agg).toEqual({
        verifiedPaidAmount: 2500,
        previouslyRecordedRefunds: 200,
        remainingRefundableAmount: 2300,
      });
    });

    it('clamps eligibleRefundAmount to 0 when previous refunds exceed tier eligibility', () => {
      const res = calculateRefundEligibility({
        bookingDate: '2026-12-30',
        bookingTime: '18:00',
        cancelledAt: new Date('2026-12-30T06:30:00.000Z'), // 50% tier
        payments: [
          { amount: 1000, status: 'ADVANCE_PAID', refundAmount: 600 }, // 50% = 500 - 600 = -100 -> 0
        ],
      });
      expect(res.eligibleRefundAmount).toBe(0);
    });

    it('never exceeds remaining refundable amount even with multiple payments', () => {
      const res = calculateRefundEligibility({
        bookingDate: '2026-12-30',
        bookingTime: '18:00',
        cancelledAt: new Date('2026-12-28T00:00:00.000Z'), // 100% tier
        payments: [
          { amount: 1000, status: 'ADVANCE_PAID', refundAmount: 400 },
          { amount: 1000, status: 'PAID', refundAmount: 0 },
        ],
      });
      expect(res.verifiedPaidAmount).toBe(2000);
      expect(res.previouslyRecordedRefunds).toBe(400);
      expect(res.eligibleRefundAmount).toBe(1600);
    });

    it('recomputes Booking.paymentStatus accurately across partial and multi-payment refunds', () => {
      expect(
        computeBookingPaymentStatusFromPayments(3000, [
          { amount: 1000, status: 'ADVANCE_PAID', refundAmount: 400 },
        ])
      ).toBe('PARTIALLY_PAID');

      expect(
        computeBookingPaymentStatusFromPayments(3000, [
          { amount: 1000, status: 'REFUNDED', refundAmount: 1000 },
          { amount: 2000, status: 'PAID', refundAmount: 0 },
        ])
      ).toBe('PARTIALLY_PAID');

      expect(
        computeBookingPaymentStatusFromPayments(3000, [
          { amount: 1000, status: 'REFUNDED', refundAmount: 1000 },
          { amount: 2000, status: 'REFUNDED', refundAmount: 2000 },
        ])
      ).toBe('REFUNDED');
    });
  });

  describe('IST Customer Cutoffs', () => {
    it('rejects customer self-cancellation for past bookings', () => {
      expect(() =>
        assertCustomerCancellationAllowed(
          '2026-12-30',
          '18:00',
          new Date('2026-12-30T12:30:00.000Z') // exact scheduled time
        )
      ).toThrow(BookingError);
    });

    it('enforces exact 6-hour cutoff for customer self-rescheduling', () => {
      // Exactly 6 hours before 2026-12-30 18:00 IST -> allowed
      expect(() =>
        assertCustomerRescheduleCutoff(
          '2026-12-30',
          '18:00',
          new Date('2026-12-30T06:30:00.000Z')
        )
      ).not.toThrow();

      // 5h 59m 59s before -> rejected
      expect(() =>
        assertCustomerRescheduleCutoff(
          '2026-12-30',
          '18:00',
          new Date('2026-12-30T06:30:01.000Z')
        )
      ).toThrow(BookingError);
    });
  });

  describe('Admin Validator Conditions', () => {
    const validId = 'clxxxxxxxxxxxxxxxxxxxxxxxxx';

    it('requires assignedTeamId when bookingStatus is ASSIGNED', () => {
      const missingTeam = adminUpdateBookingStatusSchema.safeParse({
        params: { id: validId },
        body: { bookingStatus: 'ASSIGNED' },
      });
      expect(missingTeam.success).toBe(false);

      const withTeam = adminUpdateBookingStatusSchema.safeParse({
        params: { id: validId },
        body: { bookingStatus: 'ASSIGNED', assignedTeamId: 'TEAM-AHM-01' },
      });
      expect(withTeam.success).toBe(true);
    });

    it('rejects assignedTeamId longer than 64 characters', () => {
      const tooLong = adminUpdateBookingStatusSchema.safeParse({
        params: { id: validId },
        body: {
          bookingStatus: 'ASSIGNED',
          assignedTeamId: 'T'.repeat(65),
        },
      });
      expect(tooLong.success).toBe(false);
    });
  });

  describe('Notification Resilience (Mocked)', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('handles concurrent P2002 on dedupeKey by returning existing notification', async () => {
      const existingRow = {
        id: 'notif-existing-1',
        userId: 'user-1',
        title: 'Test',
        message: 'Test',
        type: 'BOOKING_CONFIRMED' as const,
        audience: 'CUSTOMER' as const,
        relatedBookingId: 'booking-1',
        isRead: false,
        readAt: null,
        dedupeKey: 'DEDUPE-RACE-1',
        createdAt: new Date(),
      };

      const findUniqueSpy = jest
        .spyOn(prisma.notification, 'findUnique')
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(existingRow);

      const p2002 = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed on the fields: (`dedupeKey`)',
        {
          code: 'P2002',
          clientVersion: '5.22.0',
          meta: { target: ['dedupeKey'] },
        }
      );

      jest.spyOn(prisma.notification, 'create').mockRejectedValueOnce(p2002);

      const result = await createNotification({
        userId: 'user-1',
        title: 'Test',
        message: 'Test',
        type: 'BOOKING_CONFIRMED',
        audience: 'CUSTOMER',
        relatedBookingId: 'booking-1',
        dedupeKey: 'DEDUPE-RACE-1',
      });

      expect(result.id).toBe('notif-existing-1');
      expect(findUniqueSpy).toHaveBeenCalledTimes(2);
    });

    it('isolates post-commit notification errors via safeNotify without throwing', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      await expect(
        safeNotify({ event: 'BOOKING_CANCELLED', bookingId: 'b-123' }, async () => {
          throw new Error('Simulated notification DB failure');
        })
      ).resolves.toBeUndefined();

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const logged = String(errorSpy.mock.calls[0][0]);
      expect(logged).toContain('BOOKING_CANCELLED');
      expect(logged).toContain('b-123');
      expect(logged).toContain('Simulated notification DB failure');
    });
  });
});
