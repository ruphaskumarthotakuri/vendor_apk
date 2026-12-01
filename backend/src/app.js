import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
import { ApiError } from './domain.js';
import { createAdminRouter } from './routes/admin.js';
import authRouter from './routes/auth.js';
import { createCustomerRouter } from './routes/customer.js';
import { createVendorRouter } from './routes/vendor.js';
import { createDeliveryAdminRouter, createRiderRouter } from './routes/rider.js';
import { createWebhookRouter } from './routes/webhooks.js';

export function createApp({ getIo = () => null } = {}) {
  const app = express();

  app.set('trust proxy', config.trustProxyHops);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors({
    origin: config.webOrigins,
    credentials: true,
  }));
  app.use(compression());
  app.use(cookieParser());
  app.use('/assets', express.static(join(__dirname, '..', 'assets')));

  // Webhook route MUST receive raw request bytes before express.json() parses the body.
  app.use('/api/v1/webhooks', express.raw({ type: 'application/json', limit: '1mb' }), createWebhookRouter({ getIo }));

  app.use(express.json({ limit: '1mb' }));

  const authLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => config.env === 'test',
  });

  app.get('/api/v1/health', (_req, res) => {
    const dbReady = mongoose.connection.readyState === 1;
    res.status(dbReady ? 200 : 503).json({
      ok: dbReady,
      service: 'village-commerce-backend',
      dbState: mongoose.connection.readyState,
    });
  });

  app.use('/api/v1/auth', authLimiter, authRouter);
  app.use(['/api/v1/rider/auth/login', '/api/v1/rider/auth/register', '/api/v1/rider/auth/refresh'], authLimiter);
  app.use('/api/v1/rider', createRiderRouter({ getIo }));
  app.use('/api/v1/admin/delivery', createDeliveryAdminRouter({ getIo }));
  app.use('/api/v1/admin', createAdminRouter({ getIo }));
  app.use('/api/v1/customer', createCustomerRouter({ getIo }));
  app.use('/api/v1/vendor', createVendorRouter({ getIo }));

  app.use((_req, _res, next) => {
    next(new ApiError(404, 'NOT_FOUND', 'Route not found.'));
  });

  app.use((err, _req, res, _next) => {
    if (err instanceof ApiError) {
      return res.status(err.status).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
      });
    }
    if (err?.name === 'CastError') {
      return res.status(400).json({
        error: { code: 'INVALID_ID', message: 'Invalid resource identifier.' },
      });
    }
    if (err?.code === 11000) {
      return res.status(409).json({
        error: { code: 'DUPLICATE_RESOURCE', message: 'A record with those unique fields already exists.' },
      });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({
        error: { code: 'INVALID_JSON', message: 'Malformed JSON body.' },
      });
    }
    console.error(err);
    return res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
    });
  });

  return app;
}
