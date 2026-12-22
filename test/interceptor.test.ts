import { Metadata } from '@grpc/grpc-js';
import { describe, expect, it } from 'vitest';
import { requestIdInterceptor } from '../src/grpc/loader';
import { requestContext } from '../src/observability/context';

/** Runs the interceptor's start() against a stub next call and returns the metadata it sent. */
function sentMetadata(): Metadata {
  let sent: Metadata | undefined;
  // Stub of the next call in the chain: just captures the outgoing metadata.
  const nextCall = () => ({ start: (metadata: Metadata) => (sent = metadata) });
  const call = requestIdInterceptor({} as never, nextCall as never);
  call.start(new Metadata(), {});
  return sent!;
}

describe('requestIdInterceptor', () => {
  it('adds the current request id as x-request-id metadata', () => {
    const metadata = requestContext.run({ requestId: 'req-42' }, sentMetadata);
    expect(metadata.get('x-request-id')).toEqual(['req-42']);
  });

  it('adds nothing outside a request', () => {
    expect(sentMetadata().get('x-request-id')).toEqual([]);
  });
});
