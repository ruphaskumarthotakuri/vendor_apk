import { Router } from 'express';
import { handleRazorpayWebhook } from '../services/orderService.js';

export function createWebhookRouter({ getIo }) {
  const router = Router();

  router.post('/razorpay', async (req, res, next) => {
    try {
      const signature = req.get('x-razorpay-signature') || '';
      const eventIdHeader = req.get('x-razorpay-event-id') || '';
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
      const result = await handleRazorpayWebhook({
        rawBody,
        signature,
        eventIdHeader,
        io: getIo?.(),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
