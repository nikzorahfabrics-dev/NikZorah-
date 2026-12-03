import React, { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react';
import { ArrowLeft, ArrowRight, Truck, Gift, ShieldCheck, Star } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { FeaturedPicks } from '../components/FeaturedPicks';
import { ProductCard, ProductCardSkeleton } from '../components/ProductCard';
import { QuickViewModal } from '../components/QuickViewModal';
import type { ProductDoc } from '../types/nikzorah';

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
              alt={language === 'ur' ? 'نک زورا پاکستانی فیبرکس اور گھڑیاں' : 'NikZorah Pakistani Fabrics & Watches'}
              loading="eager"
              decoding="async"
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
                {language === 'ur' ? 'نک زورا · آفیشل اسٹور' : 'NikZorah · Official Store'}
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

      <QuickViewModal product={quickViewProduct} onClose={() => setQuickViewProduct(null)} />
    </div>
  );
};
