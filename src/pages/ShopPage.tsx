import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { SlidersHorizontal, LayoutGrid, List, Search, Plus } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { productMatchesCategory } from '../contexts/AppContext';
import { ProductCard } from '../components/ProductCard';
import { ProductCardSkeleton } from '../components/ProductCardSkeleton';
import { fuzzySearchProducts } from '../lib/fuzzySearch';
import { applyRouteSeoMetadata, clearRouteSeoMetadata } from '../lib/seoHead';
import {
  FABRIC_COLLECTION_BY_SLUG,
  PRIMARY_MATERIAL_SLUGS,
  buildFabricsCategoryJsonLd,
  extractFabricProductFacts,
  getAvailableFabricCollections,
  getFabricCollectionSeo,
  getFabricsFaqs,
  isFabricProduct,
  productMatchesFabricCollection,
} from '../../shared/fabricsSeo';
import type { ProductDoc } from '../types/nikzorah';

const QuickViewModal = lazy(() =>
  import('../components/QuickViewModal').then((m) => ({ default: m.QuickViewModal }))
);

const INITIAL_PRODUCT_BATCH = 8;
const PRODUCT_BATCH_STEP = 8;

type ShopMode = 'all' | 'collections' | 'new-arrivals' | 'best-sellers' | 'sale' | 'search';

export const ShopPage: React.FC<{
  mode?: ShopMode;
  forcedCategory?: string;
}> = ({ mode = 'all', forcedCategory }) => {
  const { slug, materialSlug } = useParams();
  const { search } = useLocation();
  const urlParams = new URLSearchParams(search);
  const urlQuery = urlParams.get('q') || '';
  const urlSub = urlParams.get('sub') || 'all';

  const {
    products,
    catalogLoading,
    activeCategories,
    language,
    isAnyStaff,
    t,
  } = useApp();

  const normalizedMaterialParam = materialSlug?.trim().toLowerCase() || '';
  const normalizedSlugParam = slug?.trim().toLowerCase() || '';
  const isSlugFabricCollection = Boolean(
    normalizedSlugParam && FABRIC_COLLECTION_BY_SLUG.has(normalizedSlugParam)
  );
  const initialCat = forcedCategory || (isSlugFabricCollection ? 'fabrics' : slug) || 'all';
  const initialSub =
    normalizedMaterialParam || (isSlugFabricCollection ? normalizedSlugParam : urlSub);

  const [selectedCategory, setSelectedCategory] = useState(initialCat);
  const [selectedSubcategory, setSelectedSubcategory] = useState(initialSub);
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | 'in' | 'low' | 'out'>('all');
  const [selectedBrandOrFabric, setSelectedBrandOrFabric] = useState<string>('all');
  const [brandSearch, setBrandSearch] = useState('');
  const [minPrice, setMinPrice] = useState<string>('');
  const [maxPrice, setMaxPrice] = useState<string>('');
  const [sortBy, setSortBy] = useState<'newest' | 'price-asc' | 'price-desc' | 'best-selling'>('newest');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [quickViewProduct, setQuickViewProduct] = useState<ProductDoc | null>(null);
  const [searchInput, setSearchInput] = useState(urlQuery);
  const [visibleCount, setVisibleCount] = useState(INITIAL_PRODUCT_BATCH);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    setSelectedCategory(forcedCategory || (isSlugFabricCollection ? 'fabrics' : slug) || 'all');
    setSelectedSubcategory(
      normalizedMaterialParam || (isSlugFabricCollection ? normalizedSlugParam : urlSub)
    );
  }, [forcedCategory, slug, urlSub, normalizedMaterialParam, normalizedSlugParam, isSlugFabricCollection]);

  React.useEffect(() => {
    setSearchInput(urlQuery);
  }, [urlQuery]);

  const isFabricsRoute = mode === 'all' && selectedCategory === 'fabrics';
  const activeFabricCollectionSlug =
    isFabricsRoute && selectedSubcategory !== 'all' ? selectedSubcategory.toLowerCase() : 'all';

  const fabricProductsAll = useMemo(
    () => products.filter(isFabricProduct),
    [products]
  );

  const availableFabricCollections = useMemo(
    () => getAvailableFabricCollections(fabricProductsAll),
    [fabricProductsAll]
  );

  const availableMaterialCollections = useMemo(
    () => availableFabricCollections.filter((c) => PRIMARY_MATERIAL_SLUGS.has(c.meta.slug)),
    [availableFabricCollections]
  );

  const activeCategoryObj = activeCategories.find((c) => c.slug === selectedCategory);
  const subcategoryOptions = (activeCategoryObj?.subcategories || []).filter((s) => s.active);

  const brandFabricOptions = useMemo(() => {
    const counts = new Map<string, number>();
    const sourceProducts = isFabricsRoute ? fabricProductsAll : products;
    for (const p of sourceProducts) {
      const label = isFabricsRoute
        ? (extractFabricProductFacts(p).primaryFabric || p.fabric || '').trim()
        : (p.watchBrand || p.fabric || '').trim();
      if (label) counts.set(label, (counts.get(label) || 0) + 1);
    }
    return Array.from(counts.entries()).filter(([name]) =>
      name.toLowerCase().includes(brandSearch.trim().toLowerCase())
    );
  }, [products, fabricProductsAll, isFabricsRoute, brandSearch]);

  const availabilityCounts = useMemo(() => {
    return {
      in: products.filter(
        (p) =>
          p.isPreOrder ||
          typeof p.stockQuantity !== 'number' ||
          p.stockQuantity > (p.lowStockThreshold || 5)
      ).length,
      low: products.filter(
        (p) =>
          typeof p.stockQuantity === 'number' &&
          p.stockQuantity > 0 &&
          p.stockQuantity <= (p.lowStockThreshold || 5)
      ).length,
      out: products.filter(
        (p) => typeof p.stockQuantity === 'number' && p.stockQuantity <= 0 && !p.isPreOrder
      ).length,
    };
  }, [products]);

  const maxCatalogPrice = useMemo(() => {
    const prices = products.map((p) => (p.salePrice && p.salePrice > 0 ? p.salePrice : p.retailPrice) ?? 0);
    return Math.max(50000, ...prices);
  }, [products]);

  const filteredProducts = useMemo(() => {
    let list = [...products];

    if (mode === 'new-arrivals') {
      list = list.filter((p) => p.isNewArrival || p.featured);
    } else if (mode === 'best-sellers') {
      list = list.filter((p) => (p.salesCount || 0) > 0).sort((a, b) => (b.salesCount || 0) - (a.salesCount || 0));
    } else if (mode === 'sale') {
      list = list.filter((p) => {
        const base = typeof p.retailPrice === 'number' ? p.retailPrice : 0;
        return typeof p.salePrice === 'number' && p.salePrice > 0 && (base === 0 || p.salePrice < base);
      });
    }

    if (selectedCategory !== 'all') {
      list = list.filter((p) => productMatchesCategory(p, selectedCategory));
    }

    if (selectedSubcategory !== 'all') {
      list = list.filter((p) => {
        if (selectedCategory === 'fabrics' || isFabricProduct(p)) {
          return productMatchesFabricCollection(p, selectedSubcategory);
        }
        return p.subcategorySlug === selectedSubcategory || p.categorySlug === selectedSubcategory;
      });
    }

    if (availabilityFilter === 'in') {
      list = list.filter(
        (p) =>
          p.isPreOrder ||
          typeof p.stockQuantity !== 'number' ||
          p.stockQuantity > (p.lowStockThreshold || 5)
      );
    } else if (availabilityFilter === 'low') {
      list = list.filter(
        (p) =>
          typeof p.stockQuantity === 'number' &&
          p.stockQuantity > 0 &&
          p.stockQuantity <= (p.lowStockThreshold || 5)
      );
    } else if (availabilityFilter === 'out') {
      list = list.filter(
        (p) => typeof p.stockQuantity === 'number' && p.stockQuantity <= 0 && !p.isPreOrder
      );
    }

    if (selectedBrandOrFabric !== 'all') {
      list = list.filter((p) => {
        const label =
          isFabricsRoute || isFabricProduct(p)
            ? extractFabricProductFacts(p).primaryFabric || p.fabric || ''
            : p.watchBrand || p.fabric || '';
        return label.trim().toLowerCase() === selectedBrandOrFabric.toLowerCase();
      });
    }

    const minVal = minPrice ? Number(minPrice) : 0;
    const maxVal = maxPrice ? Number(maxPrice) : Infinity;
    list = list.filter((p) => {
      const price = (p.salePrice && p.salePrice > 0 ? p.salePrice : p.retailPrice) ?? 0;
      return price >= minVal && price <= maxVal;
    });

    const q = searchInput.trim();
    if (q) {
      list = fuzzySearchProducts(list, q, list.length || 100).map((m) => m.product);
    }

    if (sortBy === 'price-asc') {
      list.sort(
        (a, b) =>
          ((a.salePrice && a.salePrice > 0 ? a.salePrice : a.retailPrice) ?? 0) -
          ((b.salePrice && b.salePrice > 0 ? b.salePrice : b.retailPrice) ?? 0)
      );
    } else if (sortBy === 'price-desc') {
      list.sort(
        (a, b) =>
          ((b.salePrice && b.salePrice > 0 ? b.salePrice : b.retailPrice) ?? 0) -
          ((a.salePrice && a.salePrice > 0 ? a.salePrice : a.retailPrice) ?? 0)
      );
    } else if (sortBy === 'best-selling') {
      list.sort((a, b) => (b.salesCount || 0) - (a.salesCount || 0));
    }

    return list;
  }, [
    products,
    mode,
    selectedCategory,
    selectedSubcategory,
    availabilityFilter,
    selectedBrandOrFabric,
    minPrice,
    maxPrice,
    searchInput,
    sortBy,
  ]);

  useEffect(() => {
    setVisibleCount(INITIAL_PRODUCT_BATCH);
    setIsLoadingMore(false);
  }, [
    mode,
    selectedCategory,
    selectedSubcategory,
    availabilityFilter,
    selectedBrandOrFabric,
    minPrice,
    maxPrice,
    searchInput,
    sortBy,
  ]);

  const hasMoreProducts = visibleCount < filteredProducts.length;
  const visibleProducts = useMemo(
    () => filteredProducts.slice(0, visibleCount),
    [filteredProducts, visibleCount]
  );

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || !hasMoreProducts || catalogLoading) return;

    let timeoutId: number | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry?.isIntersecting || isLoadingMore) return;
        setIsLoadingMore(true);
        timeoutId = window.setTimeout(() => {
          setVisibleCount((prev) => Math.min(filteredProducts.length, prev + PRODUCT_BATCH_STEP));
          setIsLoadingMore(false);
        }, 260);
      },
      { rootMargin: '220px' }
    );

    observer.observe(sentinel);
    return () => {
      observer.disconnect();
      if (timeoutId) window.clearTimeout(timeoutId);
    };
  }, [hasMoreProducts, catalogLoading, isLoadingMore, filteredProducts.length]);

  const isUr = language === 'ur';

  const fabricCollectionProducts = useMemo(() => {
    if (!isFabricsRoute) return [];
    if (activeFabricCollectionSlug === 'all') return fabricProductsAll;
    return fabricProductsAll.filter((p) =>
      productMatchesFabricCollection(p, activeFabricCollectionSlug)
    );
  }, [isFabricsRoute, fabricProductsAll, activeFabricCollectionSlug]);

  const fabricsSeo = useMemo(() => {
    if (!isFabricsRoute) return null;
    return getFabricCollectionSeo({
      collectionSlug: activeFabricCollectionSlug === 'all' ? 'fabrics' : activeFabricCollectionSlug,
      language,
      productCount: fabricCollectionProducts.length,
    });
  }, [isFabricsRoute, activeFabricCollectionSlug, language, fabricCollectionProducts.length]);

  const fabricsFaqs = useMemo(
    () => (isFabricsRoute ? getFabricsFaqs(availableMaterialCollections, language) : []),
    [isFabricsRoute, availableMaterialCollections, language]
  );

  useEffect(() => {
    if (!isFabricsRoute || !fabricsSeo) return;
    const isFilteredSearch = Boolean(searchInput.trim() || minPrice || maxPrice);
    const shouldNoindex = (!catalogLoading && fabricsSeo.noindex) || isFilteredSearch;
    const jsonLd = buildFabricsCategoryJsonLd({
      canonicalUrl: fabricsSeo.canonicalUrl,
      title: fabricsSeo.h1,
      description: fabricsSeo.description,
      collectionName: fabricsSeo.collectionMeta
        ? isUr
          ? fabricsSeo.collectionMeta.nameUr
          : fabricsSeo.collectionMeta.nameEn
        : undefined,
      collectionSlug: fabricsSeo.collectionMeta?.slug,
      products: fabricCollectionProducts,
      faqs: fabricsFaqs,
    });

    const token = applyRouteSeoMetadata({
      title: fabricsSeo.title,
      description: fabricsSeo.description,
      canonicalUrl: fabricsSeo.canonicalUrl,
      keywords: fabricsSeo.collectionMeta
        ? ['unstitched fabric online Pakistan', fabricsSeo.collectionMeta.targetKeyword]
        : ['unstitched fabric online Pakistan', 'buy unstitched fabric online Pakistan'],
      robots: shouldNoindex ? 'noindex, follow' : 'index, follow',
      ogType: 'website',
      jsonLd,
    });

    return () => {
      clearRouteSeoMetadata(token, language);
    };
  }, [
    isFabricsRoute,
    fabricsSeo,
    fabricsFaqs,
    fabricCollectionProducts,
    catalogLoading,
    searchInput,
    minPrice,
    maxPrice,
    language,
    isUr,
  ]);

  const pageTitle =
    mode === 'new-arrivals'
      ? t('newArrivals')
      : mode === 'best-sellers'
      ? t('bestSellers')
      : mode === 'sale'
      ? t('flashSales')
      : isFabricsRoute && fabricsSeo
      ? fabricsSeo.h1
      : activeCategoryObj
      ? isUr && activeCategoryObj.nameUr
        ? activeCategoryObj.nameUr
        : activeCategoryObj.nameEn
      : isUr
      ? 'مصنوعات'
      : 'Products';

  return (
    <div className="bg-[#F8F9FB] dark:bg-[#0F1419] min-h-[80vh]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {isFabricsRoute && fabricsSeo && (
          <nav aria-label="Breadcrumb" className="text-xs text-[#64748B] flex flex-wrap items-center gap-1.5">
            <Link to="/" className="hover:text-[#1E242B] dark:hover:text-white">
              {isUr ? 'ہوم' : 'Home'}
            </Link>
            <span>/</span>
            {fabricsSeo.collectionMeta ? (
              <>
                <Link to="/fabrics" className="hover:text-[#1E242B] dark:hover:text-white">
                  {isUr ? 'ان سٹچڈ فیبرکس' : 'Fabrics'}
                </Link>
                <span>/</span>
                <span className="text-[#1E242B] dark:text-white font-medium">
                  {isUr ? fabricsSeo.collectionMeta.nameUr : fabricsSeo.collectionMeta.nameEn}
                </span>
              </>
            ) : (
              <span className="text-[#1E242B] dark:text-white font-medium">
                {isUr ? 'ان سٹچڈ فیبرکس' : 'Fabrics'}
              </span>
            )}
          </nav>
        )}

        {/* Top Title Header Row */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-baseline gap-4">
            <h1 className="text-2xl sm:text-3xl font-semibold text-[#1E242B] dark:text-white tracking-tight">
              {pageTitle}
            </h1>
            <select
              value={selectedCategory}
              onChange={(e) => {
                setSelectedCategory(e.target.value);
                setSelectedSubcategory('all');
              }}
              aria-label={isUr ? 'کیٹیگری فلٹر' : 'Category quick filter'}
              className="text-xs font-medium text-[#475569] dark:text-[#94A3B8] bg-transparent border border-[#E5E7EB] dark:border-[#26313E] rounded-lg px-2.5 py-1.5"
            >
              <option value="all">
                {isUr ? `تمام مصنوعات (${products.length})` : `All products (${products.length})`}
              </option>
              {activeCategories.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {isUr && c.nameUr ? c.nameUr : c.nameEn}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute start-3 top-2.5 text-[#64748B]" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={isUr ? 'پروڈکٹ یا کوڈ تلاش کریں...' : 'Search products or code...'}
                className="ps-8 pe-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24] w-48 sm:w-64"
              />
            </div>

            {isAnyStaff && (
              <Link
                to="/admin"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#1E242B] text-white hover:bg-[#F06A28] transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isUr ? 'نئی پروڈکٹ شامل کریں' : 'Add product'}</span>
              </Link>
            )}
          </div>
        </div>

        {isFabricsRoute && fabricsSeo && (
          <div className="space-y-3 border-b border-[#E5E7EB] dark:border-[#26313E] pb-5">
            <p className="text-sm text-[#475569] dark:text-[#94A3B8] max-w-3xl leading-relaxed">
              {fabricsSeo.intro}
            </p>
            {availableFabricCollections.length > 0 && (
              <div aria-label={isUr ? 'دستیاب فیبرک کلیکشنز' : 'Available fabric collections'} className="flex flex-wrap items-center gap-2">
                <Link
                  to="/fabrics"
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    activeFabricCollectionSlug === 'all'
                      ? 'bg-[#1E242B] text-white border-[#1E242B] dark:bg-white dark:text-[#0F1419]'
                      : 'bg-white dark:bg-[#161D24] text-[#475569] dark:text-[#94A3B8] border-[#E5E7EB] dark:border-[#26313E] hover:border-[#F06A28]'
                  }`}
                >
                  {isUr ? `تمام فیبرکس (${fabricProductsAll.length})` : `All Fabrics (${fabricProductsAll.length})`}
                </Link>
                {availableFabricCollections.map(({ meta, count }) => {
                  const isActiveCol = activeFabricCollectionSlug === meta.slug;
                  return (
                    <Link
                      key={meta.slug}
                      to={`/fabrics/${meta.slug}`}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        isActiveCol
                          ? 'bg-[#F06A28] text-white border-[#F06A28]'
                          : 'bg-white dark:bg-[#161D24] text-[#475569] dark:text-[#94A3B8] border-[#E5E7EB] dark:border-[#26313E] hover:border-[#F06A28]'
                      }`}
                    >
                      {isUr ? `${meta.nameUr} (${count})` : `${meta.nameEn} (${count})`}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Main 2-Column Sidebar + Product Grid (Screenshot 2) */}
        <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-6 items-start">
          {/* Left Filter Sidebar */}
          <aside className="space-y-4">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E]">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{isUr ? 'فلٹر' : 'Filter'}</span>
            </div>

            <div className="p-4 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-5 text-xs">
              {/* Category List */}
              <div className="space-y-2">
                <p className="font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'کیٹیگری' : 'Category'}
                </p>
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCategory('all');
                      setSelectedSubcategory('all');
                    }}
                    className={`w-full flex items-center justify-between py-1 text-start ${
                      selectedCategory === 'all' ? 'font-semibold text-[#F06A28]' : 'text-[#475569] dark:text-[#94A3B8]'
                    }`}
                  >
                    <span>{isUr ? 'سب' : 'All'}</span>
                    <span dir="ltr" className="px-1.5 py-0.5 rounded bg-[#F4F2EE] dark:bg-[#1A222B] text-[10px] font-mono-tabular">
                      {products.length}
                    </span>
                  </button>
                  {activeCategories.map((cat) => {
                    const count = products.filter((p) => productMatchesCategory(p, cat.slug)).length;
                    return (
                      <button
                        key={cat.slug}
                        type="button"
                        onClick={() => {
                          setSelectedCategory(cat.slug);
                          setSelectedSubcategory('all');
                        }}
                        className={`w-full flex items-center justify-between py-1 text-start ${
                          selectedCategory === cat.slug
                            ? 'font-semibold text-[#F06A28]'
                            : 'text-[#475569] dark:text-[#94A3B8]'
                        }`}
                      >
                        <span>{isUr && cat.nameUr ? cat.nameUr : cat.nameEn}</span>
                        <span dir="ltr" className="px-1.5 py-0.5 rounded bg-[#F4F2EE] dark:bg-[#1A222B] text-[10px] font-mono-tabular">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Subcategories if category selected */}
              {subcategoryOptions.length > 0 && (
                <div className="space-y-2 pt-3 border-t border-[#E5E7EB] dark:border-[#26313E]">
                  <p className="font-semibold text-[#1E242B] dark:text-white">
                    {isUr ? 'ذیلی کیٹیگری' : 'Subcategory'}
                  </p>
                  <select
                    value={selectedSubcategory}
                    onChange={(e) => setSelectedSubcategory(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419]"
                  >
                    <option value="all">{isUr ? 'تمام ذیلی کیٹیگریز' : 'All Subcategories'}</option>
                    {subcategoryOptions.map((s) => (
                      <option key={s.slug} value={s.slug}>
                        {isUr && s.nameUr ? s.nameUr : s.nameEn}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Availability */}
              <div className="space-y-2 pt-3 border-t border-[#E5E7EB] dark:border-[#26313E]">
                <p className="font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'دستیابی' : 'Availability'}
                </p>
                {(
                  [
                    { id: 'in', label: isUr ? 'اسٹاک میں دستیاب' : 'In stock', count: availabilityCounts.in },
                    { id: 'low', label: isUr ? 'کم اسٹاک' : 'Low stock', count: availabilityCounts.low },
                    { id: 'out', label: isUr ? 'اسٹاک ختم' : 'Out of stock', count: availabilityCounts.out },
                  ] as const
                ).map((item) => (
                  <label key={item.id} className="flex items-center justify-between cursor-pointer text-[#475569] dark:text-[#94A3B8]">
                    <span className="inline-flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={availabilityFilter === item.id}
                        onChange={() =>
                          setAvailabilityFilter((prev) => (prev === item.id ? 'all' : item.id))
                        }
                      />
                      <span>{item.label}</span>
                    </span>
                    <span dir="ltr" className="px-1.5 py-0.5 rounded bg-[#F4F2EE] dark:bg-[#1A222B] text-[10px] font-mono-tabular">
                      {item.count}
                    </span>
                  </label>
                ))}
              </div>

              {/* Price Range */}
              <div className="space-y-2.5 pt-3 border-t border-[#E5E7EB] dark:border-[#26313E]">
                <p className="font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'قیمت (روپے)' : 'Price (PKR)'}
                </p>
                <input
                  type="range"
                  dir="ltr"
                  min={0}
                  max={maxCatalogPrice}
                  step={500}
                  value={maxPrice ? Number(maxPrice) : maxCatalogPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                  className="w-full accent-[#1E242B] dark:accent-[#F06A28]"
                />
                <div className="grid grid-cols-2 gap-2" dir="ltr">
                  <input
                    type="number"
                    min={0}
                    value={minPrice}
                    onChange={(e) => setMinPrice(e.target.value)}
                    placeholder="PKR 0"
                    className="px-2 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular"
                  />
                  <input
                    type="number"
                    min={0}
                    value={maxPrice}
                    onChange={(e) => setMaxPrice(e.target.value)}
                    placeholder={`PKR ${maxCatalogPrice}`}
                    className="px-2 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular"
                  />
                </div>
              </div>

              {/* Fabric / Brand Filter */}
              {brandFabricOptions.length > 0 && (
                <div className="space-y-2 pt-3 border-t border-[#E5E7EB] dark:border-[#26313E]">
                  <p className="font-semibold text-[#1E242B] dark:text-white">
                    {isUr ? 'کپڑا / برانڈ' : 'Fabric / Brand'}
                  </p>
                  <input
                    type="text"
                    value={brandSearch}
                    onChange={(e) => setBrandSearch(e.target.value)}
                    placeholder={isUr ? 'کپڑا یا برانڈ تلاش کریں' : 'Search fabric or brand'}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                  />
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {brandFabricOptions.map(([name, count]) => (
                      <label key={name} className="flex items-center justify-between cursor-pointer text-[#475569] dark:text-[#94A3B8]">
                        <span className="inline-flex items-center gap-2 truncate">
                          <input
                            type="checkbox"
                            checked={selectedBrandOrFabric === name}
                            onChange={() =>
                              setSelectedBrandOrFabric((prev) => (prev === name ? 'all' : name))
                            }
                          />
                          <span className="truncate">{name}</span>
                        </span>
                        <span dir="ltr" className="px-1.5 py-0.5 rounded bg-[#F4F2EE] dark:bg-[#1A222B] text-[10px] font-mono-tabular">
                          {count}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {(selectedCategory !== 'all' ||
                availabilityFilter !== 'all' ||
                selectedBrandOrFabric !== 'all' ||
                minPrice ||
                maxPrice ||
                searchInput) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('all');
                    setSelectedSubcategory('all');
                    setAvailabilityFilter('all');
                    setSelectedBrandOrFabric('all');
                    setMinPrice('');
                    setMaxPrice('');
                    setSearchInput('');
                  }}
                  className="w-full py-1.5 text-[11px] font-semibold text-[#F06A28] hover:underline"
                >
                  {isUr ? 'تمام فلٹرز صاف کریں' : 'Clear All Filters'}
                </button>
              )}
            </div>
          </aside>

          {/* Right Product Grid Area */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                {isUr ? (
                  <>
                    کل <span dir="ltr" className="font-mono-tabular">{filteredProducts.length}</span> میں سے{' '}
                    <span dir="ltr" className="font-mono-tabular">{visibleProducts.length > 0 ? `1–${visibleProducts.length}` : 0}</span>{' '}
                    مصنوعات دکھائی جا رہی ہیں
                  </>
                ) : (
                  <>
                    Showing {visibleProducts.length > 0 ? `1–${visibleProducts.length}` : 0} of{' '}
                    {filteredProducts.length} products
                  </>
                )}
              </p>

              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24] p-0.5">
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    aria-label={isUr ? 'گرڈ ویو' : 'Grid View'}
                    className={`p-1.5 rounded-md ${viewMode === 'grid' ? 'bg-[#F4F2EE] dark:bg-[#1A222B] text-[#1E242B] dark:text-white' : 'text-[#64748B]'}`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    aria-label={isUr ? 'لسٹ ویو' : 'List View'}
                    className={`p-1.5 rounded-md ${viewMode === 'list' ? 'bg-[#F4F2EE] dark:bg-[#1A222B] text-[#1E242B] dark:text-white' : 'text-[#64748B]'}`}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                </div>

                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24]"
                >
                  <option value="newest">{isUr ? 'ترتیب: تازہ ترین' : 'Sort by: Newest'}</option>
                  <option value="price-asc">{isUr ? 'قیمت: کم سے زیادہ' : 'Price: Low to High'}</option>
                  <option value="price-desc">{isUr ? 'قیمت: زیادہ سے کم' : 'Price: High to Low'}</option>
                  <option value="best-selling">{isUr ? 'سب سے زیادہ فروخت ہونے والی' : 'Best Selling'}</option>
                </select>
              </div>
            </div>

            {catalogLoading ? (
              viewMode === 'list' ? (
                <div className="space-y-3">
                  {[1, 2, 3, 4].map((i) => (
                    <ProductCardSkeleton key={i} layout="list" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                    <ProductCardSkeleton key={i} layout="grid" />
                  ))}
                </div>
              )
            ) : filteredProducts.length === 0 ? (
              <div className="p-12 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-center space-y-3">
                <h2 className="font-display text-2xl font-semibold">
                  {products.length === 0
                    ? t('emptyCatalogTitle')
                    : isUr
                    ? 'کوئی مماثل پروڈکٹ نہیں ملی'
                    : 'No Matching Products'}
                </h2>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8] max-w-md mx-auto">
                  {products.length === 0
                    ? t('emptyCatalogDesc')
                    : isUr
                    ? 'برائے مہربانی کیٹیگری، دستیابی یا قیمت کے فلٹرز تبدیل کر کے دیکھیں۔'
                    : 'Try adjusting your category, availability, or price filters.'}
                </p>
                {products.length === 0 && isAnyStaff && (
                  <Link
                    to="/admin"
                    className="inline-block px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#1E242B] text-white"
                  >
                    {t('openAdminCatalog')}
                  </Link>
                )}
                {products.length > 0 && isFabricsRoute && activeFabricCollectionSlug !== 'all' && (
                  <Link
                    to="/fabrics"
                    className="inline-block px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] transition-colors"
                  >
                    {isUr ? 'تمام دستیاب فیبرکس دیکھیں' : 'Browse All Available Fabrics'}
                  </Link>
                )}
              </div>
            ) : viewMode === 'list' ? (
              <div className="space-y-3">
                {visibleProducts.map((p) => (
                  <ProductCard key={p.id} product={p} layout="list" onQuickView={setQuickViewProduct} />
                ))}
                {isLoadingMore &&
                  [1, 2].map((i) => <ProductCardSkeleton key={`more-list-${i}`} layout="list" />)}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {visibleProducts.map((p) => (
                  <ProductCard key={p.id} product={p} layout="grid" onQuickView={setQuickViewProduct} />
                ))}
                {isLoadingMore &&
                  [1, 2, 3, 4].map((i) => <ProductCardSkeleton key={`more-grid-${i}`} layout="grid" />)}
              </div>
            )}

            {!catalogLoading && hasMoreProducts && (
              <div ref={loadMoreSentinelRef} className="pt-4 flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setVisibleCount((prev) =>
                      Math.min(filteredProducts.length, prev + PRODUCT_BATCH_STEP)
                    )
                  }
                  className="px-5 py-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24] text-[#1E242B] dark:text-white hover:border-[#F06A28] hover:text-[#F06A28] transition-colors"
                >
                  {isUr
                    ? `مزید دیکھیں (${filteredProducts.length - visibleProducts.length} باقی)`
                    : `Load More (${filteredProducts.length - visibleProducts.length} remaining)`}
                </button>
              </div>
            )}
          </div>
        </div>

        {isFabricsRoute && fabricsFaqs.length > 0 && (
          <section
            aria-labelledby="fabrics-faq-heading"
            className="pt-8 mt-6 border-t border-[#E5E7EB] dark:border-[#26313E] space-y-4"
          >
            <div className="space-y-1">
              <h2
                id="fabrics-faq-heading"
                className="font-display text-xl sm:text-2xl font-semibold text-[#1E242B] dark:text-white"
              >
                {isUr
                  ? 'ان سٹچڈ فیبرکس خریداری گائیڈ اور عام سوالات'
                  : 'Unstitched Fabric Shopping Guide & FAQs'}
              </h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                {isUr
                  ? 'دستیاب کپڑوں، 2 پیس اور 3 پیس تفصیلات، ٹی سی ایس کیش آن ڈلیوری اور ریٹرن پالیسی سے متعلق اہم معلومات۔'
                  : 'Answers about available unstitched fabrics, suit pieces, TCS Cash on Delivery, and returns in Pakistan.'}
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {fabricsFaqs.map((faq) => (
                <details
                  key={faq.question}
                  className="rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] p-4 group"
                >
                  <summary className="text-xs sm:text-sm font-semibold text-[#1E242B] dark:text-white cursor-pointer list-none flex items-center justify-between gap-2">
                    <span>{faq.question}</span>
                    <span className="text-[#F06A28] text-base leading-none">+</span>
                  </summary>
                  <p className="mt-2.5 text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                    {faq.answer}
                  </p>
                </details>
              ))}
            </div>
          </section>
        )}
      </div>

      {quickViewProduct && (
        <Suspense fallback={null}>
          <QuickViewModal product={quickViewProduct} onClose={() => setQuickViewProduct(null)} />
        </Suspense>
      )}
    </div>
  );
};
