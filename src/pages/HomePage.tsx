import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import { Truck, Gift, ShieldCheck, Star, ArrowRight } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { ProductCard } from '../components/ProductCard';
import { QuickViewModal } from '../components/QuickViewModal';
import type { ProductDoc } from '../types/nikzorah';

export const HomePage: React.FC = () => {
  const {
    language,
    publicSettings,
    activeCategories,
    products,
    catalogLoading,
    reviews,
    isAnyStaff,
    showToast,
    t,
  } = useApp();

  const [quickViewProduct, setQuickViewProduct] = useState<ProductDoc | null>(null);
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterConsent, setNewsletterConsent] = useState(false);

  const newArrivals = useMemo(
    () => products.filter((p) => p.isNewArrival || p.featured).slice(0, 4),
    [products]
  );

  const bestSellers = useMemo(
    () =>
      [...products]
        .filter((p) => (p.salesCount || 0) > 0)
        .sort((a, b) => (b.salesCount || 0) - (a.salesCount || 0))
        .slice(0, 4),
    [products]
  );

  const displayProducts = newArrivals.length > 0 ? newArrivals : products.slice(0, 4);

  const featuredCollections = useMemo(() => {
    const cards: Array<{ title: string; image: string; to: string }> = [
      {
        title: language === 'ur' ? 'نئی آمد' : 'New Arrivals',
        image: '/src/assets/images/nikzorah_studio_fabrics_1795620182206.jpg',
        to: '/new-arrivals',
      },
      {
        title: language === 'ur' ? 'سب سے زیادہ مقبول' : 'Best Sellers',
        image: '/src/assets/images/nikzorah_studio_watch_1795620199192.jpg',
        to: '/best-sellers',
      },
    ];

    for (const cat of activeCategories.slice(0, 2)) {
      cards.push({
        title: language === 'ur' && cat.nameUr ? cat.nameUr : cat.nameEn,
        image:
          cat.imageUrl ||
          (cat.slug === 'watches'
            ? '/src/assets/images/nikzorah_studio_watch_1795620199192.jpg'
            : '/src/assets/images/nikzorah_studio_fabrics_1795620182206.jpg'),
        to: cat.slug === 'fabrics' || cat.slug === 'watches' ? `/${cat.slug}` : `/categories/${cat.slug}`,
      });
    }

    return cards.slice(0, 3);
  }, [activeCategories, language]);

  const handleNewsletter = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newsletterConsent) {
      showToast('Please confirm consent before subscribing.', 'error');
      return;
    }
    showToast('Thank you for subscribing to NikZorah updates.', 'success');
    setNewsletterEmail('');
    setNewsletterConsent(false);
  };

  return (
    <div className="bg-white dark:bg-[#0F1419]">
      {/* 1. Minimal Studio Hero Banner (Screenshot 1) */}
      <section className="relative bg-[#F4F2EE] dark:bg-[#161D24] overflow-hidden border-b border-[#E5E7EB] dark:border-[#26313E]">
        <div className="max-w-7xl mx-auto relative min-h-[380px] sm:min-h-[440px] lg:min-h-[490px] flex items-center justify-center px-4 sm:px-6 py-16">
          <img
            src="/src/assets/images/nikzorah_studio_hero_1795620182263.jpg"
            alt="NikZorah Pakistani Fabrics & Watches"
            className="absolute inset-0 w-full h-full object-cover object-center opacity-95 dark:opacity-35 pointer-events-none select-none"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#F4F2EE]/25 via-[#F4F2EE]/75 to-[#F4F2EE]/25 dark:from-[#0F1419]/60 dark:via-[#0F1419]/80 dark:to-[#0F1419]/60 pointer-events-none" />

          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="relative z-10 max-w-xl mx-auto text-center space-y-4"
          >
            <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-tight text-[#1E242B] dark:text-white">
              {language === 'ur' ? publicSettings.heroHeadlineUr : publicSettings.heroHeadlineEn}
            </h1>
            <p className="text-sm sm:text-base text-[#475569] dark:text-slate-300 leading-relaxed max-w-md mx-auto">
              {language === 'ur' ? publicSettings.heroDescriptionUr : publicSettings.heroDescriptionEn}
            </p>
            <div className="pt-2">
              <Link
                to="/shop"
                className="inline-flex items-center justify-center px-8 py-3 text-sm font-semibold rounded-md bg-[#F06A28] text-white hover:bg-[#D9581A] shadow-sm transition-all duration-200 hover:-translate-y-0.5"
              >
                {t('shopNow')}
              </Link>
            </div>
          </motion.div>
        </div>
      </section>

      {/* 2. 3-Column Trust Strip (Screenshot 1) */}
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

      {/* 3. Featured Collections Row (Screenshot 1) */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-14 space-y-8">
        <h2 className="text-2xl sm:text-3xl font-semibold text-center text-[#1E242B] dark:text-white tracking-tight">
          {t('featuredCategories')}
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
          {featuredCollections.map((item) => (
            <Link
              key={item.title}
              to={item.to}
              className="group rounded-lg overflow-hidden border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24] shadow-xs hover:shadow-md transition-all duration-200 hover:-translate-y-0.5"
            >
              <div className="aspect-[16/10] bg-[#F4F2EE] dark:bg-[#1A222B] overflow-hidden">
                <img
                  src={item.image}
                  alt={item.title}
                  className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
              </div>
              <div className="py-4 px-4 text-center bg-white dark:bg-[#161D24]">
                <h3 className="text-base font-medium text-[#1E242B] dark:text-white group-hover:text-[#F06A28] transition-colors">
                  {item.title}
                </h3>
              </div>
            </Link>
          ))}
        </div>

        {/* Active Categories Bar if more than 1 category */}
        {activeCategories.length > 0 && (
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            {activeCategories.map((cat) => (
              <Link
                key={cat.slug}
                to={cat.slug === 'fabrics' || cat.slug === 'watches' ? `/${cat.slug}` : `/categories/${cat.slug}`}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold rounded-full border border-[#E5E7EB] dark:border-[#26313E] text-[#1E242B] dark:text-slate-200 hover:border-[#F06A28] hover:text-[#F06A28] transition-colors"
              >
                <span>{language === 'ur' && cat.nameUr ? cat.nameUr : cat.nameEn}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* 4. Curated Catalog Showcase (Real Firestore Products Only) */}
      <section className="bg-[#F8F9FB] dark:bg-[#131920] border-y border-[#E5E7EB] dark:border-[#26313E] py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#1E242B] dark:text-white">
                {bestSellers.length > 0 ? t('bestSellers') : t('newArrivals')}
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B] dark:text-[#94A3B8] mt-1">
                Authentic NikZorah fabrics and watches ready for nationwide delivery.
              </p>
            </div>
            <Link
              to="/shop"
              className="text-xs font-semibold text-[#F06A28] hover:underline inline-flex items-center gap-1"
            >
              <span>View All Products</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {catalogLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-80 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] animate-pulse" />
              ))}
            </div>
          ) : displayProducts.length === 0 ? (
            <div className="p-10 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-center space-y-3">
              <h3 className="font-display text-xl font-semibold">{t('emptyCatalogTitle')}</h3>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8] max-w-md mx-auto">
                {t('emptyCatalogDesc')}
              </p>
              <div className="pt-2 flex flex-wrap justify-center gap-3">
                {isAnyStaff && (
                  <Link
                    to="/admin"
                    className="px-5 py-2 text-xs font-semibold rounded-lg bg-[#1E242B] text-white"
                  >
                    {t('openAdminCatalog')}
                  </Link>
                )}
                <a
                  href="https://wa.me/923065257564"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-5 py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E] hover:border-[#F06A28]"
                >
                  {t('whatsappSupport')}
                </a>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {displayProducts.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  onQuickView={(p) => setQuickViewProduct(p)}
                />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 5. Verified Reviews (only if real approved reviews exist) & Clean Newsletter */}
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

      <section className="max-w-4xl mx-auto px-4 sm:px-6 py-14">
        <div className="p-8 rounded-2xl bg-[#F4F2EE] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-center space-y-4">
          <h2 className="font-display text-2xl font-semibold">{t('newsletterTitle')}</h2>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] max-w-md mx-auto">
            {t('newsletterSubtitle')}
          </p>
          <form onSubmit={handleNewsletter} className="max-w-md mx-auto space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="email"
                required
                value={newsletterEmail}
                onChange={(e) => setNewsletterEmail(e.target.value)}
                placeholder={t('newsletterPlaceholder')}
                className="flex-1 px-4 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419]"
              />
              <button
                type="submit"
                className="px-6 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] transition-colors whitespace-nowrap"
              >
                {t('subscribe')}
              </button>
            </div>
            <label className="inline-flex items-center gap-2 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              <input
                type="checkbox"
                checked={newsletterConsent}
                onChange={(e) => setNewsletterConsent(e.target.checked)}
              />
              <span>{t('newsletterConsent')}</span>
            </label>
          </form>
        </div>
      </section>

      <QuickViewModal product={quickViewProduct} onClose={() => setQuickViewProduct(null)} />
    </div>
  );
};
