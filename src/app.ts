import { randomUUID } from 'node:crypto';
import http from 'http';
import express, { Application, NextFunction, Request, Response } from 'express';
import cors from 'cors';
import compression from 'compression';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env';
import { limiter } from './utils/rateLimit';
import userRoute from './modules/user/route';
import adminRoute from './modules/admin/route';
import rideRoute from './modules/ride/route';
import authRoute from './modules/auth/route';
import chatRoute from './modules/chat/route';
import docsRoute from './docs/route';
import SocketService from './services/socket';
import { logger, pinoLogger } from './observability/logger';
import { requestContext, sanitizeRequestId } from './observability/context';

class App {
  public app: Application;
  server: http.Server<typeof http.IncomingMessage, typeof http.ServerResponse>;
  public socketService: SocketService;

  constructor() {
    this.app = express();
    this.server = http.createServer(this.app);
    this.socketService = new SocketService(this.server);
    this.applyMiddleware();
    this.routes();
    this.errorHandling();
  }

  private applyMiddleware(): void {
    if (env.TRUST_PROXY > 0) this.app.set('trust proxy', env.TRUST_PROXY);

    // Request id: reuse the caller's X-Request-Id if it looks valid, otherwise create one.
    // It is echoed back, written on every log line and forwarded to the gRPC services.
    this.app.use((req, res, next) => {
      const requestId = sanitizeRequestId(req.headers['x-request-id']) ?? randomUUID();
      res.setHeader('X-Request-Id', requestId);
      requestContext.run({ requestId }, next);
    });

    this.app.use(
      pinoHttp({
        logger: pinoLogger,
        genReqId: (_req, res) => String(res.getHeader('X-Request-Id')),
        // The logger's mixin already adds requestId/userId from the request context.
        quietReqLogger: true,
        customLogLevel: (_req, res, err) =>
          err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
        autoLogging: { ignore: (req) => req.url === '/health' },
        serializers: {
          req: (req) => ({ method: req.method, url: req.url }),
          res: (res) => ({ statusCode: res.statusCode }),
        },
      }),
    );

    // Files go through multer, so JSON bodies can stay small.
    this.app.use(express.json({ limit: '1mb' }));
    this.app.use(
      cors({
        origin: env.CORS_ORIGIN,
        credentials: true,
        exposedHeaders: ['X-Request-Id'],
      }),
    );
    this.app.use(compression());
    this.app.use(helmet());
    this.app.use(express.urlencoded({ extended: true, limit: '1mb' }));
    this.app.use(limiter);
  }

  private routes(): void {
    // Liveness probe for Docker / load balancers.
    this.app.get('/health', (_req, res) => {
      res.json({ status: 'ok', uptime: process.uptime() });
    });

    // API reference: Swagger UI at /docs, the spec at /docs/openapi.json.
    this.app.use('/docs', docsRoute);
    this.app.use('/api/user', userRoute);
    this.app.use('/api/admin', adminRoute);
    this.app.use('/api/ride', rideRoute);
    this.app.use('/api/auth', authRoute);
    this.app.use('/api/chat', chatRoute);
  }

  private errorHandling(): void {
    this.app.use((_req, res) => {
      res.status(404).json({ message: 'Not found' });
    });

    // Last resort: JSON instead of Express's HTML error page, without internals.

    this.app.use(
      (
        err: Error & { status?: number; type?: string },
        _req: Request,
        res: Response,
        _next: NextFunction,
      ) => {
        const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
        if (status >= 500) logger.error('Unhandled error:', err);
        res.status(status).json({
          message:
            err.type === 'entity.parse.failed'
              ? 'Malformed JSON body'
              : err.type === 'entity.too.large'
                ? 'Request body too large'
                : status >= 500
                  ? 'Internal Server Error'
                  : err.message,
        });
      },
    );
  }

  public startServer(port: number): void {
    this.server.listen(port, () => {
      logger.info(`API-Gateway started on ${port}`);
    });
  }

  public stopServer(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socketService.close();
      this.server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

export default App;
