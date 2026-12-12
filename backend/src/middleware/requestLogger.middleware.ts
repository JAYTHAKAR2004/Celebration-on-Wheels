import type { NextFunction, Request, Response } from 'express';

const SENSITIVE_KEYS = new Set([
  'password',
  'confirmPassword',
  'currentPassword',
  'newPassword',
  'passwordHash',
  'token',
  'refreshToken',
  'accessToken',
  'authorization',
  'razorpaySignature',
]);

export function redactSensitive(obj: unknown): unknown {
  if (Array.isArray(obj)) {
    return obj.map(redactSensitive);
  }
  if (obj && typeof obj === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      clean[k] = SENSITIVE_KEYS.has(k) ? '[REDACTED]' : redactSensitive(v);
    }
    return clean;
  }
  return obj;
}

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  if (process.env.NODE_ENV === 'test') {
    return next();
  }

  const start = Date.now();
  res.on('finish', () => {
    const durationMs = Date.now() - start;
    console.info(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs,
        userId: req.user?.userId ?? null,
      })
    );
  });
  next();
}
