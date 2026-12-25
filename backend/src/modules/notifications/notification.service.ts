import { Prisma, type NotificationAudience, type NotificationType } from '@prisma/client';
import { prisma } from '../../config/database';
import { emitAdminNotification, emitNotificationCreated, emitNotificationDeleted, emitNotificationRead } from '../../config/socket';
import { NotFoundError } from '../../utils/errors';

function isDedupeUniqueConstraintError(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') {
    return false;
  }
  const target = err.meta?.target;
  if (typeof target === 'string') {
    return target.includes('dedupeKey');
  }
  if (Array.isArray(target)) {
    return target.includes('dedupeKey');
  }
  return false;
}

/**
 * Safely executes a post-commit notification task so transient notification/socket failures
 * never turn an already-committed booking transaction into an HTTP 500 error.
 * Logs structured context without secrets or unnecessary personal data.
 */
export async function safeNotify(
  context: { event: string; bookingId?: string },
  fn: () => Promise<unknown>
): Promise<void> {
  try {
    await fn();
  } catch (err) {
    const errorCode =
      err instanceof Prisma.PrismaClientKnownRequestError ? err.code : undefined;
    const errorName = err instanceof Error ? err.name : 'UnknownError';
    const errorMessage = err instanceof Error ? err.message : String(err);
    console.error(
      JSON.stringify({
        level: 'error',
        component: 'notification.service',
        message: 'Post-commit notification failed',
        event: context.event,
        bookingId: context.bookingId ?? null,
        errorName,
        errorCode: errorCode ?? null,
        errorMessage,
      })
    );
  }
}

export async function createNotification(input: {
  userId: string;
  title: string;
  message: string;
  type: NotificationType;
  audience: NotificationAudience;
  relatedBookingId?: string;
  dedupeKey?: string;
}) {
  if (input.dedupeKey) {
    const existing = await prisma.notification.findUnique({
      where: { dedupeKey: input.dedupeKey },
    });
    if (existing) {
      return existing;
    }
  }

  let notification;
  try {
    notification = await prisma.notification.create({
      data: {
        userId: input.userId,
        title: input.title,
        message: input.message,
        type: input.type,
        audience: input.audience,
        relatedBookingId: input.relatedBookingId ?? null,
        dedupeKey: input.dedupeKey ?? null,
      },
    });
  } catch (err) {
    if (input.dedupeKey && isDedupeUniqueConstraintError(err)) {
      const existing = await prisma.notification.findUnique({
        where: { dedupeKey: input.dedupeKey },
      });
      if (existing) {
        return existing;
      }
    }
    throw err;
  }

  if (input.audience === 'ADMIN') {
    emitAdminNotification(notification);
  } else {
    emitNotificationCreated(input.userId, notification);
  }

  return notification;
}

export async function notifyAllAdmins(input: {
  title: string;
  message: string;
  type: NotificationType;
  relatedBookingId?: string;
  dedupeKeyPrefix?: string;
}) {
  const admins = await prisma.user.findMany({
    where: { role: 'ADMIN', isActive: true },
    select: { id: true },
  });

  const created = [];
  for (const admin of admins) {
    const dedupeKey = input.dedupeKeyPrefix
      ? `${input.dedupeKeyPrefix}:${admin.id}`
      : undefined;
    const item = await createNotification({
      userId: admin.id,
      title: input.title,
      message: input.message,
      type: input.type,
      audience: 'ADMIN',
      relatedBookingId: input.relatedBookingId,
      dedupeKey,
    });
    created.push(item);
  }
  return created;
}

export async function getUserNotifications(
  userId: string,
  page: number = 1,
  limit: number = 20,
  unreadOnly: boolean = false
) {
  const where = {
    userId,
    ...(unreadOnly ? { isRead: false } : {}),
  };

  const [items, total, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { userId, isRead: false } }),
  ]);

  return { items, total, unreadCount };
}

export async function markNotificationAsRead(userId: string, notificationId: string) {
  const existing = await prisma.notification.findFirst({
    where: { id: notificationId, userId },
  });
  if (!existing) {
    throw new NotFoundError('Notification');
  }

  const updated = await prisma.notification.update({
    where: { id: notificationId },
    data: { isRead: true, readAt: new Date() },
  });

  emitNotificationRead(userId, notificationId);
  return updated;
}

export async function markAllNotificationsAsRead(userId: string) {
  const result = await prisma.notification.updateMany({
    where: { userId, isRead: false },
    data: { isRead: true, readAt: new Date() },
  });
  return result.count;
}

export async function deleteUserNotification(userId: string, notificationId: string) {
  const existing = await prisma.notification.findFirst({
    where: { id: notificationId, userId },
  });
  if (!existing) {
    throw new NotFoundError('Notification');
  }

  await prisma.notification.delete({
    where: { id: notificationId },
  });

  emitNotificationDeleted(userId, notificationId);
}
