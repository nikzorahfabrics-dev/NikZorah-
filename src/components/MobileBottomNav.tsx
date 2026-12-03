import React, { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Home, LayoutGrid, Search, ShoppingBag, User as UserIcon, X } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { SafeImage } from './SafeImage';
import { getLocalizedProductTitle, getProductCardThumbUrl } from '../lib/i18nHelpers';

export const MobileBottomNav: React.FC = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { cart, setCartDrawerOpen, user, products, addSearchHistory, language, t } = useApp();
  const [searchOpen, setSearchOpen] = useState(false);
  const [queryText, setQueryText] = useState('');

  const totalItems = cart.reduce((s, i) => s + (Number(i?.quantity) || 0), 0);

  const suggestions = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter(
        (p) =>
          p.nameEn.toLowerCase().includes(q) ||
          (p.code && p.code.toLowerCase().includes(q)) ||
          (p.fabric && p.fabric.toLowerCase().includes(q)) ||
          (p.watchBrand && p.watchBrand.toLowerCase().includes(q))
      )
      .slice(0, 5);
  }, [products, queryText]);

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!queryText.trim()) return;
    addSearchHistory(queryText.trim());
    setSearchOpen(false);
    navigate(`/search?q=${encodeURIComponent(queryText.trim())}`);
  };

  if (pathname.startsWith('/admin')) return null;

  const isActive = (target: string) =>
    target === '/' ? pathname === '/' : pathname.startsWith(target);

  return (
    <>
      {searchOpen && (
        <div className="md:hidden fixed inset-0 z-50 bg-black/50 flex flex-col justify-end">
          <div className="bg-white dark:bg-[#0F1419] rounded-t-2xl p-4 space-y-3 border-t border-[#E5E7EB] dark:border-[#26313E]">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">
                {language === 'ur' ? 'نک زورا تلاش کریں' : 'Search NikZorah'}
              </span>
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="p-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                aria-label="Close search"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={submitSearch} className="flex gap-2">
              <input
                type="text"
                autoFocus
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder={t('searchPlaceholder')}
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-[#F8F9FB] dark:bg-[#161D24]"
              />
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
              >
                {t('goBtn')}
              </button>
            </form>
            {suggestions.length > 0 && (
              <div className="divide-y divide-[#E5E7EB] dark:divide-[#26313E] max-h-60 overflow-y-auto">
                {suggestions.map((item) => {
                  const title = getLocalizedProductTitle(item, language);
                  return (
                    <Link
                      key={item.id}
                      to={`/product/${item.id}`}
                      onClick={() => setSearchOpen(false)}
                      className="flex items-center gap-3 py-2 text-xs"
                    >
                      <SafeImage
                        src={getProductCardThumbUrl(item) || item.images?.[0]}
                        alt={title}
                        className="w-9 h-11 object-cover rounded"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="font-medium truncate">{title}</p>
                        <p className="text-[11px] text-[#64748B] font-mono-tabular">{item.code}</p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 h-14 bg-white/95 dark:bg-[#0F1419]/95 backdrop-blur-md border-t border-[#E5E7EB] dark:border-[#26313E] grid grid-cols-5 items-center text-[10px] font-medium"
      >
        <Link
          to="/"
          className={`flex flex-col items-center justify-center gap-0.5 ${
            isActive('/') ? 'text-[#F06A28] font-semibold' : 'text-[#64748B] dark:text-[#94A3B8]'
          }`}
        >
          <Home className="w-4 h-4" />
          <span>{t('navHome')}</span>
        </Link>

        <Link
          to="/shop"
          className={`flex flex-col items-center justify-center gap-0.5 ${
            isActive('/shop') || isActive('/fabrics') || isActive('/watches')
              ? 'text-[#F06A28] font-semibold'
              : 'text-[#64748B] dark:text-[#94A3B8]'
          }`}
        >
          <LayoutGrid className="w-4 h-4" />
          <span>{t('navShop')}</span>
        </Link>

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 text-[#64748B] dark:text-[#94A3B8]"
        >
          <Search className="w-4 h-4" />
          <span>{t('searchBtn')}</span>
        </button>

        <button
          type="button"
          onClick={() => setCartDrawerOpen(true)}
          className="relative flex flex-col items-center justify-center gap-0.5 text-[#64748B] dark:text-[#94A3B8]"
        >
          <ShoppingBag className="w-4 h-4" />
          <span>{t('cart')}</span>
          {totalItems > 0 && (
            <span className="absolute top-1 end-4 w-4 h-4 rounded-full bg-[#F06A28] text-white text-[9px] flex items-center justify-center font-mono-tabular">
              {totalItems}
            </span>
          )}
        </button>

        <Link
          to={user ? '/account' : '/login'}
          className={`flex flex-col items-center justify-center gap-0.5 ${
            isActive('/account') || isActive('/login')
              ? 'text-[#F06A28] font-semibold'
              : 'text-[#64748B] dark:text-[#94A3B8]'
          }`}
        >
          <UserIcon className="w-4 h-4" />
          <span>{user ? t('account') : t('signIn')}</span>
        </Link>
      </nav>
    </>
  );
};
