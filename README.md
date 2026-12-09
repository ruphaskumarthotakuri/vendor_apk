# GramBasket — Village Quick-Commerce Platform

Modular monolith backend, React + Vite + TypeScript admin operations console, and React Native + TypeScript customer Android app for hyperlocal village quick-commerce.

## Workspaces

- `backend/` — Express 5, Mongoose 9, Socket.IO, Zod (`/api/v1`, documented in [backend/openapi.yaml](backend/openapi.yaml)).
- `admin-web/` — React 19 + Vite + TypeScript responsive admin operations console.
- `customer-app/` — React Native + Expo SDK 58 + TypeScript Android customer app (English & Telugu).
- `vendor-web/` — Vendor portal for preparation, pickup, and stock.
- `rider-app/` — React Native + Expo SDK 58 + TypeScript Android delivery partner app.
- `ui/` — Shared styles and theme tokens.
- `config/api.ts` — Shared hosted API URL.

## Deploy the websites on Vercel

Import the same GitHub repository into one Vercel project per website. Each website folder contains its Vercel build configuration.

| Website | Vercel Root Directory | Framework | Output Directory |
| --- | --- | --- | --- |
| Vendor portal | `vendor-web` | Vite | `dist` |
| Admin console | `admin-web` | Vite | `dist` |

1. In each project, enable **Include source files outside of the Root Directory in the Build Step**. Both sites import from `ui/` and `config/`, and the admin console uses the repository's npm workspace and root lockfile. Keep the default install command.
2. Both production websites use `https://vendor-apk-backend.vercel.app/api/v1` by default. If `VITE_API_BASE` is already set in a build environment, it overrides the default. Socket.IO uses the API host by default. Set `VITE_SOCKET_ORIGIN` only if Socket.IO runs on another host.
3. The production backend allows `https://vendor-apk-inky.vercel.app` (admin) and `https://vendor-apk-dmc9.vercel.app` (vendor) by default. If `ADMIN_ORIGIN` or `VENDOR_ORIGIN` is already set on Vercel, it overrides the corresponding default. Redeploy the backend after changing its environment. To connect a Vercel preview to the API, configure its origin on a backend for that environment.
4. The API requires a MongoDB replica set and production secrets from [backend/.env.example](backend/.env.example). Check `/api/v1/health` on the API host before testing sign-in. Run the background worker where it can keep running with access to the same database.

## Environment Setup

1. Install dependencies:
   ```bash
   npm ci
   npm ci --prefix vendor-web
   ```
2. Configure backend environment:
   ```bash
   cp backend/.env.example backend/.env
   ```
   Set `MONGODB_URI` to a **MongoDB replica set** (required for multi-document transactions), plus `JWT_SECRET`, `BOOTSTRAP_ADMIN_EMAIL`, and `BOOTSTRAP_ADMIN_PASSWORD`.
   Push notification credentials are optional. For temporary local admin access, set `BOOTSTRAP_ADMIN_EMAIL=admin` and `BOOTSTRAP_ADMIN_PASSWORD=admin` in `backend/.env`. The `admin` sign-in is available over loopback in development. Use a regular email address and a strong password for production.
3. Bootstrap initial admin user:
   ```bash
   npm run bootstrap -w backend
   ```

## Running Locally

Customers create an account in the Android app using their email and password. Existing phone-only accounts require verified migration before they can use email sign-in and retain their order history. New orders are cash on delivery.

- **Backend API + Socket.IO**:
  ```bash
  npm run start -w backend
  ```
- **Background Worker** (legacy reservation expiry and push outbox):
  ```bash
  npm run worker -w backend
  ```
- **Admin Website**:
  ```bash
  npm run dev -w admin-web
  ```
  Production build:
  ```bash
  npm run build:admin
  ```
- **Customer Android App**:
  - The default API target is `https://vendor-apk-backend.vercel.app/api/v1`. Use `EXPO_PUBLIC_API_URL` or **Account → Backend API URL** to override it. For a local backend, use `http://10.0.2.2:4000/api/v1` on the Android emulator or `http://localhost:4000/api/v1` in a browser preview.
  - Build standalone APK locally (requires network access to `services.gradle.org` & Maven Central / Google Maven):
    ```bash
    cd customer-app
    npx expo prebuild --platform android
    cd android
    ./gradlew assembleRelease
    ```
    Output APK path: `customer-app/android/app/build/outputs/apk/release/app-release.apk`.
    Install on emulator/device:
    ```bash
    adb install -r customer-app/android/app/build/outputs/apk/release/app-release.apk
    ```

## Verification Commands

- **All workspace checks**:
  ```bash
  npm run check
  ```
- **Backend unit tests** (no database required):
  ```bash
  npm test
  ```
- **Backend integration tests** (starts an in-process `MongoMemoryReplSet` `rs0` unless `MONGODB_TEST_URI` points to a dedicated test database):
  ```bash
  npm run test:integration
  ```

## Rider deployment

See [Rider operations and APK build](docs/rider.md) for rider onboarding, dispatch configuration, handover verification, and Android verification. Start both the API and worker. The API expires and retries offers by default, and the worker sends push notifications.

## Vendor operations

In **Admin → Products** and **Vendor → Add Product → New Product Request**, choose a JPG, PNG, or WebP up to 4 MB to upload it, or paste an image URL. The vendor photo appears in **Admin → Product Approvals** and stays with the published product after approval.

Enable Cloudinary uploads by setting `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in the backend environment. Use the supplied folder `culgphg6` or override it through `CLOUDINARY_FOLDER`. For Vercel, set these on the backend project and redeploy it. The API secret belongs only in the backend environment.

- In **Admin → Villages**, configure active villages with their center coordinates and PIN codes. **Use my location** on vendor registration finds the nearest active village within 3 km, prefills the locality and any configured PIN, and lets the vendor enter the exact shop address. Manual village selection remains available.
- Vendors choose a password when registering. In **Admin → Vendor Approvals**, approve the account or create a one-time password reset link to share privately after confirming the vendor's identity.
- Set the vendor's commission in **Admin → Vendors**. In **Vendor Settlements**, choose a store and date range to generate a COD statement. The statement uses delivered orders with recorded cash collection, snapshots the configured commission and discounts, and excludes already-settled orders. Record the external payout reference after paying the vendor.

Use an isolated database for integration tests. The test runner clears fixture collections in the database it connects to.
