import { status as GrpcStatus } from '@grpc/grpc-js';
import { Request, Response } from 'express';
import { logger } from '../observability/logger';

const DEFAULT_TIMEOUT_MS = 5_000;

export interface GrpcCallError extends Error {
  code?: GrpcStatus;
  details?: string;
}

/**
 * Promise wrapper around a callback-style gRPC unary call, with a deadline so a
 * stuck downstream service can't hold a request open forever.
 */
export function grpcCall<TRes, TReq = unknown>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  method: string,
  request: TReq,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<TRes> {
  return new Promise((resolve, reject) => {
    const deadline = new Date(Date.now() + timeoutMs);
    client[method](request, { deadline }, (err: GrpcCallError | null, res: TRes) =>
      err ? reject(err) : resolve(res),
    );
  });
}

/** Maps a gRPC status to the closest HTTP status for responses to the browser. */
export function httpStatusFor(code: GrpcStatus | undefined): number {
  switch (code) {
    case GrpcStatus.UNAUTHENTICATED:
      return 401;
    case GrpcStatus.PERMISSION_DENIED:
      return 403;
    case GrpcStatus.NOT_FOUND:
      return 404;
    case GrpcStatus.INVALID_ARGUMENT:
      return 400;
    case GrpcStatus.UNAVAILABLE:
    case GrpcStatus.DEADLINE_EXCEEDED:
      return 503;
    default:
      return 500;
  }
}

/**
 * Sends a safe JSON error for a failed downstream call: the gRPC status picks the
 * HTTP status, and only a service's own validation message (`details`) reaches the
 * client; internals (addresses, stack, metadata) stay in the logs.
 */
export function sendGrpcError(res: Response, err: unknown, context: string): void {
  const e = err as GrpcCallError;
  const message = e?.message ?? String(err);
  if (message.includes('is not configured')) {
    // A third-party integration (payments, S3) has no keys in this environment.
    res.status(503).json({ message });
    return;
  }
  const status = httpStatusFor(e?.code);
  if (status >= 500) logger.error(`${context}:`, err);
  else logger.warn(`${context}: ${message}`);
  res.status(status).json({
    message:
      status === 503
        ? 'Service temporarily unavailable'
        : status >= 500
          ? 'Internal Server Error'
          : e?.details || message,
  });
}

/**
 * Express handler for "call a service, return its answer": runs `call`, responds
 * with `successStatus` and its result, or with sendGrpcError.
 */
export const relay =
  (context: string, call: (req: Request) => Promise<unknown>, successStatus = 200) =>
  async (req: Request, res: Response): Promise<void> => {
    try {
      res.status(successStatus).json(await call(req));
    } catch (err) {
      sendGrpcError(res, err, context);
    }
  };
