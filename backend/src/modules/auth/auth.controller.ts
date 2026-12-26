import type { NextFunction, Request, Response } from 'express';
import { getEnvConfig } from '../../config/env';
import { successResponse } from '../../utils/response';
import * as authService from './auth.service';

const REFRESH_COOKIE_NAME = 'refreshToken';

function getRefreshCookieBaseOptions() {
  const config = getEnvConfig();
  const isProduction = config.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProduction,
    // Cross-site Vercel frontend <-> Render backend requires SameSite=None + Secure over HTTPS.
    // Note: browsers with strict third-party cookie blocking may still block cross-site cookies;
    // SameSite=None alone does not guarantee universal third-party cookie delivery.
    sameSite: (isProduction ? 'none' : 'lax') as 'none' | 'lax',
    path: `${config.API_PREFIX}/${config.API_VERSION}/auth`,
  };
}

function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    ...getRefreshCookieBaseOptions(),
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieBaseOptions());
}

export async function signupController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await authService.signup(req.body);
    setRefreshCookie(res, result.refreshToken);
    res.status(201).json(
      successResponse({
        user: result.user,
        accessToken: result.accessToken,
        emailVerification: result.emailVerification,
      })
    );
  } catch (err) {
    next(err);
  }
}

export async function loginController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await authService.login(req.body);
    setRefreshCookie(res, result.refreshToken);
    res.status(200).json(
      successResponse({
        user: result.user,
        accessToken: result.accessToken,
      })
    );
  } catch (err) {
    next(err);
  }
}

export async function refreshController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken;
    const result = await authService.rotateRefreshToken(rawToken);
    setRefreshCookie(res, result.refreshToken);
    res.status(200).json(
      successResponse({
        user: result.user,
        accessToken: result.accessToken,
      })
    );
  } catch (err) {
    next(err);
  }
}

export async function logoutController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken;
    await authService.logout(rawToken);
    clearRefreshCookie(res);
    res.status(200).json(successResponse({ loggedOut: true }));
  } catch (err) {
    next(err);
  }
}

export async function verifyEmailController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = String(req.query.token || '');
    const user = await authService.verifyEmailToken(token);
    res.status(200).json(successResponse({ user }));
  } catch (err) {
    next(err);
  }
}

export async function resendVerificationController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await authService.resendVerification(req.body.email);
    res.status(200).json(successResponse(result));
  } catch (err) {
    next(err);
  }
}

export async function forgotPasswordController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await authService.forgotPassword(req.body.email);
    res.status(200).json(successResponse(result));
  } catch (err) {
    next(err);
  }
}

export async function resetPasswordController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await authService.resetPassword(req.body.token, req.body.password);
    res.status(200).json(successResponse({ passwordReset: true }));
  } catch (err) {
    next(err);
  }
}

export async function changePasswordController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await authService.changePassword(
      req.user!.userId,
      req.body.currentPassword,
      req.body.newPassword
    );
    clearRefreshCookie(res);
    res.status(200).json(successResponse({ passwordChanged: true }));
  } catch (err) {
    next(err);
  }
}
