# NikZorah Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: Any unmatched path is denied (`allow read, write: if false`).
2. **Role & Tier Isolation**: Retail customers cannot self-escalate `accountType` (`customer` -> `wholesale` | `reseller` | `admin`), `approvalStatus`, `loyaltyPoints`, or `vipTier`.
3. **Trade Pricing Isolation**: `products/{productId}/tierPricing/wholesale` is readable only by approved `wholesale` accounts or authorized staff/admins; `reseller` pricing is readable only by approved `reseller` accounts or authorized staff/admins.
4. **PII Isolation**: User email, phone, and saved addresses live in `users/{userId}/private/profile` and are readable/writable only by `request.auth.uid == userId` or authorized admins/support.
5. **Verified Admin Bootstrap**: Bootstrapped super-admin (`nikzorahgroupofcompanies@gmail.com`) requires `request.auth.token.email_verified == true`.
6. **Order & Payment Integrity**: Customers may only create orders with `orderStatus == 'Pending'` and `paymentStatus in ['Unpaid', 'PendingVerification']`, and cannot mark their own orders `Paid` or `Delivered`.
7. **Verified-Purchaser Reviews**: Reviews require an existing `orderId` owned by `request.auth.uid` and start with `approved == false` unless created by admin.
8. **Server Timestamps**: All `createdAt` and `updatedAt` fields require `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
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
