import { createServer } from 'node:http';
import { createApp } from './app.js';
import { config } from './config.js';
import { connectDb, disconnectDb } from './db.js';
import { createRealtimeServer } from './lib/realtime.js';
import { runDispatch } from './services/delivery.js';

let io = null;
const app = createApp({ getIo: () => io });
const httpServer = createServer(app);
io = createRealtimeServer(httpServer);
let dispatchTimer;
let dispatcherRunning = false;
let stopping = false;

async function dispatch() {
  if (dispatcherRunning || stopping) return;
  dispatcherRunning = true;
  try { await runDispatch(io); }
  catch (error) { console.error('Rider dispatch failed:', error.message); }
  finally { dispatcherRunning = false; }
}

async function start() {
  await connectDb();
  if (config.dispatchInApi) {
    void dispatch();
    dispatchTimer = setInterval(dispatch, 5000);
  }
  httpServer.listen(config.port, () => {
    console.log(`Backend listening on http://localhost:${config.port}`);
  });
}

async function shutdown(signal) {
  console.log(`Received ${signal}, shutting down...`);
  stopping = true;
  clearInterval(dispatchTimer);
  io?.close();
  httpServer.close(async () => {
    await disconnectDb();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
