import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Layers, Pin } from 'lucide-react';
import { productMatchesCategory, useApp } from '../contexts/AppContext';
import type { CategoryDoc } from '../types/nikzorah';

function resolveCategoryPath(slug: string): string {
  if (slug === 'fabrics' || slug === 'watches') return `/${slug}`;
  return `/categories/${slug}`;
}

function resolveCategoryImage(cat: CategoryDoc): string {
  if (cat.imageUrl?.trim()) return cat.imageUrl.trim();
  if (cat.bannerUrl?.trim()) return cat.bannerUrl.trim();
  if (cat.slug === 'watches' || cat.filterProfile === 'watches') {
    return '/src/assets/images/nikzorah_studio_watch_1795620199192.jpg';
  }
  if (cat.slug === 'fabrics' || cat.filterProfile === 'fabrics') {
    return '/src/assets/images/nikzorah_studio_fabrics_1795620182206.jpg';
  }
  return '/src/assets/images/nikzorah_heritage_loom_1795614458485.jpg';
}

const CollectionCardImage: React.FC<{
  src: string;
  alt: string;
  fallbackTitle: string;
  aspectClass?: string;
}> = ({ src, alt, fallbackTitle, aspectClass = 'aspect-[4/3]' }) => {
  const [failed, setFailed] = useState(false);

  return (
    <div className={`${aspectClass} bg-[#F4F2EE] dark:bg-[#1A222B] overflow-hidden relative`}>
      {!failed ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-105"
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-br from-[#F4F2EE] via-[#EDE9E1] to-[#E5DFD5] dark:from-[#161D24] dark:via-[#1A222B] dark:to-[#11171E]">
          <Layers className="w-7 h-7 text-[#64748B] dark:text-[#94A3B8] mb-2" />
          <span className="font-display text-lg font-semibold text-[#1E242B] dark:text-white">
            {fallbackTitle}
          </span>
        </div>
      )}
    </div>
  );
};

export const FeaturedCollections: React.FC = () => {
  const {
    featuredCategories,
    products,
    publicSettings,
    language,
    isAnyStaff,
    t,
  } = useApp();

  const items = useMemo(() => {
    return featuredCategories.map((cat) => {
      const title = language === 'ur' && cat.nameUr ? cat.nameUr : cat.nameEn;
      const description =
        language === 'ur' && cat.descriptionUr
          ? cat.descriptionUr
          : cat.descriptionEn ||
            (language === 'ur'
              ? 'نک زورا کی منتخب اور معیاری کلیکشن دیکھیں۔'
              : 'Explore curated NikZorah essentials crafted for lasting elegance.');
      const productCount = products.filter((p) => productMatchesCategory(p, cat.slug)).length;
      const activeSubcategories = (cat.subcategories || [])
        .filter((sub) => sub.active)
        .slice(0, 3);
      return {
        category: cat,
        title,
        description,
        image: resolveCategoryImage(cat),
        to: resolveCategoryPath(cat.slug),
        productCount,
        activeSubcategories,
      };
    });
  }, [featuredCategories, language, products]);

  if (items.length === 0) {
    return null;
  }

  const isSingle = items.length === 1;
  const gridClass =
    items.length === 2
      ? 'grid-cols-1 md:grid-cols-2 max-w-5xl mx-auto'
      : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3';

  const heading =
    (language === 'ur'
      ? publicSettings.featuredCollectionsTitleUr
      : publicSettings.featuredCollectionsTitleEn)?.trim() || t('featuredCategories');

  const subtitle =
    language === 'ur'
      ? 'ایڈمن کی جانب سے منتخب کردہ خاص کیٹیگریز کے ساتھ فوری اور آسان براؤزنگ'
      : 'Curated departments pinned for effortless discovery across signature fabrics and timepieces.';

  const ArrowIcon = language === 'ur' ? ArrowLeft : ArrowRight;

  return (
    <section
      aria-labelledby="featured-collections-heading"
      className="max-w-7xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-10"
    >
      {/* Editorial Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5E7EB] dark:border-[#26313E] pb-6">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-[11px] uppercase tracking-[0.2em] font-medium text-[#64748B] dark:text-[#94A3B8]">
            {language === 'ur' ? 'منتخب کیٹیگریز' : 'Curated Departments'}
          </p>
          <h2
            id="featured-collections-heading"
            className="font-display text-2xl sm:text-3xl lg:text-4xl font-semibold tracking-tight text-[#1E242B] dark:text-white"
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

      {/* Curated Showcase Grid */}
      {isSingle ? (
        <article className="group grid grid-cols-1 md:grid-cols-2 items-stretch rounded-xl overflow-hidden border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24] shadow-xs hover:shadow-md transition-all duration-200 max-w-5xl mx-auto">
          <Link to={items[0].to} className="block overflow-hidden">
            <CollectionCardImage
              src={items[0].image}
              alt={items[0].title}
              fallbackTitle={items[0].title}
              aspectClass="aspect-[4/3] md:aspect-auto md:h-full md:min-h-[340px]"
            />
          </Link>
          <div className="p-7 sm:p-10 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <p className="font-mono-tabular text-xs text-[#64748B] dark:text-[#94A3B8]">
                01
                {items[0].productCount > 0 && (
                  <>
                    {' · '}
                    {items[0].productCount}{' '}
                    {language === 'ur' ? 'مصنوعات' : items[0].productCount === 1 ? 'Item' : 'Items'}
                  </>
                )}
              </p>
              <Link to={items[0].to} className="block">
                <h3 className="font-display text-2xl sm:text-3xl font-semibold text-[#1E242B] dark:text-white group-hover:text-[#F06A28] transition-colors">
                  {items[0].title}
                </h3>
              </Link>
              <p className="text-sm text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                {items[0].description}
              </p>
              {items[0].activeSubcategories.length > 0 && (
                <div className="pt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  {items[0].activeSubcategories.map((sub, subIdx) => (
                    <React.Fragment key={sub.slug}>
                      {subIdx > 0 && <span aria-hidden="true">·</span>}
                      <Link
                        to={`${items[0].to}?sub=${encodeURIComponent(sub.slug)}`}
                        className="hover:text-[#F06A28] hover:underline underline-offset-4 transition-colors"
                      >
                        {language === 'ur' && sub.nameUr ? sub.nameUr : sub.nameEn}
                      </Link>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>
            <div className="pt-4 border-t border-[#E5E7EB] dark:border-[#26313E]">
              <Link
                to={items[0].to}
                className="inline-flex items-center gap-2 text-xs font-semibold text-[#1E242B] dark:text-white group-hover:text-[#F06A28] transition-colors"
              >
                <span>{language === 'ur' ? `${items[0].title} دیکھیں` : `Explore ${items[0].title}`}</span>
                <ArrowIcon className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-1" />
              </Link>
            </div>
          </div>
        </article>
      ) : (
        <div className={`grid ${gridClass} gap-6 lg:gap-8`}>
          {items.map((item, idx) => (
            <article
              key={item.category.slug}
              className="group flex flex-col rounded-xl overflow-hidden border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24] shadow-xs hover:shadow-md transition-all duration-200 hover:-translate-y-0.5"
            >
              <Link to={item.to} className="block overflow-hidden">
                <CollectionCardImage
                  src={item.image}
                  alt={item.title}
                  fallbackTitle={item.title}
                />
              </Link>

              <div className="p-6 flex-1 flex flex-col justify-between gap-5">
                <div className="space-y-2">
                  <p className="font-mono-tabular text-xs text-[#64748B] dark:text-[#94A3B8]">
                    {String(idx + 1).padStart(2, '0')}
                    {item.productCount > 0 && (
                      <>
                        {' · '}
                        {item.productCount}{' '}
                        {language === 'ur' ? 'مصنوعات' : item.productCount === 1 ? 'Item' : 'Items'}
                      </>
                    )}
                  </p>

                  <Link to={item.to} className="block">
                    <h3 className="font-display text-xl sm:text-2xl font-semibold text-[#1E242B] dark:text-white group-hover:text-[#F06A28] transition-colors">
                      {item.title}
                    </h3>
                  </Link>

                  <p className="text-sm text-[#475569] dark:text-[#94A3B8] leading-relaxed line-clamp-2">
                    {item.description}
                  </p>

                  {item.activeSubcategories.length > 0 && (
                    <div className="pt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                      {item.activeSubcategories.map((sub, subIdx) => (
                        <React.Fragment key={sub.slug}>
                          {subIdx > 0 && <span aria-hidden="true">·</span>}
                          <Link
                            to={`${item.to}?sub=${encodeURIComponent(sub.slug)}`}
                            className="hover:text-[#F06A28] hover:underline underline-offset-4 transition-colors"
                          >
                            {language === 'ur' && sub.nameUr ? sub.nameUr : sub.nameEn}
                          </Link>
                        </React.Fragment>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-3.5 border-t border-[#E5E7EB]/80 dark:border-[#26313E] flex items-center justify-between">
                  <Link
                    to={item.to}
                    className="inline-flex items-center gap-2 text-xs font-semibold text-[#1E242B] dark:text-white group-hover:text-[#F06A28] transition-colors"
                  >
                    <span>{language === 'ur' ? 'کلیکشن دیکھیں' : `Explore ${item.title}`}</span>
                    <ArrowIcon className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-1" />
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
