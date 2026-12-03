import type { CartItem, ProductDoc } from '../types/nikzorah';

export function resolveCartProductNameEn(
  product: Pick<ProductDoc, 'nameEn' | 'nameUr' | 'title'>
): string {
  return (
    product.title?.en?.trim() ||
    product.nameEn?.trim() ||
    product.title?.ur?.trim() ||
    product.nameUr?.trim() ||
    'NikZorah Product'
  );
}

export function sanitizeCartItem(raw: Partial<CartItem> | null | undefined): CartItem | null {
  if (!raw || typeof raw !== 'object') return null;

  const productId = typeof raw.productId === 'string' ? raw.productId.trim() : '';
  if (!productId) return null;

  const nameEn =
    (typeof raw.nameEn === 'string' && raw.nameEn.trim()) ||
    (typeof raw.nameUr === 'string' && raw.nameUr.trim()) ||
    'NikZorah Product';

  const qtyRaw = Number(raw.quantity);
  const quantity = Number.isFinite(qtyRaw) && qtyRaw >= 1 ? Math.floor(qtyRaw) : 1;

  const priceRaw = Number(raw.unitPrice);
  const unitPrice = Number.isFinite(priceRaw) && priceRaw >= 0 ? priceRaw : 0;

  const pricingTier: CartItem['pricingTier'] =
    raw.pricingTier === 'wholesale' || raw.pricingTier === 'reseller' ? raw.pricingTier : 'retail';

  const clean: CartItem = {
    productId,
    nameEn,
    quantity,
    unitPrice,
    pricingTier,
  };

  if (typeof raw.code === 'string' && raw.code.trim()) {
    clean.code = raw.code.trim();
  }
  if (typeof raw.nameUr === 'string' && raw.nameUr.trim()) {
    clean.nameUr = raw.nameUr.trim();
  }
  if (typeof raw.imageUrl === 'string' && raw.imageUrl.trim()) {
    clean.imageUrl = raw.imageUrl.trim();
  }
  if (typeof raw.variant === 'string' && raw.variant.trim()) {
    clean.variant = raw.variant.trim();
  }
  if (typeof raw.color === 'string' && raw.color.trim()) {
    clean.color = raw.color.trim();
  }

  return clean;
}

export function sanitizeCartList(raw: unknown): CartItem[] {
  if (!Array.isArray(raw)) return [];
  const result: CartItem[] = [];
  for (const entry of raw) {
    const clean = sanitizeCartItem(entry as Partial<CartItem>);
    if (clean) result.push(clean);
  }
  return result;
}

export function cartItemMatches(
  item: Pick<CartItem, 'productId' | 'variant' | 'color'>,
  productId: string,
  variant?: string,
  color?: string
): boolean {
  return (
    item.productId === productId &&
    (item.variant || '') === (variant || '') &&
    (item.color || '') === (color || '')
  );
}
