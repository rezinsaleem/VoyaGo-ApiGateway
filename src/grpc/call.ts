import { status as GrpcStatus } from '@grpc/grpc-js';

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
