import { Application } from "express";
import { env } from "./config/env";
import http from "http";
import express from "express";
import cors from "cors";
import compression from 'compression';
import helmet from 'helmet';
import { limiter } from './utils/rateLimit';
import userRoute from "./modules/user/route";
import adminRoute from './modules/admin/route';
import rideRoute from "./modules/ride/route";
import morgan from "morgan";
import authRoute from "./modules/auth/route";
import SocketService from "./services/socket";
import chatRoute from "./modules/chat/route";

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
  }

  private applyMiddleware(): void {

    this.app.use(morgan('combined'));
  
    this.app.use(express.json({ limit: "50mb" }));
    this.app.use(
      cors({
        origin: env.CORS_ORIGIN,
        credentials: true,
      })
    );
    this.app.use(compression());
    this.app.use(helmet());
    this.app.use(express.urlencoded({ extended: true }));
    this.app.use(limiter);
  }

  private routes(): void {
    // Liveness probe for Docker / load balancers.
    this.app.get("/health", (_req, res) => {
      res.json({ status: "ok", uptime: process.uptime() });
    });

    this.app.use("/api/user", userRoute);
    this.app.use('/api/admin', adminRoute);
    this.app.use('/api/ride', rideRoute);
    this.app.use('/api/auth', authRoute);
    this.app.use('/api/chat', chatRoute);

  }

  public startServer(port: number): void {
    this.server.listen(port, () => {
      console.log(`API-Gateway started on ${port}`);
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
