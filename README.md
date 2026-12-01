# GramBasket — Village Quick-Commerce Platform

Modular monolith backend, React + Vite + TypeScript admin operations console, and React Native + TypeScript customer Android app for hyperlocal village quick-commerce.

## Workspaces

- `backend/` — Express 5, Mongoose 9, Socket.IO, Zod (`/api/v1`, documented in [backend/openapi.yaml](backend/openapi.yaml)).
- `admin-web/` — React 19 + Vite + TypeScript responsive admin operations console.
- `customer-app/` — React Native + Expo SDK 58 + TypeScript Android customer app (English & Telugu).
- `vendor-web/` — Vendor portal for preparation, pickup, and stock.
- `rider-app/` — React Native + Expo SDK 58 + TypeScript Android delivery partner app.
- `ui/` — Shared styles and theme tokens.

## Deploy the websites on Vercel

Import the same GitHub repository into one Vercel project per website. Each website folder contains its Vercel build configuration.

| Website | Vercel Root Directory | Framework | Output Directory |
| --- | --- | --- | --- |
| Vendor portal | `vendor-web` | Vite | `dist` |
| Admin console | `admin-web` | Vite | `dist` |

1. In each project, enable **Include source files outside of the Root Directory in the Build Step**. Both sites import styles from `ui/`, and the admin console uses the repository's npm workspace and root lockfile. Keep the default install command.
2. Run `npm run start -w backend` and `npm run worker -w backend` on a Node.js host with a MongoDB replica set. The API needs a public HTTPS URL. Set `NODE_ENV=production` and configure the backend environment as shown in [backend/.env.example](backend/.env.example).
3. In each Vercel project, set `VITE_API_BASE` to the public API URL ending in `/api/v1`, for example `https://api.example.com/api/v1`. Socket.IO uses the same host by default. Set `VITE_SOCKET_ORIGIN` only if Socket.IO is hosted at a different origin.
4. Set `ADMIN_ORIGIN` and `VENDOR_ORIGIN` on the backend to the corresponding website origins, for example `https://admin.example.com` and `https://vendor.example.com`. Restart the backend after changing its environment. Use those configured domains to test sign-in. To connect a Vercel preview to the API, configure its origin on a backend for that environment.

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
   Push notification credentials are optional. Razorpay credentials are used only to reconcile or refund historical online payments.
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
- **Background Worker** (reservation expiry, payment reconciliation, push outbox):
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
  - Default API target: `http://10.0.2.2:4000/api/v1` (Android Emulator) or override via `EXPO_PUBLIC_API_URL` / in-app **Account → Backend API URL**.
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
- **Backend integration tests** (uses `MONGODB_URI` if set, otherwise starts an in-process `MongoMemoryReplSet` `rs0`):
  ```bash
  npm run test:integration
  ```

## Rider deployment

See [Rider operations and APK build](docs/rider.md) for rider onboarding, dispatch configuration, handover verification, and Android verification. Start both the API and worker. The API expires and retries offers by default, and the worker sends push notifications.

Use an isolated database for integration tests. The test runner clears fixture collections in the database it connects to.
