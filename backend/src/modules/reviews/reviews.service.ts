import { prisma } from '../../config/database';
import { BookingError, ConflictError, NotFoundError } from '../../utils/errors';
import { notifyAllAdmins } from '../notifications/notification.service';

export async function listPublicReviews(page: number = 1, limit: number = 12) {
  const where = { isPublic: true, isVerified: true };
  const [items, total] = await Promise.all([
    prisma.review.findMany({
      where,
      include: {
        customer: { select: { fullName: true } },
        booking: { select: { occasion: true, carType: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.review.count({ where }),
  ]);

  return { items, total };
}

export async function listCustomerReviews(customerId: string) {
  return prisma.review.findMany({
    where: { customerId },
    include: {
      booking: {
        select: { id: true, bookingNumber: true, occasion: true, bookingDate: true },
      },
    },
    orderBy: { createdAt: 'desc' },
  });
}

export async function submitReview(
  customerId: string,
  input: { bookingId: string; rating: number; comment?: string }
) {
  const booking = await prisma.booking.findFirst({
    where: { id: input.bookingId, customerId },
  });

  if (!booking) {
    throw new NotFoundError('Booking');
  }

  if (booking.bookingStatus !== 'COMPLETED') {
    throw new BookingError(
      'Verified reviews can only be submitted after the booking is completed'
    );
  }

  const existing = await prisma.review.findUnique({
    where: { bookingId: booking.id },
  });
  if (existing) {
    throw new ConflictError('You have already submitted a review for this booking');
  }

  const review = await prisma.review.create({
    data: {
      customerId,
      bookingId: booking.id,
      rating: input.rating,
      comment: input.comment?.trim() ?? null,
      isVerified: true,
      isPublic: true,
    },
    include: {
      booking: { select: { bookingNumber: true, occasion: true } },
    },
  });

  await notifyAllAdmins({
    title: `New ${input.rating}★ Review (${booking.bookingNumber})`,
    message: `Customer submitted a verified ${input.rating}-star review for ${booking.bookingNumber}.`,
    type: 'NEW_FEEDBACK',
    relatedBookingId: booking.id,
    dedupeKeyPrefix: `ADMIN:NEW_FEEDBACK:${review.id}`,
  });

  return review;
}
