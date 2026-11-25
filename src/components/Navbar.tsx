import React, { useMemo, useState } from 'react';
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
} from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { BrandLogo } from './BrandLogo';
import { SafeImage } from './SafeImage';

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
    setCartDrawerOpen,
    searchHistory,
    addSearchHistory,
  } = useApp();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const navigate = useNavigate();

  const totalBagItems = cart.reduce((sum, item) => sum + item.quantity, 0);

  const searchSuggestions = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter(
        (p) =>
          p.nameEn.toLowerCase().includes(q) ||
          (p.nameUr && p.nameUr.toLowerCase().includes(q)) ||
          p.code.toLowerCase().includes(q) ||
          (p.fabric && p.fabric.toLowerCase().includes(q)) ||
          (p.watchBrand && p.watchBrand.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [products, searchText]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchText.trim()) return;
    addSearchHistory(searchText.trim());
    setSearchOpen(false);
    navigate(`/search?q=${encodeURIComponent(searchText.trim())}`);
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#0F1419]/95 backdrop-blur-md border-b border-[#E5E7EB] dark:border-[#26313E]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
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

        {/* Center: Clean single-line navigation links */}
        <nav className="hidden lg:flex items-center gap-7 text-[13px] font-medium text-[#475569] dark:text-[#94A3B8]">
          <Link
            to="/shop"
            className="hover:text-[#1E242B] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {t('navShop')}
          </Link>
          {activeCategories.map((cat) => (
            <Link
              key={cat.slug}
              to={cat.slug === 'fabrics' || cat.slug === 'watches' ? `/${cat.slug}` : `/categories/${cat.slug}`}
              className="hover:text-[#1E242B] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              {language === 'ur' && cat.nameUr ? cat.nameUr : cat.nameEn}
            </Link>
          ))}
          <Link
            to="/new-arrivals"
            className="hover:text-[#1E242B] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {t('navNewArrivals')}
          </Link>
          <Link
            to="/about"
            className="hover:text-[#1E242B] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {t('navAbout')}
          </Link>
          <Link
            to="/contact"
            className="hover:text-[#1E242B] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {t('navContact')}
          </Link>
        </nav>

        {/* Right: Minimal Utility Icons matching Screenshot 1 */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0 text-[#1E242B] dark:text-[#F1F5F9]">
          <button
            type="button"
            onClick={() => setSearchOpen(!searchOpen)}
            aria-label="Search Catalog"
            className="p-2 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B] transition-colors"
          >
            <Search className="w-[18px] h-[18px]" />
          </button>

          <button
            type="button"
            onClick={() => setLanguage(language === 'en' ? 'ur' : 'en')}
            aria-label="Switch Language"
            title={language === 'en' ? 'اردو' : 'English'}
            className="hidden sm:inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium text-[#475569] dark:text-[#94A3B8] hover:text-[#1E242B] hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B] transition-colors whitespace-nowrap shrink-0"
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
              <span className="hidden md:inline text-xs font-medium whitespace-nowrap">{t('signIn')}</span>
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

      {/* Expandable Search Bar with Real Live Suggestions */}
      {searchOpen && (
        <div className="border-t border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] px-4 py-4">
          <div className="max-w-3xl mx-auto">
            <form onSubmit={handleSearchSubmit} className="relative flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#64748B] absolute start-3.5 top-3" />
                <input
                  type="text"
                  autoFocus
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder={t('searchPlaceholder')}
                  className="w-full ps-10 pe-4 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-[#F8F9FB] dark:bg-[#161D24] focus:outline-none focus:border-[#F06A28]"
                />
              </div>
              <button
                type="submit"
                className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] transition-colors whitespace-nowrap shrink-0"
              >
                Search
              </button>
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Close search"
                className="p-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] text-[#64748B] hover:text-[#1E242B]"
              >
                <X className="w-4 h-4" />
              </button>
            </form>

            {searchSuggestions.length > 0 && (
              <div className="mt-3 border border-[#E5E7EB] dark:border-[#26313E] rounded-lg divide-y divide-[#E5E7EB] dark:divide-[#26313E] bg-white dark:bg-[#161D24]">
                {searchSuggestions.map((item) => (
                  <Link
                    key={item.id}
                    to={`/product/${item.id}`}
                    onClick={() => {
                      addSearchHistory(item.nameEn);
                      setSearchOpen(false);
                    }}
                    className="flex items-center gap-3 p-2.5 hover:bg-[#F8F9FB] dark:hover:bg-[#1A222B]"
                  >
                    <SafeImage src={item.images?.[0]} alt={item.nameEn} className="w-10 h-12 object-cover rounded" />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium truncate">
                        {language === 'ur' && item.nameUr ? item.nameUr : item.nameEn}
                      </p>
                      <p className="text-[11px] text-[#64748B] font-mono-tabular">
                        {item.code} · {item.categorySlug}
                      </p>
                    </div>
                    <span className="text-xs font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                      PKR {(item.salePrice || item.retailPrice).toLocaleString()}
                    </span>
                  </Link>
                ))}
              </div>
            )}

            {!searchText && searchHistory.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#64748B]">Recent:</span>
                {searchHistory.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => {
                      setSearchOpen(false);
                      navigate(`/search?q=${encodeURIComponent(term)}`);
                    }}
                    className="px-2.5 py-1 rounded-md bg-[#F4F2EE] dark:bg-[#1A222B] hover:bg-[#E5E7EB] text-xs"
                  >
                    {term}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="lg:hidden border-t border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] px-4 py-4 space-y-2.5">
          <div className="grid grid-cols-2 gap-2 text-sm font-medium">
            <Link to="/shop" onClick={() => setMobileOpen(false)} className="py-2 px-3 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]">
              {t('navShop')}
            </Link>
            {activeCategories.map((cat) => (
              <Link
                key={cat.slug}
                to={cat.slug === 'fabrics' || cat.slug === 'watches' ? `/${cat.slug}` : `/categories/${cat.slug}`}
                onClick={() => setMobileOpen(false)}
                className="py-2 px-3 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]"
              >
                {language === 'ur' && cat.nameUr ? cat.nameUr : cat.nameEn}
              </Link>
            ))}
            <Link to="/new-arrivals" onClick={() => setMobileOpen(false)} className="py-2 px-3 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]">
              {t('navNewArrivals')}
            </Link>
            <Link to="/best-sellers" onClick={() => setMobileOpen(false)} className="py-2 px-3 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]">
              {t('bestSellers')}
            </Link>
            <Link to="/about" onClick={() => setMobileOpen(false)} className="py-2 px-3 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]">
              {t('navAbout')}
            </Link>
            <Link to="/contact" onClick={() => setMobileOpen(false)} className="py-2 px-3 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]">
              {t('navContact')}
            </Link>
            <Link to="/track-order" onClick={() => setMobileOpen(false)} className="py-2 px-3 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]">
              {t('trackOrder')}
            </Link>
            {isAnyStaff && (
              <Link to="/admin" onClick={() => setMobileOpen(false)} className="py-2 px-3 rounded-lg bg-[#EEF2FF] text-[#3B5BDB]">
                {t('adminPortal')}
              </Link>
            )}
          </div>
          <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#26313E] flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => setLanguage(language === 'en' ? 'ur' : 'en')}
              className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
            >
              {language === 'en' ? 'Switch to اردو' : 'Switch to English'}
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] inline-flex items-center gap-1.5"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
