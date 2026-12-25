import type { NextFunction, Request, Response } from 'express';
import { paginatedResponse, successResponse } from '../../utils/response';
import type {
  AdminAvailabilityQuery,
  AdminBookingsQuery,
  AdminDashboardQuery,
  AdminReviewsQuery,
} from '../../validators/admin.validator';
import type { GetUsersQuery } from '../../validators/user.validator';
import { parseOptionalIdempotencyKey } from '../../services/refund-ledger.service';
import * as razorpayRefundService from '../payments/razorpay-refund.service';
import * as adminService from './admin.service';

function getAuditMeta(req: Request) {
  return {
    adminUserId: req.user!.userId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  };
}

export async function dashboardController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await adminService.getDashboardStats(
      req.query as unknown as AdminDashboardQuery
    );
    res.status(200).json(successResponse(data));
  } catch (err) {
    next(err);
  }
}

export async function listBookingsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as AdminBookingsQuery;
    const { items, total } = await adminService.listAdminBookings(query);
    res
      .status(200)
      .json(paginatedResponse(items, query.page, query.limit, total));
  } catch (err) {
    next(err);
  }
}

export async function getBookingController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const booking = await adminService.getAdminBookingById(req.params.id);
    res.status(200).json(successResponse({ booking }));
  } catch (err) {
    next(err);
  }
}

export async function updateBookingStatusController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const booking = await adminService.updateBookingStatus(
      req.params.id,
      req.body,
      getAuditMeta(req)
    );
    res.status(200).json(successResponse({ booking }));
  } catch (err) {
    next(err);
  }
}

export async function verifyPaymentController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const payment = await adminService.verifyManualPayment(
      req.params.id,
      req.body,
      getAuditMeta(req)
    );
    res.status(200).json(successResponse({ payment }));
  } catch (err) {
    next(err);
  }
}

export async function refundPaymentController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const idempotencyKey = parseOptionalIdempotencyKey(
      req.headers['idempotency-key']
    );
    const { replayed, ...payment } = await adminService.recordRefund(
      req.params.id,
      req.body,
      getAuditMeta(req),
      idempotencyKey
    );
    if (replayed) {
      res.setHeader('Idempotency-Replayed', 'true');
    }
    res.status(200).json(successResponse({ payment }));
  } catch (err) {
    next(err);
  }
}

export async function initiateGatewayRefundController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const idempotencyKey = parseOptionalIdempotencyKey(
      req.headers['idempotency-key']
    );
    const result = await razorpayRefundService.initiateGatewayRefund(
      req.params.id,
      req.body,
      getAuditMeta(req),
      idempotencyKey
    );
    if (result.replayed) {
      res.setHeader('Idempotency-Replayed', 'true');
    }
    const statusCode = result.reconciliationRequired ? 202 : 200;
    res.status(statusCode).json(successResponse(result));
  } catch (err) {
    next(err);
  }
}

export async function listPaymentRefundsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const history = await razorpayRefundService.getPaymentRefundHistory(
      req.params.id
    );
    res.status(200).json(successResponse(history));
  } catch (err) {
    next(err);
  }
}

export async function reconcilePaymentRefundsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const report = await razorpayRefundService.reconcilePaymentRefunds(
      req.params.id,
      getAuditMeta(req)
    );
    res.status(200).json(successResponse({ reconciliation: report }));
  } catch (err) {
    next(err);
  }
}

export async function listCustomersController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as GetUsersQuery;
    const { items, total } = await adminService.listCustomers(query);
    res
      .status(200)
      .json(paginatedResponse(items, query.page, query.limit, total));
  } catch (err) {
    next(err);
  }
}

export async function updateUserRoleController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = await adminService.updateUserRole(
      req.params.id,
      req.body.role,
      getAuditMeta(req)
    );
    res.status(200).json(successResponse({ user }));
  } catch (err) {
    next(err);
  }
}

export async function createPackageController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const pkg = await adminService.createPackage(req.body, getAuditMeta(req));
    res.status(201).json(successResponse({ package: pkg }));
  } catch (err) {
    next(err);
  }
}

export async function updatePackageController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const pkg = await adminService.updatePackage(
      req.params.id,
      req.body,
      getAuditMeta(req)
    );
    res.status(200).json(successResponse({ package: pkg }));
  } catch (err) {
    next(err);
  }
}

export async function createExtraServiceController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const extra = await adminService.createExtraService(req.body, getAuditMeta(req));
    res.status(201).json(successResponse({ extra }));
  } catch (err) {
    next(err);
  }
}

export async function updateExtraServiceController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const extra = await adminService.updateExtraService(
      req.params.id,
      req.body,
      getAuditMeta(req)
    );
    res.status(200).json(successResponse({ extra }));
  } catch (err) {
    next(err);
  }
}

export async function listAvailabilityController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as AdminAvailabilityQuery;
    const { items, total } = await adminService.listAvailabilitySlots(query);
    res
      .status(200)
      .json(paginatedResponse(items, query.page, query.limit, total));
  } catch (err) {
    next(err);
  }
}

export async function createAvailabilityController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const slot = await adminService.createAvailabilitySlot(
      req.body,
      getAuditMeta(req)
    );
    res.status(201).json(successResponse({ slot }));
  } catch (err) {
    next(err);
  }
}

export async function updateAvailabilityController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const slot = await adminService.updateAvailabilitySlot(
      req.params.id,
      req.body,
      getAuditMeta(req)
    );
    res.status(200).json(successResponse({ slot }));
  } catch (err) {
    next(err);
  }
}

export async function deleteAvailabilityController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await adminService.deleteAvailabilitySlot(req.params.id, getAuditMeta(req));
    res.status(200).json(successResponse({ deleted: true }));
  } catch (err) {
    next(err);
  }
}

export async function listReviewsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as AdminReviewsQuery;
    const { items, total } = await adminService.listAdminReviews(query);
    res
      .status(200)
      .json(paginatedResponse(items, query.page, query.limit, total));
  } catch (err) {
    next(err);
  }
}

export async function moderateReviewController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const review = await adminService.moderateReview(
      req.params.id,
      req.body,
      getAuditMeta(req)
    );
    res.status(200).json(successResponse({ review }));
  } catch (err) {
    next(err);
  }
}

export async function listAuditLogsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const page = Number(req.query.page) || 1;
    const limit = Math.min(100, Number(req.query.limit) || 30);
    const { items, total } = await adminService.listAuditLogs(page, limit);
    res.status(200).json(paginatedResponse(items, page, limit, total));
  } catch (err) {
    next(err);
  }
}
