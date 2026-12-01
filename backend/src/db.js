import mongoose from 'mongoose';
import { config } from './config.js';
import { DeliveryAssignment, RiderDocument, RiderLedger, RiderLocation, RiderSession } from './models/delivery.js';
import { AdminAudit, Rider, VendorRegistration, Village } from './models/index.js';

export async function connectDb(uri = config.mongodbUri) {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
  });
  await Promise.all([AdminAudit, DeliveryAssignment, Rider, RiderDocument, RiderLedger, RiderLocation, RiderSession, VendorRegistration, Village].map(model => model.init()));
  return mongoose.connection;
}

export async function disconnectDb() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export async function runInTransaction(fn) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
