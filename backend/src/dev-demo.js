import { createServer } from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createApp } from './app.js';
import { config } from './config.js';
import { connectDb, disconnectDb } from './db.js';
import { hashPassword } from './lib/auth.js';
import { createRealtimeServer } from './lib/realtime.js';
import {
  Address,
  BusinessSettings,
  Category,
  Coupon,
  CoverageRequest,
  Inventory,
  Notification,
  Order,
  Payment,
  Product,
  ProductApprovalRequest,
  Promotion,
  Rider,
  Settlement,
  Store,
  SupportTicket,
  User,
  Vendor,
  VendorRegistration,
  Village,
} from './models/index.js';

async function seedDemoData() {
  await BusinessSettings.findOneAndUpdate(
    { key: 'default' },
    { $setOnInsert: { key: 'default', brandName: 'GramBasket', estimatedDeliveryMinutes: 18 } },
    { upsert: true },
  );

  const admin = await User.findOneAndUpdate(
    { email: 'admin@grambasket.in' },
    {
      $setOnInsert: {
        role: 'admin',
        name: 'Platform Admin',
        email: 'admin@grambasket.in',
        passwordHash: hashPassword('AdminPass123!'),
        active: true,
      },
    },
    { upsert: true, new: true },
  );

  const [village, village2] = await Village.insertMany([
    { name: 'Kothapalli', district: 'Karimnagar', state: 'Telangana', center: { type: 'Point', coordinates: [79.1288, 18.4386] } },
    { name: 'Vemulawada', district: 'Rajanna Sircilla', state: 'Telangana', center: { type: 'Point', coordinates: [78.8672, 18.4665] } },
  ]);

  const [vendor, vendor2] = await Vendor.insertMany([
    { name: 'Sri Lakshmi Kirana', contactName: 'Ramesh', phone: '+919876543210' },
    { name: 'Annapurna Fresh Mart', contactName: 'Srinivas', phone: '+919876500001' },
  ]);

  const fullWeekHours = Array.from({ length: 7 }, (_, weekday) => ({ weekday, start: 0, end: 1440 }));
  const [store, store2] = await Store.insertMany([
    {
      village: village._id,
      vendor: vendor._id,
      name: 'Kothapalli Kirana Hub',
      location: { type: 'Point', coordinates: [79.1288, 18.4386] },
      radiusMetres: 3000,
      hours: fullWeekHours,
      deliveryPolicy: { minimumPaise: 5000, deliveryPaise: 1500, freeAbovePaise: 29900 },
      maxActiveOrders: 50,
      activeOrderCount: 2,
    },
    {
      village: village2._id,
      vendor: vendor2._id,
      name: 'Vemulawada Daily Mart',
      location: { type: 'Point', coordinates: [78.8672, 18.4665] },
      radiusMetres: 2500,
      hours: fullWeekHours,
      deliveryPolicy: { minimumPaise: 5000, deliveryPaise: 1500, freeAbovePaise: 29900 },
      maxActiveOrders: 40,
      activeOrderCount: 1,
    },
  ]);

  await Category.insertMany([
    { name: 'Staples', nameTe: 'నిత్యావసరాలు', slug: 'staples', sortOrder: 1 },
    { name: 'Dairy', nameTe: 'పాలు & పెరుగు', slug: 'dairy', sortOrder: 2 },
    { name: 'Vegetables', nameTe: 'కూరగాయలు', slug: 'vegetables', sortOrder: 3 },
    { name: 'Beverages', nameTe: 'పానీయాలు', slug: 'beverages', sortOrder: 4 },
  ]);

  const products = await Product.insertMany([
    { sku: 'RICE-1KG', name: 'Sona Masoori Rice', nameTe: 'సోనా మసూరి బియ్యం', aliases: ['biyyam', 'rice', 'బియ్యం'], category: 'staples', unit: '1 kg', imageUrl: '/assets/products/rice.svg', mrpPaise: 7500, pricePaise: 6200 },
    { sku: 'MILK-500ML', name: 'Farm Fresh Milk', nameTe: 'తాజా పాలు', aliases: ['paalu', 'milk', 'పాలు'], category: 'dairy', unit: '500 ml', imageUrl: '/assets/products/milk.svg', mrpPaise: 3200, pricePaise: 2900 },
    { sku: 'TOMATO-500G', name: 'Local Tomatoes', nameTe: 'టమాటాలు', aliases: ['tamata', 'tomato', 'టమాటా'], category: 'vegetables', unit: '500 g', imageUrl: '/assets/products/tomato.svg', mrpPaise: 2500, pricePaise: 1900 },
    { sku: 'OIL-1L', name: 'Groundnut Oil', nameTe: 'వేరుశెనగ నూనె', aliases: ['nune', 'oil', 'నూనె'], category: 'staples', unit: '1 L', imageUrl: '/assets/products/oil.svg', mrpPaise: 19500, pricePaise: 17500 },
    { sku: 'DAL-1KG', name: 'Toor Dal', nameTe: 'కందిపప్పు', aliases: ['kandipappu', 'dal', 'పప్పు'], category: 'staples', unit: '1 kg', imageUrl: '/assets/products/dal.svg', mrpPaise: 16500, pricePaise: 14500 },
    { sku: 'TEA-250G', name: 'Masala Chai Powder', nameTe: 'టీ పొడి', aliases: ['chai', 'tea', 'టీ'], category: 'beverages', unit: '250 g', imageUrl: '/assets/products/tea.svg', mrpPaise: 11000, pricePaise: 9500 },
  ]);

  await Inventory.insertMany([
    ...products.map((p, idx) => ({ store: store._id, product: p._id, availableQty: idx === 2 ? 4 : 40 })),
    ...products.slice(0, 4).map(p => ({ store: store2._id, product: p._id, availableQty: 25 })),
  ]);

  await Coupon.insertMany([
    {
      code: 'FIRST10',
      type: 'fixed',
      value: 1000,
      minimumPaise: 5000,
      startsAt: new Date(Date.now() - 86_400_000),
      endsAt: new Date(Date.now() + 30 * 86_400_000),
      firstOrder: true,
      villageIds: [village._id, village2._id],
    },
    {
      code: 'GRAM20',
      type: 'fixed',
      value: 2000,
      minimumPaise: 15000,
      startsAt: new Date(Date.now() - 86_400_000),
      endsAt: new Date(Date.now() + 30 * 86_400_000),
      firstOrder: false,
      villageIds: [],
    },
  ]);

  await Promotion.insertMany([
    {
      title: 'Welcome to GramBasket!',
      titleTe: 'గ్రామ్‌బాస్కెట్‌కు స్వాగతం!',
      subtitle: 'Flat ₹10 off on your first village order',
      couponCode: 'FIRST10',
      villageIds: [village._id],
    },
    {
      title: 'Weekend Kirana Saver',
      titleTe: 'వారాంతపు కిరాణా ఆఫర్',
      subtitle: 'Save ₹20 on orders above ₹150',
      couponCode: 'GRAM20',
      villageIds: [village._id, village2._id],
    },
  ]);

  const [rider1, rider2] = await Rider.insertMany([
    { name: 'Raju', phone: '+919876543211', village: village._id, store: store._id },
    { name: 'Suresh', phone: '+919876543212', village: village2._id, store: store2._id },
  ]);

  const [cust1, cust2] = await User.insertMany([
    { role: 'customer', name: 'Lakshmi Devi', email: 'customer@grambasket.in', passwordHash: hashPassword('CustomerPass123!'), phone: '+919876543210', favorites: [products[0]._id, products[1]._id] },
    { role: 'customer', name: 'Venkatesh Rao', email: 'customer2@grambasket.in', passwordHash: hashPassword('Customer2Pass123!'), phone: '+919123456789', favorites: [products[2]._id] },
  ]);

  await User.findOneAndUpdate(
    { email: 'manager1@grambasket.in' },
    {
      $setOnInsert: {
        role: 'store_manager',
        name: 'Kothapalli Manager',
        email: 'manager1@grambasket.in',
        passwordHash: hashPassword('MgrPass123!'),
        storeIds: [store._id],
        active: true,
      },
    },
    { upsert: true },
  );

  const addr1 = await Address.create({
    customer: cust1._id,
    label: 'Home',
    line1: 'H.No 4-12, Main Road, Kothapalli',
    landmark: 'Near Hanuman Temple',
    village: village._id,
    location: { type: 'Point', coordinates: [79.1310, 18.4400] },
    isDefault: true,
  });

  const addr2 = await Address.create({
    customer: cust2._id,
    label: 'Farm House',
    line1: 'Plot 8, Canal Road, Kothapalli',
    landmark: 'Near Primary School',
    village: village._id,
    location: { type: 'Point', coordinates: [79.1260, 18.4360] },
    isDefault: true,
  });

  const sampleOrders = await Order.insertMany([
    {
      orderNumber: 'VLG-DEMO-1001',
      customer: cust1._id,
      store: store._id,
      village: village._id,
      idempotencyKey: 'demo-seed-1001',
      requestHash: 'demo-seed-1001',
      status: 'placed',
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      reservationStatus: 'reserved',
      items: [
        { product: products[0]._id, sku: products[0].sku, name: products[0].name, unit: products[0].unit, mrpPaise: 7500, pricePaise: 6200, quantity: 2, lineTotalPaise: 12400 },
        { product: products[1]._id, sku: products[1].sku, name: products[1].name, unit: products[1].unit, mrpPaise: 3200, pricePaise: 2900, quantity: 1, lineTotalPaise: 2900 },
      ],
      pricing: { subtotalPaise: 15300, mrpPaise: 18200, discountPaise: 1000, deliveryPaise: 1500, totalPaise: 15800 },
      storeSnapshot: { name: store.name, radiusMetres: store.radiusMetres, location: store.location },
      addressSnapshot: { label: addr1.label, line1: addr1.line1, landmark: addr1.landmark, location: addr1.location, distanceMetres: 280 },
      timeline: [{ status: 'placed', at: new Date(), note: 'Order created (COD)' }],
    },
    {
      orderNumber: 'VLG-DEMO-1002',
      customer: cust2._id,
      store: store._id,
      village: village._id,
      rider: rider1._id,
      idempotencyKey: 'demo-seed-1002',
      requestHash: 'demo-seed-1002',
      status: 'out_for_delivery',
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      reservationStatus: 'consumed',
      items: [
        { product: products[3]._id, sku: products[3].sku, name: products[3].name, unit: products[3].unit, mrpPaise: 19500, pricePaise: 17500, quantity: 1, lineTotalPaise: 17500 },
      ],
      pricing: { subtotalPaise: 17500, mrpPaise: 19500, discountPaise: 0, deliveryPaise: 1500, totalPaise: 19000 },
      storeSnapshot: { name: store.name, radiusMetres: store.radiusMetres, location: store.location },
      addressSnapshot: { label: addr2.label, line1: addr2.line1, landmark: addr2.landmark, location: addr2.location, distanceMetres: 420 },
      timeline: [
        { status: 'placed', at: new Date(Date.now() - 900_000), note: 'Order created (COD)' },
        { status: 'out_for_delivery', at: new Date(Date.now() - 300_000), note: 'Rider Raju on the way' },
      ],
    },
    {
      orderNumber: 'VLG-DEMO-1003',
      customer: cust1._id,
      store: store._id,
      village: village._id,
      rider: rider1._id,
      idempotencyKey: 'demo-seed-1003',
      requestHash: 'demo-seed-1003',
      status: 'delivered',
      paymentMethod: 'cod',
      paymentStatus: 'paid',
      reservationStatus: 'consumed',
      capacityReleased: true,
      deliveredAt: new Date(Date.now() - 3_600_000),
      codCollection: { collectedAt: new Date(Date.now() - 3_600_000), collectedBy: admin._id, amountPaise: 15500, receiptRef: 'CASH-1003' },
      items: [
        { product: products[4]._id, sku: products[4].sku, name: products[4].name, unit: products[4].unit, mrpPaise: 16500, pricePaise: 14500, quantity: 1, lineTotalPaise: 14500 },
      ],
      pricing: { subtotalPaise: 14500, mrpPaise: 16500, discountPaise: 0, deliveryPaise: 1000, totalPaise: 15500 },
      storeSnapshot: { name: store.name, radiusMetres: store.radiusMetres, location: store.location },
      addressSnapshot: { label: addr1.label, line1: addr1.line1, landmark: addr1.landmark, location: addr1.location, distanceMetres: 280 },
      timeline: [
        { status: 'placed', at: new Date(Date.now() - 5_400_000), note: 'Order placed' },
        { status: 'delivered', at: new Date(Date.now() - 3_600_000), note: 'Delivered & COD collected' },
      ],
    },
  ]);

  await Payment.insertMany([
    { order: sampleOrders[0]._id, customer: cust1._id, method: 'cod', provider: 'cod', amountPaise: 15800, status: 'pending' },
    { order: sampleOrders[1]._id, customer: cust2._id, method: 'cod', provider: 'cod', amountPaise: 19000, status: 'pending' },
    { order: sampleOrders[2]._id, customer: cust1._id, method: 'cod', provider: 'cod', amountPaise: 15500, status: 'captured' },
  ]);

  await SupportTicket.create({
    customer: cust1._id,
    order: sampleOrders[0]._id,
    subject: 'Add extra curry leaves if available',
    message: 'Please ask the store packer to check fresh curry leaves.',
    status: 'open',
  });

  await CoverageRequest.create({
    customer: cust2._id,
    phone: '+919123456789',
    villageName: 'Manair Colony',
    landmark: 'Near Water Tank',
    location: { type: 'Point', coordinates: [79.1650, 18.4620] },
  });

  await Notification.create({
    user: cust1._id,
    order: sampleOrders[0]._id,
    title: 'Order Placed',
    body: 'Order VLG-DEMO-1001 for ₹158.00 is confirmed at Kothapalli Kirana Hub.',
    status: 'sent',
    sentAt: new Date(),
  });

  const vendorUser = await User.findOneAndUpdate(
    { email: 'vendor@grambasket.in' },
    {
      $setOnInsert: {
        role: 'vendor',
        name: 'Ramesh (Sri Lakshmi Kirana)',
        email: 'vendor@grambasket.in',
        phone: '+919876543299',
        passwordHash: hashPassword('VendorPass123!'),
        vendorId: vendor._id,
        storeIds: [store._id],
        active: true,
      },
    },
    { upsert: true, new: true },
  );

  await VendorRegistration.create({
    ownerName: 'Ramesh',
    phone: '+919876543299',
    email: 'vendor@grambasket.in',
    shopName: 'Sri Lakshmi Kirana',
    shopCategory: 'grocery',
    shopAddress: 'Main Bazaar Road, Kothapalli',
    villageName: 'Kothapalli',
    pinCode: '505451',
    status: 'approved',
    approvedVendorId: vendor._id,
    approvedUserId: vendorUser._id,
  });

  await ProductApprovalRequest.insertMany([
    {
      vendorId: vendor._id,
      storeId: store._id,
      submittedBy: vendorUser._id,
      product: {
        sku: 'JAGGERY-1KG',
        name: 'Organic Village Jaggery',
        nameTe: 'బెల్లం',
        category: 'staples',
        unit: '1 kg',
        mrpPaise: 9500,
        pricePaise: 8200,
      },
      status: 'pending',
    },
    {
      vendorId: vendor._id,
      storeId: store._id,
      submittedBy: vendorUser._id,
      product: {
        sku: 'RICE-1KG',
        name: 'Sona Masoori Rice',
        nameTe: 'సోనా మసూరి బియ్యం',
        category: 'staples',
        unit: '1 kg',
        mrpPaise: 7500,
        pricePaise: 6200,
      },
      status: 'approved',
      adminNote: 'Matched existing catalogue SKU',
      approvedProductId: products[0]._id,
    },
  ]);

  await Settlement.create({
    vendor: vendor._id,
    store: store._id,
    periodStart: new Date(Date.now() - 7 * 86_400_000),
    periodEnd: new Date(),
    grossSalesPaise: 14500,
    platformCommissionPaise: 1450,
    netEarningsPaise: 13050,
    status: 'pending',
  });

  await Notification.create({
    user: vendorUser._id,
    order: sampleOrders[0]._id,
    title: 'New COD Order Received',
    body: 'Order VLG-DEMO-1001 for ₹158.00 is waiting for confirmation.',
    status: 'sent',
    sentAt: new Date(),
  });

  console.log('Seeded local demo accounts for admin@grambasket.in, vendor@grambasket.in and customer@grambasket.in.');
  void rider2;
}

async function start() {
  process.env.MONGOMS_START_TIMEOUT = '30000';
  const replset = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger', name: 'rs0' },
  });
  await connectDb(replset.getUri());
  await seedDemoData();

  let io = null;
  const app = createApp({ getIo: () => io });
  const httpServer = createServer(app);
  io = createRealtimeServer(httpServer);

  httpServer.listen(config.port, '127.0.0.1', () => {
    console.log(`Backend listening on http://localhost:${config.port}`);
  });

  const shutdown = async () => {
    io?.close();
    httpServer.close(async () => {
      await disconnectDb();
      await replset.stop();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('Demo server failed:', err);
  process.exit(1);
});
