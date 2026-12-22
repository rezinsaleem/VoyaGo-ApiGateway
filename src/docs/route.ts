import express, { Router } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { openApiSpec } from './openapi';

const docsRoute: Router = express.Router();

docsRoute.get('/openapi.json', (_req, res) => {
  res.json(openApiSpec);
});

// Swagger UI's bundle needs inline styles and data: images; the rest of the API
// keeps helmet's stricter default policy.
docsRoute.use(
  helmet.contentSecurityPolicy({
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'style-src': ["'self'", "'unsafe-inline'"],
      'img-src': ["'self'", 'data:'],
    },
  }),
  swaggerUi.serve,
  swaggerUi.setup(openApiSpec, {
    customSiteTitle: 'VoyaGo API',
    swaggerOptions: { persistAuthorization: true },
  }),
);

export default docsRoute;
