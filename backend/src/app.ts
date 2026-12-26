import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { getCorsOrigins, getEnvConfig, isOriginAllowed } from './config/env';
import { swaggerSpec } from './config/swagger';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';
import { createApiRateLimiter } from './middleware/rateLimit.middleware';
import { requestLogger } from './middleware/requestLogger.middleware';
import { createApiV1Router } from './routes';

export function createApp(): Express {
  const config = getEnvConfig();
  const app = express();

  app.set('trust proxy', 1);

  app.use(helmet());
  const allowedOrigins = getCorsOrigins();
  app.use(
    cors({
      origin: (origin, callback) => {
        callback(null, isOriginAllowed(origin, allowedOrigins));
      },
      credentials: true,
      exposedHeaders: ['Idempotency-Replayed'],
    })
  );
  app.use(compression());
  app.use(cookieParser());
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true }));
  app.use(requestLogger);
  app.use(config.API_PREFIX, createApiRateLimiter());

  // Swagger API Docs — disabled in production by default
  if (config.NODE_ENV !== 'production') {
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
    app.get('/api/docs.json', (_req, res) => {
      res.json(swaggerSpec);
    });
  }

  // API v1
  app.use(`${config.API_PREFIX}/${config.API_VERSION}`, createApiV1Router());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
