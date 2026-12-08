import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Share2,
  Heart,
  Star,
  Bell,
  MessageCircle,
  X,
  Rotate3d,
  Play,
  Minus,
  Plus,
  Sparkles,
} from 'lucide-react';
import {
  addDoc,
  collection,
  getDocs,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { useApp } from '../contexts/AppContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  CANONICAL_SITE_ORIGIN,
  FABRIC_COLLECTION_BY_SLUG,
  buildFabricProductJsonLd,
  extractFabricProductFacts,
  getFabricImageAlt,
  isFabricProduct,
} from '../../shared/fabricsSeo';
import { applyRouteSeoMetadata, clearRouteSeoMetadata } from '../lib/seoHead';
import {
  getLocalizedCategoryName,
  getLocalizedProductFullDesc,
  getLocalizedProductMarketingDesc,
  getLocalizedProductSeo,
  getLocalizedProductShortDesc,
  getLocalizedProductTitle,
  getProductImageSrcSet,
  getProductVariantUrl,
} from '../lib/i18nHelpers';
import { resolveCartProductNameEn } from '../lib/cartUtils';
import { ProductCard } from '../components/ProductCard';
import { SafeImage } from '../components/SafeImage';

const COLOR_HEX_MAP: Record<string, string> = {
  black: '#18181B',
  white: '#F8FAFC',
  ivory: '#F5F2EB',
  cream: '#F5EFE6',
  beige: '#E5D3B3',
  gold: '#D4AF37',
  silver: '#CBD5E1',
  navy: '#1E3A5F',
  blue: '#3B82F6',
  green: '#4B8270',
  emerald: '#0B3B2E',
  olive: '#65A30D',
  red: '#DC2626',
  maroon: '#7F1D1D',
  lilac: '#A59CB5',
  purple: '#8B5CF6',
  rose: '#E11D48',
  orange: '#F06A28',
  brown: '#78350F',
  tan: '#C28E5C',
};

function resolveSwatchColor(name: string): string {
  const lower = name.trim().toLowerCase();
  if (lower.startsWith('#')) return lower;
  for (const key of Object.keys(COLOR_HEX_MAP)) {
    if (lower.includes(key)) return COLOR_HEX_MAP[key];
  }
  return '#CBD5E1';
}

export const ProductDetailsPage: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const {
    products,
    catalogLoading,
    activeCategories,
    reviews,
    user,
    userAccount,
    wishlistIds,
    toggleWishlist,
    addToCart,
    getEffectivePrice,
    trackProductView,
    recentlyViewedIds,
    openAiWithPrompt,
    showToast,
    language,
    t,
  } = useApp();

  const isUr = language === 'ur';
  const product = products.find((p) => p.id === id);

  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [show360, setShow360] = useState(false);
  const [frame360Index, setFrame360Index] = useState(0);
  const [selectedColor, setSelectedColor] = useState<string | undefined>();
  const [selectedVariant, setSelectedVariant] = useState<string | undefined>();
  const [quantity, setQuantity] = useState(1);

  const [reviewRating, setReviewRating] = useState(5);
  const [hoverRating, setHoverRating] = useState(0);
  const [reviewComment, setReviewComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [canReviewOrderId, setCanReviewOrderId] = useState<string | null>(null);
  const [alertSaving, setAlertSaving] = useState(false);

  useEffect(() => {
    if (!product) return;
    trackProductView(product.id);
    setSelectedColor(product.colors?.[0]);
    setSelectedVariant(product.variants?.[0]);
    setQuantity(1);
    setShow360(false);
    setFrame360Index(0);
  }, [product?.id]);

  useEffect(() => {
    if (!user || !product) {
      setCanReviewOrderId(null);
      return;
    }
    getDocs(query(collection(db, 'orders'), where('userId', '==', user.uid)))
      .then((snap) => {
        const match = snap.docs.find((d) => {
          const data = d.data() as { items?: Array<{ productId: string }> };
          return Array.isArray(data.items) && data.items.some((i) => i.productId === product.id);
        });
        setCanReviewOrderId(match ? match.id : null);
      })
      .catch(() => setCanReviewOrderId(null));
  }, [user, product?.id]);

  const isFabric = Boolean(product && isFabricProduct(product));
  const fabricFacts = useMemo(
    () => (product && isFabric ? extractFabricProductFacts(product) : null),
    [product, isFabric]
  );

  const productReviews = useMemo(
    () => (product ? reviews.filter((r) => r.productId === product.id) : []),
    [reviews, product]
  );

  const avgRating =
    productReviews.length > 0
      ? productReviews.reduce((s, r) => s + Number(r.rating || 0), 0) / productReviews.length
      : 0;

  useEffect(() => {
    if (!product) return;
    if (isFabric) {
      const seo = getLocalizedProductSeo(product, language, products);
      const pricingForSchema = getEffectivePrice(product);
      const canonicalUrl = `${CANONICAL_SITE_ORIGIN}/product/${encodeURIComponent(product.id)}`;
      const jsonLd = buildFabricProductJsonLd({
        product,
        canonicalUrl,
        effectivePrice: pricingForSchema.price,
        seoDescription: seo.description,
        cleanTitle: seo.cleanTitle || getLocalizedProductTitle(product, language),
        reviews: productReviews,
      });

      const token = applyRouteSeoMetadata({
        title: seo.title,
        description: seo.description,
        canonicalUrl,
        keywords: seo.keywords,
        robots: 'index, follow',
        ogType: 'product',
        ogImage: product.images?.[0],
        jsonLd,
      });

      return () => {
        clearRouteSeoMetadata(token, language);
      };
    }

    const seo = getLocalizedProductSeo(product, language);
    const prevTitle = document.title;
    const metaDesc = document.querySelector('meta[name="description"]');
    const ogTitle = document.querySelector('meta[property="og:title"]');
    const ogDesc = document.querySelector('meta[property="og:description"]');
    const prevDesc = metaDesc?.getAttribute('content') || '';

    document.title = `${seo.title} | NikZorah`;
    if (metaDesc && seo.description) metaDesc.setAttribute('content', seo.description);
    if (ogTitle) ogTitle.setAttribute('content', `${seo.title} | NikZorah`);
    if (ogDesc && seo.description) ogDesc.setAttribute('content', seo.description);

    return () => {
      document.title = prevTitle;
      if (metaDesc && prevDesc) metaDesc.setAttribute('content', prevDesc);
      if (ogTitle) ogTitle.setAttribute('content', prevTitle);
      if (ogDesc && prevDesc) ogDesc.setAttribute('content', prevDesc);
    };
  }, [product, isFabric, language, products, productReviews, getEffectivePrice]);

  if (!product && catalogLoading) {
    return (
      <div className="min-h-[55vh] flex items-center justify-center">
        <div className="w-7 h-7 rounded-full border-2 border-[#E5E7EB] border-t-[#F06A28] animate-spin" />
      </div>
    );
  }

  if (!product) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-3xl font-semibold">
          {isUr ? 'پروڈکٹ دستیاب نہیں ہے' : 'Product Not Found'}
        </h1>
        <p className="text-sm text-[#64748B]">
          {isUr
            ? 'ممکن ہے یہ آئٹم ابھی شائع نہ کیا گیا ہو یا ہٹا دیا گیا ہو۔'
            : 'This item may be unpublished or removed.'}
        </p>
        <Link to="/shop" className="inline-block px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white">
          {isUr ? 'کیٹلاگ دیکھیں' : 'Browse Catalog'}
        </Link>
      </div>
    );
  }

  const pricing = getEffectivePrice(product);
  const title = getLocalizedProductTitle(product, language);
  const shortDesc = getLocalizedProductShortDesc(product, language);
  const description = getLocalizedProductFullDesc(product, language);
  const marketingDesc = getLocalizedProductMarketingDesc(product, language);
  const categoryObj = activeCategories.find((c) => c.slug === product.categorySlug);
  const categoryLabel = product.categorySlug
    ? getLocalizedCategoryName(categoryObj, language, product.categorySlug)
    : '';
  const primaryMaterialSlug = isFabric ? fabricFacts?.materialSlugs[0] : undefined;
  const primaryMaterialMeta = primaryMaterialSlug
    ? FABRIC_COLLECTION_BY_SLUG.get(primaryMaterialSlug)
    : undefined;
  const imageRoleAt = (imgUrl: string | undefined) =>
    product.organizedImages?.find((img) => img.url === imgUrl)?.role;
  const getAltForImage = (imgUrl: string | undefined, idx: number) =>
    isFabric
      ? getFabricImageAlt(product, idx, imageRoleAt(imgUrl))
      : idx === 0
      ? title
      : `${title} ${idx + 1}`;
  const images = product.images && product.images.length > 0 ? product.images : [];
  const videos =
    product.productVideos && product.productVideos.length > 0
      ? product.productVideos
      : product.videoUrl
      ? [product.videoUrl]
      : [];
  const frames360 = product.view360Frames && product.view360Frames.length > 1 ? product.view360Frames : [];
  const hasStockCount = typeof product.stockQuantity === 'number';
  const stockCount = hasStockCount ? (product.stockQuantity as number) : 0;
  const isOutOfStock = hasStockCount && stockCount <= 0 && !product.isPreOrder;
  const isLowStock = hasStockCount && !isOutOfStock && stockCount <= (product.lowStockThreshold || 5);
  const isWishlisted = wishlistIds.includes(product.id);
  const isWatch = product.categorySlug === 'watches';

  const stockPct = product.isPreOrder
    ? 60
    : isOutOfStock
    ? 0
    : hasStockCount
    ? Math.min(100, Math.max(12, Math.round((stockCount / 20) * 100)))
    : 85;

  const similarProducts = products
    .filter(
      (p) =>
        p.id !== product.id &&
        ((product.categorySlug && p.categorySlug === product.categorySlug) ||
          (product.collectionSlug && p.collectionSlug === product.collectionSlug))
    )
    .slice(0, 4);

  const recentProducts = recentlyViewedIds
    .filter((rid) => rid !== product.id)
    .map((rid) => products.find((p) => p.id === rid))
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .slice(0, 4);

  const handleBackInStockAlert = async () => {
    if (!user) {
      navigate(`/login?redirect=/product/${product.id}`);
      return;
    }
    setAlertSaving(true);
    try {
      await addDoc(collection(db, 'backInStockAlerts'), {
        userId: user.uid,
        productId: product.id,
        email: user.email || '',
        notified: false,
        createdAt: serverTimestamp(),
      });
      showToast(isUr ? 'اسٹاک دستیابی کا الرٹ فعال ہو گیا۔' : 'Back-in-stock alert activated.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'backInStockAlerts');
    } finally {
      setAlertSaving(false);
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canReviewOrderId) return;
    const cleanComment = reviewComment.trim();
    if (cleanComment.length < 3 || cleanComment.length > 1500) {
      showToast(
        isUr
          ? 'برائے مہربانی تبصرے کے لیے کم از کم 3 اور زیادہ سے زیادہ 1,500 حروف لکھیں۔'
          : 'Please write between 3 and 1,500 characters for your review.',
        'error'
      );
      return;
    }
    setSubmittingReview(true);
    try {
      await addDoc(collection(db, 'reviews'), {
        productId: product.id,
        orderId: canReviewOrderId,
        userId: user.uid,
        authorName: (userAccount?.displayName || user.displayName || 'NikZorah Client').slice(0, 100),
        rating: Math.min(5, Math.max(1, reviewRating)),
        comment: cleanComment,
        approved: false,
        createdAt: serverTimestamp(),
      });
      setReviewComment('');
      setReviewRating(5);
      showToast(
        isUr ? 'شکریہ! آپ کا تبصرہ تصدیق کے لیے موصول ہو گیا ہے۔' : 'Thank you! Your review has been submitted for verification.',
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'reviews');
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleAddAndMaybeBuy = (buyNow: boolean) => {
    if (isOutOfStock) return;
    const safeQty =
      hasStockCount && !product.isPreOrder && stockCount > 0
        ? Math.min(Math.max(1, quantity), stockCount)
        : Math.max(1, quantity);
    addToCart({
      productId: product.id,
      code: product.code,
      nameEn: resolveCartProductNameEn(product),
      nameUr: product.title?.ur || product.nameUr,
      imageUrl: getProductVariantUrl(product, images[0], 'card') || images[0],
      variant: selectedVariant || product.variants?.[0],
      color: selectedColor || product.colors?.[0],
      quantity: safeQty,
      unitPrice: pricing.price,
      pricingTier: pricing.tier,
    });
    if (buyNow) navigate('/checkout');
  };

  return (
    <div className="bg-white dark:bg-[#0F1419]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-14">
        {/* Breadcrumb */}
        <nav aria-label="Breadcrumb" className="text-xs text-[#64748B] flex flex-wrap items-center gap-2">
          <Link to={isFabric ? '/' : '/shop'} className="hover:text-[#1E242B] dark:hover:text-white">
            {isFabric ? (isUr ? 'ہوم' : 'Home') : isUr ? 'دکان' : 'Shop'}
          </Link>
          {(isFabric || (product.categorySlug && categoryLabel)) && (
            <>
              <span>/</span>
              <Link
                to={
                  isFabric
                    ? '/fabrics'
                    : product.categorySlug === 'fabrics' || product.categorySlug === 'watches'
                    ? `/${product.categorySlug}`
                    : `/categories/${product.categorySlug}`
                }
                className="capitalize hover:text-[#1E242B] dark:hover:text-white"
              >
                {isFabric ? (isUr ? 'ان سٹچڈ فیبرکس' : 'Fabrics') : categoryLabel}
              </Link>
            </>
          )}
          {isFabric && primaryMaterialMeta && (
            <>
              <span>/</span>
              <Link
                to={`/fabrics/${primaryMaterialMeta.slug}`}
                className="hover:text-[#1E242B] dark:hover:text-white"
              >
                {isUr ? primaryMaterialMeta.nameUr : primaryMaterialMeta.nameEn}
              </Link>
            </>
          )}
          <span>/</span>
          <span className="text-[#1E242B] dark:text-white font-medium truncate">{title}</span>
        </nav>

        {/* Main PDP Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          {/* Left: Gallery Grid + Extra Thumbnails */}
          <div className="lg:col-span-7 space-y-4">
            {show360 && frames360.length > 1 ? (
              <div className="rounded-xl overflow-hidden bg-[#F7F6F4] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] p-4 space-y-3">
                <div className="aspect-[4/5] overflow-hidden rounded-lg">
                  <SafeImage src={frames360[frame360Index]} alt={`${title} 360`} className="w-full h-full object-cover" />
                </div>
                <div className="flex items-center gap-3">
                  <Rotate3d className="w-4 h-4 text-[#C25943]" />
                  <input
                    type="range"
                    dir="ltr"
                    min={0}
                    max={frames360.length - 1}
                    value={frame360Index}
                    onChange={(e) => setFrame360Index(Number(e.target.value))}
                    className="flex-1 accent-[#C25943]"
                  />
                  <button type="button" onClick={() => setShow360(false)} className="text-xs underline">
                    {isUr ? 'گیلری' : 'Gallery'}
                  </button>
                </div>
              </div>
            ) : images.length >= 2 ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3.5">
                  {images.slice(0, 4).map((img, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setLightboxImage(img)}
                      className="group relative aspect-[3/4] rounded-xl overflow-hidden bg-[#F7F6F4] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E]"
                    >
                      <SafeImage
                        src={getProductVariantUrl(product, img, 'large')}
                        srcSet={getProductImageSrcSet(product, img)}
                        sizes="(max-width: 640px) 46vw, 340px"
                        alt={getAltForImage(img, i)}
                        eager={i === 0}
                        fetchPriority={i === 0 ? 'high' : undefined}
                        className="w-full h-full object-contain bg-[#F8F9FB] dark:bg-[#1A222B] transition-transform duration-500 group-hover:scale-105"
                      />
                    </button>
                  ))}
                </div>
                {images.length > 4 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {images.slice(4).map((img, extraIdx) => (
                      <button
                        key={extraIdx}
                        type="button"
                        onClick={() => setLightboxImage(img)}
                        className="w-16 h-20 shrink-0 rounded-lg overflow-hidden border border-[#E5E7EB] dark:border-[#26313E] hover:border-[#F06A28]"
                      >
                        <SafeImage
                          src={getProductVariantUrl(product, img, 'thumb')}
                          alt={getAltForImage(img, extraIdx + 4)}
                          width={64}
                          height={80}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : images.length > 0 || videos.length === 0 ? (
              <button
                type="button"
                onClick={() => images[0] && setLightboxImage(images[0])}
                className="w-full aspect-[4/5] rounded-xl overflow-hidden bg-[#F7F6F4] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E]"
              >
                <SafeImage
                  src={getProductVariantUrl(product, images[0], 'large')}
                  srcSet={getProductImageSrcSet(product, images[0])}
                  sizes="(max-width: 1024px) 94vw, 660px"
                  alt={getAltForImage(images[0], 0)}
                  eager
                  fetchPriority="high"
                  className="w-full h-full object-contain bg-[#F8F9FB] dark:bg-[#1A222B]"
                />
              </button>
            ) : null}

            {(frames360.length > 1 || videos.length > 0) && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {frames360.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setShow360(!show360)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E] hover:border-[#1E242B]"
                    >
                      <Rotate3d className="w-4 h-4" />
                      <span>
                        {show360
                          ? isUr
                            ? 'تصویری گیلری دیکھیں'
                            : 'View Photo Grid'
                          : isUr
                          ? '360° انٹرایکٹو ویو'
                          : '360° Interactive View'}
                      </span>
                    </button>
                  )}
                  {product.videoUrl && (
                    <a
                      href={product.videoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E] hover:border-[#1E242B]"
                    >
                      <Play className="w-4 h-4" />
                      <span>{isUr ? 'پروڈکٹ ویڈیو دیکھیں' : 'Open Product Video'}</span>
                    </a>
                  )}
                </div>
                {videos.length > 0 && (
                  <div className="grid grid-cols-1 gap-3">
                    {videos.slice(0, 2).map((vidUrl, vIdx) => (
                      <video
                        key={vIdx}
                        src={vidUrl}
                        controls
                        preload="metadata"
                        className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#26313E] max-h-72 bg-black"
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Clean Purchase Module */}
          <div className="lg:col-span-5 lg:sticky lg:top-24 space-y-5">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <div className="flex items-center gap-0.5 text-amber-400">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Star
                        key={i}
                        className={`w-4 h-4 ${
                          productReviews.length > 0 && i < Math.round(avgRating)
                            ? 'fill-current text-amber-400'
                            : 'text-slate-200 dark:text-slate-700'
                        }`}
                      />
                    ))}
                  </div>
                  <span dir="ltr" className="text-xs text-[#64748B] font-mono-tabular">
                    {productReviews.length > 0
                      ? `${avgRating.toFixed(1)} (${productReviews.length})`
                      : isUr
                      ? '(0 تبصرے)'
                      : '(0 reviews)'}
                  </span>
                </div>
                {product.code && (
                  <span dir="ltr" className="font-mono-tabular text-xs text-[#64748B]">{product.code}</span>
                )}
              </div>

              {((isFabric && (fabricFacts?.brand || fabricFacts?.collectionTitle)) ||
                product.brand ||
                product.collectionName) && (
                <p className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
                  {[
                    product.brand || fabricFacts?.brand,
                    product.collectionName || fabricFacts?.collectionTitle,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}

              <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#1E242B] dark:text-white leading-tight">
                {title}
              </h1>

              {shortDesc && (
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                  {shortDesc}
                </p>
              )}

              <div className="flex items-baseline gap-3">
                <span dir="ltr" className="font-mono-tabular text-xl font-medium text-[#1E242B] dark:text-white">
                  {pricing.price > 0
                    ? `${t('pkr')} ${pricing.price.toLocaleString()}`
                    : isUr
                    ? 'قیمت کے لیے رابطہ کریں'
                    : 'Price on Request'}
                </span>
                {pricing.originalPrice && pricing.originalPrice > pricing.price && (
                  <span dir="ltr" className="font-mono-tabular text-sm line-through text-[#94A3B8]">
                    {t('pkr')} {pricing.originalPrice.toLocaleString()}
                  </span>
                )}
              </div>
            </div>

            <div className="border-t border-[#E5E7EB] dark:border-[#26313E]" />

            {/* Size / Variant Selector */}
            {product.variants && product.variants.length > 0 && (
              <div className="space-y-2">
                <p className="font-display text-sm font-semibold text-[#1E242B] dark:text-white">
                  {isWatch
                    ? isUr
                      ? 'سائز / ایڈیشن'
                      : 'Size / Edition'
                    : isUr
                    ? 'سائز'
                    : 'Size'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {product.variants.map((v) => {
                    const active = selectedVariant === v;
                    return (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setSelectedVariant(v)}
                        className={`min-w-[48px] px-4 py-2.5 text-xs font-medium rounded-md border transition-colors ${
                          active
                            ? 'bg-[#1E242B] text-white border-[#1E242B] dark:bg-white dark:text-[#0F1419]'
                            : 'bg-white dark:bg-[#161D24] text-[#1E242B] dark:text-slate-200 border-[#E5E7EB] dark:border-[#26313E] hover:border-[#1E242B]'
                        }`}
                      >
                        {v}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Color Swatches */}
            {product.colors && product.colors.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2.5 text-sm">
                  <span className="font-display font-semibold text-[#1E242B] dark:text-white">
                    {t('color')}
                  </span>
                  <span className="text-[#475569] dark:text-[#94A3B8] text-xs">{selectedColor || product.colors[0]}</span>
                </div>
                <div className="flex flex-wrap gap-2.5">
                  {product.colors.map((c) => {
                    const active = selectedColor === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setSelectedColor(c)}
                        title={c}
                        className={`w-9 h-9 rounded-full p-0.5 transition-all ${
                          active
                            ? 'ring-2 ring-[#1E242B] dark:ring-white ring-offset-2 dark:ring-offset-[#0F1419]'
                            : 'ring-1 ring-[#E5E7EB] dark:ring-[#26313E]'
                        }`}
                      >
                        <span
                          className="block w-full h-full rounded-full"
                          style={{ backgroundColor: resolveSwatchColor(c) }}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Stock Indicator Bar */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-display font-semibold text-sm text-[#1E242B] dark:text-white">
                    {isUr ? 'اسٹاک' : 'Stock'}
                  </span>
                  <span className="text-[#475569] dark:text-[#94A3B8]">
                    {product.isPreOrder
                      ? isUr
                        ? `پری آرڈر (${product.expectedAvailability || 'جلد دستیاب'})`
                        : `Pre-Order (${product.expectedAvailability || 'Upcoming'})`
                      : isOutOfStock
                      ? t('outOfStock')
                      : !hasStockCount
                      ? isUr
                        ? 'دستیاب'
                        : 'Available'
                      : isLowStock
                      ? isUr
                        ? `محدود تعداد باقی (${stockCount})`
                        : `Limited quantities left (${stockCount})`
                      : isUr
                      ? `اسٹاک میں دستیاب (${stockCount} عدد)`
                      : `In Stock (${stockCount} available)`}
                  </span>
                </div>
                <div className="inline-flex items-center border border-[#E5E7EB] dark:border-[#26313E] rounded-md">
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    className="p-1.5 hover:bg-[#F8F9FB] dark:hover:bg-[#161D24]"
                    aria-label="Decrease quantity"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="px-2.5 text-xs font-mono-tabular">{quantity}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setQuantity((q) =>
                        hasStockCount && !product.isPreOrder && stockCount > 0
                          ? Math.min(stockCount, q + 1)
                          : q + 1
                      )
                    }
                    className="p-1.5 hover:bg-[#F8F9FB] dark:hover:bg-[#161D24]"
                    aria-label="Increase quantity"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[#F1F5F9] dark:bg-[#1A222B] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    isOutOfStock ? 'bg-red-500' : isLowStock ? 'bg-[#C25943]' : 'bg-emerald-600'
                  }`}
                  style={{ width: `${stockPct}%` }}
                />
              </div>
            </div>

            {/* Dual Full-Width Pill CTAs */}
            <div className="space-y-3 pt-1">
              <button
                type="button"
                disabled={isOutOfStock}
                onClick={() => handleAddAndMaybeBuy(false)}
                className="w-full py-3.5 text-xs font-semibold uppercase tracking-widest rounded-full border border-[#1E242B] dark:border-white text-[#1E242B] dark:text-white hover:bg-[#1E242B] hover:text-white dark:hover:bg-white dark:hover:text-[#0F1419] disabled:opacity-45 transition-colors"
              >
                {isOutOfStock ? t('outOfStock') : t('addToCart')}
              </button>

              <button
                type="button"
                disabled={isOutOfStock}
                onClick={() => handleAddAndMaybeBuy(true)}
                className="w-full py-3.5 text-xs font-semibold uppercase tracking-widest rounded-full bg-[#C25943] text-white hover:bg-[#AA4A36] disabled:opacity-45 transition-colors"
              >
                {t('buyNow')}
              </button>
            </div>

            {isOutOfStock && (
              <button
                type="button"
                disabled={alertSaving}
                onClick={handleBackInStockAlert}
                className="w-full py-2.5 text-xs font-semibold rounded-full border border-[#F06A28] text-[#F06A28] inline-flex items-center justify-center gap-2"
              >
                <Bell className="w-4 h-4" />
                <span>
                  {alertSaving
                    ? isUr
                      ? 'الرٹ فعال ہو رہا ہے...'
                      : 'Activating Alert...'
                    : isUr
                    ? 'دوبارہ دستیابی پر مطلع کریں'
                    : 'Notify Me When Back in Stock'}
                </span>
              </button>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-[#64748B]">
              <button
                type="button"
                onClick={() => toggleWishlist(product.id)}
                className="inline-flex items-center gap-1.5 hover:text-[#1E242B] dark:hover:text-white"
              >
                <Heart className={`w-4 h-4 ${isWishlisted ? 'fill-current text-[#F06A28]' : ''}`} />
                <span>
                  {isWishlisted
                    ? isUr
                      ? 'پسندیدہ میں محفوظ'
                      : 'Saved in Wishlist'
                    : isUr
                    ? 'پسندیدہ میں شامل کریں'
                    : 'Add to Wishlist'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(window.location.href);
                  showToast(isUr ? 'پروڈکٹ لنک کاپی ہو گیا!' : 'Product link copied!', 'success');
                }}
                className="inline-flex items-center gap-1.5 hover:text-[#1E242B] dark:hover:text-white"
              >
                <Share2 className="w-4 h-4" />
                <span>{isUr ? 'شیئر کریں' : 'Share'}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  openAiWithPrompt(
                    isUr
                      ? `برائے مہربانی ${title}${product.code ? ` (${product.code})` : ''} کے کپڑے، کڑھائی، قیمت اور تفصیلات بتائیں۔`
                      : `Please tell me full details about ${product.nameEn}${product.code ? ` (${product.code})` : ''} including fabric, design, and delivery.`
                  )
                }
                className="inline-flex items-center gap-1.5 text-[#1E242B] dark:text-white font-medium hover:text-[#F06A28] transition-colors"
              >
                <Sparkles className="w-4 h-4 text-[#F06A28]" />
                <span>{isUr ? 'اے آئی سے تفصیل پوچھیں' : 'Ask AI About Details'}</span>
              </button>

              <a
                href={`https://wa.me/923065257564?text=${encodeURIComponent(`Assalam-o-Alaikum, I want details about ${product.nameEn}${product.code ? ` (${product.code})` : ''}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[#F06A28] font-medium hover:underline"
              >
                <MessageCircle className="w-4 h-4" />
                <span>{t('whatsappSupport')}</span>
              </a>
            </div>

            {marketingDesc && (
              <div className="pt-3 border-t border-[#E5E7EB] dark:border-[#26313E] space-y-1.5">
                <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'نمایاں خوبیاں' : 'Key Highlights'}
                </p>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed whitespace-pre-line">
                  {marketingDesc}
                </p>
              </div>
            )}

            {description && (
              <div className="pt-4 border-t border-[#E5E7EB] dark:border-[#26313E] space-y-1.5">
                <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'مکمل تفصیل' : 'Description'}
                </p>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed whitespace-pre-line">
                  {description}
                </p>
              </div>
            )}

            {Array.isArray(product.features) && product.features.length > 0 && (
              <div className="pt-4 border-t border-[#E5E7EB] dark:border-[#26313E] space-y-1.5">
                <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'اہم خصوصیات' : 'Product Features'}
                </p>
                <ul className="list-disc list-inside space-y-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  {product.features.map((feat, idx) => (
                    <li key={idx}>{feat}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Structured Product Specs (only rendered when populated) */}
            {((isWatch &&
              Boolean(
                product.watchBrand ||
                  product.brand ||
                  product.watchGender ||
                  product.movementType ||
                  product.strapMaterial ||
                  product.dialColor ||
                  product.waterResistance ||
                  product.warranty
              )) ||
              (!isWatch &&
                Boolean(
                  product.brand ||
                    fabricFacts?.brand ||
                    product.collectionName ||
                    fabricFacts?.collectionTitle ||
                    product.fabric ||
                    fabricFacts?.primaryFabric ||
                    product.pieceType ||
                    fabricFacts?.pieceType ||
                    product.season ||
                    fabricFacts?.season ||
                    product.shirtFabric ||
                    fabricFacts?.shirtFabric ||
                    product.dupattaFabric ||
                    fabricFacts?.dupattaFabric ||
                    product.trouserFabric ||
                    fabricFacts?.trouserFabric ||
                    product.fabricQuality ||
                    product.fabricMeasurements ||
                    product.neckDesign ||
                    product.embroideryDetails ||
                    product.embroidery ||
                    product.sleevesDetails ||
                    product.frontDesign ||
                    product.backDesign ||
                    product.dupattaDesign ||
                    product.trouserDesign ||
                    product.shirtDetails ||
                    product.trouserDetails ||
                    product.dupattaDetails ||
                    product.fabricDetails ||
                    (fabricFacts?.craftDetails && fabricFacts.craftDetails.length > 0) ||
                    (product.tags && product.tags.length > 0)
                ))) && (
              <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  {isWatch ? (
                    <>
                      {(product.watchBrand || product.brand) && <div><span className="text-[#64748B]">{isUr ? 'برانڈ:' : 'Brand:'}</span> <strong>{product.watchBrand || product.brand}</strong></div>}
                      {product.watchGender && <div><span className="text-[#64748B]">{isUr ? 'صنف:' : 'Gender:'}</span> <strong>{product.watchGender}</strong></div>}
                      {product.movementType && <div><span className="text-[#64748B]">{isUr ? 'موومنٹ:' : 'Movement:'}</span> <strong>{product.movementType}</strong></div>}
                      {product.strapMaterial && <div><span className="text-[#64748B]">{isUr ? 'اسٹریپ:' : 'Strap:'}</span> <strong>{product.strapMaterial}</strong></div>}
                      {product.dialColor && <div><span className="text-[#64748B]">{isUr ? 'ڈائل رنگ:' : 'Dial:'}</span> <strong>{product.dialColor}</strong></div>}
                      {product.waterResistance && <div><span className="text-[#64748B]">{isUr ? 'واٹر ریزسٹنس:' : 'Water Resistance:'}</span> <strong>{product.waterResistance}</strong></div>}
                      {product.warranty && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'وارنٹی:' : 'Warranty:'}</span> <strong>{product.warranty}</strong></div>}
                    </>
                  ) : (
                    <>
                      {(product.brand || fabricFacts?.brand) && <div><span className="text-[#64748B]">{isUr ? 'برانڈ:' : 'Brand:'}</span> <strong>{product.brand || fabricFacts?.brand}</strong></div>}
                      {(product.collectionName || fabricFacts?.collectionTitle) && <div><span className="text-[#64748B]">{isUr ? 'کلیکشن:' : 'Collection:'}</span> <strong>{product.collectionName || fabricFacts?.collectionTitle}</strong></div>}
                      {(product.fabric || fabricFacts?.primaryFabric) && <div><span className="text-[#64748B]">{isUr ? 'فیبرک:' : 'Fabric:'}</span> <strong>{product.fabric || fabricFacts?.primaryFabric}</strong></div>}
                      {(product.pieceType || fabricFacts?.pieceType) && <div><span className="text-[#64748B]">{isUr ? 'قسم:' : 'Type:'}</span> <strong>{product.pieceType || fabricFacts?.pieceType}</strong></div>}
                      {(product.season || fabricFacts?.season) && <div><span className="text-[#64748B]">{isUr ? 'موسم:' : 'Season:'}</span> <strong>{product.season || fabricFacts?.season}</strong></div>}
                      {(product.shirtFabric || fabricFacts?.shirtFabric) && <div className="col-span-2 sm:col-span-1"><span className="text-[#64748B]">{isUr ? 'قمیض کا کپڑا:' : 'Shirt Fabric:'}</span> <strong>{product.shirtFabric || fabricFacts?.shirtFabric}</strong></div>}
                      {(product.dupattaFabric || fabricFacts?.dupattaFabric) && <div className="col-span-2 sm:col-span-1"><span className="text-[#64748B]">{isUr ? 'دوپٹہ / شال:' : 'Dupatta / Shawl:'}</span> <strong>{product.dupattaFabric || fabricFacts?.dupattaFabric}</strong></div>}
                      {(product.trouserFabric || fabricFacts?.trouserFabric) && <div className="col-span-2 sm:col-span-1"><span className="text-[#64748B]">{isUr ? 'شلوار / ٹراؤزر:' : 'Trouser Fabric:'}</span> <strong>{product.trouserFabric || fabricFacts?.trouserFabric}</strong></div>}
                      {product.fabricQuality && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'کپڑے کا معیار:' : 'Fabric Quality:'}</span> <strong>{product.fabricQuality}</strong></div>}
                      {product.fabricMeasurements && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'پیمائش / کٹنگ:' : 'Measurements:'}</span> <span dir="ltr" className="inline-block">{product.fabricMeasurements}</span></div>}
                      {product.neckDesign && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'گلے کا ڈیزائن:' : 'Neck Design:'}</span> {product.neckDesign}</div>}
                      {(product.embroideryDetails || product.embroidery) && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'کڑھائی:' : 'Embroidery:'}</span> <strong>{product.embroideryDetails || product.embroidery}</strong></div>}
                      {product.sleevesDetails && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'آستین:' : 'Sleeves:'}</span> {product.sleevesDetails}</div>}
                      {product.frontDesign && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'فرنٹ ڈیزائن:' : 'Front Design:'}</span> {product.frontDesign}</div>}
                      {product.backDesign && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'بیک ڈیزائن:' : 'Back Design:'}</span> {product.backDesign}</div>}
                      {product.dupattaDesign && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'دوپٹہ ڈیزائن:' : 'Dupatta Design:'}</span> {product.dupattaDesign}</div>}
                      {product.trouserDesign && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'ٹراؤزر ڈیزائن:' : 'Trouser Design:'}</span> {product.trouserDesign}</div>}
                      {product.shirtDetails && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'قمیض کی تفصیل:' : 'Shirt:'}</span> {product.shirtDetails}</div>}
                      {product.trouserDetails && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'ٹراؤزر کی تفصیل:' : 'Trouser:'}</span> {product.trouserDetails}</div>}
                      {product.dupattaDetails && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'دوپٹہ کی تفصیل:' : 'Dupatta:'}</span> {product.dupattaDetails}</div>}
                      {product.fabricDetails && <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'فیبرک تفصیلات:' : 'Fabric Details:'}</span> {product.fabricDetails}</div>}
                      {fabricFacts?.craftDetails && fabricFacts.craftDetails.length > 0 && !product.embroideryDetails && (
                        <div className="col-span-2"><span className="text-[#64748B]">{isUr ? 'ڈیزائن کی تفصیلات:' : 'Craft Details:'}</span> {fabricFacts.craftDetails.join(' · ')}</div>
                      )}
                      {product.tags && product.tags.length > 0 && (
                        <div className="col-span-2 text-[11px] text-[#64748B]">
                          {product.tags.join(' · ')}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {isFabric && fabricFacts && fabricFacts.collectionSlugs.length > 0 && (
                  <div className="pt-2.5 border-t border-[#E5E7EB] dark:border-[#26313E] flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-[#64748B] me-1">
                      {isUr ? 'مزید دیکھیں:' : 'Explore:'}
                    </span>
                    {fabricFacts.collectionSlugs.slice(0, 5).map((colSlug) => {
                      const colMeta = FABRIC_COLLECTION_BY_SLUG.get(colSlug);
                      if (!colMeta) return null;
                      return (
                        <Link
                          key={colSlug}
                          to={`/fabrics/${colSlug}`}
                          className="text-[11px] font-medium text-[#1E242B] dark:text-slate-200 underline underline-offset-4 hover:text-[#F06A28]"
                        >
                          {isUr ? colMeta.nameUr : colMeta.nameEn}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Star-Rating & Verified Customer Reviews */}
        <section className="pt-10 border-t border-[#E5E7EB] dark:border-[#26313E] grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="font-display text-2xl font-semibold">
                  {isUr ? 'صارفین کی درجہ بندی اور تبصرے' : 'Customer Ratings & Reviews'}
                </h2>
                <p className="text-xs text-[#64748B] mt-1">
                  {isWatch
                    ? isUr
                      ? 'ڈائل کی نفاست، اسٹریپ کے آرام اور وقت کی درستگی پر تصدیق شدہ رائے۔'
                      : 'Verified feedback on dial finish, strap comfort, and timekeeping.'
                    : isUr
                    ? 'کپڑے کی کوالٹی، کڑھائی، پرنٹ کی صفائی اور ڈریپ پر تصدیق شدہ رائے۔'
                    : 'Verified feedback on fabric hand-feel, embroidery, print clarity, and drape.'}
                </p>
              </div>
              {productReviews.length > 0 && (
                <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E]">
                  <span dir="ltr" className="font-mono-tabular text-2xl font-semibold text-[#1E242B] dark:text-white">
                    {avgRating.toFixed(1)}
                  </span>
                  <div>
                    <div className="flex items-center gap-0.5 text-amber-400">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star
                          key={i}
                          className={`w-3.5 h-3.5 ${
                            i < Math.round(avgRating)
                              ? 'fill-current text-amber-400'
                              : 'text-slate-200 dark:text-slate-700'
                          }`}
                        />
                      ))}
                    </div>
                    <p className="text-[11px] text-[#64748B] font-mono-tabular">
                      {isUr
                        ? `${productReviews.length} تصدیق شدہ تبصرے`
                        : `${productReviews.length} verified ${productReviews.length === 1 ? 'review' : 'reviews'}`}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {productReviews.length > 0 && (
              <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-1.5">
                {[5, 4, 3, 2, 1].map((star) => {
                  const count = productReviews.filter((r) => Math.round(r.rating) === star).length;
                  const pct = Math.round((count / productReviews.length) * 100);
                  return (
                    <div key={star} className="flex items-center gap-2.5 text-xs">
                      <span dir="ltr" className="w-8 font-mono-tabular text-[#475569] dark:text-[#94A3B8]">
                        {star}★
                      </span>
                      <div className="flex-1 h-2 rounded-full bg-[#E5E7EB] dark:bg-[#26313E] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#F06A28]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span dir="ltr" className="w-8 text-right font-mono-tabular text-[#64748B]">{count}</span>
                    </div>
                  );
                })}
              </div>
            )}

            {productReviews.length === 0 ? (
              <div className="p-6 rounded-xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-xs text-[#64748B]">
                {isUr
                  ? `اس ${isWatch ? 'گھڑی' : 'فیبرک'} کے لیے ابھی تک کوئی تصدیق شدہ تبصرہ موجود نہیں۔ پہلی رائے دینے والے خریدار بنیں!`
                  : `No verified reviews yet for this ${isWatch ? 'watch' : 'fabric'}. Be the first verified buyer to share feedback!`}
              </div>
            ) : (
              <div className="space-y-3">
                {productReviews.map((rev) => (
                  <div
                    key={rev.id}
                    className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-xs text-[#1E242B] dark:text-white">
                        {rev.authorName}
                      </span>
                      <div className="flex items-center gap-0.5 text-amber-400">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star
                            key={i}
                            className={`w-3.5 h-3.5 ${
                              i < rev.rating ? 'fill-current text-amber-400' : 'text-slate-200 dark:text-slate-700'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                    <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">{rev.comment}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 p-6 rounded-2xl bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4 h-fit">
            <div>
              <h3 className="font-display text-xl font-semibold">
                {isUr ? 'اس آئٹم کی درجہ بندی اور تبصرہ کریں' : 'Rate & Review This Item'}
              </h3>
              <p className="text-xs text-[#64748B] mt-1">
                {isWatch
                  ? isUr
                    ? 'بلڈ کوالٹی، ڈائل فنش اور اسٹریپ کے آرام کے بارے میں اپنی رائے شیئر کریں۔'
                    : 'Share your thoughts on build quality, dial finish, and strap comfort.'
                  : isUr
                  ? 'کپڑے کے معیار، رنگ کی درستگی اور سلائی کی موزونیت کے بارے میں اپنی رائے شیئر کریں۔'
                  : 'Share your thoughts on fabric feel, color accuracy, and stitching suitability.'}
              </p>
            </div>

            {!user ? (
              <div className="space-y-3 text-xs text-[#64748B]">
                <p>
                  {isUr ? (
                    <>
                      تبصرہ کرنے کے لیے برائے مہربانی تصدیق شدہ خریداری والے اکاؤنٹ سے{' '}
                      <Link to={`/login?redirect=/product/${product.id}`} className="text-[#F06A28] font-medium underline">
                        سائن ان کریں
                      </Link>
                      ۔
                    </>
                  ) : (
                    <>
                      Please{' '}
                      <Link to={`/login?redirect=/product/${product.id}`} className="text-[#F06A28] font-medium underline">
                        sign in
                      </Link>{' '}
                      with a verified purchase to rate and review this item.
                    </>
                  )}
                </p>
              </div>
            ) : !canReviewOrderId ? (
              <p className="text-xs text-[#64748B] leading-relaxed">
                {isUr
                  ? `جن صارفین نے یہ نک زورا ${isWatch ? 'گھڑی' : 'فیبرک'} آرڈر کی ہے وہ یہاں اپنا تبصرہ اور اسٹار ریٹنگ درج کر سکتے ہیں۔`
                  : `Verified buyers who have ordered this NikZorah ${isWatch ? 'watch' : 'fabric'} can submit a star rating and review right here.`}
              </p>
            ) : (
              <form onSubmit={handleReviewSubmit} className="space-y-3.5">
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-[#1E242B] dark:text-white">
                    {isUr
                      ? `آپ کی درجہ بندی (${hoverRating || reviewRating}/5)`
                      : `Your Rating (${hoverRating || reviewRating}/5)`}
                  </span>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((starValue) => {
                      const active = starValue <= (hoverRating || reviewRating);
                      return (
                        <button
                          key={starValue}
                          type="button"
                          onMouseEnter={() => setHoverRating(starValue)}
                          onMouseLeave={() => setHoverRating(0)}
                          onClick={() => setReviewRating(starValue)}
                          aria-label={isUr ? `5 میں سے ${starValue} اسٹار دیں` : `Rate ${starValue} out of 5 stars`}
                          className="p-1 rounded-md transition-transform hover:scale-110"
                        >
                          <Star
                            className={`w-6 h-6 ${
                              active
                                ? 'fill-current text-amber-400'
                                : 'text-slate-300 dark:text-slate-700'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <textarea
                  required
                  minLength={3}
                  maxLength={1500}
                  rows={3}
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  placeholder={
                    isWatch
                      ? isUr
                        ? 'ڈائل، اسٹریپ اور مجموعی کوالٹی کے بارے میں آپ کی رائے؟'
                        : 'How do you find the dial, strap, and overall finish?'
                      : isUr
                      ? 'کپڑے کا معیار، رنگ اور نفاست کیسی لگی؟'
                      : 'How was the fabric quality, color, and feel?'
                  }
                  className="w-full px-3 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] focus:outline-none focus:border-[#F06A28]"
                />
                <button
                  type="submit"
                  disabled={submittingReview}
                  className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white transition-colors disabled:opacity-50"
                >
                  {submittingReview
                    ? isUr
                      ? 'جمع ہو رہا ہے...'
                      : 'Submitting...'
                    : isUr
                    ? 'تبصرہ جمع کروائیں'
                    : 'Submit Review'}
                </button>
              </form>
            )}
          </div>
        </section>

        {similarProducts.length > 0 && (
          <section className="space-y-5 pt-6 border-t border-[#E5E7EB] dark:border-[#26313E]">
            <h2 className="font-display text-2xl font-semibold">
              {isUr ? 'ملتی جلتی مصنوعات' : 'Similar Products'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {similarProducts.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
          </section>
        )}

        {recentProducts.length > 0 && (
          <section className="space-y-5 pt-6 border-t border-[#E5E7EB] dark:border-[#26313E]">
            <h2 className="font-display text-2xl font-semibold">
              {isUr ? 'حال ہی میں دیکھی گئی مصنوعات' : 'Recently Viewed'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {recentProducts.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
          </section>
        )}
      </div>

      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxImage(null)}
            className="absolute top-5 end-5 p-2 rounded-full bg-white text-black"
            aria-label="Close Fullscreen"
          >
            <X className="w-5 h-5" />
          </button>
          <img src={lightboxImage} alt={getAltForImage(lightboxImage, 0)} className="max-h-[90vh] max-w-[90vw] object-contain rounded-lg" />
        </div>
      )}
    </div>
  );
};
