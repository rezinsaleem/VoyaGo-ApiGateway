import { status } from '@grpc/grpc-js';

type Handler = (request: Record<string, unknown>) => unknown;

/**
 * Stands in for a @grpc/grpc-js client: any method works, in both call styles the
 * gateway uses (request, cb) and (request, options, cb). Tests set `handlers[rpc]`
 * to return a response or throw a { code } error; `calls` records each request.
 */
export function fakeGrpcService() {
  const handlers: Record<string, Handler> = {};
  const calls: { rpc: string; request: Record<string, unknown> }[] = [];
  const client = new Proxy(
    {},
    {
      get:
        (_target, rpc: string) =>
        (request: Record<string, unknown>, ...rest: unknown[]) => {
          const cb = rest.at(-1) as (err: unknown, res?: unknown) => void;
          calls.push({ rpc, request });
          const handler = handlers[rpc];
          setImmediate(() => {
            if (!handler) return cb({ code: status.UNIMPLEMENTED, message: `${rpc} not faked` });
            try {
              cb(null, handler(request));
            } catch (err) {
              cb(err);
            }
          });
        },
    },
  );
  return { client, handlers, calls };
}

export const grpcError = (code: status, details = 'error') =>
  Object.assign(new Error(details), { code, details });
