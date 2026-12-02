import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createOwnersRouter } from './routes/owners.js';
import { createRegistrationsRouter } from './routes/registrations.js';
import { createServicesRouter } from './routes/services.js';
import { createVehiclesRouter } from './routes/vehicles.js';

/**
 * Builds and configures the Express application.
 * @param {{ db: import('node:sqlite').DatabaseSync, config: { jwtSecret: string, jwtExpiresIn: string } }} options
 */
export function createApp({ db, config }) {
  const app = express();
  const authenticate = createAuthMiddleware(db, config.jwtSecret);

  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', createAuthRouter(db, config, authenticate));
  app.use('/api/owners', authenticate, createOwnersRouter(db));
  app.use('/api/vehicles', authenticate, createVehiclesRouter(db));
  app.use('/api/registrations', authenticate, createRegistrationsRouter(db));
  app.use('/api/services', authenticate, createServicesRouter(db));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
