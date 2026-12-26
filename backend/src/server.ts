import http from 'http';
import { createApp } from './app';
import { connectDatabase, disconnectDatabase } from './config/database';
import { getEnvConfig, validateEnv } from './config/env';
import { closeSocket, initializeSocket } from './config/socket';

export const SHUTDOWN_TIMEOUT_MS = 10_000;

export interface GracefulShutdownDeps {
  server: Pick<http.Server, 'listening' | 'close'>;
  closeSocket: () => Promise<void>;
  disconnectDatabase: () => Promise<void>;
  exit?: (code: number) => void;
  timeoutMs?: number;
}

/**
 * Creates an idempotent graceful shutdown handler for SIGTERM/SIGINT.
 * - Accounts for Socket.IO v4 closing its attached HTTP server internally.
 * - Only calls `server.close()` when `server.listening` is still true and
 *   treats `ERR_SERVER_NOT_RUNNING` as already closed.
 * - Always disconnects Prisma in `finally`, even if socket/HTTP shutdown fails.
 * - Enforces a bounded timeout with `.unref()`.
 */
export function createGracefulShutdownHandler(deps: GracefulShutdownDeps) {
  const exit = deps.exit ?? ((code: number) => process.exit(code));
  const timeoutMs = deps.timeoutMs ?? SHUTDOWN_TIMEOUT_MS;
  let isShuttingDown = false;

  return async function shutdown(signal: string): Promise<void> {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;
    console.log(`\n${signal} received. Closing server gracefully...`);

    let timedOut = false;
    const forceExitTimer = setTimeout(() => {
      timedOut = true;
      console.error('❌ Graceful shutdown timed out. Forcing exit.');
      exit(1);
    }, timeoutMs);
    forceExitTimer.unref();

    let hadError = false;

    try {
      try {
        await deps.closeSocket();
      } catch (err) {
        hadError = true;
        console.error('❌ Error closing Socket.IO:', err);
      }

      if (deps.server.listening) {
        try {
          await new Promise<void>((resolve, reject) => {
            deps.server.close((err) => {
              if (
                err &&
                (err as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING'
              ) {
                reject(err);
              } else {
                resolve();
              }
            });
          });
        } catch (err) {
          hadError = true;
          console.error('❌ Error closing HTTP server:', err);
        }
      }
    } finally {
      try {
        await deps.disconnectDatabase();
      } catch (err) {
        hadError = true;
        console.error('❌ Error disconnecting database:', err);
      }
      clearTimeout(forceExitTimer);
    }

    if (!timedOut) {
      exit(hadError ? 1 : 0);
    }
  };
}

export async function bootstrap(): Promise<void> {
  validateEnv();
  const config = getEnvConfig();

  await connectDatabase();

  const app = createApp();
  const server = http.createServer(app);
  initializeSocket(server);

  server.listen(config.PORT, '0.0.0.0', () => {
    console.log(
      `🚀 Celebration on Wheels API listening on 0.0.0.0:${config.PORT}${config.API_PREFIX}/${config.API_VERSION} (${config.NODE_ENV})`
    );
    if (config.NODE_ENV !== 'production') {
      console.log(`📚 Swagger docs available at http://localhost:${config.PORT}/api/docs`);
    }
  });

  const shutdown = createGracefulShutdownHandler({
    server,
    closeSocket,
    disconnectDatabase,
  });

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

if (require.main === module) {
  bootstrap().catch((err) => {
    console.error('❌ Failed to start server:', err);
    process.exit(1);
  });
}
