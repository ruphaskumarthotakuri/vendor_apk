import { pathToFileURL } from 'node:url';
import { connectDb, disconnectDb } from './db.js';
import { processPendingNotifications } from './lib/push.js';
import { expireAwaitingPaymentOrders, reconcilePendingPayments } from './services/orderService.js';
import { runDispatch } from './services/delivery.js';
import { config } from './config.js';

export async function runWorkerTick(io = null) {
  if (!config.dispatchInApi) await runDispatch(io);
  const [expiredOrders, reconciledPayments, sentNotifications] = await Promise.all([
    expireAwaitingPaymentOrders(io),
    reconcilePendingPayments(io),
    processPendingNotifications(),
  ]);
  return { expiredOrders, reconciledPayments, sentNotifications };
}

async function main() {
  await connectDb();
  console.log('Worker connected to MongoDB.');

  let stopping = false;
  let timer;
  const intervalMs = 15_000;

  const loop = async () => {
    if (stopping) return;
    try {
      const stats = await runWorkerTick();
      if (stats.expiredOrders || stats.reconciledPayments || stats.sentNotifications) {
        console.log('Worker tick:', stats);
      }
    } catch (err) {
      console.error('Worker tick error:', err);
    } finally {
      if (!stopping) timer = setTimeout(loop, intervalMs);
    }
  };

  await loop();

  const shutdown = async () => {
    stopping = true;
    clearInterval(timer);
    await disconnectDb();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Worker failed to start:', err);
    process.exit(1);
  });
}
