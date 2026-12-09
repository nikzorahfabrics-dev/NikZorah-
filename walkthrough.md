# Security Summary

## Part 1 Overview — Full Project Audit, Security Architecture & Core Backend Protection
This document records the Part 1 security audit, architecture enforcement, backend API hardening, Firestore/Storage security rules, and verification results for the NikZorah e-commerce platform (`NikZorah Group of Companies`, `nikzorahgroupofcompanies@gmail.com`).

### Key Architecture & Controls Enforced

1. **Four-Admin Governance Architecture (`MAX_ADMINS = 4`)**
   - **Slot 1 (Immutable Main Admin):** Permanently assigned to `nikzorahgroupofcompanies@gmail.com`. Cannot be removed, downgraded, or overridden by Secondary Admins or environment variables (`shared/businessPolicy.ts`, `server/adminTeam.ts`, `firestore.rules`).
   - **Slots 2–4 (Secondary Admins, max 3):** Unconfigured/empty by default (`[]` unless approved in Firestore `adminConfig/registry` or explicitly supplied via optional `ADDITIONAL_ADMIN_EMAILS`, capped strictly at `MAX_SECONDARY_ADMINS = 3`).
   - **Approval & Revocation:** Any currently verified Admin can submit an Admin access request (`/api/admin/team/requests` -> `/adminAccessRequests`), **only the Main Admin** may approve/reject requests (`MAIN_ADMIN_ONLY`) or deactivate/remove Secondary Admins (`CANNOT_MODIFY_MAIN_ADMIN`), and any attempt to add or approve a 5th Admin fails closed (`409 MAX_ADMIN_LIMIT_REACHED`).
   - **Immutable Audit Trail:** All team requests, approvals, rejections, and Secondary Admin removals are atomically written to `/adminAuditLogs` (`update, delete: if false` in `firestore.rules`).

2. **Authentication, Email & Backend API Hardening**
   - **Fail-Closed Firebase ID Token Verification (`server/aiProductAssistant.ts`):** RS256 JWKS verification against Google Sign-In certs with `email_verified === true` enforcement and strict ASCII email validation rejecting non-ASCII/Unicode homoglyphs and CR/LF/NUL/TAB control characters (`shared/businessPolicy.ts`).
   - **Zero Diagnostic Leakage (`server/aiProductAssistant.ts`, `server/adminProducts.ts`, `server/app.ts`):** Removed all `diagnostics`, `writeDiagnostics`, internal REST endpoints, database paths, and raw upstream stack traces from HTTP responses.
   - **Protected Admin & Checkout Endpoints (`server/app.ts`, `server/checkoutSecurity.ts`):**
     - Admin authentication required on `GET /api/integrations/status` and `GET /api/whatsapp/collection-updates`.
     - Verified Firebase Bearer authentication required on `POST /api/orders/validate-checkout` and `POST /api/payments/initiate`.
     - Authoritative price, stock, delivery charge (`PKR 300` under 5 units, `PKR 0` at 5+ units), and Firestore coupon validation (`validateAuthoritativeCheckout`) rejecting unitPrice tampering (`PRICE_TAMPERING_DETECTED`) and unverified discounts (`UNVERIFIED_DISCOUNT_REJECTED`).
     - Bounded `recentOrderNonces` map (`MAX_ORDER_NONCES = 5000`) preventing memory exhaustion.
   - **Webhook HMAC, CORS, SSRF & Security Headers (`server/securityMiddleware.ts`, `server/mediaUpload.ts`, `vercel.json`, `vite.config.ts`):**
     - `POST /api/whatsapp/webhook` verifies `X-Hub-Signature-256` against raw request bytes using timing-safe `crypto.timingSafeEqual`.
     - Tightened `mediaUpload.ts` CORS origin allowlist (removed blanket `*.vercel.app` / `*.run.app` / `*.web.app` / `*.google.com` wildcards).
     - Strict `isValidHttpsBlobUrl` check preventing SSRF / credential injection in `/api/media/cleanup`.
     - Sliding-window rate limiters (`aiPublicLimiter`, `checkoutLimiter`, `adminMutationLimiter`) returning HTTP `429` with `Retry-After`.
     - Iframe-compatible security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Strict-Transport-Security` on HTTPS; `X-Frame-Options` intentionally omitted for AI Studio iframe previews).
     - Production client source maps disabled (`build.sourcemap: false` in `vite.config.ts`).

3. **Firestore & Firebase Storage Security Rules (Local Only — Not Yet Deployed)**
   - Updated `/firestore.rules` (validated with `npx eslint firestore.rules`, zero errors/warnings) implementing 4-Admin authorization (`isMainAdmin()`, `isApprovedSecondaryAdmin()`, `isAuthorizedAdmin()`), immutable ledgers (`adminAuditLogs`, `auditLogs`, `inventoryTransactions`, `loyaltyTransactions`), legacy `staffRoles` lockout, strict `orders` math invariants (`isValidOrderMath`), and tightened `reviews` / `supportTickets` rules.
   - Created `/storage.rules` (default-deny, referencing exact Firestore database `ai-studio-1da9843d-c608-447f-9ed9-4d7e707e2093`) restricting catalog/banner/category media writes to verified authorized Admins and return evidence uploads to verified authenticated users with content-type/size/filename caps.

---

## Remediation Overview — End-to-End Authentication, Persistence, Checkout & Rules Hardening

This section documents the comprehensive repository security remediation applied across client bundles, Express API routes, Firebase Admin / Firestore persistence, Firebase Storage rules, media uploads, and CI verification.

1. **Admin Session Hardening & Revocation (`shared/businessPolicy.ts`, `server/aiProductAssistant.ts`, `server/app.ts`)**
   - Enforced an 8-hour Admin session cap (`ADMIN_SESSION_MAX_AGE_SEC = 28800`, returning `401 ADMIN_SESSION_EXPIRED`).
   - Added `POST /api/admin/auth/logout` with server-side Admin revocation tracking (`adminRevokedSessions/{uid}` + `auth.revokeRefreshTokens`, returning `401 ADMIN_SESSION_REVOKED`) and logged `admin_logout` events into `SecurityMonitoringStore`.
   - Removed client-side `isMainAdminEmail` shortcuts from `src/contexts/AppContext.tsx`, `src/pages/admin/AdminDashboardPage.tsx`, `src/lib/adminSecurityClient.ts`, `src/services/aiProductVisionService.ts`, `src/components/admin/AdminTeamPanel.tsx`, `src/components/AiAssistantWidget.tsx`, `src/pages/AccountPortalPage.tsx`, and `src/components/admin/AdminSecurityRecoveryPanel.tsx`.
   - Failed closed on Admin verification errors on the frontend and restricted `POST /api/customer/auth/password/reset-lockout` strictly to verified Admins.
   - Sanitized HTTP 503 persistence error responses (`handleCustomerPersistenceRouteError`) to avoid exposing raw internal error details, and retired legacy `/api/customer/auth/challenge/start` and `/verify` routes (`410 OTP_FLOW_RETIRED`).

2. **Storage Rules, SVG Removal, App Check & Distributed Rate Limiting (`storage.rules`, `server/mediaUpload.ts`, `src/services/mediaUploadOptimizer.ts`, `server/securityMiddleware.ts`)**
   - Hardened `storage.rules` `isMainAdmin()` from `isSignedIn()` to `isVerified()`.
   - Blocked `.svg` / `image/svg+xml` completely across client uploaders, `detectMagicMediaType`, direct `handleMediaUpload`, chunked `handleMediaChunkUpload`, and `storage.rules`.
   - Enforced fail-closed Firebase App Check (`createAppCheckMiddleware`, `verifyAppCheckJwt`) and CAPTCHA (`isSignupCaptchaEnforced`) behavior when enforcement is active, wired `apiFetch` / `getAppCheckHeaders()` across all client `/api/*` requests and XHR uploads, and added Firestore-backed distributed rate-limit counters (`rateLimitCounters/{docId}`) with a test override hook.

3. **Durable Monitoring, Backups & Transactional Checkout (`server/securityMonitoring.ts`, `server/adminAuditService.ts`, `server/backupRecovery.ts`, `server/customerOrders.ts`, `src/pages/ShoppingPages.tsx`, `firestore.rules`)**
   - Added Admin SDK Firestore persistence and hydration for `securityLogs`, `securityAlerts`, `securityControls`, `adminLoginAttemptBuckets`, `mediaLibrary`, `mediaUploadChunkSessions`, and `checkoutNonces`.
   - Wired `/api/admin/backups/cron` (`GET` and `POST` matching `vercel.json`) with timing-safe `CRON_SECRET` / `BACKUP_CRON_SECRET` verification, mandatory `BACKUP_EXPORT_PASSPHRASE` (>= 8 chars) AES-256-GCM encryption, encrypted archive persistence + >30-day pruning, and restore field alias parity (`confirmationPhrase`, `encryptedEnvelope`, `decryptionPassphrase`).
   - Added transactional server-side order creation (`POST /api/orders/create` via `executeCreateCustomerOrder`) performing atomic stock checks/decrements (`409 INSUFFICIENT_STOCK`), authoritative catalog pricing (`400 PRICE_TAMPERING_DETECTED`), idempotency keys (`orderIdempotencyKeys`), server-locked `orderStatus: 'Pending'`, and feature-flag payment enforcement. Routed checkout in `src/pages/ShoppingPages.tsx` through `POST /api/orders/create` and set `orders` `allow create: if false;` in `firestore.rules`.

---

## PoC Verification

All checks below were executed cleanly against the final edited codebase:

1. **Firestore Rules ESLint Validation:**
   - Command: `npx eslint firestore.rules`
   - Result: Exit code `0` (0 errors, 0 warnings).

2. **TypeScript Type Checking:**
   - Command: `npm run lint` (`tsc --noEmit`)
   - Result: Exit code `0`.

3. **Unit Test Suites (`npm run test:unit`):**
   - Command: `npm run test:unit` (`customerAuthSystem.test.ts`, `fabricsSeo.test.ts`, `seoSitemap.test.ts`, `productImageUpload50.test.ts`, `productPublishPermissions.test.ts`)
   - Result: Exit code `0` — **60 / 60 subtests passed, 0 failures**.

4. **Security Test Suites (`npm run test:security`):**
   - Command: `npm run test:security` (`security.step1.test.ts`, `security.part1.test.ts`, `security.part2.test.ts`, `security.part3.test.ts`, `security.remediation.test.ts`, `storage.rules.test.ts`)
   - Result: Exit code `0` — **64 / 64 executed tests passed, 0 failures, 1 skipped** (`Firebase Storage Emulator Authorization Suite` skipped cleanly because `FIREBASE_STORAGE_EMULATOR_HOST` / Java is unavailable in the container environment; static policy assertions on `storage.rules` passed, and full Firestore/Storage Emulator execution is configured in `.github/workflows/ci.yml`).

5. **Production Build Verification:**
   - Command: `npm run build` (`vite build`)
   - Result: Exit code `0`, zero client `.map` files generated.

6. **Required External Deployment Actions (Not Auto-Provisioned):**
   - Deploy updated `/firestore.rules` and `/storage.rules` via `firebase deploy --only firestore:rules,storage`.
   - Ensure Vercel Production environment variables include `FIREBASE_SERVICE_ACCOUNT_JSON`, `CUSTOMER_SESSION_SECRET` (>= 32 bytes), `CRON_SECRET`, `BACKUP_EXPORT_PASSPHRASE` (>= 8 characters), and optional `CORS_ALLOWED_ORIGINS` / `ENFORCE_APP_CHECK`.


