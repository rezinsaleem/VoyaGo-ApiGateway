import { randomUUID } from 'node:crypto';
import { Server as HttpServer } from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import { AuthService } from '../grpc/auth.client';
import jwt from 'jsonwebtoken';
import { Tokens } from '../interfaces/interface';
import { env } from '../config/env';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { GrpcCallError, grpcCall } from '../grpc/call';
import { ChatService } from '../grpc/chat.client';
import { UserService } from '../grpc/user.client';
import { ChatMessage } from '../modules/chat/controller';
import { requestContext } from '../observability/context';
import { logger } from '../observability/logger';

type Ack = (response: { ok: boolean; message?: ChatMessage; error?: string }) => void;

class SocketService {
  private io: SocketIOServer;

  constructor(server: HttpServer) {
    this.io = new SocketIOServer(server, {
      cors: {
        origin: env.CORS_ORIGIN,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      },
    });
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

  /** Sliding-window limit per socket: at most MAX_EVENTS chat events per WINDOW_MS. */
  private allowEvent(socket: Socket): boolean {
    const now = Date.now();
    const recent: number[] = (socket.data.eventTimes ?? []).filter(
      (t: number) => now - t < SocketService.WINDOW_MS,
    );
    if (recent.length >= SocketService.MAX_EVENTS) {
      socket.data.eventTimes = recent;
      return false;
    }
    recent.push(now);
    socket.data.eventTimes = recent;
    return true;
  }

  private static readonly WINDOW_MS = 10_000;
  private static readonly MAX_EVENTS = 20;

  private static room(userId: string): string {
    return `user:${userId}`;
  }

  private initializeSocketEvents(): void {
    this.io.on('connection', (socket: Socket) => {
      const userId: string = socket.data.userId;
      // One room per user: every open tab/device of that user receives their events.
      socket.join(SocketService.room(userId));
      socket.emit('authenticated', { message: 'You are authenticated' });
      if (socket.data.newTokens) socket.emit('newTokens', socket.data.newTokens);

      /**
       * send_message { to, text }  ->  ack({ ok, message } | { ok: false, error })
       * Persisted by the Chat Service first, then pushed to both participants.
       */
      socket.on(
        'send_message',
        this.traced(
          userId,
          'send_message',
          async (payload: { to?: string; text?: string }, ack?: Ack) => {
            const reply: Ack = typeof ack === 'function' ? ack : () => undefined;
            if (!this.allowEvent(socket))
              return reply({ ok: false, error: 'You are sending messages too fast' });

            const to = String(payload?.to ?? '');
            try {
              const recipient = await grpcCall<{ _id: string; accountStatus?: string }>(
                UserService,
                'GetUser',
                { id: to },
              );
              if (!recipient?._id) return reply({ ok: false, error: 'Recipient not found' });

              const message = await grpcCall<ChatMessage>(ChatService, 'SendMessage', {
                senderId: userId,
                receiverId: to,
                text: payload?.text ?? '',
              });
              this.io
                .to(SocketService.room(to))
                .to(SocketService.room(userId))
                .emit('new_message', message);
              reply({ ok: true, message });
            } catch (err) {
              const e = err as GrpcCallError;
              if (e.code === GrpcStatus.INVALID_ARGUMENT)
                return reply({ ok: false, error: e.details });
              logger.error('send_message failed:', e.message);
              reply({ ok: false, error: 'Message could not be sent' });
            }
          },
        ),
      );

      /** mark_read { from }: the user has read `from`'s messages; tell `from`. */
      socket.on(
        'mark_read',
        this.traced(userId, 'mark_read', async (payload: { from?: string }) => {
          const from = String(payload?.from ?? '');
          if (!from || !this.allowEvent(socket)) return;
          try {
            const { updated } = await grpcCall<{ updated: number }>(ChatService, 'MarkRead', {
              userId,
              otherUserId: from,
            });
            if (updated > 0) {
              this.io
                .to(SocketService.room(from))
                .emit('messages_read', { by: userId, at: new Date().toISOString() });
            }
          } catch (err) {
            logger.error('mark_read failed:', (err as Error).message);
          }
        }),
      );

      /** typing { to }: relayed as-is, never stored. */
      socket.on('typing', (payload: { to?: string }) => {
        const to = String(payload?.to ?? '');
        if (!to || !this.allowEvent(socket)) return;
        this.io.to(SocketService.room(to)).emit('typing', { from: userId });
      });

      socket.on('error', (error) => {
        logger.error('Socket error:', error.message);
      });
    });
  }

  /**
   * Runs a socket event handler in its own request context (fresh request id,
   * the socket's user), so its logs and downstream gRPC calls can be traced.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private traced<A extends any[]>(
    userId: string,
    event: string,
    handler: (...args: A) => Promise<unknown>,
  ) {
    return (...args: A): void => {
      const requestId = randomUUID();
      requestContext.run({ requestId, userId }, () => {
        logger.debug({ event }, `socket ${event}`);
        handler(...args).catch((err) => logger.error(`socket ${event} failed:`, err));
      });
    };
  }

  public close(): void {
    this.io.close();
  }
}

export default SocketService;
