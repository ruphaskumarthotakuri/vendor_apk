import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { ApiError } from '../domain.js';
import { User } from '../models/index.js';
import { RiderSession } from '../models/delivery.js';

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hashHex] = stored.split(':');
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

const unusedPasswordHash = hashPassword('unused');

export async function findPasswordAccount(email, password, roles) {
  const user = await User.findOne({ email, role: { $in: roles }, active: true }).select('+passwordHash');
  const matches = verifyPassword(password, user?.passwordHash || unusedPasswordHash);
  if (!user?.passwordHash || !matches) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }
  return user;
}

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

export function signJwt(payload, ttlSeconds = config.jwtTtlSeconds) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64UrlEncode(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds }));
  const signature = createHmac('sha256', config.jwtSecret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

export function verifyJwt(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = createHmac('sha256', config.jwtSecret).update(`${header}.${body}`).digest();
  const actual = Buffer.from(sig, 'base64url');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (claims.exp && claims.exp < Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}

export function extractToken(req) {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7).trim();
  if (req.cookies?.access_token) return req.cookies.access_token;
  return null;
}

export async function activeTokenUser(claims) {
  if (!claims?.sub) return null;
  const user = await User.findById(claims.sub).lean();
  if (!user?.active) return null;
  if (user.role === 'vendor' && claims.pv !== (user.vendorPasswordVersion ?? 0)) return null;
  if (user.role === 'rider' && (!claims.sid || !await RiderSession.exists({
    _id: claims.sid, user: user._id, expiresAt: { $gt: new Date() },
  }))) return null;
  return user;
}

export async function requireAuth(req, _res, next) {
  try {
    const token = extractToken(req);
    const claims = verifyJwt(token);
    if (!claims?.sub) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
    }
    const user = await activeTokenUser(claims);
    if (!user || !user.active) {
      throw new ApiError(401, 'UNAUTHORIZED', 'User account is inactive or missing.');
    }
    req.user = {
      id: String(user._id),
      role: user.role,
      storeIds: (user.storeIds || []).map(String),
      riderId: user.riderId ? String(user.riderId) : null,
      phone: user.phone || null,
      email: user.email || null,
      sessionId: claims.sid || null,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new ApiError(403, 'FORBIDDEN', 'You do not have permission for this action.'));
    }
    next();
  };
}

export function assertStoreScope(user, storeId) {
  if (user.role === 'admin') return;
  if (user.role === 'store_manager' && user.storeIds.includes(String(storeId))) return;
  throw new ApiError(403, 'STORE_SCOPE_DENIED', 'You do not have access to this store.');
}

export function assertVendorScope(user, storeId) {
  if (user.role === 'admin') return;
  if (user.role === 'vendor' && user.storeIds.includes(String(storeId))) return;
  throw new ApiError(403, 'VENDOR_SCOPE_DENIED', 'You do not have access to this store.');
}

export function validate(schema, source = 'body') {
  return (req, res, next) => {
    const parsed = schema.safeParse(req[source]);
    if (!parsed.success) {
      return next(new ApiError(400, 'VALIDATION_ERROR', 'Invalid request payload.', parsed.error.flatten()));
    }
    if (source === 'query') res.locals.validatedQuery = parsed.data;
    else req[source] = parsed.data;
    next();
  };
}
