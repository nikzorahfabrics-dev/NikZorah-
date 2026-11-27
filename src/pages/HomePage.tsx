import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react';
import { Truck, Gift, ShieldCheck, Star, ArrowRight, MessageCircle, ExternalLink, RefreshCw } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { ProductCard } from '../components/ProductCard';
import { SafeImage } from '../components/SafeImage';
import { QuickViewModal } from '../components/QuickViewModal';
import { NewsletterSignup } from '../components/NewsletterSignup';
import { buildWhatsAppUrl } from '../components/WhatsAppButton';
import {
  buildWhatsAppCollectionLink,
  fetchLatestWhatsappCollectionUpdates,
  WHATSAPP_BUSINESS_COLLECTION_NUMBER,
  type WhatsappCollectionFeed,
} from '../lib/whatsapp';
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
    t,
  } = useApp();

  const [quickViewProduct, setQuickViewProduct] = useState<ProductDoc | null>(null);
  const collectionNumber =
    publicSettings.collectionWhatsappNumber || WHATSAPP_BUSINESS_COLLECTION_NUMBER;
  const [waFeed, setWaFeed] = useState<WhatsappCollectionFeed>({
    sourceNumber: collectionNumber,
    whatsappUrl: buildWhatsAppCollectionLink(undefined, collectionNumber),
    apiConfigured: false,
    updates: [],
  });
  const [waFeedLoading, setWaFeedLoading] = useState(true);

  const loadWhatsappUpdates = async () => {
    setWaFeedLoading(true);
    try {
      const feed = await fetchLatestWhatsappCollectionUpdates({
        sourceNumber: collectionNumber,
        limitCount: 4,
      });
      setWaFeed(feed);
    } finally {
      setWaFeedLoading(false);
    }
  };

  useEffect(() => {
    void loadWhatsappUpdates();
  }, [collectionNumber, products.length]);

  // Luxury Framer Motion 3D Hero Stage + Subtle Parallax
  const heroSectionRef = useRef<HTMLElement | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);
  const smoothX = useSpring(mouseX, { stiffness: 120, damping: 20 });
  const smoothY = useSpring(mouseY, { stiffness: 120, damping: 20 });
  const tiltRotateY = useTransform(smoothX, [-0.5, 0.5], [-4, 4]);
  const tiltRotateX = useTransform(smoothY, [-0.5, 0.5], [3.5, -3.5]);

  const { scrollYProgress } = useScroll({
    target: heroSectionRef,
    offset: ['start start', 'end start'],
  });
  const bgParallaxY = useTransform(scrollYProgress, [0, 1], ['0%', '14%']);
  const bgParallaxScale = useTransform(scrollYProgress, [0, 1], [1.02, 1.1]);
  const contentParallaxY = useTransform(scrollYProgress, [0, 1], [0, -24]);

  const handleHeroPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (shouldReduceMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    mouseX.set((e.clientX - rect.left) / rect.width - 0.5);
    mouseY.set((e.clientY - rect.top) / rect.height - 0.5);
  };

  const handleHeroPointerLeave = () => {
    mouseX.set(0);
    mouseY.set(0);
  };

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
    return activeCategories.slice(0, 3).map((cat) => ({
      title: language === 'ur' && cat.nameUr ? cat.nameUr : cat.nameEn,
      image:
        cat.imageUrl ||
        (cat.slug === 'watches'
          ? '/src/assets/images/nikzorah_studio_watch_1795620199192.jpg'
          : '/src/assets/images/nikzorah_studio_fabrics_1795620182206.jpg'),
      to: cat.slug === 'fabrics' || cat.slug === 'watches' ? `/${cat.slug}` : `/categories/${cat.slug}`,
    }));
  }, [activeCategories, language]);

  const waHref = buildWhatsAppUrl(publicSettings.whatsappNumber);

  return (
    <div className="bg-white dark:bg-[#0F1419]">
      {/* 1. Luxury 3D Framer Motion Entrance & Parallax Hero Section */}
      <section
        ref={heroSectionRef}
        onPointerMove={handleHeroPointerMove}
        onPointerLeave={handleHeroPointerLeave}
        style={{ perspective: 1400 }}
        className="relative bg-[#F4F2EE] dark:bg-[#161D24] overflow-hidden border-b border-[#E5E7EB] dark:border-[#26313E]"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
          <motion.div
            initial={
              shouldReduceMotion
                ? { opacity: 0 }
                : { opacity: 0, rotateX: 11, rotateY: -6, y: 28, scale: 0.96 }
            }
            animate={{ opacity: 1, rotateX: 0, rotateY: 0, y: 0, scale: 1 }}
            transition={{ duration: 0.95, ease: [0.22, 1, 0.36, 1] }}
            style={
              shouldReduceMotion
                ? undefined
                : {
                    rotateX: tiltRotateX,
                    rotateY: tiltRotateY,
                    transformStyle: 'preserve-3d',
                  }
            }
            className="relative min-h-[380px] sm:min-h-[450px] rounded-2xl overflow-hidden border border-[#E5E7EB] dark:border-[#26313E] shadow-[0_24px_60px_-24px_rgba(30,36,43,0.18)] flex items-center justify-center px-5 sm:px-10 py-14 bg-[#F4F2EE] dark:bg-[#11171E]"
          >
            {/* Parallax Depth Background Layer */}
            <motion.img
              src="/src/assets/images/nikzorah_studio_hero_1795620182263.jpg"
              alt="NikZorah Pakistani Fabrics & Watches"
              initial={shouldReduceMotion ? { opacity: 0.95 } : { scale: 1.08, opacity: 0 }}
              animate={{ scale: 1.02, opacity: 0.95 }}
              transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
              style={
                shouldReduceMotion
                  ? undefined
                  : { y: bgParallaxY, scale: bgParallaxScale }
              }
              className="absolute inset-0 w-full h-full object-cover object-center dark:opacity-35 pointer-events-none select-none will-change-transform"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#F4F2EE]/35 via-[#F4F2EE]/80 to-[#F4F2EE]/35 dark:from-[#0F1419]/65 dark:via-[#0F1419]/85 dark:to-[#0F1419]/65 pointer-events-none" />

            {/* Elevated 3D Parallax Foreground Content */}
            <motion.div
              style={
                shouldReduceMotion
                  ? undefined
                  : { y: contentParallaxY, transform: 'translateZ(42px)' }
              }
              className="relative z-10 max-w-xl mx-auto text-center space-y-4"
            >
              <motion.p
                initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 14, rotateX: 25 }}
                animate={{ opacity: 1, y: 0, rotateX: 0 }}
                transition={{ duration: 0.6, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
                className="text-[11px] uppercase tracking-[0.26em] font-semibold text-[#F06A28]"
              >
                NikZorah · Official Store
              </motion.p>

              <motion.h1
                initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 20, rotateX: 16 }}
                animate={{ opacity: 1, y: 0, rotateX: 0 }}
                transition={{ duration: 0.75, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}
                className="font-display text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight text-[#1E242B] dark:text-white"
              >
                {language === 'ur' ? publicSettings.heroHeadlineUr : publicSettings.heroHeadlineEn}
              </motion.h1>

              <motion.p
                initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.7, delay: 0.36, ease: [0.22, 1, 0.36, 1] }}
                className="text-sm sm:text-base text-[#475569] dark:text-slate-300 leading-relaxed max-w-md mx-auto"
              >
                {language === 'ur' ? publicSettings.heroDescriptionUr : publicSettings.heroDescriptionEn}
              </motion.p>

              <motion.div
                initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.65, delay: 0.48, ease: [0.22, 1, 0.36, 1] }}
                className="pt-3 flex flex-wrap items-center justify-center gap-3"
              >
                <Link
                  to="/shop"
                  className="inline-flex items-center justify-center px-8 py-3 text-sm font-semibold rounded-md bg-[#F06A28] text-white hover:bg-[#D9581A] shadow-sm transition-all duration-200 hover:-translate-y-0.5"
                >
                  {t('shopNow')}
                </Link>
              </motion.div>
            </motion.div>
          </motion.div>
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

      {/* 3. Active Categories Showcase */}
      {featuredCollections.length > 0 && (
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-14 space-y-8">
          <h2 className="text-2xl sm:text-3xl font-semibold text-center text-[#1E242B] dark:text-white tracking-tight">
            {t('navCategories')}
          </h2>

          <div
            className={`grid grid-cols-1 ${
              featuredCollections.length === 2 ? 'sm:grid-cols-2 max-w-4xl mx-auto' : 'sm:grid-cols-3'
            } gap-6`}
          >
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
        </section>
      )}

      {/* 4. Live Firestore Catalog Showcase (Zero Fake Data) */}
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
              <span>{t('navShop')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {catalogLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="h-80 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] animate-pulse"
                />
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
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold rounded-lg bg-[#25D366] text-white hover:bg-[#1EBE5D]"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>{t('whatsappSupport')}</span>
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

      {/* 5. Latest Updates from WhatsApp Business Collection (03427111718) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 py-14 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.2em] font-semibold text-[#F06A28]">
              <MessageCircle className="w-3.5 h-3.5" />
              WhatsApp Collection · {waFeed.sourceNumber}
            </span>
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#1E242B] dark:text-white">
              {language === 'ur' ? 'تازہ ترین کلیکشن اپڈیٹس' : 'Latest Updates'}
            </h2>
            <p className="text-xs sm:text-sm text-[#64748B] dark:text-[#94A3B8]">
              Curated collection updates added manually by the NikZorah owner ({waFeed.sourceNumber}).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadWhatsappUpdates()}
              disabled={waFeedLoading}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E] text-[#475569] dark:text-[#94A3B8] hover:border-[#F06A28] hover:text-[#F06A28] transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${waFeedLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <a
              href={waFeed.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#25D366] text-white hover:bg-[#1EBE5D] transition-colors"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>WhatsApp {waFeed.sourceNumber}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        {waFeedLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-56 rounded-xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] animate-pulse"
              />
            ))}
          </div>
        ) : waFeed.updates.length === 0 ? (
          <div className="p-8 rounded-2xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="space-y-1.5 text-center md:text-start max-w-xl">
              <h3 className="font-display text-xl font-semibold text-[#1E242B] dark:text-white">
                {language === 'ur'
                  ? `واٹس ایپ کلیکشن (${waFeed.sourceNumber}) منسلک ہے`
                  : `NikZorah Collection Desk (${waFeed.sourceNumber})`}
              </h3>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
                Only products explicitly added by the store owner appear here. Message {waFeed.sourceNumber} directly on WhatsApp for inquiries.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              {isAnyStaff && (
                <Link
                  to="/admin"
                  className="px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#1E242B] text-white hover:bg-[#F06A28] transition-colors"
                >
                  Import from {waFeed.sourceNumber}
                </Link>
              )}
              <a
                href={waFeed.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Request Today&apos;s Collection</span>
              </a>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {waFeed.updates.map((item) => {
              const cardBody = (
                <article className="h-full rounded-xl overflow-hidden bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] hover:border-[#F06A28]/60 hover:shadow-md transition-all flex flex-col">
                  {item.imageUrl && (
                    <div className="relative aspect-[16/10] bg-[#F4F2EE] dark:bg-[#1A222B] overflow-hidden">
                      <SafeImage
                        src={item.imageUrl}
                        alt={item.title}
                        showSkeleton
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-[#F06A28]">
                        <span>
                          {item.source === 'whatsapp_api'
                            ? 'WhatsApp Broadcast'
                            : item.source === 'collection_banner'
                            ? 'Collection Alert'
                            : 'New Drop'}
                        </span>
                        {item.timestampLabel && (
                          <span className="font-mono-tabular text-[#64748B] dark:text-[#94A3B8]">
                            {item.timestampLabel}
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white line-clamp-2">
                        {item.title}
                      </h3>
                      <p className="text-xs text-[#64748B] dark:text-[#94A3B8] line-clamp-2 leading-relaxed">
                        {item.summary}
                      </p>
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-[#E5E7EB] dark:border-[#26313E] text-xs">
                      {item.pricePkr ? (
                        <span className="font-mono-tabular font-bold text-[#1E242B] dark:text-white">
                          PKR {item.pricePkr.toLocaleString()}
                        </span>
                      ) : (
                        <span className="text-[#64748B] dark:text-[#94A3B8] font-mono-tabular">
                          {item.code || waFeed.sourceNumber}
                        </span>
                      )}
                      <span className="text-[#F06A28] font-semibold inline-flex items-center gap-1">
                        <span>{item.productId ? 'View' : 'Chat'}</span>
                        <ArrowRight className="w-3 h-3" />
                      </span>
                    </div>
                  </div>
                </article>
              );

              return item.productId ? (
                <Link key={item.id} to={`/product/${item.productId}`} className="block h-full">
                  {cardBody}
                </Link>
              ) : (
                <a
                  key={item.id}
                  href={buildWhatsAppCollectionLink(
                    `Assalam o Alaikum, sharing details about "${item.title}" from NikZorah Latest Updates.`,
                    waFeed.sourceNumber
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block h-full"
                >
                  {cardBody}
                </a>
              );
            })}
          </div>
        )}
      </section>

      {/* 6. Verified Reviews (only rendered if real approved Firestore reviews exist) */}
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

      {/* 6. Clean Newsletter */}
      <section className="max-w-4xl mx-auto px-4 sm:px-6 py-14">
        <div className="p-8 rounded-2xl bg-[#F4F2EE] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-center space-y-4">
          <h2 className="font-display text-2xl font-semibold">{t('newsletterTitle')}</h2>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] max-w-md mx-auto">
            {t('newsletterSubtitle')}
          </p>
          <NewsletterSignup variant="card" />
        </div>
      </section>

      <QuickViewModal product={quickViewProduct} onClose={() => setQuickViewProduct(null)} />
    </div>
  );
};
