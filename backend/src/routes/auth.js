import { Router } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { ApiError } from '../domain.js';
import { findPasswordAccount, hashPassword, requireAuth, signJwt, validate } from '../lib/auth.js';
import { User } from '../models/index.js';
import { isLegacyVendorPassword, vendorPassword } from '../lib/vendorInput.js';

const router = Router();

function setAuthCookie(res, token) {
  res.cookie('access_token', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    maxAge: config.jwtTtlSeconds * 1000,
  });
}

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).email(),
  password: z.string().min(1).max(128),
});

function sendSession(res, user, status = 200) {
  const token = signJwt({ sub: String(user._id), role: user.role,
    ...(user.role === 'vendor' && { pv: user.vendorPasswordVersion ?? 0 }) });
  setAuthCookie(res, token);
  return res.status(status).json({
    token,
    user: {
      id: String(user._id),
      role: user.role,
      name: user.name,
      email: user.email,
      storeIds: (user.storeIds || []).map(String),
    },
  });
}

function login(...roles) {
  return async (req, res) => {
    const { email, password } = req.body;
    const peer = req.socket.remoteAddress;
    if (email === 'admin' && (config.isProduction || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer))) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }
    const user = await findPasswordAccount(email, password, roles);
    if (user.role === 'vendor' && isLegacyVendorPassword(password)) {
      throw new ApiError(401, 'PASSWORD_RESET_REQUIRED', 'Ask your GramBasket administrator for a password reset link.');
    }
    sendSession(res, user);
  };
}

router.post('/admin/login', validate(loginSchema.extend({
  email: z.union([loginSchema.shape.email, z.literal('admin')]),
})), login('admin', 'store_manager'));
router.post('/vendor/login', validate(loginSchema), login('vendor', 'admin'));
router.post('/vendor/reset-password', validate(z.object({
  token: z.string().regex(/^[a-f\d]{64}$/), password: vendorPassword,
})), async (req, res) => {
  const resetHash = createHash('sha256').update(req.body.token).digest('hex');
  const updated = await User.findOneAndUpdate({ role: 'vendor', active: true, vendorResetHash: resetHash,
    vendorResetExpiresAt: { $gt: new Date() } }, {
    $set: { passwordHash: hashPassword(req.body.password) }, $inc: { vendorPasswordVersion: 1 },
    $unset: { vendorResetHash: 1, vendorResetExpiresAt: 1 },
  });
  if (!updated) throw new ApiError(400, 'RESET_INVALID', 'This password reset link is invalid or expired.');
  res.json({ ok: true });
});
router.post('/customer/login', validate(loginSchema), login('customer'));
router.post('/customer/register', validate(loginSchema.extend({
  password: z.string().min(8).max(128),
})), async (req, res) => {
  const { email, password } = req.body;
  const user = await User.create({ email, role: 'customer', passwordHash: hashPassword(password) });
  sendSession(res, user, 201);
});

router.post('/logout', (_req, res) => {
  res.clearCookie('access_token');
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

export default router;
