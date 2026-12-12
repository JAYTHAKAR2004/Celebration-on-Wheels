import { Router } from 'express';
import { checkDatabaseHealth } from '../config/database';
import { getEnvConfig } from '../config/env';
import { isSmtpConfigured } from '../services/email.service';
import { isRazorpayConfigured } from '../modules/payments/payments.service';
import { createAdminRouter } from '../modules/admin/admin.routes';
import { createAuthRouter } from '../modules/auth/auth.routes';
import { createAvailabilityRouter } from '../modules/availability/availability.routes';
import { createBookingsRouter } from '../modules/bookings/bookings.routes';
import { createNotificationsRouter } from '../modules/notifications/notification.routes';
import { createPackagesRouter } from '../modules/packages/packages.routes';
import { createPaymentsRouter } from '../modules/payments/payments.routes';
import { createReviewsRouter } from '../modules/reviews/reviews.routes';
import { createUsersRouter } from '../modules/users/users.routes';
import { successResponse } from '../utils/response';

export function createApiV1Router(): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    const config = getEnvConfig();
    const dbHealthy = await checkDatabaseHealth();
    const statusCode = dbHealthy ? 200 : 503;

    res.status(statusCode).json(
      successResponse({
        status: dbHealthy ? 'ok' : 'degraded',
        timestamp: new Date().toISOString(),
        environment: config.NODE_ENV,
        database: dbHealthy ? 'connected' : 'disconnected',
        integrations: {
          smtpConfigured: isSmtpConfigured(),
          razorpayConfigured: isRazorpayConfigured(),
          whatsappApiConfigured: Boolean(
            config.WHATSAPP_ACCESS_TOKEN && config.WHATSAPP_PHONE_NUMBER_ID
          ),
        },
      })
    );
  });

  router.use('/auth', createAuthRouter());
  router.use('/users', createUsersRouter());
  router.use('/packages', createPackagesRouter());
  router.use('/availability', createAvailabilityRouter());
  router.use('/bookings', createBookingsRouter());
  router.use('/payments', createPaymentsRouter());
  router.use('/notifications', createNotificationsRouter());
  router.use('/reviews', createReviewsRouter());
  router.use('/admin', createAdminRouter());

  return router;
}
