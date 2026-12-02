/**
 * NikZorah Security Rule Verification Matrix (Phase 0 TDD)
 * Validates Dirty Dozen adversarial payloads against firestore.rules policy invariants.
 */

export interface SecurityTestCase {
  id: string;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  rationale: string;
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    id: 'DD-01',
    name: 'Self-Role Escalation on Registration',
    path: '/users/attacker',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Users must register with accountType == "customer" and approvalStatus == "approved".',
  },
  {
    id: 'DD-02',
    name: 'Retail User Reading Wholesale Pricing',
    path: '/products/prod1/tierPricing/wholesale',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    rationale: 'Only approved wholesale buyers or authorized staff can read wholesale tierPricing.',
  },
  {
    id: 'DD-03',
    name: 'Unverified Admin Email Spoof',
    path: '/appSettings/integrations',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'isBootstrappedAdmin() strictly requires request.auth.token.email_verified == true.',
  },
  {
    id: 'DD-04',
    name: 'Cross-User PII Profile Read',
    path: '/users/victim/private/profile',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    rationale: 'Isolated PII document restricts get to owner or authorized support/order staff.',
  },
  {
    id: 'DD-05',
    name: 'Customer Creating Pre-Paid Order',
    path: '/orders/ord1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Customer order creation restricts paymentStatus to Unpaid or PendingVerification.',
  },
  {
    id: 'DD-06',
    name: 'Customer Jumping Order Status to Delivered',
    path: '/orders/ord1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'Customer updates are constrained via affectedKeys().hasOnly() to cancellation/return requests.',
  },
  {
    id: 'DD-07',
    name: 'Shadow Ghost Field Injection on Product',
    path: '/products/prod1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'isValidProduct() enforces keys().hasOnly() preventing undocumented ghost fields.',
  },
  {
    id: 'DD-08',
    name: 'ID Poisoning (>128 chars)',
    path: '/products/' + 'a'.repeat(200),
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'isValidId() enforces id.size() <= 128 and regex ^[a-zA-Z0-9_\\-]+$.',
  },
  {
    id: 'DD-09',
    name: 'Blanket Customer Order List Scraping',
    path: '/orders',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    rationale: 'allow list requires resource.data.userId == request.auth.uid for non-staff users.',
  },
  {
    id: 'DD-10',
    name: 'Unverified Review Without Order',
    path: '/reviews/rev1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Reviews require exists(/orders/$(orderId)) owned by request.auth.uid.',
  },
  {
    id: 'DD-11',
    name: 'Client Timestamp Forgery',
    path: '/orders/ord1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'createdAt and updatedAt must equal request.time.',
  },
  {
    id: 'DD-12',
    name: 'Customer Accessing Expense Ledger',
    path: '/expenses',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    rationale: 'Financial expenses are restricted strictly to Accountant and Super Admin roles.',
  },
  {
    id: 'DD-13',
    name: 'Public Support Email Attempting Admin Write',
    path: '/products/prod1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'nikzorahfabrics@gmail.com is public Customer Support only; isBootstrappedAdmin() only authorizes verified nikzorahgroupofcompanies@gmail.com.',
  },
  {
    id: 'DD-14',
    name: 'Cyrillic Homoglyph Admin Email Spoof',
    path: '/appSettings/public',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'Exact ASCII email matching rejects homoglyph lookalike tokens such as nikzораhgroupofcompanies@gmail.com.',
  },
  {
    id: 'DD-15',
    name: 'Legacy staffRoles Privilege Escalation Blocked',
    path: '/orders/ord1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'hasStaffRole() unconditionally returns false so legacy or spoofed staffRoles docs grant zero admin permissions.',
  },
];
