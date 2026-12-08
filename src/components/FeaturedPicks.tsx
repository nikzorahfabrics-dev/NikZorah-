import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Layers, Pin } from 'lucide-react';
import { productMatchesCategory, useApp } from '../contexts/AppContext';
import { getAvailableFabricCollections } from '../../shared/fabricsSeo';
import { getLocalizedProductTitle, getProductVariantUrl } from '../lib/i18nHelpers';
import type { CategoryDoc, ProductDoc } from '../types/nikzorah';

export function cleanStaticAssetUrl(url?: string): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('/public/assets/')) {
    return trimmed.replace('/public/assets/', '/assets/');
  }
  if (trimmed.startsWith('public/assets/')) {
    return '/' + trimmed.replace('public/assets/', 'assets/');
  }
  if (trimmed.startsWith('/src/assets/')) {
    return trimmed.replace('/src/assets/', '/assets/');
  }
  if (trimmed.startsWith('src/assets/')) {
    return '/' + trimmed.replace('src/assets/', 'assets/');
  }
  return trimmed;
}

const LEGACY_STUDIO_IMAGES = new Set([
  '/src/assets/images/nikzorah_studio_fabrics_1795620182206.jpg',
  '/src/assets/images/nikzorah_studio_watch_1795620199192.jpg',
  '/src/assets/images/nikzorah_studio_hero_1795620182263.jpg',
  '/assets/images/nikzorah_studio_fabrics_1795620182206.jpg',
  '/assets/images/nikzorah_studio_watch_1795620199192.jpg',
  '/assets/images/nikzorah_studio_hero_1795620182263.jpg',
  '/src/assets/images/ladies_unstitched_hero_1795880622769.jpg',
  '/assets/images/ladies_unstitched_hero_1795880622769.jpg',
  '/src/assets/images/arabic_aura_hero_1795880624512.jpg',
  '/assets/images/arabic_aura_hero_1795880624512.jpg',
]);

interface MediaSource {
  webp?: string;
  webpSrcSet?: string;
  sizes?: string;
  src: string;
}

interface GalleryHighlight {
  key: string;
  labelEn: string;
  labelUr: string;
  to: string;
  media: MediaSource;
}

interface SubLinkItem {
  labelEn: string;
  labelUr: string;
  to: string;
}

const FABRICS_MEDIA: Record<string, MediaSource> = {
  hero: {
    webpSrcSet: '/assets/aistudio/1_8ba5acf1-600.webp 600w, /assets/aistudio/1_8ba5acf1-1000.webp 1000w',
    sizes: '(max-width: 1024px) 92vw, 560px',
    src: '/assets/aistudio/1_8ba5acf1.png',
  },
  velvetKhaddar: {
    webp: '/assets/aistudio/01_2dfc95ec-400.webp',
    src: '/assets/aistudio/01_2dfc95ec.jpeg',
  },
  lawnPrinted: {
    webp: '/assets/aistudio/02_1d7a7c1d-400.webp',
    src: '/assets/aistudio/02_1d7a7c1d.jpeg',
  },
};

const WATCHES_MEDIA: Record<string, MediaSource> = {
  hero: {
    webpSrcSet:
      '/assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4-400.webp 400w, /assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4-600.webp 600w, /assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4-1000.webp 1000w',
    sizes: '(max-width: 1024px) 92vw, 560px',
    src: '/assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4.png',
  },
  goldBlack: {
    webpSrcSet:
      '/assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4-400.webp 400w, /assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4-600.webp 600w',
    sizes: '(max-width: 640px) 30vw, 180px',
    src: '/assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4.png',
  },
  silverPair: {
    webpSrcSet:
      '/assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4-400.webp 400w, /assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4-600.webp 600w',
    sizes: '(max-width: 640px) 30vw, 180px',
    src: '/assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4.png',
  },
};

const FABRICS_GALLERY: GalleryHighlight[] = [
  {
    key: 'embroidered',
    labelEn: '3 Piece & Embroidered',
    labelUr: 'تھری پیس و کڑھائی',
    to: '/fabrics/embroidered-suits',
    media: {
      webp: '/assets/aistudio/01_2dfc95ec-400.webp',
      src: '/assets/aistudio/01_2dfc95ec.jpeg',
    },
  },
  {
    key: 'velvet-khaddar',
    labelEn: 'Velvet & Khaddar',
    labelUr: 'ویلوٹ و کھدر',
    to: '/fabrics/velvet',
    media: {
      webp: '/assets/aistudio/03_877d4597-400.webp',
      src: '/assets/aistudio/03_877d4597.jpeg',
    },
  },
  {
    key: 'khaddar-printed',
    labelEn: 'Khaddar & Prints',
    labelUr: 'کھدر اور پرنٹڈ',
    to: '/fabrics/khaddar',
    media: {
      webp: '/assets/aistudio/04_ddd9125e-400.webp',
      src: '/assets/aistudio/04_ddd9125e.jpeg',
    },
  },
];

const WATCHES_GALLERY: GalleryHighlight[] = [
  {
    key: 'arabic-aura',
    labelEn: 'Arabic Numeral Dials',
    labelUr: 'عربک ہندسوں والے ڈائل',
    to: '/watches',
    media: {
      webpSrcSet:
        '/assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4-400.webp 400w, /assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4-600.webp 600w',
      sizes: '(max-width: 640px) 30vw, 180px',
      src: '/assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4.png',
    },
  },
  {
    key: 'gold-black',
    labelEn: 'Gold & Black Dial',
    labelUr: 'گولڈ و بلیک ڈائل',
    to: '/watches?sub=luxury-watches',
    media: {
      webpSrcSet:
        '/assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4-400.webp 400w, /assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4-600.webp 600w',
      sizes: '(max-width: 640px) 30vw, 180px',
      src: '/assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4.png',
    },
  },
  {
    key: 'silver-pair',
    labelEn: "Men's & Women's Steel",
    labelUr: 'مردانہ و خواتین اسٹیل',
    to: '/watches?sub=mens-watches',
    media: {
      webpSrcSet:
        '/assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4-400.webp 400w, /assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4-600.webp 600w',
      sizes: '(max-width: 640px) 30vw, 180px',
      src: '/assets/aistudio/Black_Yin-Yang_Dial_Watch_Collage_282f2ae4.png',
    },
  },
];

const FABRICS_COLLECTIONS: SubLinkItem[] = [
  { labelEn: '3 Piece Unstitched Suits', labelUr: '3 پیس ان سٹچڈ سوٹس', to: '/fabrics/3-piece-suits' },
  { labelEn: 'Luxury Embroidered Suits', labelUr: 'لگژری ایمبرائیڈڈ سوٹس', to: '/fabrics/embroidered-suits' },
  { labelEn: 'Velvet Collections', labelUr: 'ویلوٹ کلیکشنز', to: '/fabrics/velvet' },
  { labelEn: 'Khaddar Winter Suits', labelUr: 'کھدر ونٹر سوٹس', to: '/fabrics/khaddar' },
  { labelEn: 'Dhank Suits', labelUr: 'دھنک سوٹس', to: '/fabrics/dhank' },
  { labelEn: 'Premium Printed Fabrics', labelUr: 'پریمیم پرنٹڈ فیبرکس', to: '/fabrics/digital-printed-suits' },
];

const WATCHES_COLLECTIONS: SubLinkItem[] = [
  { labelEn: 'Arabic Numeral Watches', labelUr: 'عربک ہندسوں والی گھڑیاں', to: '/watches' },
  { labelEn: 'Luxury Gold Watches', labelUr: 'لگژری گولڈ گھڑیاں', to: '/watches?sub=luxury-watches' },
  { labelEn: 'Silver Watches', labelUr: 'سلور گھڑیاں', to: '/watches?sub=metal-strap-watches' },
  { labelEn: 'Black Dial Watches', labelUr: 'بلیک ڈائل گھڑیاں', to: '/watches?sub=analog-watches' },
  { labelEn: "Men's Watches", labelUr: 'مردانہ گھڑیاں', to: '/watches?sub=mens-watches' },
  { labelEn: "Women's Watches", labelUr: 'خواتین کی گھڑیاں', to: '/watches?sub=womens-watches' },
];

function resolveCategoryPath(slug: string): string {
  if (slug === 'fabrics' || slug === 'watches') return `/${slug}`;
  return `/categories/${slug}`;
}

function resolveMediaSource(cat: CategoryDoc): MediaSource {
  const customImg = cleanStaticAssetUrl(cat.imageUrl?.trim());
  const isCustomNonLegacy = Boolean(
    customImg &&
    !LEGACY_STUDIO_IMAGES.has(customImg) &&
    !customImg.includes('nikzorah_studio_') &&
    !customImg.includes('ladies_unstitched_hero_') &&
    !customImg.includes('arabic_aura_hero_')
  );

  if (cat.slug === 'fabrics' || cat.filterProfile === 'fabrics') {
    if (isCustomNonLegacy && customImg) {
      return { src: customImg };
    }
    return FABRICS_MEDIA.hero;
  }

  if (cat.slug === 'watches' || cat.filterProfile === 'watches') {
    if (isCustomNonLegacy && customImg) {
      return { src: customImg };
    }
    return WATCHES_MEDIA.hero;
  }

  if (customImg) return { src: customImg };
  if (cat.bannerUrl?.trim()) return { src: cleanStaticAssetUrl(cat.bannerUrl.trim()) };
  return {
    webp: '/assets/images/nikzorah_heritage_loom_1795614458485-800.webp',
    src: '/assets/images/nikzorah_heritage_loom_1795614458485.jpg',
  };
}

const LazyPromoPicture: React.FC<{
  media: MediaSource;
  alt: string;
  fallbackTitle: string;
  aspectClass?: string;
  imgClassName?: string;
  eager?: boolean;
}> = ({
  media,
  alt,
  fallbackTitle,
  aspectClass = 'aspect-[4/5]',
  imgClassName = 'w-full h-full object-contain bg-[#FAF9F7] dark:bg-[#11171E] transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-105 will-change-transform',
  eager = false,
}) => {
  const [failed, setFailed] = useState(false);
  const src = cleanStaticAssetUrl(media.src);
  const webp = media.webp ? cleanStaticAssetUrl(media.webp) : undefined;
  const webpSourceSet = media.webpSrcSet || webp;

  return (
    <div className={`${aspectClass} bg-[#FAF9F7] dark:bg-[#11171E] overflow-hidden relative`}>
      {!failed && src ? (
        <picture className="block w-full h-full">
          {webpSourceSet && (
            <source
              srcSet={webpSourceSet}
              sizes={media.webpSrcSet ? media.sizes : undefined}
              type="image/webp"
            />
          )}
          <img
            src={src}
            alt={alt}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className={imgClassName}
          />
        </picture>
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center p-5 text-center bg-gradient-to-br from-[#F4F2EE] via-[#EDE9E1] to-[#E5DFD5] dark:from-[#161D24] dark:via-[#1A222B] dark:to-[#11171E]">
          <Layers className="w-6 h-6 text-[#64748B] dark:text-[#94A3B8] mb-2" />
          <span className="font-display text-base font-semibold text-[#1E242B] dark:text-white">
            {fallbackTitle}
          </span>
        </div>
      )}
    </div>
  );
};

interface PromotionalCardModel {
  category: CategoryDoc;
  isFlagshipFabrics: boolean;
  isFlagshipWatches: boolean;
  title: string;
  subtitle: string;
  ctaLabel: string;
  primaryMedia: MediaSource;
  gallery: GalleryHighlight[];
  highlights: SubLinkItem[];
  liveProducts: ProductDoc[];
  productCount: number;
  to: string;
}

export const FeaturedPicks: React.FC = () => {
  const {
    featuredCategories,
    products,
    publicSettings,
    language,
    isAnyStaff,
    getEffectivePrice,
    t,
  } = useApp();

  const models = useMemo<PromotionalCardModel[]>(() => {
    return featuredCategories.map((cat) => {
      const isFlagshipFabrics = cat.slug === 'fabrics' || cat.filterProfile === 'fabrics';
      const isFlagshipWatches = cat.slug === 'watches' || cat.filterProfile === 'watches';
      const matchingProducts = products.filter((p) => productMatchesCategory(p, cat.slug));
      const liveWithImages = matchingProducts.filter((p) => Array.isArray(p.images) && p.images[0]).slice(0, 3);

      if (isFlagshipFabrics) {
        const availableCollections = getAvailableFabricCollections(matchingProducts);
        const dynamicHighlights: SubLinkItem[] =
          availableCollections.length > 0
            ? availableCollections.slice(0, 6).map(({ meta }) => ({
                labelEn: meta.nameEn,
                labelUr: meta.nameUr,
                to: `/fabrics/${meta.slug}`,
              }))
            : FABRICS_COLLECTIONS;

        return {
          category: cat,
          isFlagshipFabrics: true,
          isFlagshipWatches: false,
          title: t('ladiesUnstitchedTitle'),
          subtitle: t('ladiesUnstitchedSubtitle'),
          ctaLabel: t('exploreFabrics'),
          primaryMedia: resolveMediaSource(cat),
          gallery: FABRICS_GALLERY,
          highlights: dynamicHighlights,
          liveProducts: liveWithImages,
          productCount: matchingProducts.length,
          to: resolveCategoryPath(cat.slug),
        };
      }

      if (isFlagshipWatches) {
        return {
          category: cat,
          isFlagshipFabrics: false,
          isFlagshipWatches: true,
          title: t('arabicAuraTitle'),
          subtitle: t('arabicAuraSubtitle'),
          ctaLabel: t('exploreWatches'),
          primaryMedia: resolveMediaSource(cat),
          gallery: WATCHES_GALLERY,
          highlights: WATCHES_COLLECTIONS,
          liveProducts: liveWithImages,
          productCount: matchingProducts.length,
          to: resolveCategoryPath(cat.slug),
        };
      }

      const customTitle = language === 'ur' && cat.nameUr ? cat.nameUr : cat.nameEn;
      const customSubtitle =
        language === 'ur' && cat.descriptionUr
          ? cat.descriptionUr
          : cat.descriptionEn ||
            (language === 'ur'
              ? 'نک زورا کی منتخب اور معیاری کلیکشن دیکھیں۔'
              : 'Explore curated NikZorah essentials crafted for lasting elegance.');

      const customHighlights: SubLinkItem[] = (cat.subcategories || [])
        .filter((s) => s.active)
        .slice(0, 6)
        .map((s) => ({
          labelEn: s.nameEn,
          labelUr: s.nameUr || s.nameEn,
          to: `${resolveCategoryPath(cat.slug)}?sub=${encodeURIComponent(s.slug)}`,
        }));

      return {
        category: cat,
        isFlagshipFabrics: false,
        isFlagshipWatches: false,
        title: customTitle,
        subtitle: customSubtitle,
        ctaLabel: language === 'ur' ? `${customTitle} دیکھیں` : `Explore ${customTitle}`,
        primaryMedia: resolveMediaSource(cat),
        gallery: [],
        highlights: customHighlights,
        liveProducts: liveWithImages,
        productCount: matchingProducts.length,
        to: resolveCategoryPath(cat.slug),
      };
    });
  }, [featuredCategories, language, products, t]);

  if (models.length === 0) {
    return null;
  }

  const flagshipModels = models.filter((m) => m.isFlagshipFabrics || m.isFlagshipWatches);
  const extraModels = models.filter((m) => !m.isFlagshipFabrics && !m.isFlagshipWatches);

  const customHeadingEn = publicSettings.featuredCollectionsTitleEn?.trim();
  const customHeadingUr = publicSettings.featuredCollectionsTitleUr?.trim();
  const heading =
    language === 'ur'
      ? customHeadingUr || t('featuredCategories')
      : customHeadingEn && customHeadingEn !== 'Featured Collections'
      ? customHeadingEn
      : t('featuredCategories');

  const subtitle =
    language === 'ur'
      ? 'پاکستانی ان سٹچڈ لگژری سوٹس اور عربک اورا گھڑیوں کے منتخب شعبے دریافت کریں'
      : 'Discover signature Pakistani unstitched ladies suits and authentic Arabic numeral wristwatches.';

  const ArrowIcon = language === 'ur' ? ArrowLeft : ArrowRight;
  const flagshipGridCols =
    flagshipModels.length === 1 ? 'grid-cols-1 max-w-2xl mx-auto' : 'grid-cols-1 lg:grid-cols-2';

  return (
    <section
      aria-labelledby="featured-picks-heading"
      className="max-w-7xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-10"
    >
      {/* Editorial Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5E7EB] dark:border-[#26313E] pb-6">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-[11px] uppercase tracking-[0.22em] font-semibold text-[#F06A28]">
            {t('featuredPicksLabel')}
          </p>
          <h2
            id="featured-picks-heading"
            className="font-display text-2xl sm:text-3xl lg:text-4xl font-semibold tracking-tight text-[#1E242B] dark:text-white text-balance"
          >
            {heading}
          </h2>
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
            {subtitle}
          </p>
        </div>

        <div className="flex items-center gap-5 shrink-0">
          {isAnyStaff && (
            <Link
              to="/admin"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] hover:text-[#1E242B] dark:text-[#94A3B8] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Pin className="w-3.5 h-3.5" />
              <span>{language === 'ur' ? 'کیٹیگریز پن کریں' : 'Curate Pinned'}</span>
            </Link>
          )}
          <Link
            to="/shop"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E242B] dark:text-white hover:text-[#F06A28] dark:hover:text-[#F06A28] transition-colors whitespace-nowrap shrink-0"
          >
            <span>{language === 'ur' ? 'تمام مصنوعات دیکھیں' : 'View All Products'}</span>
            <ArrowIcon className="w-4 h-4" />
          </Link>
        </div>
      </div>

      {/* Two Distinct Flagship Promotional Cards */}
      {flagshipModels.length > 0 && (
        <div className={`grid ${flagshipGridCols} gap-7 lg:gap-9`}>
          {flagshipModels.map((item, idx) => (
            <article
              key={item.category.slug}
              className="group flex flex-col rounded-2xl overflow-hidden border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24] shadow-xs hover:shadow-xl hover:-translate-y-1 hover:border-[#F06A28]/45 transition-all duration-300"
            >
              {/* Primary Lazy-Loaded Photography */}
              <Link
                to={item.to}
                className="block overflow-hidden relative"
                aria-label={item.title}
              >
                <LazyPromoPicture
                  media={item.primaryMedia}
                  alt={
                    item.isFlagshipFabrics
                      ? 'Pakistani Ladies Unstitched 3-Piece Embroidered Suit with Shirt, Trouser and Dupatta'
                      : 'Arabic Aura Luxury Gold and Silver Wristwatches with Eastern Arabic Numeral Dials'
                  }
                  fallbackTitle={item.title}
                  aspectClass="aspect-[4/3]"
                />
              </Link>

              {/* Editorial Copy, Curated Gallery & Category Link CTA */}
              <div className="p-6 sm:p-8 flex-1 flex flex-col justify-between gap-6">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-mono-tabular text-xs font-medium text-[#64748B] dark:text-[#94A3B8]" dir="ltr">
                      {String(idx + 1).padStart(2, '0')}
                      {item.productCount > 0 && (
                        <>
                          {' · '}
                          {item.productCount}{' '}
                          {language === 'ur' ? 'مصنوعات' : item.productCount === 1 ? 'Item' : 'Items'}
                        </>
                      )}
                    </span>
                    <span className="text-[11px] uppercase tracking-[0.16em] font-semibold text-[#F06A28]">
                      {item.isFlagshipFabrics
                        ? language === 'ur'
                          ? 'پاکستانی ان سٹچڈ'
                          : 'Pakistani Unstitched'
                        : language === 'ur'
                        ? 'عربک ہندسوں کے ڈائل'
                        : 'Arabic Numeral Dials'}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <Link to={item.to} className="block">
                      <h3 className="font-display text-2xl sm:text-3xl font-semibold text-[#1E242B] dark:text-white group-hover:text-[#F06A28] transition-colors">
                        {item.title}
                      </h3>
                    </Link>
                    <p className="text-sm sm:text-base text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                      {item.subtitle}
                    </p>
                  </div>

                  {/* Curated 3-Image Showcase Strip */}
                  {item.gallery.length > 0 && (
                    <div className="grid grid-cols-3 gap-2.5 pt-1">
                      {item.gallery.map((thumb) => (
                        <Link
                          key={thumb.key}
                          to={thumb.to}
                          className="group/thumb block space-y-1.5"
                        >
                          <div className="rounded-lg overflow-hidden border border-[#E5E7EB] dark:border-[#26313E] bg-[#F4F2EE] dark:bg-[#1A222B]">
                            <LazyPromoPicture
                              media={thumb.media}
                              alt={language === 'ur' ? thumb.labelUr : thumb.labelEn}
                              fallbackTitle={language === 'ur' ? thumb.labelUr : thumb.labelEn}
                              aspectClass="aspect-[3/4]"
                              imgClassName="w-full h-full object-contain bg-[#F4F2EE] dark:bg-[#1A222B] transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover/thumb:scale-105 will-change-transform"
                            />
                          </div>
                          <p className="text-[11px] font-medium text-[#475569] dark:text-[#94A3B8] group-hover/thumb:text-[#F06A28] transition-colors truncate">
                            {language === 'ur' ? thumb.labelUr : thumb.labelEn}
                          </p>
                        </Link>
                      ))}
                    </div>
                  )}

                  {/* Unboxed Collection Directory Links */}
                  <div className="pt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                    {item.highlights.map((sub, subIdx) => (
                      <React.Fragment key={sub.labelEn}>
                        {subIdx > 0 && (
                          <span aria-hidden="true" className="text-[#CBD5E1] dark:text-[#334155]">
                            ·
                          </span>
                        )}
                        <Link
                          to={sub.to}
                          className="hover:text-[#F06A28] hover:underline underline-offset-4 transition-colors"
                        >
                          {language === 'ur' ? sub.labelUr : sub.labelEn}
                        </Link>
                      </React.Fragment>
                    ))}
                  </div>

                  {/* Live Catalog SKUs (Rendered only when real Firestore products exist) */}
                  {item.liveProducts.length > 0 && (
                    <div className="pt-3 border-t border-[#E5E7EB]/70 dark:border-[#26313E]/70 space-y-2">
                      <p className="text-[11px] uppercase tracking-[0.14em] font-medium text-[#64748B] dark:text-[#94A3B8]">
                        {language === 'ur' ? 'اسٹاک میں دستیاب' : 'In Stock Now'}
                      </p>
                      <div className="grid grid-cols-3 gap-2">
                        {item.liveProducts.map((prod) => {
                          const prodName = getLocalizedProductTitle(prod, language);
                          const { price } = getEffectivePrice(prod);
                          return (
                            <Link
                              key={prod.id}
                              to={`/product/${prod.id}`}
                              className="group/sku flex items-center gap-2 p-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] hover:border-[#F06A28] transition-colors bg-[#FAF9F7] dark:bg-[#11171E]"
                            >
                              <img
                                src={getProductVariantUrl(prod, prod.images?.[0], 'thumb')}
                                alt={prodName}
                                width={36}
                                height={36}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="w-9 h-9 rounded-md object-contain shrink-0 bg-[#F4F2EE] dark:bg-[#1A222B]"
                              />
                              <div className="min-w-0">
                                <p className="text-[11px] font-medium text-[#1E242B] dark:text-white truncate group-hover/sku:text-[#F06A28]">
                                  {prodName}
                                </p>
                                <p className="text-[10px] font-mono-tabular text-[#64748B] dark:text-[#94A3B8]" dir="ltr">
                                  PKR {price.toLocaleString()}
                                </p>
                              </div>
                            </Link>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Primary Category Action Button */}
                <div className="pt-4 border-t border-[#E5E7EB] dark:border-[#26313E] flex items-center justify-between gap-4">
                  <Link
                    to={item.to}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#1E242B] text-white hover:bg-[#F06A28] dark:bg-white dark:text-[#0F1419] dark:hover:bg-[#F06A28] dark:hover:text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
                  >
                    <span>{item.ctaLabel}</span>
                    <ArrowIcon
                      className={`w-4 h-4 transition-transform duration-200 ${
                        language === 'ur' ? 'group-hover:-translate-x-1' : 'group-hover:translate-x-1'
                      }`}
                    />
                  </Link>

                  <span className="text-xs text-[#64748B] dark:text-[#94A3B8] hidden sm:inline">
                    {language === 'ur' ? 'ملک بھر میں کیش آن ڈلیوری' : 'Nationwide COD'}
                  </span>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Additional Admin-Pinned Categories */}
      {extraModels.length > 0 && (
        <div
          className={`grid ${
            extraModels.length === 1
              ? 'grid-cols-1 max-w-xl mx-auto'
              : extraModels.length === 2
              ? 'grid-cols-1 md:grid-cols-2'
              : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'
          } gap-6`}
        >
          {extraModels.map((item, idx) => (
            <article
              key={item.category.slug}
              className="group flex flex-col rounded-xl overflow-hidden border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24] shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all duration-200"
            >
              <Link to={item.to} className="block overflow-hidden">
                <LazyPromoPicture
                  media={item.primaryMedia}
                  alt={item.title}
                  fallbackTitle={item.title}
                />
              </Link>
              <div className="p-6 flex-1 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <p className="font-mono-tabular text-xs text-[#64748B] dark:text-[#94A3B8]" dir="ltr">
                    {String(flagshipModels.length + idx + 1).padStart(2, '0')}
                    {item.productCount > 0 && (
                      <>
                        {' · '}
                        {item.productCount}{' '}
                        {language === 'ur' ? 'مصنوعات' : item.productCount === 1 ? 'Item' : 'Items'}
                      </>
                    )}
                  </p>
                  <Link to={item.to} className="block">
                    <h3 className="font-display text-xl font-semibold text-[#1E242B] dark:text-white group-hover:text-[#F06A28] transition-colors">
                      {item.title}
                    </h3>
                  </Link>
                  <p className="text-sm text-[#475569] dark:text-[#94A3B8] line-clamp-2">
                    {item.subtitle}
                  </p>
                </div>
                <div className="pt-3 border-t border-[#E5E7EB]/80 dark:border-[#26313E]">
                  <Link
                    to={item.to}
                    className="inline-flex items-center gap-2 text-xs font-semibold text-[#1E242B] dark:text-white group-hover:text-[#F06A28] transition-colors"
                  >
                    <span>{item.ctaLabel}</span>
                    <ArrowIcon
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${
                        language === 'ur' ? 'group-hover:-translate-x-1' : 'group-hover:translate-x-1'
                      }`}
                    />
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
};
