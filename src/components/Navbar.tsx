import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Search,
  ShoppingBag,
  Heart,
  User as UserIcon,
  Menu,
  X,
  Sun,
  Moon,
  ShieldCheck,
  Languages,
  ChevronDown,
  MessageCircle,
  ArrowRight,
} from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { BrandLogo } from './BrandLogo';
import { SafeImage } from './SafeImage';
import { buildWhatsAppUrl } from './WhatsAppButton';
import { fuzzySearchProducts } from '../lib/fuzzySearch';
import { getLocalizedProductTitle, getProductCardThumbUrl } from '../lib/i18nHelpers';

export const Navbar: React.FC = () => {
  const {
    language,
    setLanguage,
    theme,
    toggleTheme,
    t,
    user,
    isAnyStaff,
    activeCategories,
    products,
    cart,
    wishlistIds,
    publicSettings,
    setCartDrawerOpen,
    searchHistory,
    addSearchHistory,
  } = useApp();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [mobileCategoriesOpen, setMobileCategoriesOpen] = useState(true);
  const [searchFocused, setSearchFocused] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const desktopSearchRef = useRef<HTMLDivElement | null>(null);
  const navigate = useNavigate();

  const totalBagItems = cart.reduce((sum, item) => sum + (Number(item?.quantity) || 0), 0);

  const searchSuggestions = useMemo(() => {
    if (!searchText.trim()) return [];
    return fuzzySearchProducts(products, searchText, 6);
  }, [products, searchText]);

  useEffect(() => {
    setHighlightedIndex(-1);
  }, [searchText]);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (desktopSearchRef.current && !desktopSearchRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (highlightedIndex >= 0 && searchSuggestions[highlightedIndex]) {
      const chosen = searchSuggestions[highlightedIndex].product;
      addSearchHistory(chosen.nameEn);
      setSearchFocused(false);
      setMobileSearchOpen(false);
      navigate(`/product/${chosen.id}`);
      return;
    }
    const q = searchText.trim();
    if (!q) return;
    addSearchHistory(q);
    setSearchFocused(false);
    setMobileSearchOpen(false);
    navigate(`/search?q=${encodeURIComponent(q)}`);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setSearchFocused(false);
      setMobileSearchOpen(false);
      return;
    }
    if (searchSuggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % searchSuggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev <= 0 ? searchSuggestions.length - 1 : prev - 1));
    }
  };

  const getCategoryPath = (slug: string) =>
    slug === 'fabrics' || slug === 'watches' ? `/${slug}` : `/categories/${slug}`;

  const renderSuggestionsPanel = (isMobile = false) => {
    const trimmed = searchText.trim();
    const showRecent = !trimmed && searchHistory.length > 0;
    const showEmpty = trimmed.length > 0 && searchSuggestions.length === 0;
    if (!trimmed && !showRecent) return null;

    return (
      <div
        className={`${
          isMobile
            ? 'mt-2.5'
            : 'absolute start-0 end-0 top-full mt-2 z-50 shadow-2xl'
        } rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24] overflow-hidden`}
      >
        {searchSuggestions.length > 0 && (
          <div className="divide-y divide-[#E5E7EB] dark:divide-[#26313E] max-h-80 overflow-y-auto">
            {searchSuggestions.map(({ product: item, matchedField }, idx) => {
              const activeRow = idx === highlightedIndex;
              const title = getLocalizedProductTitle(item, language);
              return (
                <Link
                  key={item.id}
                  to={`/product/${item.id}`}
                  onClick={() => {
                    addSearchHistory(item.nameEn);
                    setSearchFocused(false);
                    setMobileSearchOpen(false);
                  }}
                  className={`flex items-center gap-3 p-2.5 transition-colors ${
                    activeRow
                      ? 'bg-[#FFF7ED] dark:bg-[#1E293B]'
                      : 'hover:bg-[#F8F9FB] dark:hover:bg-[#1A222B]'
                  }`}
                >
                  <SafeImage
                    src={getProductCardThumbUrl(item) || item.images?.[0]}
                    alt={title}
                    className="w-10 h-12 object-cover rounded shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-[#1E242B] dark:text-white truncate">
                      {title}
                    </p>
                    <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] font-mono-tabular truncate">
                      {[item.code, item.categorySlug, `${matchedField} ${language === 'ur' ? 'میچ' : 'match'}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <span className="text-xs font-mono-tabular font-semibold text-[#1E242B] dark:text-white shrink-0">
                    {((item.salePrice && item.salePrice > 0 ? item.salePrice : item.retailPrice) ?? 0) > 0
                      ? `PKR ${((item.salePrice && item.salePrice > 0 ? item.salePrice : item.retailPrice) ?? 0).toLocaleString()}`
                      : language === 'ur'
                      ? 'قیمت کے لیے رابطہ'
                      : 'On Request'}
                  </span>
                </Link>
              );
            })}
            <button
              type="button"
              onClick={() => {
                addSearchHistory(trimmed);
                setSearchFocused(false);
                setMobileSearchOpen(false);
                navigate(`/search?q=${encodeURIComponent(trimmed)}`);
              }}
              className="w-full px-3 py-2 text-[11px] font-semibold text-[#F06A28] bg-[#F8F9FB] dark:bg-[#0F1419] hover:underline flex items-center justify-between"
            >
              <span>
                {language === 'ur'
                  ? `"${trimmed}" کے تمام مماثل نتائج دیکھیں`
                  : `View all matching results for "${trimmed}"`}
              </span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {showEmpty && (
          <div className="p-4 text-center text-xs text-[#64748B] dark:text-[#94A3B8]">
            {language === 'ur'
              ? `"${trimmed}" سے مطابقت رکھنے والی کوئی پروڈکٹ نہیں ملی۔ کپڑا، برانڈ یا SKU آزمائیں۔`
              : `No products matched "${trimmed}". Try fabric, brand, or SKU.`}
          </div>
        )}

        {showRecent && (
          <div className="p-3 space-y-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
              {t('recentSearches')}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {searchHistory.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => {
                    setSearchText(term);
                    setSearchFocused(false);
                    setMobileSearchOpen(false);
                    navigate(`/search?q=${encodeURIComponent(term)}`);
                  }}
                  className="px-2.5 py-1 rounded-md bg-[#F4F2EE] dark:bg-[#1A222B] hover:bg-[#E5E7EB] text-[11px] text-[#1E242B] dark:text-slate-200"
                >
                  {term}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#0F1419]/95 backdrop-blur-md border-b border-[#E5E7EB] dark:border-[#26313E]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Left: Brand */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label="Toggle Menu"
            className="lg:hidden p-2 rounded-lg text-[#1E242B] dark:text-[#F1F5F9] hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <Link to="/" aria-label="NikZorah Home">
            <BrandLogo size="md" />
          </Link>
        </div>

        {/* Center: Clean 4 links — Home, Categories, Contact, About */}
        <nav className="hidden lg:flex items-center gap-6 text-[13px] font-medium text-[#475569] dark:text-[#94A3B8] shrink-0">
          <Link
            to="/"
            className="hover:text-[#1E242B] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {t('navHome')}
          </Link>

          <div
            className="relative"
            onMouseEnter={() => setCategoriesOpen(true)}
            onMouseLeave={() => setCategoriesOpen(false)}
          >
            <button
              type="button"
              onClick={() => setCategoriesOpen((prev) => !prev)}
              aria-expanded={categoriesOpen}
              className="inline-flex items-center gap-1 py-2 hover:text-[#1E242B] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <span>{t('navCategories')}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  categoriesOpen ? 'rotate-180 text-[#F06A28]' : ''
                }`}
              />
            </button>

            {categoriesOpen && (
              <div className="absolute start-0 top-full pt-1 z-50">
                <div className="w-[440px] p-5 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] shadow-xl space-y-4">
                  <div className="flex items-center justify-between border-b border-[#E5E7EB] dark:border-[#26313E] pb-3">
                    <Link
                      to="/shop"
                      onClick={() => setCategoriesOpen(false)}
                      className="text-xs font-semibold text-[#F06A28] hover:underline"
                    >
                      {t('navShop')} →
                    </Link>
                    <div className="flex items-center gap-3 text-[11px]">
                      <Link
                        to="/new-arrivals"
                        onClick={() => setCategoriesOpen(false)}
                        className="hover:text-[#1E242B] dark:hover:text-white"
                      >
                        {t('navNewArrivals')}
                      </Link>
                      <Link
                        to="/best-sellers"
                        onClick={() => setCategoriesOpen(false)}
                        className="hover:text-[#1E242B] dark:hover:text-white"
                      >
                        {t('bestSellers')}
                      </Link>
                      <Link
                        to="/sale"
                        onClick={() => setCategoriesOpen(false)}
                        className="hover:text-[#1E242B] dark:hover:text-white"
                      >
                        {t('navSale')}
                      </Link>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4 max-h-72 overflow-y-auto pr-1">
                    {activeCategories.map((cat) => {
                      const activeSubs = (cat.subcategories || []).filter((s) => s.active);
                      return (
                        <div key={cat.slug} className="space-y-2">
                          <Link
                            to={getCategoryPath(cat.slug)}
                            onClick={() => setCategoriesOpen(false)}
                            className="block text-xs font-semibold text-[#1E242B] dark:text-white hover:text-[#F06A28]"
                          >
                            {language === 'ur' && cat.nameUr ? cat.nameUr : cat.nameEn}
                          </Link>
                          {activeSubs.length > 0 && (
                            <ul className="space-y-1">
                              {activeSubs.slice(0, 7).map((sub) => (
                                <li key={sub.slug}>
                                  <Link
                                    to={`${getCategoryPath(cat.slug)}?sub=${encodeURIComponent(sub.slug)}`}
                                    onClick={() => setCategoriesOpen(false)}
                                    className="block text-[11px] text-[#64748B] dark:text-[#94A3B8] hover:text-[#F06A28] transition-colors"
                                  >
                                    {language === 'ur' && sub.nameUr ? sub.nameUr : sub.nameEn}
                                  </Link>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#26313E] flex items-center justify-end text-[11px]">
                    <a
                      href={buildWhatsAppUrl(publicSettings.whatsappNumber)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#25D366] hover:underline"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>{t('whatsappButton')}</span>
                    </a>
                  </div>
                </div>
              </div>
            )}
          </div>

          <Link
            to="/contact"
            className="hover:text-[#1E242B] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {t('navContact')}
          </Link>

          <Link
            to="/about"
            className="hover:text-[#1E242B] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {t('navAbout')}
          </Link>
        </nav>

        {/* Inline Fuzzy Search Bar (Desktop) */}
        <div ref={desktopSearchRef} className="hidden md:block relative flex-1 max-w-xs lg:max-w-sm">
          <form onSubmit={handleSearchSubmit} className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchText}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => {
                setSearchText(e.target.value);
                setSearchFocused(true);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder={t('searchPlaceholder')}
              aria-label="Search NikZorah products"
              className="w-full ps-8 pe-7 py-1.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-[#F8F9FB] dark:bg-[#161D24] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#F06A28] transition-colors"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText('')}
                aria-label="Clear search"
                className="absolute end-2 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#1E242B] dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </form>
          {searchFocused && renderSuggestionsPanel(false)}
        </div>

        {/* Right: Utility Icons */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 text-[#1E242B] dark:text-[#F1F5F9]">
          <button
            type="button"
            onClick={() => setMobileSearchOpen(!mobileSearchOpen)}
            aria-label="Search Catalog"
            className="md:hidden p-2 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B] transition-colors"
          >
            <Search className="w-[18px] h-[18px]" />
          </button>

          <button
            type="button"
            onClick={() => setLanguage(language === 'en' ? 'ur' : 'en')}
            aria-label="Switch Language"
            title={language === 'en' ? 'اردو' : 'English'}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium text-[#475569] dark:text-[#94A3B8] hover:text-[#1E242B] hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B] transition-colors whitespace-nowrap shrink-0"
          >
            <Languages className="w-3.5 h-3.5" />
            <span>{language === 'en' ? 'اردو' : 'EN'}</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle Theme"
            className="hidden sm:inline-flex p-2 rounded-lg text-[#475569] dark:text-[#94A3B8] hover:text-[#1E242B] hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B] transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <Link
            to="/wishlist"
            aria-label={t('wishlist')}
            className="hidden sm:inline-flex relative p-2 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B] transition-colors"
          >
            <Heart className="w-[18px] h-[18px]" />
            {wishlistIds.length > 0 && (
              <span className="absolute top-1 end-1 w-4 h-4 rounded-full bg-[#F06A28] text-white text-[10px] font-semibold flex items-center justify-center font-mono-tabular">
                {wishlistIds.length}
              </span>
            )}
          </Link>

          <Link
            to={user ? '/account' : '/login'}
            aria-label={user ? t('account') : t('signIn')}
            className="p-2 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B] transition-colors inline-flex items-center gap-1.5"
          >
            <UserIcon className="w-[18px] h-[18px]" />
            {!user && (
              <span className="hidden xl:inline text-xs font-medium whitespace-nowrap">{t('signIn')}</span>
            )}
          </Link>

          {isAnyStaff && (
            <Link
              to="/admin"
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#EEF2FF] text-[#3B5BDB] dark:bg-[#1E293B] dark:text-[#818CF8] hover:opacity-90 whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{t('adminPortal')}</span>
            </Link>
          )}

          <button
            type="button"
            onClick={() => setCartDrawerOpen(true)}
            aria-label={t('cart')}
            className="relative p-2 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B] transition-colors"
          >
            <ShoppingBag className="w-[18px] h-[18px]" />
            {totalBagItems > 0 && (
              <span className="absolute top-1 end-1 w-4 h-4 rounded-full bg-[#F06A28] text-white text-[10px] font-semibold flex items-center justify-center font-mono-tabular">
                {totalBagItems}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Mobile Expandable Fuzzy Search Bar */}
      {mobileSearchOpen && (
        <div className="md:hidden border-t border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] px-4 py-3">
          <form onSubmit={handleSearchSubmit} className="relative flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#64748B] absolute start-3 top-2.5" />
              <input
                type="text"
                autoFocus
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder={t('searchPlaceholder')}
                className="w-full ps-9 pe-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-[#F8F9FB] dark:bg-[#161D24] focus:outline-none focus:border-[#F06A28]"
              />
            </div>
            <button
              type="button"
              onClick={() => setMobileSearchOpen(false)}
              aria-label="Close search"
              className="p-2 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] text-[#64748B]"
            >
              <X className="w-4 h-4" />
            </button>
          </form>
          {renderSuggestionsPanel(true)}
        </div>
      )}

      {/* Mobile Drawer: Home, Categories (expandable with all browsing details), Contact, About */}
      {mobileOpen && (
        <div className="lg:hidden border-t border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] px-4 py-4 space-y-2.5">
          <div className="space-y-1 text-sm font-medium">
            <Link
              to="/"
              onClick={() => setMobileOpen(false)}
              className="block py-2 px-3 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]"
            >
              {t('navHome')}
            </Link>

            <div className="rounded-lg bg-[#F8F9FB] dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E]">
              <button
                type="button"
                onClick={() => setMobileCategoriesOpen((prev) => !prev)}
                className="w-full flex items-center justify-between py-2.5 px-3 text-sm font-medium"
              >
                <span>{t('navCategories')}</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform ${mobileCategoriesOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {mobileCategoriesOpen && (
                <div className="px-3 pb-3 grid grid-cols-2 gap-1.5 text-xs">
                  <Link
                    to="/shop"
                    onClick={() => setMobileOpen(false)}
                    className="py-1.5 px-2.5 rounded-md bg-white dark:bg-[#0F1419] font-semibold text-[#F06A28]"
                  >
                    {t('navShop')}
                  </Link>
                  {activeCategories.map((cat) => (
                    <Link
                      key={cat.slug}
                      to={getCategoryPath(cat.slug)}
                      onClick={() => setMobileOpen(false)}
                      className="py-1.5 px-2.5 rounded-md bg-white dark:bg-[#0F1419]"
                    >
                      {language === 'ur' && cat.nameUr ? cat.nameUr : cat.nameEn}
                    </Link>
                  ))}
                  <Link
                    to="/new-arrivals"
                    onClick={() => setMobileOpen(false)}
                    className="py-1.5 px-2.5 rounded-md bg-white dark:bg-[#0F1419]"
                  >
                    {t('navNewArrivals')}
                  </Link>
                </div>
              )}
            </div>

            <Link
              to="/contact"
              onClick={() => setMobileOpen(false)}
              className="block py-2 px-3 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]"
            >
              {t('navContact')}
            </Link>

            <Link
              to="/about"
              onClick={() => setMobileOpen(false)}
              className="block py-2 px-3 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]"
            >
              {t('navAbout')}
            </Link>

            {isAnyStaff && (
              <Link
                to="/admin"
                onClick={() => setMobileOpen(false)}
                className="block py-2 px-3 rounded-lg bg-[#EEF2FF] text-[#3B5BDB]"
              >
                {t('adminPortal')}
              </Link>
            )}
          </div>

          <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#26313E] flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => setLanguage(language === 'en' ? 'ur' : 'en')}
              className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
            >
              {language === 'en' ? 'اردو' : 'English'}
            </button>
            <a
              href={buildWhatsAppUrl(publicSettings.whatsappNumber)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#25D366] text-white font-semibold"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>{t('whatsappButton')}</span>
            </a>
            <button
              type="button"
              onClick={toggleTheme}
              className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] inline-flex items-center gap-1.5"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
