import { createApp } from './app.js';
import { env } from './config/env.js';
import { connectDatabase, disconnectDatabase, safeErrorDetails } from './db/connect.js';
import { logger } from './config/logger.js';

try {
  await connectDatabase(env.MONGODB_URI);
} catch (error) {
  logger.error({ error: safeErrorDetails(error) }, 'Backend startup failed');
  process.exitCode = 1;
  process.exit();
}
const server = createApp().listen(env.PORT, () => logger.info({ port: env.PORT }, 'Twiggy backend listening'));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  });
}
