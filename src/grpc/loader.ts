import path from 'path';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { requestContext } from '../observability/context';

// proto/ sits at the repo root, one level above both src/ and dist/.
const PROTO_DIR = path.resolve(__dirname, '../../proto');

const loaderOptions: protoLoader.Options = {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
};

/**
 * Forwards the current request id to the downstream service as `x-request-id`
 * metadata, so its logs line up with the gateway's for the same user action.
 */
export const requestIdInterceptor: grpc.Interceptor = (options, nextCall) =>
  new grpc.InterceptingCall(nextCall(options), {
    start(metadata, listener, next) {
      const ctx = requestContext.getStore();
      if (ctx) metadata.set('x-request-id', ctx.requestId);
      next(metadata, listener);
    },
  });

/**
 * Loads `<name>.proto` and returns a client for `<pkg>.<Service>` at `address`.
 * Typed as `any` until clients are generated from the protos (later phase).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createClient(
  protoFile: string,
  pkg: string,
  service: string,
  address: string,
): any {
  const definition = protoLoader.loadSync(path.join(PROTO_DIR, protoFile), loaderOptions);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const grpcObject = grpc.loadPackageDefinition(definition) as any;
  const ClientCtor = grpcObject[pkg]?.[service];
  if (!ClientCtor) {
    throw new Error(`Service ${pkg}.${service} not found in ${protoFile}`);
  }
  return new ClientCtor(address, grpc.credentials.createInsecure(), {
    interceptors: [requestIdInterceptor],
  });
}
