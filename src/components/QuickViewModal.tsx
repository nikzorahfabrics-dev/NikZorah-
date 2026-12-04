import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { X, ShoppingBag } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import type { ProductDoc } from '../types/nikzorah';
import { SafeImage } from './SafeImage';
import {
  getLocalizedProductFullDesc,
  getLocalizedProductTitle,
  getProductCardThumbUrl,
  getProductImageSrcSet,
  getProductVariantUrl,
} from '../lib/i18nHelpers';
import { resolveCartProductNameEn } from '../lib/cartUtils';

export const QuickViewModal: React.FC<{
  product: ProductDoc | null;
  onClose: () => void;
}> = ({ product, onClose }) => {
  const { language, t, addToCart, getEffectivePrice } = useApp();
  const [selectedColor, setSelectedColor] = useState<string | undefined>(product?.colors?.[0]);
  const [selectedVariant, setSelectedVariant] = useState<string | undefined>(product?.variants?.[0]);

  useEffect(() => {
    setSelectedColor(product?.colors?.[0]);
    setSelectedVariant(product?.variants?.[0]);
  }, [product?.id]);

  if (!product) return null;
  const pricing = getEffectivePrice(product);
  const title = getLocalizedProductTitle(product, language);
  const desc = getLocalizedProductFullDesc(product, language);
  const isOutOfStock =
    typeof product.stockQuantity === 'number' && product.stockQuantity <= 0 && !product.isPreOrder;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-[#161D24] max-w-2xl w-full rounded-2xl overflow-hidden shadow-2xl border border-[#E5E7EB] dark:border-[#26313E] grid grid-cols-1 md:grid-cols-2">
        <div className="aspect-[3/4] bg-[#F8F9FB] dark:bg-[#1A222B]">
          <SafeImage
            src={getProductVariantUrl(product, product.images?.[0], 'large') || product.images?.[0]}
            srcSet={getProductImageSrcSet(product, product.images?.[0])}
            sizes="(max-width: 768px) 92vw, 336px"
            alt={title}
            eager
            className="w-full h-full object-contain bg-[#F8F9FB] dark:bg-[#1A222B]"
          />
        </div>
        <div className="p-6 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-start justify-between gap-2">
              <span className="font-mono-tabular text-xs text-[#64748B] dark:text-[#94A3B8]">
                {product.code || ''}
              </span>
              <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <h3 className="font-display text-2xl font-semibold mt-1">{title}</h3>
            <p className="font-mono-tabular text-lg font-bold text-[#1E242B] dark:text-white mt-2">
              {pricing.price > 0
                ? `${t('pkr')} ${pricing.price.toLocaleString()}`
                : language === 'ur'
                ? 'قیمت کے لیے رابطہ کریں'
                : 'Price on Request'}
            </p>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-3 line-clamp-4 leading-relaxed">
              {desc}
            </p>

            {product.colors && product.colors.length > 0 && (
              <div className="mt-4">
                <p className="text-xs font-semibold mb-1.5">{t('color')}</p>
                <div className="flex flex-wrap gap-1.5">
                  {product.colors.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setSelectedColor(c)}
                      className={`px-2.5 py-1 text-xs rounded-md border ${
                        (selectedColor || product.colors?.[0]) === c
                          ? 'bg-[#1E242B] text-white border-[#1E242B] dark:bg-white dark:text-[#0F1419]'
                          : 'border-[#E5E7EB] dark:border-[#26313E]'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {product.variants && product.variants.length > 0 && (
              <div className="mt-3">
                <p className="text-xs font-semibold mb-1.5">{t('sizeOption')}</p>
                <div className="flex flex-wrap gap-1.5">
                  {product.variants.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setSelectedVariant(v)}
                      className={`px-2.5 py-1 text-xs rounded-md border ${
                        (selectedVariant || product.variants?.[0]) === v
                          ? 'bg-[#1E242B] text-white border-[#1E242B] dark:bg-white dark:text-[#0F1419]'
                          : 'border-[#E5E7EB] dark:border-[#26313E]'
                      }`}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2 pt-3 border-t border-[#E5E7EB] dark:border-[#26313E]">
            <button
              type="button"
              disabled={isOutOfStock}
              onClick={() => {
                addToCart({
                  productId: product.id,
                  code: product.code,
                  nameEn: resolveCartProductNameEn(product),
                  nameUr: product.title?.ur || product.nameUr,
                  imageUrl: getProductCardThumbUrl(product) || product.images?.[0],
                  color: selectedColor || product.colors?.[0],
                  variant: selectedVariant || product.variants?.[0],
                  quantity: 1,
                  unitPrice: pricing.price,
                  pricingTier: pricing.tier,
                });
                onClose();
              }}
              className="w-full py-2.5 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-full bg-[#C25943] text-white hover:bg-[#AA4A36] disabled:opacity-40 transition-colors"
            >
              <ShoppingBag className="w-4 h-4" />
              <span>{isOutOfStock ? t('outOfStock') : t('addToCart')}</span>
            </button>
            <Link
              to={`/product/${product.id}`}
              onClick={onClose}
              className="block w-full py-2.5 text-center text-xs font-semibold border border-[#E5E7EB] dark:border-[#26313E] rounded-full hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]"
            >
              {t('viewFullDetails')}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};
