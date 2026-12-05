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

## PoC Verification

All checks below were executed cleanly against the final edited codebase:

1. **Firestore Rules ESLint Validation:**
   - Command: `npx eslint firestore.rules`
   - Result: Exit code `0` (0 errors, 0 warnings).

2. **TypeScript Type Checking:**
   - Command: `npm run lint` (`tsc --noEmit`)
   - Result: Exit code `0`.

3. **Automated Part 1 Security Test Suite (`tests/security.part1.test.ts`):**
   - Command: `npx tsx --test tests/security.part1.test.ts`
   - Result: **11 / 11 tests passed, 0 failures** (`duration_ms: 889.2594`):
     - `ok 1`: Unauthenticated requests rejected with `401` across protected endpoints (`GET /api/admin/auth/verify`, `GET /api/admin/team`, `POST /api/admin/team/requests`, `POST /api/admin/products`, `GET /api/integrations/status`, `GET /api/whatsapp/collection-updates`, `POST /api/orders/validate-checkout`, `POST /api/payments/initiate`) with zero `diagnostics`.
     - `ok 2`: Forged `alg=none` and malformed Bearer tokens rejected (`401`) with zero `diagnostics`/`restEndpoint`/`dbPath`.
     - `ok 3`: Security headers verified on `/api/health` (`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `X-Frame-Options: null`).
     - `ok 4`: Strict ASCII email validator rejects Cyrillic homoglyph (`nikzorahgroupofcоmpanies@gmail.com`), trailing newline (`admin@nikzorah.com\n`), NUL byte, and internal whitespace; env parser enforces max 3 Secondary Admins.
     - `ok 5`: 4-Admin governance builds 1 immutable Main Admin slot + 3 empty Secondary slots, blocks Main Admin self-request (`CANNOT_REQUEST_MAIN_ADMIN`), and rejects 5th Admin with `409 MAX_ADMIN_LIMIT_REACHED`.
     - `ok 6`: Authoritative checkout rejects client `unitPrice` tampering (`PRICE_TAMPERING_DETECTED`), rejects unverified discounts without coupon (`UNVERIFIED_DISCOUNT_REJECTED`), and enforces `PKR 300` (<5 units) and `PKR 0` (>=5 units) delivery fees.
     - `ok 7`: WhatsApp webhook HMAC-SHA256 verification blocks tampered `X-Hub-Signature-256` (`401`) and accepts valid raw-body HMAC signatures (`200`).
     - `ok 8`: Untrusted origin (`https://evil-phish-site.vercel.app`) rejected on `OPTIONS /api/media/list` with `401 CROSS_ORIGIN_REJECTED`.
     - `ok 9`: SSRF URL validator accepts only clean `https://*.blob.vercel-storage.com/...` URLs and rejects HTTP, path-trick domains, embedded credentials, and metadata IPs.
     - `ok 10`: Sliding-window rate limiter enforces HTTP `429 RATE_LIMIT_EXCEEDED` with `Retry-After` header under burst load.

4. **Production Build Verification:**
   - Command: `npm run build` (`vite build`)
   - Result: Exit code `0`, `✓ built in 1.71s`, zero client `.map` files generated.

5. **Dependency Vulnerability Audit (`npm audit --json`, non-destructive read-only):**
   - Summary: `{"info":0,"low":1,"moderate":0,"high":5,"critical":1,"total":7}` (`cross-spawn`, `firebase`, `@firebase/firestore`, `@firebase/firestore-compat`, `@grpc/grpc-js`, `websocket-driver`, `minimatch`). No forced semver-major Firebase SDK downgrade (`npm audit fix --force`) was applied.

6. **Deployment Note:**
   - `/firestore.rules` and `/storage.rules` were updated/created locally and verified with ESLint, and **have not been deployed** to Firebase Console or Firebase CLI yet.

---

## Part 2 Overview — Customer Authentication, Four Admin Accounts, Order Security & Account Deletion

Part 2 strengthens customer authentication, Admin governance, order modification/cancellation integrity, account deletion governance, and audit telemetry without altering the Part 1 protections, NikZorah Group of Companies branding, or `nikzorahgroupofcompanies@gmail.com` official email.

### Part 2 Controls Implemented

1. **Mandatory Two-Step Customer Authentication (Free Firebase Auth Tier Only)**
   - **Coverage:** Applied after primary login/registration across Email & Password Login, New Customer Registration, Google Sign-In, Phone Sign-In, and existing customer accounts (`server/customerAuthSecurity.ts`, `src/pages/AuthPages.tsx`, `src/contexts/AppContext.tsx`).
   - **Channels Supported:** Free Firebase Authentication mechanisms only (`sendSignInLinkToEmail` / `sendEmailVerification` and Firebase Phone SMS via `linkWithPhoneNumber` / `reauthenticateWithPhoneNumber`).
   - **Challenge Hardening (`CustomerVerificationService`):**
     - `30`-second single-use challenge TTL (`OTP_CHALLENGE_TTL_MS = 30_000`, returns `410 CHALLENGE_EXPIRED`).
     - Strictly `3` challenge sends per login/signup flow (`OTP_MAX_SEND_ATTEMPTS = 3`, returns `429 OTP_SEND_LIMIT_REACHED`).
     - Issuing a new challenge automatically invalidates any previous active challenge (`409 CHALLENGE_REPLAY_REJECTED` on replay/reuse).
     - `3` wrong verification attempts trigger a `1`-hour account lockout (`CUSTOMER_LOCKOUT_FIRST_MS`), escalating to `24` hours (`CUSTOMER_LOCKOUT_SECOND_MS`) on repeated lockouts (`423 CUSTOMER_LOCKED_OUT`).
   - **Verified Session Persistence:** Stores an HMAC-SHA256-signed `HttpOnly`, `SameSite=Lax` (or `SameSite=None; Secure; Partitioned` over HTTPS) cookie (`nz_cust_sess`) with `7`-day expiration (`CUSTOMER_VERIFIED_SESSION_TTL_MS`), bound to UID and cleared cleanly on sign-out.
   - **Guest Cart & Checkout Protection (`src/pages/ShoppingPages.tsx`, `server/app.ts`):** Guests can freely add to cart and browse; attempting checkout blocks before order placement with preserved cart items until customer Sign-In + Step-2 verification completes.

2. **Four-Admin Governance, 8-Hour Sessions & Recent Reauthentication**
   - **Separated Flows:** Admin Sign-In (`/login?redirect=/admin`) remains separate from customer OTP/lockout paths (`ADMIN_SEPARATE_LOGIN`).
   - **Strict 8-Hour Admin Session Limit (`server/aiProductAssistant.ts`):** `verifyProductAdminCaller` enforces `auth_time <= 28800s` (`401 ADMIN_SESSION_EXPIRED`), surfaced cleanly in `AdminDashboardPage.tsx`.
   - **120-Second Admin Reauthentication (`AdminReauthModal.tsx`, `POST /api/admin/reauth-check`):** Sensitive operations (deleting products, deleting categories, deleting expenses, restoring settings backups, removing Secondary Admins, and executing permanent customer account deletions) verify client-side Firebase reauthentication (`reauthenticateWithCredential` / `reauthenticateWithPopup`) within the last `120` seconds (`403 REAUTH_REQUIRED`).
   - **Audit Telemetry & Suspicious Activity Alerts (`server/adminAuditService.ts`):** Records Admin login/logout, order views/updates, customer views, audited customer CSV/JSON exports (`/customerExportLogs`), settings changes, coupon changes, deletions, and repeated failed Admin login bursts (`POST /api/admin/audit/failed-login`) with secret/password/token scrubbing (`sanitizeAuditSummary`).

3. **Authoritative Customer Order Modification & Cancellation Security**
   - **Pre-Processing Window (`shared/businessPolicy.ts`, `server/customerOrders.ts`, `src/pages/AccountPortalPage.tsx`, `firestore.rules`):** Customers can edit shipping details/quantities or cancel orders **only while status is `Pending` or `Confirmed`** (`409 ORDER_ALREADY_PROCESSING` once `Processing` or later starts).
   - **Anti-Tampering Validation:** Rejects cross-customer modifications (`403 ORDER_FORBIDDEN`), blocks client attempts to touch `paymentStatus`, `orderStatus`, `paymentMethod`, `subtotal`, `discount`, `deliveryCharges`, `total`, `loyaltyRedeemed`, or `userId` (`403 ORDER_TAMPERING_REJECTED`), and recomputes product pricing and `PKR 300` / free-delivery (`5+` units) math server-side.

4. **Customer Account Deletion Governance & De-Identified Order Retention**
   - **Multi-Admin Review + Main-Admin-Only Execution (`server/accountGovernance.ts`):** Verified customers submit deletion requests (`GET/POST /api/account/deletion-request`); any of the 4 Admins can Approve/Reject (`POST /api/admin/deletion-requests/:id/decision`); **only the Main Admin** with recent reauthentication (`<= 120s`) can execute permanent deletion (`POST /api/admin/deletion-requests/:id/execute`).
   - **Clean De-Identification:** Execution strips profile/private PII (`users/{uid}`, `users/{uid}/private/profile`, active `carts`/`wishlists`), blocks future sign-in (`403 ACCOUNT_DELETED`), and replaces PII on retained historical orders (`Deleted Customer`, `Redacted`, `Redacted for deleted account`) so store accounting stays intact without ever linking old orders to new accounts.

### Part 2 Observed Verification Results
- `npx eslint firestore.rules` — Exit code `0` (0 errors, 0 warnings).
- `npm run lint` (`tsc --noEmit`) — Exit code `0`.
- `npx tsx --test tests/security.part1.test.ts tests/security.part2.test.ts` — Exit code `0`: **24 / 24 subtests passed, 0 failures** (`Part 1: 10/10`, `Part 2: 12/12` + 2 suite results in `1749.86ms`).
- `npm run build` (`vite build`) — Exit code `0`, `✓ built in 1.84s`.

### Part 2 Required Firebase Console & Deployment Actions (Not Auto-Provisioned)
1. Enable **Email link (passwordless sign-in)** and **Phone** providers in Firebase Console -> Authentication -> Sign-in method, and verify Authorized Domains include your production Vercel domain.
2. Note Firebase Spark free tier daily SMS verification quota (~10 SMS/day; unlimited zero-cost Email Link verification remains active).
3. Configure `CUSTOMER_SESSION_SECRET` (random 32+ byte secret) and optional `ADDITIONAL_ADMIN_EMAILS` (up to 3 emails) in Vercel Environment Variables.
4. Deploy updated `/firestore.rules` and `/storage.rules` via Firebase Console / Firebase CLI before enabling production writes.

