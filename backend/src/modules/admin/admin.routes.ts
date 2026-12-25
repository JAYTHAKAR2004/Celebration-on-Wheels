import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole } from '../../middleware/auth.middleware';
import { validate } from '../../middleware/validate.middleware';
import {
  adminAvailabilityIdParamSchema,
  adminAvailabilitySchema,
  adminBookingIdParamSchema,
  adminBookingsSchema,
  adminCreateAvailabilitySlotSchema,
  adminCreateExtraServiceSchema,
  adminCreatePackageSchema,
  adminDashboardSchema,
  adminExtraServiceIdParamSchema,
  adminGatewayRefundSchema,
  adminModerateReviewSchema,
  adminPackageIdParamSchema,
  adminPaymentIdParamSchema,
  adminRecordRefundSchema,
  adminReviewsSchema,
  adminUpdateAvailabilitySlotSchema,
  adminUpdateBookingStatusSchema,
  adminUpdateExtraServiceSchema,
  adminUpdatePackageSchema,
  adminVerifyPaymentSchema,
} from '../../validators/admin.validator';
import { getUsersSchema } from '../../validators/user.validator';
import * as adminController from './admin.controller';

const updateUserRoleSchema = z.object({
  params: z.object({ id: z.string().cuid('Invalid user ID') }),
  body: z.object({ role: z.enum(['CUSTOMER', 'ADMIN']) }),
});

export function createAdminRouter(): Router {
  const router = Router();

  router.use(authenticate, requireRole('ADMIN'));

  router.get('/dashboard', validate(adminDashboardSchema), adminController.dashboardController);
  router.get('/bookings', validate(adminBookingsSchema), adminController.listBookingsController);
  router.get('/bookings/:id', validate(adminBookingIdParamSchema), adminController.getBookingController);
  router.patch(
    '/bookings/:id/status',
    validate(adminUpdateBookingStatusSchema),
    adminController.updateBookingStatusController
  );

  router.patch(
    '/payments/:id/verify',
    validate(adminVerifyPaymentSchema),
    adminController.verifyPaymentController
  );
  router.post(
    '/payments/:id/refund',
    validate(adminRecordRefundSchema),
    adminController.refundPaymentController
  );
  router.post(
    '/payments/:id/refund/gateway',
    validate(adminGatewayRefundSchema),
    adminController.initiateGatewayRefundController
  );
  router.get(
    '/payments/:id/refunds',
    validate(adminPaymentIdParamSchema),
    adminController.listPaymentRefundsController
  );
  router.post(
    '/payments/:id/refunds/reconcile',
    validate(adminPaymentIdParamSchema),
    adminController.reconcilePaymentRefundsController
  );

  router.get('/customers', validate(getUsersSchema), adminController.listCustomersController);
  router.patch(
    '/users/:id/role',
    validate(updateUserRoleSchema),
    adminController.updateUserRoleController
  );

  router.post('/packages', validate(adminCreatePackageSchema), adminController.createPackageController);
  router.patch(
    '/packages/:id',
    validate(adminUpdatePackageSchema),
    adminController.updatePackageController
  );
  router.post('/extras', validate(adminCreateExtraServiceSchema), adminController.createExtraServiceController);
  router.patch(
    '/extras/:id',
    validate(adminUpdateExtraServiceSchema),
    adminController.updateExtraServiceController
  );

  router.get('/availability', validate(adminAvailabilitySchema), adminController.listAvailabilityController);
  router.post(
    '/availability',
    validate(adminCreateAvailabilitySlotSchema),
    adminController.createAvailabilityController
  );
  router.patch(
    '/availability/:id',
    validate(adminUpdateAvailabilitySlotSchema),
    adminController.updateAvailabilityController
  );
  router.delete(
    '/availability/:id',
    validate(adminAvailabilityIdParamSchema),
    adminController.deleteAvailabilityController
  );

  router.get('/reviews', validate(adminReviewsSchema), adminController.listReviewsController);
  router.patch(
    '/reviews/:id/moderate',
    validate(adminModerateReviewSchema),
    adminController.moderateReviewController
  );

  router.get('/audit-logs', adminController.listAuditLogsController);

  return router;
}
