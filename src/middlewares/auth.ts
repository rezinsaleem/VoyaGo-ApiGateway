import { NextFunction, Request, Response } from 'express';
import { AuthService } from '../grpc/auth.client';
import { GrpcCallError, grpcCall, httpStatusFor } from '../grpc/call';
import { requestContext } from '../observability/context';
import { logger } from '../observability/logger';

type Role = 'user' | 'admin';

function bearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return undefined;
  return header.slice('Bearer '.length).trim() || undefined;
}

/**
 * Requires a valid access token with the given role. The Auth Service verifies it;
 * the caller's identity is attached as `req.user` for handlers to use instead of
 * trusting ids sent in the body or URL.
 */
export const authenticate =
  (requiredRole: Role) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = bearerToken(req);
    if (!token) {
      res.status(401).json({ success: false, message: 'Token not provided' });
      return;
    }

    try {
      const result = await grpcCall<{ user_id: string; role: string }>(
        AuthService,
        'IsAuthenticated',
        { token, requiredRole },
      );
      req.user = { userId: result.user_id, role: result.role };
      const ctx = requestContext.getStore();
      if (ctx) ctx.userId = result.user_id;
      next();
    } catch (err) {
      const status = httpStatusFor((err as GrpcCallError).code);
      if (status >= 500) logger.error('Auth Service error:', (err as Error).message);
      res.status(status).json({
        success: false,
        message:
          status === 401
            ? 'Invalid or expired token'
            : status === 403
              ? 'Forbidden: you do not have the required permissions'
              : 'Authentication service unavailable',
      });
    }
  };

/** For routes like /updateProfile/:id: the :id must be the authenticated user. */
export const requireSelf =
  (param = 'id') =>
  (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user || req.params[param] !== req.user.userId) {
      res.status(403).json({ success: false, message: 'Forbidden: not your account' });
      return;
    }
    next();
  };
