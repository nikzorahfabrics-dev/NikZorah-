import React from 'react';
import { Link } from 'react-router-dom';
import { X, Trash2, Plus, Minus, ShoppingBag, Bookmark } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { SafeImage } from './SafeImage';
import {
  calculateCheckoutBreakdown,
  FREE_DELIVERY_MIN_TOTAL_UNITS,
  STANDARD_DELIVERY_CHARGE_PKR,
} from '../../shared/businessPolicy';

export const CartDrawer: React.FC = () => {
  const {
    cart,
    cartDrawerOpen,
    setCartDrawerOpen,
    updateCartQty,
    removeFromCart,
    saveForLater,
    language,
    t,
  } = useApp();

  if (!cartDrawerOpen) return null;

  const breakdown = calculateCheckoutBreakdown(cart);
  const subtotal = breakdown.productTotal;
  const remainingUnits = breakdown.unitsNeededForFreeDelivery;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45">
      <div className="w-full max-w-md bg-white dark:bg-[#0F1419] h-full flex flex-col border-s border-[#E5E7EB] dark:border-[#26313E] shadow-2xl">
        <div className="px-6 py-4 border-b border-[#E5E7EB] dark:border-[#26313E] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[#F06A28]" />
            <h2 className="text-lg font-semibold">
              {t('cart')} ({cart.reduce((s, i) => s + (Number(i?.quantity) || 0), 0)})
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setCartDrawerOpen(false)}
            aria-label="Close Cart"
            className="p-1.5 rounded-lg hover:bg-[#F4F2EE] dark:hover:bg-[#1A222B]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {subtotal > 0 && (
          <div className="px-6 py-2.5 bg-[#F8F9FB] dark:bg-[#161D24] border-b border-[#E5E7EB] dark:border-[#26313E] text-xs">
            {remainingUnits === 0 ? (
              <p className="text-emerald-700 dark:text-emerald-400 font-medium">
                {t('freeShippingUnlocked')}
              </p>
            ) : (
              <p className="text-[#64748B] dark:text-[#94A3B8]">
                {language === 'ur' ? (
                  <>
                    مفت ڈیلیوری کے لیے مزید{' '}
                    <strong className="font-mono-tabular text-[#1E242B] dark:text-white">
                      {remainingUnits}
                    </strong>{' '}
                    آئٹم شامل کریں ({FREE_DELIVERY_MIN_TOTAL_UNITS}+ پروڈکٹس پر مفت، ورنہ PKR {STANDARD_DELIVERY_CHARGE_PKR})۔
                  </>
                ) : (
                  <>
                    Add{' '}
                    <strong className="font-mono-tabular text-[#1E242B] dark:text-white">
                      {remainingUnits}
                    </strong>{' '}
                    more item(s) for Free Delivery ({FREE_DELIVERY_MIN_TOTAL_UNITS}+ items total · PKR {STANDARD_DELIVERY_CHARGE_PKR} standard).
                  </>
                )}
              </p>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {cart.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center space-y-3 py-12">
              <ShoppingBag className="w-10 h-10 text-[#64748B]/40" />
              <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">{t('emptyCart')}</p>
              <Link
                to="/shop"
                onClick={() => setCartDrawerOpen(false)}
                className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A]"
              >
                {t('shopNow')}
              </Link>
            </div>
          ) : (
            cart.map((item) => (
              <div
                key={`${item.productId}-${item.variant || ''}-${item.color || ''}`}
                className="flex gap-3.5 pb-4 border-b border-[#E5E7EB] dark:border-[#26313E]"
              >
                <SafeImage
                  src={item.imageUrl}
                  alt={item.nameEn}
                  width={80}
                  height={96}
                  className="w-20 h-24 object-cover rounded-lg border border-[#E5E7EB] dark:border-[#26313E] shrink-0"
                />
                <div className="flex-1 min-w-0 flex flex-col justify-between">
                  <div className="flex justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">
                        {language === 'ur' && item.nameUr ? item.nameUr : item.nameEn}
                      </p>
                      <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                        {item.code} {item.color ? `· ${item.color}` : ''} {item.variant ? `· ${item.variant}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeFromCart(item.productId, item.variant, item.color)}
                      aria-label="Remove item"
                      className="text-[#64748B] hover:text-red-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <div className="flex items-center gap-2">
                      <div className="inline-flex items-center border border-[#E5E7EB] dark:border-[#26313E] rounded-lg">
                        <button
                          type="button"
                          onClick={() =>
                            updateCartQty(item.productId, item.variant, item.color, item.quantity - 1)
                          }
                          aria-label="Decrease quantity"
                          className="p-1.5 hover:bg-[#F8F9FB] dark:hover:bg-[#1A222B]"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="px-2.5 text-xs font-mono-tabular">{item.quantity}</span>
                        <button
                          type="button"
                          onClick={() =>
                            updateCartQty(item.productId, item.variant, item.color, item.quantity + 1)
                          }
                          aria-label="Increase quantity"
                          className="p-1.5 hover:bg-[#F8F9FB] dark:hover:bg-[#1A222B]"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => saveForLater(item)}
                        title={t('saveForLater')}
                        className="p-1.5 text-[#64748B] hover:text-[#F06A28]"
                      >
                        <Bookmark className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <span className="text-xs font-semibold font-mono-tabular text-[#1E242B] dark:text-white">
                      {t('pkr')} {((Number(item.unitPrice) || 0) * (Number(item.quantity) || 1)).toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {cart.length > 0 && (
          <div className="p-6 border-t border-[#E5E7EB] dark:border-[#26313E] bg-[#F8F9FB] dark:bg-[#161D24] space-y-3">
            <div className="space-y-1.5 text-sm">
              <div className="flex items-center justify-between text-xs text-[#64748B] dark:text-[#94A3B8]">
                <span>{t('delivery')} ({breakdown.totalUnits} {language === 'ur' ? 'آئٹمز' : 'items'})</span>
                <span dir="ltr" className="font-mono-tabular font-semibold text-[#1E242B] dark:text-white">
                  {breakdown.deliveryCharges === 0 ? (language === 'ur' ? 'مفت' : 'Free') : `${t('pkr')} ${breakdown.deliveryCharges}`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#64748B] dark:text-[#94A3B8]">{t('subtotal')}</span>
                <span className="font-mono-tabular font-bold text-base">
                  {t('pkr')} {subtotal.toLocaleString()}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Link
                to="/cart"
                onClick={() => setCartDrawerOpen(false)}
                className="py-2.5 text-center text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] hover:border-[#1E242B] transition-colors"
              >
                {t('viewCart')}
              </Link>
              <Link
                to="/checkout"
                onClick={() => setCartDrawerOpen(false)}
                className="py-2.5 text-center text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] transition-colors"
              >
                {t('checkout')}
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
