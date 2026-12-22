import { Server as HttpServer } from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import { AuthService } from '../grpc/auth.client';
import jwt from 'jsonwebtoken';
import { Tokens } from '../interfaces/interface';
import { env } from '../config/env';
import { grpcCall } from '../grpc/call';

class SocketService {
  private io: SocketIOServer;
  private socketMap: Map<string, any>;

  constructor(server: HttpServer) {
    this.io = new SocketIOServer(server, {
      cors: {
        origin: env.CORS_ORIGIN,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      },
    });
    this.socketMap = new Map();
    this.io.use(this.authenticateSocket.bind(this));
    this.initializeSocketEvents();
  }

  /** Returns the user id from a valid access token, or null. */
  private userIdFromAccessToken(token: string): string | null {
    try {
      const claims = jwt.verify(token, env.JWT_ACCESS_SECRET) as { id?: string; typ?: string };
      return claims.typ === 'access' && claims.id ? claims.id : null;
    } catch {
      return null;
    }
  }

  /**
   * Handshake auth: a valid access token, or a refresh token we can exchange for one.
   * The verified user id is stored on socket.data; clients never get to claim an id.
   */
  private async authenticateSocket(socket: Socket, next: (err?: Error) => void) {
    const { token, refreshToken } = socket.handshake.auth ?? {};

    const userId = token ? this.userIdFromAccessToken(token) : null;
    if (userId) {
      socket.data.userId = userId;
      return next();
    }

    if (!refreshToken) {
      return next(new Error('Authentication error'));
    }

    try {
      const tokens = await grpcCall<Tokens>(AuthService, 'RefreshToken', { token: refreshToken });
      const refreshedId = this.userIdFromAccessToken(tokens.access_token);
      if (!refreshedId) return next(new Error('Authentication error'));
      socket.data.userId = refreshedId;
      // Delivered once connected (events emitted inside middleware are not sent).
      socket.data.newTokens = { token: tokens.access_token, refreshToken: tokens.refresh_token };
      return next();
    } catch {
      return next(new Error('Authentication error'));
    }
  }

  private initializeSocketEvents(): void {
    this.io.on('connection', (socket: Socket) => {
      console.log(`Client connected: ${socket.id}`);
      socket.emit('authenticated', { message: 'You are authenticated' });
      if (socket.data.newTokens) socket.emit('newTokens', socket.data.newTokens);

      // The payload is ignored: the user is whoever authenticated this socket.
      socket.on('join_chat', () => {
        this.socketMap.set(socket.data.userId, socket.id);
      });
      

      socket.on('message', (msg: string) => {
        console.log(`Received message: ${msg}`);
        // Handle received message here, e.g., save to database or broadcast
        this.io.emit('message', msg); // Broadcast to all clients
      });

      socket.on('disconnect', () => {
        console.log(`Client disconnected: ${socket.id}`);
        if (this.socketMap.get(socket.data.userId) === socket.id) {
          this.socketMap.delete(socket.data.userId);
        }
      });

      socket.on('error', (error) => {
        console.error('Socket error:', error);
        socket.emit('error', { message: 'An error occurred with the socket connection' });
      });
    });
  }

  public close(): void {
    this.io.close();
  }
}

export default SocketService;
