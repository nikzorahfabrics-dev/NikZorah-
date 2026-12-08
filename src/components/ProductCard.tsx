import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bookmark, Eye, ShoppingBag, Star } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import {
  extractFabricProductFacts,
  getFabricImageAlt,
  isFabricProduct,
} from '../../shared/fabricsSeo';
import {
  getLocalizedProductFullDesc,
  getLocalizedProductShortDesc,
  getLocalizedProductTitle,
  getProductCardThumbUrl,
  getProductImageSrcSet,
  getProductVariantUrl,
} from '../lib/i18nHelpers';
import { resolveCartProductNameEn } from '../lib/cartUtils';
import type { ProductDoc } from '../types/nikzorah';
import { SafeImage } from './SafeImage';

interface ProductCardProps {
  product: ProductDoc;
  onQuickView?: (product: ProductDoc) => void;
  layout?: 'grid' | 'list';
}

const COLOR_HEX_MAP: Record<string, string> = {
  black: '#18181B',
  white: '#F8FAFC',
  ivory: '#F5F2EB',
  cream: '#F5EFE6',
  beige: '#E5D3B3',
  gold: '#C5A059',
  silver: '#CBD5E1',
  navy: '#1E3A5F',
  blue: '#3B82F6',
  green: '#15803D',
  emerald: '#0B3B2E',
  olive: '#65A30D',
  red: '#DC2626',
  maroon: '#7F1D1D',
  rose: '#E11D48',
  pink: '#EC4899',
  orange: '#F06A28',
  brown: '#78350F',
  tan: '#C28E5C',
  grey: '#64748B',
  gray: '#64748B',
};

function resolveSwatchColor(name: string): string {
  const lower = name.trim().toLowerCase();
  if (lower.startsWith('#')) return lower;
  for (const key of Object.keys(COLOR_HEX_MAP)) {
    if (lower.includes(key)) return COLOR_HEX_MAP[key];
  }
  return '#CBD5E1';
}

export const ProductCard: React.FC<ProductCardProps> = ({ product, onQuickView, layout = 'grid' }) => {
  const { language, t, reviews, wishlistIds, toggleWishlist, addToCart, getEffectivePrice } = useApp();
  const isWishlisted = wishlistIds.includes(product.id);
  const pricing = getEffectivePrice(product);
  const isFabric = isFabricProduct(product);
  const fabricFacts = isFabric ? extractFabricProductFacts(product) : null;
  const title = getLocalizedProductTitle(product, language);
  const primaryAlt = isFabric ? getFabricImageAlt(product, 0) : title;
  const secondaryAlt = isFabric ? getFabricImageAlt(product, 1) : `${title} alternate view`;
  const shortOrFullDesc =
    getLocalizedProductShortDesc(product, language) || getLocalizedProductFullDesc(product, language);
  const mainOrgUrl = product.organizedImages?.find(
    (img) => img.role === 'Main Product Image' && img.url
  )?.url;
  const primaryOriginalUrl = mainOrgUrl || product.organizedImages?.[0]?.url || product.images?.[0];
  const primaryImage = getProductCardThumbUrl(product) || primaryOriginalUrl;
  const primarySrcSet = getProductImageSrcSet(product, primaryOriginalUrl);
  const secondaryOriginalUrl =
    product.images?.find((u) => Boolean(u) && u !== primaryOriginalUrl) ||
    product.organizedImages?.find((img) => Boolean(img.url) && img.url !== primaryOriginalUrl)?.url;
  const secondaryCandidate = secondaryOriginalUrl
    ? getProductVariantUrl(product, secondaryOriginalUrl, 'card')
    : undefined;
  const secondaryImage =
    secondaryCandidate && secondaryCandidate !== primaryImage
      ? secondaryCandidate
      : undefined;

  const [showSecondary, setShowSecondary] = useState(false);
  const [selectedColor, setSelectedColor] = useState<string | undefined>(product.colors?.[0]);
  const [selectedVariant, setSelectedVariant] = useState<string | undefined>(product.variants?.[0]);

  const hasDiscount =
    typeof pricing.originalPrice === 'number' && pricing.originalPrice > pricing.price;
  const discountPct = hasDiscount
    ? Math.round((((pricing.originalPrice as number) - pricing.price) / (pricing.originalPrice as number)) * 100)
    : 0;

  const isOutOfStock =
    typeof product.stockQuantity === 'number' && product.stockQuantity <= 0 && !product.isPreOrder;

  const productReviews = reviews.filter((r) => r.productId === product.id);
  const avgRating =
    productReviews.length > 0
      ? productReviews.reduce((sum, r) => sum + Number(r.rating || 0), 0) / productReviews.length
      : 0;

  const badge = hasDiscount
    ? { label: `-${discountPct}%`, cls: 'bg-[#F87171] text-white' }
    : (product.salesCount || 0) >= 5
    ? {
        label: language === 'ur' ? 'سب سے زیادہ فروخت' : 'Bestseller',
        cls: 'bg-[#FEF3C7] text-[#92400E] border border-[#F59E0B]/30',
      }
    : product.isNewArrival
    ? {
        label: language === 'ur' ? 'نیا' : 'New',
        cls: 'bg-[#ECFDF5] text-[#059669] border border-[#10B981]/30',
      }
    : null;

  const handleAdd = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isOutOfStock) return;
    addToCart({
      productId: product.id,
      code: product.code,
      nameEn: resolveCartProductNameEn(product),
      nameUr: product.title?.ur || product.nameUr,
      imageUrl: primaryImage,
      variant: selectedVariant || product.variants?.[0],
      color: selectedColor || product.colors?.[0],
      quantity: 1,
      unitPrice: pricing.price,
      pricingTier: pricing.tier,
    });
  };

  if (layout === 'list') {
    const subMetaLabel = isFabric
      ? fabricFacts?.primaryFabric || product.fabric || product.categorySlug
      : product.watchBrand || product.fabric || product.categorySlug;

    return (
      <article className="group flex flex-col sm:flex-row bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] rounded-xl overflow-hidden hover:shadow-md transition-all">
        <Link to={`/product/${product.id}`} className="relative sm:w-52 aspect-[3/4] sm:aspect-[3/4] bg-[#F4F2EE] dark:bg-[#1A222B] shrink-0 overflow-hidden">
          <SafeImage
            src={primaryImage}
            srcSet={primarySrcSet}
            sizes="(max-width: 640px) 92vw, 208px"
            alt={primaryAlt}
            showSkeleton
            className="w-full h-full object-contain bg-[#F8F9FB] dark:bg-[#1A222B]"
          />
          {badge && (
            <span className={`absolute top-3 start-3 px-2 py-0.5 text-[11px] font-semibold rounded-md ${badge.cls}`}>
              {badge.label}
            </span>
          )}
        </Link>
        <div className="p-4 flex-1 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              {[product.code, subMetaLabel].some(Boolean) && (
                <p className="text-[11px] text-[#64748B] font-mono-tabular">
                  {[product.code, subMetaLabel]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
              <Link to={`/product/${product.id}`}>
                <h3 className="text-base font-semibold text-[#1E242B] dark:text-white mt-0.5 hover:text-[#F06A28]">
                  {title}
                </h3>
              </Link>
              {shortOrFullDesc && (
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8] line-clamp-2 mt-1">
                  {shortOrFullDesc}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => toggleWishlist(product.id)}
              aria-label={t('wishlist')}
              className={`p-2 rounded-lg transition-colors ${
                isWishlisted ? 'text-[#F06A28]' : 'text-[#64748B] hover:text-[#1E242B]'
              }`}
            >
              <Bookmark className={`w-4 h-4 ${isWishlisted ? 'fill-current' : ''}`} />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E5E7EB] dark:border-[#26313E]">
            <div className="flex items-baseline gap-2">
              <span className={`font-mono-tabular text-sm font-bold ${hasDiscount ? 'text-red-500' : 'text-[#1E242B] dark:text-white'}`}>
                {pricing.price > 0
                  ? `${t('pkr')} ${pricing.price.toLocaleString()}`
                  : language === 'ur'
                  ? 'قیمت کے لیے رابطہ کریں'
                  : 'Price on Request'}
              </span>
              {hasDiscount && (
                <span className="font-mono-tabular text-xs line-through text-[#94A3B8]">
                  {t('pkr')} {pricing.originalPrice?.toLocaleString()}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleAdd}
              disabled={isOutOfStock}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#1E242B] text-white hover:bg-[#F06A28] disabled:opacity-45 transition-colors"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>{isOutOfStock ? t('outOfStock') : t('addToCart')}</span>
            </button>
          </div>
        </div>
      </article>
    );
  }

  return (
    <article className="group flex flex-col bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] rounded-xl overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <Link
        to={`/product/${product.id}`}
        onMouseEnter={() => secondaryImage && setShowSecondary(true)}
        onFocus={() => secondaryImage && setShowSecondary(true)}
        className="block relative aspect-[3/4] overflow-hidden bg-[#F8F9FB] dark:bg-[#1A222B]"
      >
        <SafeImage
          src={primaryImage}
          srcSet={primarySrcSet}
          sizes="(max-width: 640px) 46vw, (max-width: 1024px) 30vw, 280px"
          alt={primaryAlt}
          fallbackLabel={title}
          showSkeleton
          className={`w-full h-full object-contain object-center bg-[#F8F9FB] dark:bg-[#1A222B] transition-transform duration-500 ${
            secondaryImage ? '' : 'group-hover:scale-[1.03]'
          }`}
        />
        {secondaryImage && showSecondary && (
          <SafeImage
            src={secondaryImage}
            srcSet={getProductImageSrcSet(product, secondaryOriginalUrl)}
            sizes="(max-width: 640px) 46vw, (max-width: 1024px) 30vw, 280px"
            alt={secondaryAlt}
            fallbackLabel={title}
            className="absolute inset-0 z-[2] w-full h-full object-contain object-center bg-[#F8F9FB] dark:bg-[#1A222B] opacity-0 pointer-events-none transition-all duration-500 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-hover:scale-[1.02]"
          />
        )}

        {badge && (
          <span className={`absolute top-2.5 start-2.5 z-[3] px-2 py-0.5 text-[11px] font-semibold rounded-md ${badge.cls}`}>
            {badge.label}
          </span>
        )}

        {onQuickView && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onQuickView(product);
            }}
            aria-label={t('quickView')}
            className="opacity-0 group-hover:opacity-100 absolute bottom-2.5 end-2.5 z-[3] w-8 h-8 rounded-full flex items-center justify-center bg-white/95 text-[#1E242B] shadow-sm transition-opacity"
          >
            <Eye className="w-3.5 h-3.5" />
          </button>
        )}
      </Link>

      <div className="p-3.5 flex flex-col flex-1 justify-between gap-2.5">
        <div className="space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <Link to={`/product/${product.id}`} className="min-w-0 flex-1">
              <h3 className="text-xs sm:text-sm font-semibold text-[#1E242B] dark:text-white leading-snug line-clamp-2 group-hover:text-[#F06A28] transition-colors">
                {title}
              </h3>
            </Link>
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                toggleWishlist(product.id);
              }}
              aria-label={t('wishlist')}
              className={`p-0.5 shrink-0 transition-colors ${
                isWishlisted ? 'text-[#F06A28]' : 'text-[#94A3B8] hover:text-[#1E242B] dark:hover:text-white'
              }`}
            >
              <Bookmark className={`w-4 h-4 ${isWishlisted ? 'fill-current' : ''}`} />
            </button>
          </div>

          <div className="flex items-baseline gap-2">
            <span className={`font-mono-tabular text-xs sm:text-sm font-bold ${hasDiscount ? 'text-red-500' : 'text-[#1E242B] dark:text-white'}`}>
              {pricing.price > 0
                ? `${t('pkr')} ${pricing.price.toLocaleString()}`
                : language === 'ur'
                ? 'قیمت کے لیے رابطہ کریں'
                : 'Price on Request'}
            </span>
            {hasDiscount && (
              <span className="font-mono-tabular text-xs line-through text-[#94A3B8]">
                {t('pkr')} {pricing.originalPrice?.toLocaleString()}
              </span>
            )}
          </div>

          {productReviews.length > 0 && (
            <div className="flex items-center gap-1 text-[11px] text-[#64748B]">
              <Star className="w-3 h-3 fill-current text-amber-400" />
              <span className="font-mono-tabular font-medium text-[#1E242B] dark:text-white">{avgRating.toFixed(1)}</span>
              <span>({productReviews.length})</span>
            </div>
          )}

          {/* Circular Color Swatches (Screenshot 2) */}
          {product.colors && product.colors.length > 0 && (
            <div className="flex items-center gap-1.5 pt-0.5">
              {product.colors.slice(0, 5).map((c) => {
                const active = (selectedColor || product.colors?.[0]) === c;
                return (
                  <button
                    key={c}
                    type="button"
                    title={c}
                    onClick={() => setSelectedColor(c)}
                    className={`w-4 h-4 rounded-full border transition-transform ${
                      active ? 'ring-1 ring-offset-1 ring-[#1E242B] dark:ring-white scale-110' : 'border-[#E5E7EB]'
                    }`}
                    style={{ backgroundColor: resolveSwatchColor(c) }}
                  />
                );
              })}
            </div>
          )}

          {/* Size / Variant Quick Boxes (Screenshot 2) */}
          {product.variants && product.variants.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {product.variants.slice(0, 5).map((v) => {
                const active = (selectedVariant || product.variants?.[0]) === v;
                return (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setSelectedVariant(v)}
                    className={`px-2 py-0.5 text-[10px] font-medium rounded border transition-colors ${
                      active
                        ? 'bg-[#1E242B] text-white border-[#1E242B] dark:bg-white dark:text-[#0F1419]'
                        : 'border-[#E5E7EB] dark:border-[#26313E] text-[#475569] dark:text-slate-300 hover:border-[#1E242B]'
                    }`}
                  >
                    {v}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleAdd}
          disabled={isOutOfStock}
          className="w-full py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-[#F8F9FB] dark:bg-[#1A222B] text-[#1E242B] dark:text-white hover:bg-[#1E242B] hover:text-white hover:border-[#1E242B] dark:hover:bg-[#F06A28] dark:hover:border-[#F06A28] disabled:opacity-45 disabled:cursor-not-allowed transition-colors inline-flex items-center justify-center gap-1.5"
        >
          <ShoppingBag className="w-3.5 h-3.5" />
          <span>{isOutOfStock ? t('outOfStock') : t('addToCart')}</span>
        </button>
      </div>
    </article>
  );
};

export { ProductCardSkeleton } from './ProductCardSkeleton';
