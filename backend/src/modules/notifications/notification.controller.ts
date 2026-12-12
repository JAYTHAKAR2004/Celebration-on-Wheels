import type { NextFunction, Request, Response } from 'express';
import { paginatedResponse, successResponse } from '../../utils/response';
import * as notificationService from './notification.service';

export async function listNotificationsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const page = Number(req.query.page) || 1;
    const limit = Math.min(50, Number(req.query.limit) || 20);
    const unreadOnly = req.query.unreadOnly === 'true';

    const { items, total, unreadCount } =
      await notificationService.getUserNotifications(
        req.user!.userId,
        page,
        limit,
        unreadOnly
      );

    res.status(200).json({
      ...paginatedResponse(items, page, limit, total),
      unreadCount,
    });
  } catch (err) {
    next(err);
  }
}

export async function markReadController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const notification = await notificationService.markNotificationAsRead(
      req.user!.userId,
      req.params.id
    );
    res.status(200).json(successResponse({ notification }));
  } catch (err) {
    next(err);
  }
}

export async function markAllReadController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const updatedCount = await notificationService.markAllNotificationsAsRead(
      req.user!.userId
    );
    res.status(200).json(successResponse({ updatedCount }));
  } catch (err) {
    next(err);
  }
}

export async function deleteNotificationController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await notificationService.deleteUserNotification(
      req.user!.userId,
      req.params.id
    );
    res.status(200).json(successResponse({ deleted: true }));
  } catch (err) {
    next(err);
  }
}
