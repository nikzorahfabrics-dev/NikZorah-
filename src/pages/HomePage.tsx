import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Truck, Gift, ShieldCheck, Star } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { applyRouteSeoMetadata, clearRouteSeoMetadata } from '../lib/seoHead';
import { CANONICAL_SITE_ORIGIN } from '../../shared/fabricsSeo';
import { FeaturedPicks } from '../components/FeaturedPicks';
import { ProductCard, ProductCardSkeleton } from '../components/ProductCard';
import type { ProductDoc } from '../types/nikzorah';

const QuickViewModal = lazy(() =>
  import('../components/QuickViewModal').then((m) => ({ default: m.QuickViewModal }))
);

export const HomePage: React.FC = () => {
  const {
    language,
    products,
    catalogLoading,
    publicSettings,
    reviews,
    t,
  } = useApp();
  const [quickViewProduct, setQuickViewProduct] = useState<ProductDoc | null>(null);
  const publishedProducts = useMemo(
    () => products.filter((p) => p.published === true).slice(0, 12),
    [products]
  );
  const ArrowIcon = language === 'ur' ? ArrowLeft : ArrowRight;

  useEffect(() => {
    const isUrdu = language === 'ur';
    const title = isUrdu
      ? 'پاکستانی فیبرکس آن لائن خریدیں | NikZorah'
      : 'Unstitched Fabrics Online in Pakistan | NikZorah';
    const description = isUrdu
      ? 'NikZorah پر پاکستانی ان سٹچڈ فیبرکس، لان، کھدر، لینن، کاٹن اور دیگر دستیاب کلیکشنز دیکھیں۔ واضح پاکستانی روپے کی قیمتوں کے ساتھ آن لائن آرڈر کریں۔'
      : 'Shop unstitched fabrics online in Pakistan at NikZorah. Explore available lawn, khaddar, linen, cotton and seasonal fabric collections with clear PKR pricing.';
    const token = applyRouteSeoMetadata({
      title,
      description,
      canonicalUrl: `${CANONICAL_SITE_ORIGIN}/`,
      keywords: [
        'unstitched fabric online Pakistan',
        'Pakistani fabrics',
        'lawn fabric Pakistan',
        'khaddar fabric Pakistan',
        'linen fabric Pakistan',
        'cotton fabric Pakistan',
        'NikZorah',
      ],
      ogType: 'website',
    });
    return () => clearRouteSeoMetadata(token, language);
  }, [language]);

  return (
    <div className="bg-white dark:bg-[#0F1419]">
      {/* 1. Hero Section with Priority Responsive WebP LCP Image */}
      <section className="relative bg-[#F4F2EE] dark:bg-[#161D24] overflow-hidden border-b border-[#E5E7EB] dark:border-[#26313E]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
          <div className="relative min-h-[380px] sm:min-h-[450px] rounded-2xl overflow-hidden border border-[#E5E7EB] dark:border-[#26313E] shadow-[0_24px_60px_-24px_rgba(30,36,43,0.18)] flex items-center justify-center px-5 sm:px-10 py-14 bg-[#F4F2EE] dark:bg-[#11171E]">
            <picture className="absolute inset-0 w-full h-full pointer-events-none select-none">
              <source
                type="image/webp"
                srcSet="/assets/images/nikzorah_studio_hero_1795620182263-800.webp 800w, /assets/images/nikzorah_studio_hero_1795620182263-1376.webp 1376w"
                sizes="(max-width: 640px) 92vw, 1280px"
              />
              <img
                src="/assets/images/nikzorah_studio_hero_1795620182263.jpg"
                alt={language === 'ur' ? 'نک زورا کے پاکستانی ان سٹچڈ فیبرکس کی کلیکشن' : 'NikZorah unstitched Pakistani fabric collection'}
                loading="eager"
                decoding="async"
                fetchPriority="high"
                width={1376}
                height={768}
                className="w-full h-full object-cover object-center opacity-95 dark:opacity-35 scale-[1.02]"
              />
            </picture>
            <div className="absolute inset-0 bg-gradient-to-r from-[#F4F2EE]/35 via-[#F4F2EE]/80 to-[#F4F2EE]/35 dark:from-[#0F1419]/65 dark:via-[#0F1419]/85 dark:to-[#0F1419]/65 pointer-events-none" />

            <div className="relative z-10 max-w-xl mx-auto text-center space-y-4">
              <p className="text-[11px] uppercase tracking-[0.26em] font-semibold text-[#F06A28]">
                {language === 'ur' ? 'نک زورا · آفیشل اسٹور' : 'NikZorah · Official Store'}
              </p>

              <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight text-[#1E242B] dark:text-white">
                {language === 'ur'
                  ? 'پاکستان میں ان سٹچڈ فیبرکس آن لائن خریدیں'
                  : 'Unstitched Fabrics Online in Pakistan'}
              </h1>

              <p className="text-sm font-semibold text-[#475569] dark:text-slate-300">
                {language === 'ur' ? publicSettings.heroHeadlineUr : publicSettings.heroHeadlineEn}
              </p>

              <p className="text-sm sm:text-base text-[#475569] dark:text-slate-300 leading-relaxed max-w-md mx-auto">
                {language === 'ur'
                  ? 'نک زورا پر دستیاب لان، کھدر، لینن، کاٹن اور موسمی فیبرکس کی کلیکشن دیکھیں۔ واضح پاکستانی روپے کی قیمتوں کے ساتھ آن لائن آرڈر کریں۔'
                  : 'Explore available lawn, khaddar, linen, cotton and seasonal fabric collections at NikZorah, with clear PKR pricing and online ordering across Pakistan.'}
              </p>

              <div className="pt-3 flex flex-wrap items-center justify-center gap-3">
                <Link
                  to="/shop"
                  className="inline-flex items-center justify-center px-8 py-3 text-sm font-semibold rounded-md bg-[#F06A28] text-white hover:bg-[#D9581A] shadow-sm transition-all duration-200 hover:-translate-y-0.5"
                >
                  {t('shopNow')}
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. 3-Column Trust Strip */}
      <section className="border-b border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#E5E7EB] dark:divide-[#26313E]">
          <div className="flex items-center justify-center gap-3 py-2 sm:py-0">
            <Truck className="w-5 h-5 text-[#1E242B] dark:text-slate-200 stroke-[1.6]" />
            <span className="text-sm font-medium text-[#1E242B] dark:text-slate-200">
              {language === 'ur' ? 'مفت ڈلیوری سہولت' : 'Free Shipping'}
            </span>
          </div>
          <div className="flex items-center justify-center gap-3 py-2 sm:py-0">
            <Gift className="w-5 h-5 text-[#1E242B] dark:text-slate-200 stroke-[1.6]" />
            <span className="text-sm font-medium text-[#1E242B] dark:text-slate-200">
              {language === 'ur' ? 'خصوصی آفرز' : 'Special Offers'}
            </span>
          </div>
          <div className="flex items-center justify-center gap-3 py-2 sm:py-0">
            <ShieldCheck className="w-5 h-5 text-[#1E242B] dark:text-slate-200 stroke-[1.6]" />
            <span className="text-sm font-medium text-[#1E242B] dark:text-slate-200">
              {language === 'ur' ? 'محفوظ کیش آن ڈلیوری' : 'Secure Checkout'}
            </span>
          </div>
        </div>
      </section>

      {/* Homepage fabric-focused internal-link and topical context section */}
      <section className="max-w-5xl mx-auto px-4 sm:px-6 py-9 sm:py-11 space-y-3">
        <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#1E242B] dark:text-white">
          {language === 'ur' ? 'پاکستان میں ان سٹچڈ فیبرکس کی کلیکشن' : 'Explore Unstitched Fabric Collections'}
        </h2>
        <p className="text-sm leading-7 text-[#475569] dark:text-slate-300">
          {language === 'ur'
            ? 'NikZorah پر فیبرکس کی دستیاب کلیکشن دیکھیں، مختلف کپڑوں اور موسمی ڈیزائنز کا موازنہ کریں، اور ہر پروڈکٹ کی تفصیل اور پاکستانی روپے میں قیمت چیک کرکے آن لائن آرڈر کریں۔'
            : 'Browse NikZorah’s fabric collections, compare available materials and seasonal designs, and check each product’s details and PKR price before ordering online.'}
        </p>
        <Link
          to="/fabrics"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#F06A28] hover:text-[#D9581A] transition-colors"
        >
          {language === 'ur' ? 'تمام فیبرکس دیکھیں' : 'Explore All Fabrics'}
          <ArrowIcon className="w-4 h-4" />
        </Link>
      </section>

      {/* 3. Featured Picks Promotional Showcase */}
      <FeaturedPicks />

      {/* 4. Real Published Products Grid (Live Firestore Catalog, published == true) */}
      <section
        aria-labelledby="home-live-products-heading"
        className="max-w-7xl mx-auto px-4 sm:px-6 pb-16 space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-[#E5E7EB] dark:border-[#26313E] pb-4">
          <div>
            <p className="text-[11px] uppercase tracking-[0.2em] font-semibold text-[#F06A28]">
              {language === 'ur' ? 'نک زورا کلیکشن' : 'NikZorah Catalog'}
            </p>
            <h2
              id="home-live-products-heading"
              className="font-display text-2xl sm:text-3xl font-semibold text-[#1E242B] dark:text-white mt-0.5"
            >
              {language === 'ur' ? 'تازہ ترین مصنوعات' : 'Latest Products'}
            </h2>
          </div>
          <Link
            to="/shop"
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#1E242B] dark:text-white hover:text-[#F06A28] transition-colors whitespace-nowrap shrink-0"
          >
            <span>{language === 'ur' ? 'مکمل شاپ دیکھیں' : 'View All Products'}</span>
            <ArrowIcon className="w-4 h-4" />
          </Link>
        </div>

        {catalogLoading && publishedProducts.length === 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <ProductCardSkeleton key={i} />
            ))}
          </div>
        ) : publishedProducts.length === 0 ? (
          <div className="rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-[#F8F9FB] dark:bg-[#161D24] p-10 text-center space-y-3">
            <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">
              {language === 'ur'
                ? 'ابھی کوئی شائع شدہ پروڈکٹ دستیاب نہیں ہے۔'
                : 'No published products available right now.'}
            </p>
            <Link
              to="/shop"
              className="inline-flex items-center justify-center px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] transition-colors"
            >
              {t('shopNow')}
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
            {publishedProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                onQuickView={setQuickViewProduct}
              />
            ))}
          </div>
        )}
      </section>

      {/* 5. Verified Reviews (only rendered if real approved Firestore reviews exist) */}
      {reviews.length > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 py-14 space-y-6">
          <h2 className="font-display text-2xl sm:text-3xl font-semibold text-center">
            {t('customerReviews')}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {reviews.slice(0, 3).map((r) => (
              <div
                key={r.id}
                className="p-5 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-2.5"
              >
                <div className="flex items-center gap-1 text-amber-500">
                  {Array.from({ length: Math.min(5, Math.max(1, r.rating || 5)) }).map((_, i) => (
                    <Star key={i} className="w-3.5 h-3.5 fill-current" />
                  ))}
                </div>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                  &ldquo;{r.comment}&rdquo;
                </p>
                <p className="text-xs font-semibold text-[#1E242B] dark:text-white">{r.authorName}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {quickViewProduct && (
        <Suspense fallback={null}>
          <QuickViewModal product={quickViewProduct} onClose={() => setQuickViewProduct(null)} />
        </Suspense>
      )}
    </div>
  );
};
