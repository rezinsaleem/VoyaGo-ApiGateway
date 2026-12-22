import SwaggerParser from '@apidevtools/swagger-parser';
import type { Router } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/grpc/loader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/grpc/loader')>()),
  createClient: () => ({}), // no gRPC connections needed to inspect routes
}));

import App from '../src/app';
import { openApiSpec } from '../src/docs/openapi';
import adminRoute from '../src/modules/admin/route';
import authRoute from '../src/modules/auth/route';
import chatRoute from '../src/modules/chat/route';
import rideRoute from '../src/modules/ride/route';
import userRoute from '../src/modules/user/route';

// Same mount points as App.routes().
const mounts: Record<string, Router> = {
  '/api/user': userRoute,
  '/api/admin': adminRoute,
  '/api/ride': rideRoute,
  '/api/auth': authRoute,
  '/api/chat': chatRoute,
};

type Layer = { route?: { path: string; methods: Record<string, boolean> } };

/** Every "METHOD /path" Express serves, in OpenAPI path syntax. */
function expressRoutes(): string[] {
  return Object.entries(mounts).flatMap(([prefix, router]) =>
    (router.stack as Layer[])
      .filter((layer) => layer.route)
      .flatMap(({ route }) =>
        Object.keys(route!.methods).map(
          (method) => `${method.toUpperCase()} ${prefix}${route!.path.replace(/:(\w+)/g, '{$1}')}`,
        ),
      ),
  );
}

function documentedRoutes(): string[] {
  return Object.entries(openApiSpec.paths).flatMap(([path, ops]) =>
    Object.keys(ops).map((method) => `${method.toUpperCase()} ${path}`),
  );
}

describe('OpenAPI spec', () => {
  it('is a valid OpenAPI 3.1 document with resolvable references', async () => {
    await expect(
      SwaggerParser.validate(structuredClone(openApiSpec) as never),
    ).resolves.toBeTruthy();
  });

  it('documents exactly the routes the gateway serves', () => {
    const served = expressRoutes().sort();
    const documented = documentedRoutes()
      .filter((r) => r !== 'GET /health')
      .sort();
    expect(documented).toEqual(served);
  });

  it('is served as JSON and as Swagger UI', async () => {
    const { app } = new App();
    const spec = await request(app).get('/docs/openapi.json');
    expect(spec.status).toBe(200);
    expect(spec.body.openapi).toBe('3.1.0');

    const ui = await request(app).get('/docs/').redirects(1);
    expect(ui.status).toBe(200);
    expect(ui.text).toContain('swagger-ui');
  });
});
