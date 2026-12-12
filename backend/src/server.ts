import http from 'http';
import { createApp } from './app';
import { connectDatabase, disconnectDatabase } from './config/database';
import { getEnvConfig, validateEnv } from './config/env';
import { initializeSocket } from './config/socket';

async function bootstrap(): Promise<void> {
  validateEnv();
  const config = getEnvConfig();

  await connectDatabase();

  const app = createApp();
  const server = http.createServer(app);
  initializeSocket(server);

  server.listen(config.PORT, () => {
    console.log(
      `🚀 Celebration on Wheels API listening on http://localhost:${config.PORT}${config.API_PREFIX}/${config.API_VERSION}`
    );
    console.log(`📚 Swagger docs available at http://localhost:${config.PORT}/api/docs`);
  });

  const shutdown = async (signal: string) => {
    console.log(`\n${signal} received. Closing server gracefully...`);
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('❌ Failed to start server:', err);
  process.exit(1);
});
