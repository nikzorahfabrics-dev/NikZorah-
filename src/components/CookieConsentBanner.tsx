import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cookie, ShieldCheck, X } from 'lucide-react';
import { useApp } from '../contexts/AppContext';

export const CookieConsentBanner: React.FC = () => {
  const {
    language,
    cookieConsent,
    cookieBannerOpen,
    setCookieBannerOpen,
    updateCookieConsent,
  } = useApp();

  const [analyticsChecked, setAnalyticsChecked] = useState(cookieConsent.analytics);
  const [showCustomize, setShowCustomize] = useState(false);

  useEffect(() => {
    setAnalyticsChecked(cookieConsent.analytics);
  }, [cookieConsent.analytics, cookieBannerOpen]);

  if (!cookieBannerOpen) return null;

  return (
    <div
      role="dialog"
      aria-label={language === 'ur' ? 'کوکیز کی اجازت' : 'Cookie Consent Preferences'}
      className="fixed bottom-16 md:bottom-5 start-4 end-4 sm:start-5 sm:end-auto sm:max-w-lg z-50 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] shadow-2xl p-5 space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#FFF7ED] dark:bg-[#F06A28]/15 text-[#F06A28] flex items-center justify-center shrink-0">
            <Cookie className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#1E242B] dark:text-white">
              {language === 'ur' ? 'کوکیز اور پرائیویسی ترجیحات' : 'Cookie & Privacy Preferences'}
            </h2>
            <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              NikZorah Group of Companies · Pakistan
            </p>
          </div>
        </div>
        {cookieConsent.decided && (
          <button
            type="button"
            onClick={() => setCookieBannerOpen(false)}
            aria-label="Close cookie preferences"
            className="p-1 text-[#64748B] hover:text-[#1E242B] dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <p
        className={`text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed ${
          language === 'ur' ? 'font-urdu-policy' : ''
        }`}
        dir={language === 'ur' ? 'rtl' : 'ltr'}
      >
        {language === 'ur'
          ? 'ویب سائٹ کو محفوظ طریقے سے چلانے کے لیے ضروری کوکیز ہمیشہ فعال رہتی ہیں۔ اختیاری اینالیٹکس کوکیز صرف آپ کی واضح اجازت کے بعد ہی فعال ہوں گی۔'
          : 'Essential cookies remain active to operate your bag, checkout, and account sessions. Optional analytics cookies stay completely inactive unless you explicitly consent.'}
      </p>

      {showCustomize && (
        <div className="space-y-2.5 pt-1 text-xs border-t border-[#E5E7EB] dark:border-[#26313E]">
          <div className="flex items-center justify-between gap-3 pt-2">
            <div>
              <p className="font-semibold text-[#1E242B] dark:text-white flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>{language === 'ur' ? 'ضروری کوکیز' : 'Essential Cookies'}</span>
              </p>
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                {language === 'ur'
                  ? 'شاپنگ کارٹ، سیشن اور سیکیورٹی کے لیے لازمی'
                  : 'Required for cart, session security & order checkout'}
              </p>
            </div>
            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
              {language === 'ur' ? 'ہمیشہ فعال' : 'Always Active'}
            </span>
          </div>

          <label className="flex items-center justify-between gap-3 cursor-pointer pt-1">
            <div>
              <p className="font-semibold text-[#1E242B] dark:text-white">
                {language === 'ur' ? 'اختیاری اینالیٹکس کوکیز' : 'Optional Analytics Cookies'}
              </p>
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                {language === 'ur'
                  ? 'ویب سائٹ کی کارکردگی بہتر بنانے کے لیے (اجازت سے مشروط)'
                  : 'Performance insights — off by default until consented'}
              </p>
            </div>
            <input
              type="checkbox"
              checked={analyticsChecked}
              onChange={(e) => setAnalyticsChecked(e.target.checked)}
              className="w-4 h-4 accent-[#F06A28] shrink-0"
            />
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-3 text-[11px]">
          <button
            type="button"
            onClick={() => setShowCustomize((v) => !v)}
            className="text-[#475569] dark:text-[#94A3B8] underline hover:text-[#1E242B] dark:hover:text-white"
          >
            {showCustomize
              ? language === 'ur'
                ? 'تفصیلات چھپائیں'
                : 'Hide Settings'
              : language === 'ur'
              ? 'ترجیحات منتخب کریں'
              : 'Customize'}
          </button>
          <Link
            to="/privacy-policy"
            onClick={() => cookieConsent.decided && setCookieBannerOpen(false)}
            className="text-[#F06A28] hover:underline"
          >
            {language === 'ur' ? 'پرائیویسی پالیسی' : 'Privacy Policy'}
          </Link>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => updateCookieConsent(false)}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E] hover:border-[#1E242B] whitespace-nowrap shrink-0"
          >
            {language === 'ur' ? 'صرف ضروری' : 'Essential Only'}
          </button>
          {showCustomize ? (
            <button
              type="button"
              onClick={() => updateCookieConsent(analyticsChecked)}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] whitespace-nowrap shrink-0"
            >
              {language === 'ur' ? 'محفوظ کریں' : 'Save Preferences'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => updateCookieConsent(true)}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#1E242B] dark:bg-[#F06A28] text-white hover:opacity-90 whitespace-nowrap shrink-0"
            >
              {language === 'ur' ? 'سب قبول کریں' : 'Accept All'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
