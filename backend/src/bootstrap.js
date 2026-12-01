import { config } from './config.js';
import { connectDb, disconnectDb } from './db.js';
import { hashPassword } from './lib/auth.js';
import { User } from './models/index.js';

async function bootstrap() {
  if (!config.bootstrapAdminEmail || !config.bootstrapAdminPassword) {
    throw new Error('BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD must be set.');
  }

  const email = config.bootstrapAdminEmail.toLowerCase();
  if (config.isProduction && (email === 'admin' || config.bootstrapAdminPassword.length < 12)) {
    throw new Error('Production bootstrap requires an admin email and a password of at least 12 characters.');
  }
  await connectDb();
  const passwordHash = hashPassword(config.bootstrapAdminPassword);

  const admin = await User.findOneAndUpdate(
    { email },
    {
      $set: {
        role: 'admin',
        name: 'Platform Admin',
        email,
        passwordHash,
        active: true,
      },
    },
    { upsert: true, new: true },
  );

  console.log(`Bootstrapped admin user: ${admin.email} (${admin._id})`);
  await disconnectDb();
}

bootstrap().catch(async (err) => {
  console.error('Bootstrap failed:', err.message);
  await disconnectDb();
  process.exit(1);
});
