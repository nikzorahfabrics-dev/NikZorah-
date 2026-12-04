import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { MessageCircle, Mail, Copy, Phone, ShieldCheck, Globe, ArrowDownRight } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import {
  FREE_DELIVERY_MIN_TOTAL_UNITS,
  RETURN_COMPLAINT_DEADLINE_HOURS,
  sanitizePublicSupportEmail,
  STANDARD_DELIVERY_CHARGE_PKR,
} from '../../shared/businessPolicy';
import {
  OFFICIAL_BUSINESS_CONTACT,
  POLICY_ORDER,
  parsePolicyBody,
} from '../data/finalizedPolicies';
import {
  CustomerComplaintForm,
  PreDispatchCancellationForm,
  ReturnRefundRequestForm,
} from '../components/PolicyActionForms';
import type { PolicySlug } from '../types/nikzorah';

const BUSINESS_WHATSAPP = OFFICIAL_BUSINESS_CONTACT.whatsappLocal;
const BUSINESS_EMAIL = OFFICIAL_BUSINESS_CONTACT.email;

const POLICY_ROUTES: Record<PolicySlug, { path: string; labelEn: string; labelUr: string }> = {
  shipping: { path: '/shipping-policy', labelEn: 'Shipping Policy', labelUr: 'شپنگ پالیسی' },
  terms: { path: '/terms', labelEn: 'Terms & Conditions', labelUr: 'شرائط و ضوابط' },
  return: { path: '/return-policy', labelEn: 'Return & Refund', labelUr: 'واپسی و ریفنڈ' },
  privacy: { path: '/privacy-policy', labelEn: 'Privacy Policy', labelUr: 'پرائیویسی پالیسی' },
  cancellation: { path: '/cancellation-policy', labelEn: 'Cancellation Policy', labelUr: 'آرڈر منسوخی' },
  faq: { path: '/faq', labelEn: 'FAQ', labelUr: 'عام سوالات' },
};

function getPolicySectionId(heading: string, index: number): string {
  const numMatch = heading.match(/^(\d+(?:\.\d+)?)/);
  if (numMatch) {
    return `sec-${numMatch[1].replace(/\./g, '-')}`;
  }
  const asciiSlug = heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return asciiSlug ? `sec-${index + 1}-${asciiSlug}` : `sec-${index + 1}`;
}

export const AboutPage: React.FC = () => {
  const { language, publicSettings } = useApp();
  const isUr = language === 'ur';
  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-14 space-y-12">
      <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
        <div className="md:col-span-6 space-y-4">
          <p className="text-xs uppercase tracking-widest text-[#F06A28] font-semibold">
            {isUr ? 'ہماری کہانی' : 'Our Story'}
          </p>
          <h1 className="font-display text-4xl font-semibold">
            {isUr ? 'نک زورا کے بارے میں' : 'About NikZorah'}
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8] leading-relaxed whitespace-pre-line">
            {isUr ? publicSettings.aboutUsUr : publicSettings.aboutUsEn}
          </p>
        </div>
        <div className="md:col-span-6 rounded-2xl overflow-hidden aspect-[4/3] bg-[#F4F2EE]">
          <img
            src="/assets/images/nikzorah_studio_fabrics_1795620182206.jpg"
            alt={isUr ? 'نک زورا اسٹوڈیو فیبرکس' : 'NikZorah studio fabrics'}
            width={800}
            height={600}
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover"
          />
        </div>
      </div>
    </div>
  );
};

export const ContactPage: React.FC = () => {
  const { showToast, language, publicSettings } = useApp();
  const isUr = language === 'ur';

  const whatsapp = BUSINESS_WHATSAPP;
  const contactEmail = sanitizePublicSupportEmail(publicSettings?.contactEmail) || BUSINESS_EMAIL;
  const waHref = 'https://wa.me/923065257564';

  const copyContact = (value: string, label: string) => {
    navigator.clipboard?.writeText(value);
    showToast(isUr ? `${label} (${value}) کاپی ہو گیا۔` : `${label} (${value}) copied.`, 'success');
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-14 space-y-10">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-5 space-y-5">
          <p className="text-xs uppercase tracking-widest text-[#F06A28] font-semibold">
            {isUr ? 'کسٹمر کیئر' : 'Customer Care'}
          </p>
          <h1 className="font-display text-4xl font-semibold">
            {isUr ? 'نک زورا سے رابطہ کریں' : 'Contact NikZorah'}
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
            {isUr
              ? 'آرڈرز، ڈلیوری یا پروڈکٹ معلومات کے لیے ہمارے آفیشل واٹس ایپ نمبر یا ای میل پر براہِ راست رابطہ کریں۔'
              : '24/7 Online Customer Support across Pakistan via official WhatsApp, email, or the Customer Complaint & Acknowledgement portal.'}
          </p>

          <div className="space-y-3.5 pt-1">
            <div className="p-4 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[#1E242B] dark:text-white text-xs font-semibold">
                  <MessageCircle className="w-4 h-4 text-[#F06A28]" />
                  <span>{isUr ? 'بزنس واٹس ایپ' : 'Business WhatsApp'}</span>
                </div>
                <button
                  type="button"
                  onClick={() => copyContact('+92 306 5257564', isUr ? 'واٹس ایپ نمبر' : 'WhatsApp number')}
                  aria-label={isUr ? 'واٹس ایپ نمبر کاپی کریں' : 'Copy WhatsApp number'}
                  className="p-1 text-[#64748B] hover:text-[#1E242B] dark:hover:text-white"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                dir="ltr"
                className="inline-block font-mono-tabular text-base font-semibold hover:underline"
              >
                +92 306 5257564
              </a>
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                {isUr ? 'ٹی سی ایس ٹریکنگ اور ریٹیل آرڈر سپورٹ' : 'TCS Tracking & Retail Order Support'}
              </p>
            </div>

            <div className="p-4 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[#1E242B] dark:text-white text-xs font-semibold">
                  <Mail className="w-4 h-4 text-[#F06A28]" />
                  <span>{isUr ? 'بزنس ای میل' : 'Business Email'}</span>
                </div>
                <button
                  type="button"
                  onClick={() => copyContact(contactEmail, isUr ? 'ای میل ایڈریس' : 'Email address')}
                  aria-label={isUr ? 'ای میل کاپی کریں' : 'Copy email address'}
                  className="p-1 text-[#64748B] hover:text-[#1E242B] dark:hover:text-white"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
              <a
                href={`mailto:${contactEmail}`}
                dir="ltr"
                className="inline-block text-sm font-semibold break-all hover:underline"
              >
                {contactEmail}
              </a>
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                {isUr ? 'آفیشل اسٹور سپورٹ ای میل' : 'Official Store Support Email'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              <span>{isUr ? 'واٹس ایپ پر چیٹ کریں' : 'Chat on WhatsApp'}</span>
            </a>
            <a
              href={`tel:${whatsapp}`}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E] hover:border-[#1E242B]"
            >
              <Phone className="w-4 h-4" />
              <span>{isUr ? 'کال کریں ' : 'Call '}</span>
              <span dir="ltr" className="font-mono-tabular">+92 306 5257564</span>
            </a>
          </div>
        </div>

        <div className="lg:col-span-7">
          <CustomerComplaintForm lang={language} />
        </div>
      </div>
    </div>
  );
};

export const PolicyPage: React.FC<{
  type: PolicySlug;
}> = ({ type }) => {
  const {
    language,
    setLanguage,
    policyDocs,
    publicationInfo,
    publicSettings,
    setCookieBannerOpen,
  } = useApp();
  const publicSupportEmail = sanitizePublicSupportEmail(publicSettings?.contactEmail) || BUSINESS_EMAIL;
  const location = useLocation();

  const [policyLang, setPolicyLang] = useState<'en' | 'ur'>(language);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);

  useEffect(() => {
    setPolicyLang(language);
  }, [language]);

  const activeDoc = policyDocs[type];
  const isUr = policyLang === 'ur';
  const title = isUr ? activeDoc.titleUr : activeDoc.titleEn;
  const bodyRaw = isUr ? activeDoc.bodyUr : activeDoc.bodyEn;
  const sections = parsePolicyBody(bodyRaw);

  const sectionEntries = sections.map((sec, idx) => ({
    sec,
    id: getPolicySectionId(sec.heading, idx),
  }));

  const scrollToSection = useCallback((rawTarget: string, updateUrlHash = false) => {
    if (!rawTarget) return;
    const cleaned = decodeURIComponent(rawTarget.replace(/^#/, '')).trim();
    if (!cleaned) return;

    let el = document.getElementById(cleaned);
    if (!el) {
      const normalized = cleaned.replace(/^sec-/, '').replace(/\./g, '-');
      el = document.getElementById(`sec-${normalized}`);
    }
    if (!el) return;

    const headerEl = document.querySelector('header');
    const headerHeight = headerEl ? Math.ceil(headerEl.getBoundingClientRect().height) : 72;
    const viewportMargin = window.innerWidth < 640 ? 14 : 20;
    const rect = el.getBoundingClientRect();
    const targetTop = Math.max(0, window.scrollY + rect.top - headerHeight - viewportMargin);

    window.scrollTo({
      top: targetTop,
      behavior: 'smooth',
    });

    if (typeof el.focus === 'function') {
      el.focus({ preventScroll: true });
    }

    setActiveSectionId(el.id);
    if (updateUrlHash) {
      const nextUrl = `${window.location.pathname}${window.location.search}#${el.id}`;
      window.history.replaceState(null, '', nextUrl);
    }
  }, []);

  useEffect(() => {
    if (!activeSectionId) return;
    const t = window.setTimeout(() => setActiveSectionId(null), 2400);
    return () => window.clearTimeout(t);
  }, [activeSectionId]);

  useEffect(() => {
    const querySection = new URLSearchParams(location.search).get('section');
    const target = location.hash || querySection || '';
    if (!target) {
      setActiveSectionId(null);
      return;
    }

    let timer = 0;
    const raf = window.requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        scrollToSection(target, false);
      }, 60);
    });

    return () => {
      window.cancelAnimationFrame(raf);
      if (timer) window.clearTimeout(timer);
    };
  }, [type, policyLang, location.hash, location.search, scrollToSection]);

  const switchPolicyLanguage = (nextLang: 'en' | 'ur') => {
    setPolicyLang(nextLang);
    setLanguage(nextLang);
  };

  return (
    <div className="bg-[#F8F9FB] dark:bg-[#0F1419] min-h-[75vh] py-10 sm:py-14">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-8">
        {/* Top Policy Navigation Tabs */}
        <nav aria-label="NikZorah Policies" className="flex flex-wrap gap-2">
          {POLICY_ORDER.map((slug) => {
            const meta = POLICY_ROUTES[slug];
            const active = slug === type;
            return (
              <Link
                key={slug}
                to={meta.path}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#1E242B] text-white dark:bg-[#F06A28] dark:text-white'
                    : 'bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-[#475569] dark:text-[#94A3B8] hover:border-[#F06A28]'
                }`}
              >
                {isUr ? meta.labelUr : meta.labelEn}
              </Link>
            );
          })}
        </nav>

        {/* Policy Header & EN / UR Switch */}
        <header className="rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] p-6 sm:p-8 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <p className="text-[11px] uppercase tracking-[0.2em] font-semibold text-[#F06A28]">
                {isUr
                  ? 'نک زورا گروپ آف کمپنیز · خالصتاً ریٹیل اسٹور · پاکستانی فیشن'
                  : 'NikZorah Group of Companies · Retail-Only Store · Pakistani Fashion'}
              </p>
              <h1
                className={`font-display text-3xl sm:text-4xl font-semibold text-[#1E242B] dark:text-white ${
                  isUr ? 'leading-relaxed' : ''
                }`}
                dir={isUr ? 'rtl' : 'ltr'}
              >
                {title}
              </h1>
            </div>

            <div className="inline-flex items-center gap-1 p-1 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-[#F8F9FB] dark:bg-[#0F1419] shrink-0">
              <Globe className="w-3.5 h-3.5 text-[#64748B] mx-1.5" />
              <button
                type="button"
                onClick={() => switchPolicyLanguage('en')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  policyLang === 'en'
                    ? 'bg-[#1E242B] text-white dark:bg-[#F06A28]'
                    : 'text-[#64748B] hover:text-[#1E242B] dark:hover:text-white'
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => switchPolicyLanguage('ur')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  policyLang === 'ur'
                    ? 'bg-[#1E242B] text-white dark:bg-[#F06A28]'
                    : 'text-[#64748B] hover:text-[#1E242B] dark:hover:text-white'
                }`}
              >
                اردو
              </button>
            </div>
          </div>

          <div
            dir={isUr ? 'rtl' : 'ltr'}
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[#64748B] dark:text-[#94A3B8] pt-2 border-t border-[#E5E7EB] dark:border-[#26313E]"
          >
            {isUr ? (
              <>
                <span>ڈلیوری: پاکستان (ٹی سی ایس)</span>
                <span>·</span>
                <span>معیاری چارجز: {STANDARD_DELIVERY_CHARGE_PKR} روپے ({FREE_DELIVERY_MIN_TOTAL_UNITS} سے کم آئٹمز پر)</span>
                <span>·</span>
                <span>مفت ڈلیوری: {FREE_DELIVERY_MIN_TOTAL_UNITS}+ آئٹمز پر</span>
                <span>·</span>
                <span>ادائیگی: پیشگی ڈلیوری + باقی کیش آن ڈلیوری</span>
                <span>·</span>
                <span>واپسی رپورٹ: {RETURN_COMPLAINT_DEADLINE_HOURS} گھنٹے</span>
              </>
            ) : (
              <>
                <span>Delivery: Pakistan (TCS Courier)</span>
                <span>·</span>
                <span>Standard Delivery: PKR {STANDARD_DELIVERY_CHARGE_PKR} (&lt; {FREE_DELIVERY_MIN_TOTAL_UNITS} items)</span>
                <span>·</span>
                <span>Free Delivery: {FREE_DELIVERY_MIN_TOTAL_UNITS}+ Total Items</span>
                <span>·</span>
                <span>Payment: Advance Delivery + Remaining COD</span>
                <span>·</span>
                <span>Return Window: {RETURN_COMPLAINT_DEADLINE_HOURS} Hours</span>
              </>
            )}
          </div>
        </header>

        {/* Smooth Scroll Section Jump Index */}
        {sectionEntries.some((entry) => Boolean(entry.sec.heading)) && (
          <nav
            aria-label={isUr ? 'پالیسی سیکشن لنکس' : 'Policy section links'}
            dir={isUr ? 'rtl' : 'ltr'}
            className="rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] p-4 sm:p-5 space-y-3"
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              {isUr ? 'براہِ راست سیکشن پر جائیں' : 'Jump to Policy Section'}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {sectionEntries
                .filter((entry) => Boolean(entry.sec.heading))
                .map((entry) => (
                  <a
                    key={entry.id}
                    href={`#${entry.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      scrollToSection(entry.id, true);
                    }}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs transition-colors ${
                      activeSectionId === entry.id
                        ? 'border-[#F06A28] bg-[#FFF7ED] dark:bg-[#F06A28]/15 text-[#1E242B] dark:text-white font-semibold'
                        : 'border-[#E5E7EB] dark:border-[#26313E] text-[#475569] dark:text-[#CBD5E1] hover:border-[#F06A28] hover:text-[#1E242B] dark:hover:text-white'
                    }`}
                  >
                    <span className="truncate">{entry.sec.heading}</span>
                    <ArrowDownRight className="w-3.5 h-3.5 shrink-0 text-[#F06A28]" />
                  </a>
                ))}
              {type === 'return' && (
                <>
                  <a
                    href="#return-request-form"
                    onClick={(e) => {
                      e.preventDefault();
                      scrollToSection('return-request-form', true);
                    }}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#F06A28]/40 bg-[#FFF7ED]/60 dark:bg-[#F06A28]/10 text-xs font-semibold text-[#1E242B] dark:text-white hover:border-[#F06A28]"
                  >
                    <span className="truncate">{isUr ? 'ریٹرن درخواست فارم' : 'Return Request Form'}</span>
                    <ArrowDownRight className="w-3.5 h-3.5 shrink-0 text-[#F06A28]" />
                  </a>
                  <a
                    href="#customer-complaint-form"
                    onClick={(e) => {
                      e.preventDefault();
                      scrollToSection('customer-complaint-form', true);
                    }}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] text-xs font-medium text-[#475569] dark:text-[#CBD5E1] hover:border-[#F06A28]"
                  >
                    <span className="truncate">{isUr ? 'کسٹمر شکایت فارم' : 'Customer Complaint Form'}</span>
                    <ArrowDownRight className="w-3.5 h-3.5 shrink-0 text-[#F06A28]" />
                  </a>
                </>
              )}
              {type === 'cancellation' && (
                <a
                  href="#cancellation-request-form"
                  onClick={(e) => {
                    e.preventDefault();
                    scrollToSection('cancellation-request-form', true);
                  }}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#F06A28]/40 bg-[#FFF7ED]/60 dark:bg-[#F06A28]/10 text-xs font-semibold text-[#1E242B] dark:text-white hover:border-[#F06A28]"
                >
                  <span className="truncate">{isUr ? 'منسوخی درخواست فارم' : 'Cancellation Request Form'}</span>
                  <ArrowDownRight className="w-3.5 h-3.5 shrink-0 text-[#F06A28]" />
                </a>
              )}
            </div>
          </nav>
        )}

        {/* Policy Body Sections */}
        <div className="space-y-4">
          {sectionEntries.map(({ sec, id }) => (
            <section
              key={id}
              id={id}
              tabIndex={-1}
              dir={isUr ? 'rtl' : 'ltr'}
              className={`scroll-mt-24 sm:scroll-mt-28 rounded-xl bg-white dark:bg-[#161D24] border p-6 space-y-3 transition-shadow focus:outline-none ${
                activeSectionId === id
                  ? 'border-[#F06A28] ring-2 ring-[#F06A28]/35'
                  : 'border-[#E5E7EB] dark:border-[#26313E]'
              }`}
            >
              {sec.heading && (
                <h2
                  className={`font-display text-lg sm:text-xl font-semibold text-[#1E242B] dark:text-white ${
                    isUr ? 'text-right' : ''
                  }`}
                >
                  {sec.heading}
                </h2>
              )}
              <div
                className={`space-y-2.5 text-[#475569] dark:text-[#CBD5E1] ${
                  isUr ? 'font-urdu-policy text-right' : 'text-sm leading-relaxed'
                }`}
              >
                {sec.blocks.map((blk, bIdx) => {
                  if (blk.type === 'subheading') {
                    return (
                      <p key={bIdx} className="font-semibold text-[#1E242B] dark:text-white pt-1">
                        {blk.text}
                      </p>
                    );
                  }
                  if (blk.type === 'list') {
                    return (
                      <ul key={bIdx} className="list-disc ps-5 space-y-1.5">
                        {blk.items.map((item, liIdx) => (
                          <li key={liIdx}>{item}</li>
                        ))}
                      </ul>
                    );
                  }
                  return <p key={bIdx}>{blk.text}</p>;
                })}
              </div>
            </section>
          ))}
        </div>

        {/* Context-Specific Policy Actions */}
        {type === 'privacy' && (
          <div className="rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#F06A28]" />
                <span>
                  {isUr ? 'کوکیز اور اینالیٹکس ترجیحات منظم کریں' : 'Manage Cookie & Analytics Preferences'}
                </span>
              </h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                {isUr
                  ? 'ضروری کوکیز فعال رہتی ہیں۔ اختیاری اینالیٹکس کوکیز آپ کی اجازت کے بغیر بند رہتی ہیں۔'
                  : 'Essential cookies remain active. Optional analytics cookies stay off unless you consent.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCookieBannerOpen(true)}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#1E242B] dark:bg-[#F06A28] text-white"
            >
              {isUr ? 'کوکیز ترجیحات کھولیں' : 'Open Cookie Preferences'}
            </button>
          </div>
        )}

        {type === 'return' && (
          <div className="space-y-6">
            <ReturnRefundRequestForm lang={policyLang} />
            <CustomerComplaintForm lang={policyLang} />
          </div>
        )}

        {type === 'cancellation' && <PreDispatchCancellationForm lang={policyLang} />}

        {/* Official Business Contact & Configurable Publication Information */}
        <footer className="rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] p-6 space-y-5 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F06A28]">
                {isUr ? 'آفیشل بزنس رابطہ' : 'Official Business Contact'}
              </h3>
              <p>
                <strong>{isUr ? 'کاروبار / برانڈ:' : 'Business / Brand:'}</strong> {OFFICIAL_BUSINESS_CONTACT.brand}
              </p>
              <p>
                <strong>{isUr ? 'واٹس ایپ:' : 'WhatsApp:'}</strong>{' '}
                <a
                  href="https://wa.me/923065257564"
                  target="_blank"
                  rel="noopener noreferrer"
                  dir="ltr"
                  className="font-mono-tabular text-[#F06A28] hover:underline inline-block"
                >
                  {OFFICIAL_BUSINESS_CONTACT.whatsapp}
                </a>
              </p>
              <p>
                <strong>{isUr ? 'ای میل:' : 'Email:'}</strong>{' '}
                <a
                  href={`mailto:${publicSupportEmail}`}
                  dir="ltr"
                  className="text-[#F06A28] hover:underline inline-block"
                >
                  {publicSupportEmail}
                </a>
              </p>
              <p>
                <strong>{isUr ? 'سپورٹ:' : 'Support:'}</strong> {OFFICIAL_BUSINESS_CONTACT.supportHours} ·{' '}
                {OFFICIAL_BUSINESS_CONTACT.businessModel}
              </p>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F06A28]">
                {isUr ? 'اشاعت کی معلومات' : 'Publication Information'}
              </h3>
              <p>
                <strong>{isUr ? 'نفاذ کی تاریخ:' : 'Effective Date:'}</strong>{' '}
                <span dir="ltr" className="font-mono-tabular">{publicationInfo.effectiveDate}</span>
              </p>
              <p>
                <strong>{isUr ? 'آخری اپ ڈیٹ:' : 'Last Updated:'}</strong>{' '}
                <span dir="ltr" className="font-mono-tabular">{publicationInfo.lastUpdatedDate}</span>
              </p>
              <p>
                <strong>{isUr ? 'کاروبار کا قانونی نام:' : 'Business Legal Name:'}</strong> {publicationInfo.legalBusinessName}
              </p>
              <p>
                <strong>{isUr ? 'رجسٹرڈ پتہ:' : 'Registered Business Address:'}</strong> {publicationInfo.registeredBusinessAddress}
              </p>
              <p>
                <strong>{isUr ? 'واپسی کا پتہ:' : 'Return Address:'}</strong> {publicationInfo.returnAddress}
              </p>
            </div>
          </div>

          <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] pt-3 border-t border-[#E5E7EB] dark:border-[#26313E] leading-relaxed">
            <strong>{isUr ? 'متعلقہ قانون اور نوٹس:' : 'Applicable Law & Notice:'}</strong>{' '}
            {isUr
              ? publicationInfo.applicableLawUr || publicationInfo.applicableLawEn
              : publicationInfo.applicableLawEn}{' '}
            {isUr ? (
              <>
                یہ پالیسیاں صارفین کے لازمی قانونی حقوق کو ختم نہیں کرتیں۔ رسمی سپورٹ یا رسید حاصل کرنے کے لیے{' '}
                <Link to="/contact" className="text-[#F06A28] font-semibold hover:underline">
                  کسٹمر شکایت درج کریں
                </Link>
                ۔
              </>
            ) : (
              <>
                These policies do not override mandatory statutory consumer rights. Need formal support or an acknowledgement receipt?{' '}
                <Link to="/contact" className="text-[#F06A28] font-semibold hover:underline">
                  Submit a Customer Complaint
                </Link>
                .
              </>
            )}
          </p>
        </footer>
      </div>
    </div>
  );
};
