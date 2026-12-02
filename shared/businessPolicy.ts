export const PRIMARY_ADMIN_EMAIL = 'nikzorahgroupofcompanies@gmail.com';
export const PUBLIC_SUPPORT_EMAIL = 'nikzorahfabrics@gmail.com';
export const OFFICIAL_WHATSAPP_LOCAL = '03065257564';
export const OFFICIAL_WHATSAPP_INTL = '+92 306 5257564';

export function normalizeEmail(email: string | null | undefined): string {
  if (!email || typeof email !== 'string') return '';
  const trimmed = email.trim().toLowerCase();
  const cyrillicToLatin: Record<string, string> = {
    'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x',
    'і': 'i', 'ј': 'j', 'к': 'k', 'м': 'm', 'н': 'h', 'т': 't',
    'у': 'y', 'в': 'b',
  };
  let normalized = '';
  for (let i = 0; i < trimmed.length; i++) {
    const char = trimmed[i];
    normalized += cyrillicToLatin[char] || char;
  }
  return normalized;
}

export function isAuthorizedAdminEmail(email: string | null | undefined): boolean {
  const norm = normalizeEmail(email);
  return norm === normalizeEmail(PRIMARY_ADMIN_EMAIL);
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
