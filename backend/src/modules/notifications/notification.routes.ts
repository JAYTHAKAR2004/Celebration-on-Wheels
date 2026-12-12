import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/auth.middleware';
import { validate } from '../../middleware/validate.middleware';
import * as notificationController from './notification.controller';

const idParamSchema = z.object({
  params: z.object({
    id: z.string().cuid('Invalid notification ID'),
  }),
});

export function createNotificationsRouter(): Router {
  const router = Router();
  router.use(authenticate);

  router.get('/', notificationController.listNotificationsController);
  router.post('/read-all', notificationController.markAllReadController);
  router.patch('/:id/read', validate(idParamSchema), notificationController.markReadController);
  router.delete('/:id', validate(idParamSchema), notificationController.deleteNotificationController);

  return router;
}
