import { config } from '../config.js';
import { ApiError, verifySignature } from '../domain.js';

export function isRazorpayConfigured() {
  return Boolean(config.razorpay.keyId && config.razorpay.keySecret);
}

function authHeader() {
  return `Basic ${Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64')}`;
}

async function razorpayRequest(path, { method = 'GET', body } = {}) {
  if (!isRazorpayConfigured()) {
    throw new ApiError(503, 'PAYMENT_GATEWAY_NOT_CONFIGURED', 'Razorpay credentials are not configured.');
  }
  const res = await fetch(`${config.razorpay.baseUrl}${path}`, {
    method,
    headers: {
      Authorization: authHeader(),
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(502, 'PAYMENT_GATEWAY_ERROR', data?.error?.description || 'Razorpay request failed.', data);
  }
  return data;
}

export async function fetchGatewayOrderPayments(gatewayOrderId) {
  if (!isRazorpayConfigured()) return { items: [] };
  return razorpayRequest(`/orders/${encodeURIComponent(gatewayOrderId)}/payments`);
}

export async function createGatewayRefund({ gatewayPaymentId, amountPaise, notes = {} }) {
  if (!isRazorpayConfigured()) {
    if (config.isProduction) {
      throw new ApiError(503, 'PAYMENT_GATEWAY_NOT_CONFIGURED', 'Razorpay credentials are not configured.');
    }
    return {
      id: `rfnd_sandbox_${Date.now()}`,
      payment_id: gatewayPaymentId,
      amount: amountPaise,
      status: 'processed',
      sandbox: true,
    };
  }
  return razorpayRequest(`/payments/${encodeURIComponent(gatewayPaymentId)}/refund`, {
    method: 'POST',
    body: {
      amount: amountPaise,
      notes,
    },
  });
}

export function verifyRazorpayWebhook(rawBody, signature, secret = config.razorpay.webhookSecret) {
  return verifySignature(rawBody, signature, secret);
}
