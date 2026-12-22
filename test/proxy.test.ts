import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

// Before the app (and so env.ts) loads: one proxy hop, tiny auth budget.
vi.hoisted(() => {
  process.env.TRUST_PROXY = '1';
  process.env.AUTH_RATE_LIMIT_MAX = '2';
});
vi.mock('../src/grpc/loader', async (importOriginal) => {
  const { fakeGrpcService } = await import('./fakes');
  const user = fakeGrpcService();
  user.handlers.LoginUser = () => ({ message: 'InvalidCredentials' });
  return {
    ...(await importOriginal<typeof import('../src/grpc/loader')>()),
    createClient: () => user.client,
  };
});

import App from '../src/app';

describe('behind a reverse proxy (TRUST_PROXY=1)', () => {
  const { app } = new App();
  const login = (ip: string) =>
    request(app)
      .post('/api/user/loginUser')
      .set('X-Forwarded-For', ip)
      .send({ email: 'a@x.io', password: 'x' });

  it('rate limits each client IP separately, not the proxy as a whole', async () => {
    expect((await login('203.0.113.1')).status).toBe(201);
    expect((await login('203.0.113.1')).status).toBe(201);
    expect((await login('203.0.113.1')).status).toBe(429);
    // A different client behind the same proxy still has its full budget.
    expect((await login('203.0.113.2')).status).toBe(201);
  });
});
