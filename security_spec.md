# NikZorah Security Specification (Part 1 Hardening)

## 1. Data Invariants
1. **Default Deny**: Any unmatched Firestore or Firebase Storage path is denied (`allow read, write: if false`).
2. **Four-Admin Governance Cap (Max 4 Admins)**:
   - **Main Admin (Slot 1, immutable)**: `nikzorahgroupofcompanies@gmail.com` with `email_verified == true`. Exclusive authority to delete products, edit store settings & website policies, manage Secondary Admins/permissions/pause/revocation, set Separate Admin Passwords, view complete 90-day security logs/alerts, and perform backup/restore.
   - **Secondary Admins (Slots 2–4, max 3)**: Approved by the Main Admin inside `/adminConfig/registry` (`secondaryAdminEmails.size() <= 3`) or configured in `ADDITIONAL_ADMIN_EMAILS`. Operational permissions (`viewProducts`, `addProducts`, `editProducts`, `editPricesAndStock`, `viewCustomers`, `viewOrders`, `manageOrders`) are configurable per Secondary Admin and enforceable server-side and in Firestore rules; Secondary Admins are strictly blocked from deleting products, editing settings/policies, managing admins, viewing complete security logs/alerts, or backup/restore.
   - **Admin Zero-Lockout Policy**: Wrong Admin password attempts are recorded in audit logs only and NEVER automatically lock any Admin account or trigger automated security alerts.
   - **Main-Admin-Exclusive Actions**: Only the Main Admin may approve/reject `/adminAccessRequests`, pause/remove Secondary Admins, revoke Admin sessions, or update `/adminConfig/registry`. Attempting to approve/create a 5th Admin is strictly rejected (`MAX_ADMIN_LIMIT_REACHED`).
3. **Immutable Security, Governance & Customer Activity Logs**: `/adminAuditLogs`, `/auditLogs`, `/inventoryTransactions`, `/loyaltyTransactions`, and `/customerActivityLogs` (indefinite retention) forbid client/API `update` and `delete`.
4. **Role & Tier Isolation**: Retail customers cannot self-escalate `accountType` (`customer` -> `wholesale` | `reseller` | `admin`), `approvalStatus`, `loyaltyPoints`, or `vipTier`.
5. **Trade Pricing Isolation**: `products/{productId}/tierPricing/wholesale` is readable only by approved `wholesale` accounts or authorized Admins; `reseller` pricing is readable only by approved `reseller` accounts or authorized Admins.
6. **PII Isolation & Uniqueness**: User email, phone, and saved addresses live in `users/{userId}/private/profile`; unique phone mapping lives in server-only `customerPhoneIndex/{phoneHash}`.
7. **Order & Checkout Integrity**: Checkout validation (`POST /api/orders/validate-checkout`) and payment initiation (`POST /api/payments/initiate`) require verified customer sessions and authoritative Firestore catalog/coupon pricing; Firestore orders enforce `orderStatus == 'Pending'`, `paymentStatus in ['Unpaid', 'PendingVerification']`, and `total == subtotal - discount - loyaltyRedeemed + deliveryCharges`.
8. **Verified-Purchaser Reviews**: Reviews require an existing `orderId` owned by `request.auth.uid`, start with `approved == false` unless created by Admin, and abuse reports require `email_verified == true`.
9. **Server Timestamps**: All `createdAt` and `updatedAt` fields require `request.time`.

## 2. Adversarial Payloads & Attack Classes
1. **Self-Role Escalation on Registration**: `{ "uid": "u1", "accountType": "admin", "approvalStatus": "approved" }` -> DENIED.
2. **Wholesale Pricing Snooping by Retail User**: `GET /products/p1/tierPricing/wholesale` as retail customer -> DENIED.
3. **Unverified Admin Email Spoof**: Request with `token.email == 'nikzorahgroupofcompanies@gmail.com'` and `email_verified == false` -> DENIED.
4. **PII Cross-User Read**: `GET /users/victim/private/profile` as attacker -> DENIED.
5. **Order Self-Paid Fraud**: `CREATE /orders/o1` with `paymentStatus: "Paid"` by customer -> DENIED.
6. **Order Status Jump by Customer**: `UPDATE /orders/o1` changing `orderStatus: "Delivered"` by customer -> DENIED.
7. **Shadow Field Injection on Product**: `CREATE /products/p1` with extra ghost field `secretFlag: true` -> DENIED.
8. **ID Poisoning**: `CREATE /products/<200-char-invalid-id>` -> DENIED.
9. **Blanket Order List Scraping**: `LIST /orders` without `userId == request.auth.uid` by customer -> DENIED.
10. **Fake Review Without Order**: `CREATE /reviews/r1` referencing nonexistent `orderId` -> DENIED.
11. **Timestamp Forgery**: `CREATE /orders/o1` with `createdAt: "2020-01-01"` -> DENIED.
12. **Expense Ledger Read by Customer**: `LIST /expenses` as customer -> DENIED.
13. **5th Admin Overflow**: Approving or requesting a 5th Admin when 1 Main + 3 Secondary Admins are active -> DENIED (`MAX_ADMIN_LIMIT_REACHED`).
14. **Secondary Admin Privilege Escalation**: Secondary Admin deleting products, editing settings/policies, reading complete security logs/backups, approving `/adminAccessRequests`, or modifying `/adminConfig/registry` -> DENIED (`MAIN_ADMIN_ONLY`).
15. **Unauthenticated Checkout / Price Spoofing**: Calling `/api/orders/validate-checkout` unauthenticated or with forged client price/discount -> DENIED.
16. **Forged WhatsApp Webhook / CORS / SSRF Cleanup**: Posting to `/api/whatsapp/webhook` without valid `X-Hub-Signature-256`, sending upload request from untrusted `.vercel.app` origin, or supplying non-Vercel-Blob host in `/api/media/cleanup` -> DENIED / BLOCKED.

