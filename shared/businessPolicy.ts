export const PRIMARY_ADMIN_EMAIL = 'nikzorahgroupofcompanies@gmail.com';
export const ADMIN_NOTIFICATION_EMAIL = PRIMARY_ADMIN_EMAIL;
export const PUBLIC_SUPPORT_EMAIL = 'nikzorahgroupofcompanies@gmail.com';
export const OFFICIAL_WHATSAPP_LOCAL = '03065257564';
export const OFFICIAL_WHATSAPP_INTL = '+92 306 5257564';

export const MAX_ADMINS = 4;
export const MAX_SECONDARY_ADMINS = 3;

export const CUSTOMER_VERIFIED_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const CUSTOMER_PERSISTENT_SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000;
export const ADMIN_SESSION_COOKIE_NAME = 'nz_adm_sess';
export const ADMIN_PERSISTENT_SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000;
export const ADMIN_REAUTH_MAX_AGE_SEC = 120;
export const ADMIN_SESSION_MAX_AGE_SEC = 8 * 3600; // Legacy max age for raw non-cookie Firebase Bearer tokens
export const CUSTOMER_PASSWORD_LOCKOUT_FIRST_MS = 60 * 60 * 1000; // 1 hour
export const CUSTOMER_PASSWORD_LOCKOUT_REPEATED_MS = 24 * 60 * 60 * 1000; // 24 hours
export const CUSTOMER_PASSWORD_MAX_WRONG_ATTEMPTS = 3;
export const CUSTOMER_PASSWORD_MIN_LENGTH = 8;
export const CUSTOMER_PASSWORD_MAX_LENGTH = 128;

// Aliases for compatibility with existing modules
export const CUSTOMER_LOCKOUT_FIRST_MS = CUSTOMER_PASSWORD_LOCKOUT_FIRST_MS;
export const CUSTOMER_LOCKOUT_SECOND_MS = CUSTOMER_PASSWORD_LOCKOUT_REPEATED_MS;
export const OTP_MAX_SEND_ATTEMPTS = 3;
export const OTP_CHALLENGE_TTL_MS = 30 * 1000;
export const OTP_MAX_WRONG_ATTEMPTS = CUSTOMER_PASSWORD_MAX_WRONG_ATTEMPTS;

export const SECONDARY_ADMIN_PERMISSION_KEYS = [
  'viewProducts',
  'addProducts',
  'editProducts',
  'editPricesAndStock',
  'viewCustomers',
  'viewOrders',
  'manageOrders',
] as const;

export type SecondaryAdminPermissionKey = (typeof SECONDARY_ADMIN_PERMISSION_KEYS)[number];
export type SecondaryAdminPermissions = Record<SecondaryAdminPermissionKey, boolean>;

export const DEFAULT_SECONDARY_ADMIN_PERMISSIONS: SecondaryAdminPermissions = {
  viewProducts: true,
  addProducts: true,
  editProducts: true,
  editPricesAndStock: true,
  viewCustomers: true,
  viewOrders: true,
  manageOrders: true,
};

export function normalizeSecondaryAdminPermissions(
  raw: unknown
): SecondaryAdminPermissions {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<SecondaryAdminPermissionKey, unknown>>;
  return {
    viewProducts: typeof input.viewProducts === 'boolean' ? input.viewProducts : true,
    addProducts: typeof input.addProducts === 'boolean' ? input.addProducts : true,
    editProducts: typeof input.editProducts === 'boolean' ? input.editProducts : true,
    editPricesAndStock: typeof input.editPricesAndStock === 'boolean' ? input.editPricesAndStock : true,
    viewCustomers: typeof input.viewCustomers === 'boolean' ? input.viewCustomers : true,
    viewOrders: typeof input.viewOrders === 'boolean' ? input.viewOrders : true,
    manageOrders: typeof input.manageOrders === 'boolean' ? input.manageOrders : true,
  };
}

export const PRE_PROCESSING_ORDER_STATUSES = ['Pending', 'Confirmed'] as const;

export const SECURITY_LOG_RETENTION_DAYS = 90;
export const SECURITY_LOG_RETENTION_MS = SECURITY_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const BACKUP_RETENTION_DAYS = 30;
export const BACKUP_RETENTION_MS = BACKUP_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export const SECURITY_ALERT_TRIGGER_TYPES = [
  'suspicious_login',
  'auth_failure_burst',
  'account_compromise_suspected',
  'unauthorized_admin_access',
  'admin_request_created',
  'admin_removed',
  'unusual_price_or_stock_change',
  'unauthorized_customer_access',
  'customer_data_export',
  'security_rule_violation',
  'backup_failure',
  'restore_operation',
  'api_abuse_burst',
  'critical_system_error',
] as const;

export type SecurityAlertTriggerType = (typeof SECURITY_ALERT_TRIGGER_TYPES)[number];

export const SENSITIVE_FEATURE_KEYS = [
  'aiAssistant',
  'mediaUpload',
  'customerDataExport',
  'checkoutWrites',
  'orderCustomerMutations',
] as const;

export type SensitiveFeatureKey = (typeof SENSITIVE_FEATURE_KEYS)[number];

export const RESTORE_SAFE_COLLECTIONS = [
  'categories',
  'subcategories',
  'collections',
  'products',
  'policies',
  'appSettings',
  'coupons',
  'banners',
] as const;

export type RestoreSafeCollection = (typeof RESTORE_SAFE_COLLECTIONS)[number];

export function isOrderEditableByCustomerStatus(status: unknown): boolean {
  return (
    typeof status === 'string' &&
    (PRE_PROCESSING_ORDER_STATUSES as readonly string[]).includes(status)
  );
}

const STRICT_ASCII_EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

export function isValidAsciiEmail(email: string | null | undefined): boolean {
  if (!email || typeof email !== 'string') return false;
  if (/[\r\n\t\0]/.test(email)) return false;
  const trimmed = email.trim();
  if (trimmed.length < 5 || trimmed.length > 254) return false;
  // Reject non-ASCII characters (prevents Unicode homoglyph spoofing) and control chars/whitespace
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x21 || code > 0x7e) return false;
  }
  return STRICT_ASCII_EMAIL_RE.test(trimmed);
}

export function normalizeEmail(email: string | null | undefined): string {
  if (!isValidAsciiEmail(email)) return '';
  return email!.trim().toLowerCase();
}

export function isMainAdminEmail(email: string | null | undefined): boolean {
  const norm = normalizeEmail(email);
  return norm.length > 0 && norm === PRIMARY_ADMIN_EMAIL;
}

export function normalizeSecondaryAdminList(
  emails: readonly (string | null | undefined)[] | null | undefined
): string[] {
  if (!Array.isArray(emails)) return [];
  const unique: string[] = [];
  const seen = new Set<string>([PRIMARY_ADMIN_EMAIL]);
  for (const candidate of emails) {
    const norm = normalizeEmail(candidate);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    unique.push(norm);
    if (unique.length >= MAX_SECONDARY_ADMINS) break;
  }
  return unique;
}

export function parseAdditionalAdminEmailsFromEnv(rawEnv?: string): {
  emails: string[];
  truncatedCount: number;
  ignoredInvalidCount: number;
} {
  if (!rawEnv || typeof rawEnv !== 'string' || !rawEnv.trim()) {
    return { emails: [], truncatedCount: 0, ignoredInvalidCount: 0 };
  }
  const parts = rawEnv
    .split(/[,;\n]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const emails: string[] = [];
  const seen = new Set<string>([PRIMARY_ADMIN_EMAIL]);
  let truncatedCount = 0;
  let ignoredInvalidCount = 0;

  for (const part of parts) {
    const norm = normalizeEmail(part);
    if (!norm) {
      ignoredInvalidCount += 1;
      continue;
    }
    if (seen.has(norm)) continue;
    if (emails.length >= MAX_SECONDARY_ADMINS) {
      truncatedCount += 1;
      continue;
    }
    seen.add(norm);
    emails.push(norm);
  }

  return { emails, truncatedCount, ignoredInvalidCount };
}

export function isAuthorizedAdminEmail(
  email: string | null | undefined,
  secondaryEmails?: readonly string[]
): boolean {
  const norm = normalizeEmail(email);
  if (!norm) return false;
  if (norm === PRIMARY_ADMIN_EMAIL) return true;
  if (!Array.isArray(secondaryEmails) || secondaryEmails.length === 0) return false;
  const approved = normalizeSecondaryAdminList(secondaryEmails);
  return approved.includes(norm);
}

export function sanitizePublicSupportEmail(email: string | null | undefined): string {
  const norm = normalizeEmail(email);
  if (!norm || isMainAdminEmail(norm) || norm.includes('nikzorahfabrics')) {
    return PUBLIC_SUPPORT_EMAIL;
  }
  return norm;
}

export const STANDARD_DELIVERY_CHARGE_PKR = 300;
export const FREE_DELIVERY_MIN_TOTAL_UNITS = 5;
export const RETURN_COMPLAINT_DEADLINE_HOURS = 24;
export const RETAIL_ONLY_MODE = true;

export interface OrderQuantityItem {
  quantity: number;
  unitPrice?: number;
}

export interface CheckoutBreakdown {
  totalUnits: number;
  productTotal: number;
  discountAmount: number;
  loyaltyRedeemed: number;
  netProductTotal: number;
  deliveryCharges: number;
  advanceDeliveryPayment: number;
  remainingCodAmount: number;
  grandTotal: number;
  qualifiesForFreeDelivery: boolean;
  unitsNeededForFreeDelivery: number;
}

export function calculateTotalOrderUnits(items: OrderQuantityItem[]): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  let totalUnits = 0;
  for (const item of items) {
    const qty = Math.floor(Number(item?.quantity) || 0);
    if (Number.isFinite(qty) && qty > 0) {
      totalUnits += qty;
    }
  }
  return totalUnits;
}

export function calculateDeliveryCharges(items: OrderQuantityItem[]): number {
  const totalUnits = calculateTotalOrderUnits(items);
  if (totalUnits <= 0) return 0;
  return totalUnits >= FREE_DELIVERY_MIN_TOTAL_UNITS ? 0 : STANDARD_DELIVERY_CHARGE_PKR;
}

export function calculateCheckoutBreakdown(
  items: OrderQuantityItem[],
  discountPkr = 0,
  loyaltyRedeemedPkr = 0
): CheckoutBreakdown {
  const totalUnits = calculateTotalOrderUnits(items);
  let productTotal = 0;
  if (Array.isArray(items)) {
    for (const item of items) {
      const qty = Math.max(0, Math.floor(Number(item?.quantity) || 0));
      const price = Math.max(0, Number(item?.unitPrice) || 0);
      productTotal += qty * price;
    }
  }
  productTotal = Math.round(productTotal);

  const safeDiscount = Math.max(
    0,
    Math.min(productTotal, Math.round(Number.isFinite(discountPkr) ? discountPkr : 0))
  );
  const afterDiscount = Math.max(0, productTotal - safeDiscount);
  const safeLoyalty = Math.max(
    0,
    Math.min(afterDiscount, Math.round(Number.isFinite(loyaltyRedeemedPkr) ? loyaltyRedeemedPkr : 0))
  );
  const netProductTotal = Math.max(0, afterDiscount - safeLoyalty);

  const deliveryCharges = calculateDeliveryCharges(items);
  const advanceDeliveryPayment = deliveryCharges;
  const remainingCodAmount = netProductTotal;
  const grandTotal = netProductTotal + deliveryCharges;
  const qualifiesForFreeDelivery = totalUnits >= FREE_DELIVERY_MIN_TOTAL_UNITS;
  const unitsNeededForFreeDelivery =
    totalUnits >= FREE_DELIVERY_MIN_TOTAL_UNITS
      ? 0
      : Math.max(0, FREE_DELIVERY_MIN_TOTAL_UNITS - totalUnits);

  return {
    totalUnits,
    productTotal,
    discountAmount: safeDiscount,
    loyaltyRedeemed: safeLoyalty,
    netProductTotal,
    deliveryCharges,
    advanceDeliveryPayment,
    remainingCodAmount,
    grandTotal,
    qualifiesForFreeDelivery,
    unitsNeededForFreeDelivery,
  };
}

export const ADVANCE_DELIVERY_CONFIRMATION_NOTE = {
  en: `Standard nationwide delivery is PKR ${STANDARD_DELIVERY_CHARGE_PKR}. Orders with ${FREE_DELIVERY_MIN_TOTAL_UNITS} or more total items qualify for Free Delivery. Delivery charges are paid in advance after order confirmation (PKR 0 advance when qualifying for free delivery), and the remaining product total is payable via Cash on Delivery (COD) upon parcel receipt.`,
  ur: `ملک بھر میں معیاری ڈلیوری چارجز ${STANDARD_DELIVERY_CHARGE_PKR} روپے ہیں۔ ${FREE_DELIVERY_MIN_TOTAL_UNITS} یا اس سے زائد مصنوعات کے آرڈر پر ڈلیوری بالکل مفت ہے۔ ڈلیوری چارجز آرڈر کی تصدیق کے بعد پیشگی ادا کیے جاتے ہیں (مفت ڈلیوری کی صورت میں پیشگی ادائیگی 0 روپے ہوگی)، اور باقی پروڈکٹ کی رقم پارسل وصول کرتے وقت کیش آن ڈلیوری (COD) کے ذریعے ادا کی جاتی ہے۔`,
} as const;

export const RETURN_COURIER_POLICY = {
  en: 'Return Courier Charges: For approved change-of-mind exceptions, the customer is responsible for return courier charges. If the mistake is confirmed to be from NikZorah (damaged, defective, or wrong item delivered), NikZorah covers the return courier charges.',
  ur: 'ریٹرن کورئیر چارجز: ذاتی پسند کی تبدیلی یا غیر ضروری واپسی کی صورت میں ریٹرن کورئیر چارجز صارف خود ادا کرے گا۔ اگر غلطی نک زورا کی جانب سے ثابت ہو (خراب، ناقص یا غلط آئٹم موصول ہونے پر)، تو واپسی کے کورئیر چارجز نک زورا برداشت کرے گا۔',
} as const;

export function hasGoogleAuthProvider(
  targetUser: { providerData?: ReadonlyArray<{ providerId?: string | null }> | null } | null | undefined
): boolean {
  if (!targetUser?.providerData || !Array.isArray(targetUser.providerData)) return false;
  return targetUser.providerData.some((p) => p?.providerId === 'google.com');
}

export function resolveFirebaseUserEmail(
  targetUser:
    | {
        email?: string | null;
        providerData?: ReadonlyArray<{ providerId?: string | null; email?: string | null }> | null;
      }
    | null
    | undefined
): string {
  if (!targetUser) return '';
  if (typeof targetUser.email === 'string' && targetUser.email.trim()) {
    return targetUser.email.trim();
  }
  const providers = Array.isArray(targetUser.providerData) ? targetUser.providerData : [];
  const googleEntry = providers.find(
    (p) => p?.providerId === 'google.com' && typeof p.email === 'string' && p.email.trim()
  );
  if (googleEntry?.email) {
    return googleEntry.email.trim();
  }
  const anyEntry = providers.find((p) => typeof p?.email === 'string' && p.email.trim());
  if (anyEntry?.email) {
    return anyEntry.email.trim();
  }
  return '';
}

const PASSWORD_SPECIAL_CHAR_RE = /[^A-Za-z0-9\s]/;

export interface PasswordPolicyValidationResult {
  valid: boolean;
  minLengthMet: boolean;
  specialCharMet: boolean;
  error?: string;
}

export function validateCustomerPasswordPolicy(
  password: string | null | undefined
): PasswordPolicyValidationResult {
  if (typeof password !== 'string') {
    return {
      valid: false,
      minLengthMet: false,
      specialCharMet: false,
      error: 'Password must be at least 8 characters and include at least 1 special character.',
    };
  }
  if (/[\r\n\0]/.test(password)) {
    return {
      valid: false,
      minLengthMet: false,
      specialCharMet: false,
      error: 'Password contains invalid control characters.',
    };
  }
  if (password.length > CUSTOMER_PASSWORD_MAX_LENGTH) {
    return {
      valid: false,
      minLengthMet: true,
      specialCharMet: PASSWORD_SPECIAL_CHAR_RE.test(password),
      error: `Password cannot exceed ${CUSTOMER_PASSWORD_MAX_LENGTH} characters.`,
    };
  }
  const minLengthMet = password.length >= CUSTOMER_PASSWORD_MIN_LENGTH;
  const specialCharMet = PASSWORD_SPECIAL_CHAR_RE.test(password);
  if (!minLengthMet || !specialCharMet) {
    return {
      valid: false,
      minLengthMet,
      specialCharMet,
      error: !minLengthMet
        ? 'Password must be at least 8 characters long and include at least 1 special character.'
        : 'Password must include at least 1 special character (for example !@#$%^&*).',
    };
  }
  return {
    valid: true,
    minLengthMet: true,
    specialCharMet: true,
  };
}

export function normalizePhoneToE164(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return null;
  const cleaned = trimmed.replace(/[\s\-().]/g, '');
  if (!cleaned) return null;

  let candidate = cleaned;
  if (candidate.startsWith('00')) {
    candidate = `+${candidate.slice(2)}`;
  } else if (/^03\d{9}$/.test(candidate)) {
    // Pakistani mobile format e.g. 03065257564 -> +923065257564
    candidate = `+92${candidate.slice(1)}`;
  } else if (/^923\d{9}$/.test(candidate)) {
    candidate = `+${candidate}`;
  } else if (/^3\d{9}$/.test(candidate)) {
    candidate = `+92${candidate}`;
  } else if (/^0\d{9,11}$/.test(candidate)) {
    candidate = `+92${candidate.slice(1)}`;
  }

  if (!/^\+[1-9]\d{7,14}$/.test(candidate)) {
    return null;
  }
  return candidate;
}

export function isValidFullName(name: string | null | undefined): boolean {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  return trimmed.length >= 2 && trimmed.length <= 100 && !/[\r\n\0<>]/.test(trimmed);
}

