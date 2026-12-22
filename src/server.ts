import { env } from './config/env';
import App from './app';

const app = new App();
app.startServer(env.PORT);

const shutdown = (signal: string) => {
  console.log(`${signal} received, shutting down API-Gateway`);
  app
    .stopServer()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Error during shutdown:', err);
      process.exit(1);
    });
  // Don't hang forever on open keep-alive connections.
  setTimeout(() => process.exit(1), 10_000).unref();
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
