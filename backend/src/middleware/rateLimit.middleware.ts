import rateLimit from 'express-rate-limit';
import { getEnvConfig } from '../config/env';

export function createApiRateLimiter() {
  const config = getEnvConfig();
  const healthPath = `/${config.API_VERSION}/health`;

  return rateLimit({
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    max: config.NODE_ENV === 'test' ? 1000 : config.RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) =>
      (req.method === 'GET' || req.method === 'HEAD') && req.path === healthPath,
    message: {
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests, please try again later.',
      },
    },
  });
}

export function createAuthRateLimiter() {
  const config = getEnvConfig();
  return rateLimit({
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    max: config.NODE_ENV === 'test' ? 1000 : config.AUTH_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many authentication attempts, please try again later.',
      },
    },
  });
}
