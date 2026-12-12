import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { createAuthRateLimiter } from '../../middleware/rateLimit.middleware';
import { validate } from '../../middleware/validate.middleware';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  logoutSchema,
  refreshTokenSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  signupSchema,
  verifyEmailSchema,
} from '../../validators/auth.validator';
import * as authController from './auth.controller';

export function createAuthRouter(): Router {
  const router = Router();
  const authLimiter = createAuthRateLimiter();

  router.post('/signup', authLimiter, validate(signupSchema), authController.signupController);
  router.post('/login', authLimiter, validate(loginSchema), authController.loginController);
  router.post('/refresh', validate(refreshTokenSchema), authController.refreshController);
  router.post('/logout', validate(logoutSchema), authController.logoutController);

  router.get('/verify-email', validate(verifyEmailSchema), authController.verifyEmailController);
  router.post(
    '/resend-verification',
    authLimiter,
    validate(resendVerificationSchema),
    authController.resendVerificationController
  );
  router.post(
    '/forgot-password',
    authLimiter,
    validate(forgotPasswordSchema),
    authController.forgotPasswordController
  );
  router.post(
    '/reset-password',
    authLimiter,
    validate(resetPasswordSchema),
    authController.resetPasswordController
  );
  router.post(
    '/change-password',
    authenticate,
    validate(changePasswordSchema),
    authController.changePasswordController
  );

  return router;
}
