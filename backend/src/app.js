import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { connectDb } from './db.js';
import { ApiError } from './domain.js';
import { requireAuth, requireRole } from './lib/auth.js';
import { createRealtimeServer } from './lib/realtime.js';
import { productImageTypes, uploadProductImage } from './services/productImages.js';

import { createAdminRouter } from './routes/admin.js';
import authRouter from './routes/auth.js';
import { createCustomerRouter } from './routes/customer.js';
import { createVendorRouter } from './routes/vendor.js';
import { createDeliveryAdminRouter, createRiderRouter } from './routes/rider.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export function createApp({ getIo = () => null, prepareDb } = {}) {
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

  app.use(express.json({ limit: '1mb' }));
  if (prepareDb) {
    app.use('/api/v1', async (_req, _res, next) => {
      try {
        await prepareDb();
      } catch {
        throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'The database is temporarily unavailable.');
      }
      next();
    });
  }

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
  app.post('/api/v1/product-images', requireAuth, requireRole('admin', 'vendor'), rateLimit({
    windowMs: 60_000, limit: 20, keyGenerator: req => req.user.id,
    handler: (_req, _res, next) => next(new ApiError(429, 'UPLOAD_LIMIT', 'Too many image uploads. Try again in a minute.')),
  }), express.raw({ type: productImageTypes, limit: 4 * 1024 * 1024, inflate: false }), uploadProductImage);
  app.post(['/api/v1/vendor/register', '/api/v1/vendor/registration-location'], authLimiter);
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
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'The file or request is too large.' } });
    }
    if (err?.type === 'encoding.unsupported') {
      return res.status(415).json({ error: { code: 'UNSUPPORTED_ENCODING', message: 'Send the image without compression encoding.' } });
    }
    console.error(err);
    return res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
    });
  });

  return app;
}

let connectionAttempt;
function prepareDb() {
  connectionAttempt ??= connectDb().catch(error => {
    console.error('Database connection failed:', error.name, error.code ?? '');
    throw error;
  }).finally(() => { connectionAttempt = undefined; });
  return connectionAttempt;
}

const server = createServer(createApp({ getIo: () => io, prepareDb }));
const io = createRealtimeServer(server, { prepareDb });

export default server;
