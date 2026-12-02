import React from 'react';
import { Link } from 'react-router-dom';
import { Mail, MessageCircle, Phone } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { BrandLogo } from './BrandLogo';
import {
  OFFICIAL_WHATSAPP_LOCAL,
  PUBLIC_SUPPORT_EMAIL,
  sanitizePublicSupportEmail,
} from '../../shared/businessPolicy';

const BUSINESS_WHATSAPP = OFFICIAL_WHATSAPP_LOCAL;

export const Footer: React.FC = () => {
  const { t, language, activeCategories, publicSettings, setCookieBannerOpen } = useApp();
  const BUSINESS_EMAIL = sanitizePublicSupportEmail(publicSettings?.contactEmail) || PUBLIC_SUPPORT_EMAIL;
  const waHref = 'https://wa.me/923065257564';

  return (
    <footer className="bg-[#1E242B] text-[#F8FAFC] dark:bg-[#090D12] border-t border-[#E5E7EB]/10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-14 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10">
        <div className="lg:col-span-5 space-y-4">
          <BrandLogo size="lg" inverted />
          <p className="text-sm text-slate-300 leading-relaxed max-w-sm">
            {t('footerAbout')}
          </p>
          <div className="space-y-2.5 pt-1">
            <p className="text-[11px] uppercase tracking-widest text-[#F06A28] font-semibold">
              {language === 'ur' ? 'براہِ راست رابطہ' : 'Official Contact'}
            </p>
            <div className="flex flex-col gap-2 items-start">
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-white/15 text-white hover:border-[#F06A28] hover:text-[#F06A28] transition-colors font-mono-tabular"
              >
                <MessageCircle className="w-4 h-4 shrink-0 text-[#F06A28]" />
                <span>
                  {language === 'ur' ? `واٹس ایپ: ${BUSINESS_WHATSAPP}` : `WhatsApp: ${BUSINESS_WHATSAPP}`}
                </span>
              </a>
              <a
                href={`tel:${BUSINESS_WHATSAPP}`}
                className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs text-slate-300 hover:text-white transition-colors font-mono-tabular"
              >
                <Phone className="w-3.5 h-3.5 shrink-0 text-[#F06A28]" />
                <span>{language === 'ur' ? `فون: ${BUSINESS_WHATSAPP}` : `Call: ${BUSINESS_WHATSAPP}`}</span>
              </a>
              <a
                href={`mailto:${BUSINESS_EMAIL}`}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-white/15 text-slate-200 hover:border-[#F06A28] hover:text-white transition-colors break-all"
              >
                <Mail className="w-4 h-4 shrink-0 text-[#F06A28]" />
                <span>{BUSINESS_EMAIL}</span>
              </a>
            </div>
          </div>
        </div>

        <div className="lg:col-span-3">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-white mb-4">{t('quickLinks')}</h3>
          <ul className="space-y-2.5 text-sm text-slate-300">
            <li><Link to="/shop" className="hover:text-[#F06A28] transition-colors">{t('navShop')}</Link></li>
            {activeCategories.map((cat) => (
              <li key={cat.slug}>
                <Link
                  to={cat.slug === 'fabrics' || cat.slug === 'watches' ? `/${cat.slug}` : `/categories/${cat.slug}`}
                  className="hover:text-[#F06A28] transition-colors"
                >
                  {language === 'ur' && cat.nameUr ? cat.nameUr : cat.nameEn}
                </Link>
              </li>
            ))}
            <li><Link to="/new-arrivals" className="hover:text-[#F06A28] transition-colors">{t('newArrivals')}</Link></li>
            <li><Link to="/best-sellers" className="hover:text-[#F06A28] transition-colors">{t('bestSellers')}</Link></li>
            <li><Link to="/sale" className="hover:text-[#F06A28] transition-colors">{t('flashSales')}</Link></li>
          </ul>
        </div>

        <div className="lg:col-span-4 grid grid-cols-2 gap-6">
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-white mb-4">
              {t('customerCare')}
            </h3>
            <ul className="space-y-2.5 text-sm text-slate-300">
              <li><Link to="/account" className="hover:text-[#F06A28] transition-colors">{t('account')}</Link></li>
              <li><Link to="/wishlist" className="hover:text-[#F06A28] transition-colors">{t('wishlist')}</Link></li>
              <li><Link to="/about" className="hover:text-[#F06A28] transition-colors">{t('navAbout')}</Link></li>
              <li><Link to="/contact" className="hover:text-[#F06A28] transition-colors">{t('navContact')}</Link></li>
            </ul>
          </div>
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-white mb-4">{t('policies')}</h3>
            <ul className="space-y-2.5 text-sm text-slate-300">
              <li><Link to="/shipping-policy" className="hover:text-[#F06A28] transition-colors">{t('shippingPolicy')}</Link></li>
              <li><Link to="/terms" className="hover:text-[#F06A28] transition-colors">{t('termsConditions')}</Link></li>
              <li><Link to="/return-policy" className="hover:text-[#F06A28] transition-colors">{t('returnPolicy')}</Link></li>
              <li><Link to="/privacy-policy" className="hover:text-[#F06A28] transition-colors">{t('privacyPolicy')}</Link></li>
              <li><Link to="/cancellation-policy" className="hover:text-[#F06A28] transition-colors">{t('cancellationPolicy')}</Link></li>
              <li><Link to="/faq" className="hover:text-[#F06A28] transition-colors">{t('faq')}</Link></li>
              <li>
                <button
                  type="button"
                  onClick={() => setCookieBannerOpen(true)}
                  className="hover:text-[#F06A28] transition-colors text-start"
                >
                  {t('cookieSettings')}
                </button>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <div className="border-t border-white/10 py-5 px-4 sm:px-6 max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
        <span>
          © <span className="font-mono-tabular">{new Date().getFullYear()}</span> {t('nikzorahPakistan')}.{' '}
          {t('allRightsReserved')}
        </span>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono-tabular">
          <span>{t('codNationwide')}</span>
          <a href={waHref} target="_blank" rel="noopener noreferrer" className="text-[#F06A28] hover:underline">
            {language === 'ur' ? `واٹس ایپ: ${BUSINESS_WHATSAPP}` : `WhatsApp: ${BUSINESS_WHATSAPP}`}
          </a>
          <a href={`mailto:${BUSINESS_EMAIL}`} className="text-[#F06A28] hover:underline">
            {BUSINESS_EMAIL}
          </a>
        </div>
      </div>
    </footer>
  );
};
