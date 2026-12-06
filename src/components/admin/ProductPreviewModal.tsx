import React, { useEffect, useState } from 'react';
import { X, CheckCircle2, AlertTriangle, Film, Save, Globe } from 'lucide-react';
import { SafeImage } from '../SafeImage';
import { useApp } from '../../contexts/AppContext';
import type { OrganizedProductImage, ProductCategoryType } from '../../types/nikzorah';
import type { ProductQualityReport } from './ProductQualityChecker';

export interface ProductPreviewData {
  code?: string;
  nameEn: string;
  nameUr?: string;
  brand?: string;
  collectionName?: string;
  productCategory?: ProductCategoryType | '';
  categorySlug?: string;
  subcategorySlug?: string;
  productType?: string;
  pieceType?: string;
  season?: string;
  tags: string[];
  features?: string[];
  colors: string[];
  variants: string[];
  retailPrice?: number;
  originalPrice?: number;
  salePrice?: number;
  stockQuantity?: number;
  shortDescriptionEn?: string;
  shortDescriptionUr?: string;
  descriptionEn?: string;
  descriptionUr?: string;
  marketingDescriptionEn?: string;
  marketingDescriptionUr?: string;
  fabric?: string;
  shirtFabric?: string;
  dupattaFabric?: string;
  trouserFabric?: string;
  fabricQuality?: string;
  fabricDetails?: string;
  fabricMeasurements?: string;
  neckDesign?: string;
  embroideryDetails?: string;
  sleevesDetails?: string;
  frontDesign?: string;
  backDesign?: string;
  dupattaDesign?: string;
  trouserDesign?: string;
  organizedImages: OrganizedProductImage[];
  productVideos: string[];
}

export const ProductPreviewModal: React.FC<{
  open: boolean;
  onClose: () => void;
  product: ProductPreviewData;
  quality: ProductQualityReport;
  approved: boolean;
  saving?: boolean;
  onSaveDraft: () => void;
  onPublish: () => void;
}> = ({
  open,
  onClose,
  product,
  quality,
  approved,
  saving = false,
  onSaveDraft,
  onPublish,
}) => {
  const { language } = useApp();
  const [lang, setLang] = useState<'en' | 'ur'>(language);
  const [activeImageIdx, setActiveImageIdx] = useState(0);

  useEffect(() => {
    setLang(language);
    setActiveImageIdx(0);
  }, [language, open]);

  if (!open) return null;
  const isUr = lang === 'ur';

  const imgs = product.organizedImages;
  const activeImg = imgs[activeImageIdx] || imgs[0];
  const displayTitle = lang === 'ur' && product.nameUr ? product.nameUr : product.nameEn || 'Untitled Product';
  const displayShort =
    lang === 'ur' && product.shortDescriptionUr
      ? product.shortDescriptionUr
      : product.shortDescriptionEn;
  const displayFull =
    lang === 'ur' && product.descriptionUr ? product.descriptionUr : product.descriptionEn;
  const displayMarketing =
    lang === 'ur' && product.marketingDescriptionUr
      ? product.marketingDescriptionUr
      : product.marketingDescriptionEn;

  const baseRetailPrice = typeof product.retailPrice === 'number' ? product.retailPrice : 0;
  const effectivePrice =
    product.salePrice && product.salePrice > 0 ? product.salePrice : baseRetailPrice;
  const hasStockCount = typeof product.stockQuantity === 'number';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-5xl rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E5E7EB] dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#F06A28]">
              {isUr ? 'اسٹور فرنٹ لسٹنگ پیش نظارہ' : 'Storefront Listing Preview'}
            </p>
            <h3 className="text-base font-semibold text-[#1E242B] dark:text-white">
              {displayTitle}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-[#E5E7EB] dark:border-white/10 overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-3 py-1.5 font-medium ${
                  lang === 'en' ? 'bg-[#1E242B] text-white dark:bg-white dark:text-[#0F1419]' : 'text-[#64748B]'
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => setLang('ur')}
                className={`px-3 py-1.5 font-medium ${
                  lang === 'ur' ? 'bg-[#1E242B] text-white dark:bg-white dark:text-[#0F1419]' : 'text-[#64748B]'
                }`}
              >
                اردو
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="p-2 rounded-lg text-[#64748B] hover:bg-[#F8F9FB] dark:hover:bg-white/5"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1" dir={lang === 'ur' ? 'rtl' : 'ltr'}>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Gallery */}
            <div className="lg:col-span-5 space-y-3">
              <div className="aspect-[4/5] rounded-xl overflow-hidden bg-[#F7F6F4] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 relative">
                {activeImg ? (
                  <>
                    <SafeImage
                      src={activeImg.url}
                      alt={displayTitle}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-2.5 start-2.5 px-2.5 py-1 rounded-md bg-black/70 text-white text-[11px] font-medium">
                      {activeImg.role}
                    </span>
                  </>
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs text-[#64748B]">
                    {isUr ? 'کوئی پروڈکٹ تصویر اپلوڈ نہیں ہوئی' : 'No Product Images Uploaded'}
                  </div>
                )}
              </div>
              {imgs.length > 1 && (
                <div className="grid grid-cols-5 gap-2 max-h-48 overflow-y-auto pr-1">
                  {imgs.map((img, i) => (
                    <button
                      key={`${img.url}-${i}`}
                      type="button"
                      onClick={() => setActiveImageIdx(i)}
                      className={`aspect-square rounded-lg overflow-hidden border-2 ${
                        i === activeImageIdx ? 'border-[#F06A28]' : 'border-transparent opacity-75 hover:opacity-100'
                      }`}
                    >
                      <SafeImage src={img.thumbUrl || img.url} alt={img.role} className="w-full h-full object-cover" />
                    </button>
                  ))}
                </div>
              )}

              {product.productVideos.length > 0 && (
                <div className="space-y-2 pt-2">
                  <p className="text-xs font-semibold flex items-center gap-1.5 text-[#1E242B] dark:text-white">
                    <Film className="w-3.5 h-3.5 text-[#F06A28]" />
                    <span>
                      {isUr ? 'پروڈکٹ ویڈیو' : 'Product Video'} (<span className="font-mono-tabular">{product.productVideos.length}</span>)
                    </span>
                  </p>
                  {product.productVideos.map((vid, idx) => (
                    <video
                      key={idx}
                      src={vid}
                      controls
                      className="w-full rounded-xl border border-[#E5E7EB] dark:border-white/10 max-h-48 bg-black"
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Details */}
            <div className="lg:col-span-7 space-y-4">
              <div className="space-y-1.5">
                {[product.code, product.brand, product.collectionName, product.productCategory || product.categorySlug].some(Boolean) && (
                  <p className="text-xs font-mono-tabular text-[#64748B]">
                    {[product.code, product.brand, product.collectionName, product.productCategory || product.categorySlug]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#1E242B] dark:text-white">
                  {displayTitle}
                </h2>
                <div className="flex flex-wrap items-baseline gap-3 pt-1">
                  <span className="font-mono-tabular text-xl font-bold text-[#1E242B] dark:text-white">
                    {effectivePrice > 0
                      ? `PKR ${effectivePrice.toLocaleString()}`
                      : isUr
                        ? 'قیمت دستیاب نہیں (رابطہ کریں)'
                        : 'Price on Request'}
                  </span>
                  {product.salePrice && product.salePrice > 0 && baseRetailPrice > product.salePrice && (
                    <span className="font-mono-tabular text-sm line-through text-[#94A3B8]">
                      PKR {baseRetailPrice.toLocaleString()}
                    </span>
                  )}
                  <span className="text-xs font-mono-tabular text-[#64748B]">
                    {hasStockCount
                      ? `${isUr ? 'اسٹاک:' : 'Stock:'} ${product.stockQuantity}`
                      : isUr
                        ? 'دستیاب'
                        : 'Available'}
                  </span>
                </div>
              </div>

              {displayShort && (
                <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 text-xs leading-relaxed text-[#1E242B] dark:text-slate-200">
                  {displayShort}
                </div>
              )}

              {displayFull && (
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
                    {isUr ? 'مکمل تفصیل' : 'Full Description'}
                  </p>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed whitespace-pre-line">
                    {displayFull}
                  </p>
                </div>
              )}

              {Array.isArray(product.features) && product.features.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
                    {isUr ? 'اہم خصوصیات' : 'Product Features'}
                  </p>
                  <ul className="list-disc list-inside space-y-1 text-xs text-[#475569] dark:text-[#94A3B8]">
                    {product.features.map((feat, idx) => (
                      <li key={idx}>{feat}</li>
                    ))}
                  </ul>
                </div>
              )}

              {displayMarketing && (
                <div className="p-3 rounded-xl bg-[#FFF7ED] dark:bg-[#1E1B18] border border-[#F06A28]/25 text-xs space-y-1">
                  <p className="font-semibold text-[#F06A28]">
                    {isUr ? 'مارکیٹنگ کی خاص بات' : 'Marketing Highlight'}
                  </p>
                  <p className="text-[#475569] dark:text-slate-300 leading-relaxed whitespace-pre-line">
                    {displayMarketing}
                  </p>
                </div>
              )}

              <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0D1117] border border-[#E5E7EB] dark:border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                {[
                  [isUr ? 'پیس / قسم' : 'Piece / Type', product.pieceType || product.productType],
                  [isUr ? 'موسم' : 'Season', product.season],
                  [isUr ? 'بنیادی کپڑا' : 'Primary Fabric', product.fabric],
                  [isUr ? 'قمیض کا کپڑا' : 'Shirt Fabric', product.shirtFabric],
                  [isUr ? 'دوپٹہ کا کپڑا' : 'Dupatta Fabric', product.dupattaFabric],
                  [isUr ? 'ٹراؤزر کا کپڑا' : 'Trouser Fabric', product.trouserFabric],
                  [isUr ? 'فیبرک کوالٹی' : 'Fabric Quality', product.fabricQuality],
                  [isUr ? 'ناپ / پیمائش' : 'Measurements', product.fabricMeasurements],
                  [isUr ? 'گلے کا ڈیزائن' : 'Neck Design', product.neckDesign],
                  [isUr ? 'کڑھائی' : 'Embroidery', product.embroideryDetails],
                  [isUr ? 'آستین' : 'Sleeves', product.sleevesDetails],
                  [isUr ? 'فرنٹ ڈیزائن' : 'Front Design', product.frontDesign],
                  [isUr ? 'بیک ڈیزائن' : 'Back Design', product.backDesign],
                  [isUr ? 'دوپٹہ ڈیزائن' : 'Dupatta Design', product.dupattaDesign],
                  [isUr ? 'ٹراؤزر ڈیزائن' : 'Trouser Design', product.trouserDesign],
                ]
                  .filter(([, val]) => Boolean(val && String(val).trim()))
                  .map(([label, val]) => (
                    <div key={String(label)}>
                      <span className="text-[#64748B]">{label}: </span>
                      <span className="font-medium text-[#1E242B] dark:text-white">{val}</span>
                    </div>
                  ))}
              </div>

              {product.tags.length > 0 && (
                <p className="text-[11px] text-[#64748B]">
                  {isUr ? 'ٹیگز: ' : 'Tags: '}
                  {product.tags.join(' · ')}
                </p>
              )}
            </div>
          </div>

          {/* Quality Gate Banner inside Preview */}
          {(quality.blockers.length > 0 || quality.warnings.length > 0) && (
            <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/20 space-y-2 text-xs" dir="ltr">
              <p className="font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" />
                <span>Pre-Publish Quality Check</span>
              </p>
              {quality.blockers.map((b) => (
                <p key={b.id} className="text-red-700 dark:text-red-300">
                  • Blocker ({b.field}): {b.message}
                </p>
              ))}
              {quality.warnings.map((w) => (
                <p key={w.id} className="text-amber-700 dark:text-amber-300">
                  • Warning ({w.field}): {w.message}
                </p>
              ))}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-[#E5E7EB] dark:border-white/10 flex flex-wrap items-center justify-between gap-3 bg-[#F8F9FB] dark:bg-[#0D1117]">
          <div className="text-xs text-[#64748B]">
            <span className="text-emerald-600 dark:text-emerald-400 font-medium inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" />{' '}
              {approved || quality.canPublish
                ? isUr
                  ? 'محفوظ کرنے اور شائع کرنے کے لیے تیار'
                  : 'Ready to save or publish'
                : isUr
                  ? 'پروڈکٹ کا نام درج کریں'
                  : 'Enter a product title to continue'}
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={saving || !quality.canPublish}
              onClick={onSaveDraft}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-white/15 bg-white dark:bg-[#161B22] text-[#1E242B] dark:text-white hover:border-[#6366F1] disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isUr ? 'ڈرافٹ محفوظ کریں' : 'SAVE PRODUCT'}</span>
            </button>
            <button
              type="button"
              disabled={saving || !quality.canPublish}
              onClick={onPublish}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white disabled:opacity-45 transition-colors"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{isUr ? 'پروڈکٹ شائع کریں' : 'PUBLISH PRODUCT'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
