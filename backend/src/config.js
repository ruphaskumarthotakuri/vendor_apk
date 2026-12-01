import { randomBytes } from 'node:crypto';

const isProduction = process.env.NODE_ENV === 'production';
const webOrigins = [process.env.ADMIN_ORIGIN || 'http://localhost:5173', process.env.VENDOR_ORIGIN]
  .map(origin => origin?.trim())
  .filter(Boolean);
if (!isProduction) {
  webOrigins.push('http://localhost:8081', 'http://127.0.0.1:8081', 'http://localhost:19006', 'http://localhost:5174', 'http://localhost:5175');
}

function requireSecret(name, fallback) {
  const val = process.env[name]?.trim();
  if (val) return val;
  if (isProduction) {
    throw new Error(`Missing required environment variable in production: ${name}`);
  }
  return fallback;
}

export const config = {
  env: process.env.NODE_ENV || 'development',
  isProduction,
  port: Number(process.env.PORT || 4000),
  mongodbUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/village_commerce?replicaSet=rs0',
  webOrigins,
  trustProxyHops: Number(process.env.TRUST_PROXY_HOPS || 0),
  jwtSecret: requireSecret('JWT_SECRET', `dev-jwt-${randomBytes(16).toString('hex')}`),
  riderHandoverSecret: process.env.RIDER_HANDOVER_SECRET?.trim() || requireSecret('JWT_SECRET', `dev-handover-${randomBytes(32).toString('hex')}`),
  riderDocumentKey: process.env.RIDER_DOCUMENT_KEY?.trim() || '',
  dispatchInApi: process.env.RIDER_DISPATCH_IN_API !== 'false',
  jwtTtlSeconds: Number(process.env.JWT_TTL_SECONDS || 60 * 60 * 24 * 7),
  bootstrapAdminEmail: process.env.BOOTSTRAP_ADMIN_EMAIL?.trim() || '',
  bootstrapAdminPassword: process.env.BOOTSTRAP_ADMIN_PASSWORD || '',
  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID?.trim() || '',
    keySecret: process.env.RAZORPAY_KEY_SECRET?.trim() || '',
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '',
    baseUrl: process.env.RAZORPAY_BASE_URL?.trim() || 'https://api.razorpay.com/v1',
  },
  push: {
    expoAccessToken: process.env.EXPO_ACCESS_TOKEN?.trim() || '',
    fcmServerKey: process.env.FCM_SERVER_KEY?.trim() || '',
  },
  routingBaseUrl: process.env.ROUTING_BASE_URL?.trim() || '',
  publicProductImageOrigin: process.env.PUBLIC_PRODUCT_IMAGE_ORIGIN?.trim() || '',
};
