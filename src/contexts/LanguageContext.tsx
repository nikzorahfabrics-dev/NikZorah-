import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { TRANSLATIONS } from '../i18n/translations';
import type { Language } from '../types/nikzorah';

export interface LanguageContextValue {
  language: Language;
  setLanguage: (lang: Language) => void;
  toggleLanguage: () => void;
  isUrdu: boolean;
  dir: 'ltr' | 'rtl';
  t: (key: string) => string;
}

const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);

export function detectInitialLanguage(): Language {
  try {
    const params = new URLSearchParams(window.location.search);
    const urlLang = params.get('lang');
    if (urlLang === 'en' || urlLang === 'ur') {
      localStorage.setItem('nz_lang', urlLang);
      return urlLang;
    }
    const saved = localStorage.getItem('nz_lang');
    if (saved === 'en' || saved === 'ur') {
      return saved;
    }
    if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ur')) {
      return 'ur';
    }
  } catch {
    // Ignore storage/browser access issues
  }
  return 'en';
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(detectInitialLanguage);

  useEffect(() => {
    const dir = language === 'ur' ? 'rtl' : 'ltr';
    document.documentElement.lang = language;
    document.documentElement.dir = dir;
    try {
      localStorage.setItem('nz_lang', language);
    } catch {
      // Ignore storage errors
    }

    const localizedTitle =
      language === 'ur'
        ? 'نک زورا — لگژری پاکستانی فیبرکس اور معیاری گھڑیاں'
        : 'NikZorah — Luxury Pakistani Fabrics & Timeless Watches';
    const localizedDesc =
      language === 'ur'
        ? 'نک زورا کے ساتھ خالص پاکستانی ان سٹچڈ فیبرکس اور معیاری گھڑیاں ملک بھر میں کیش آن ڈلیوری کے ساتھ حاصل کریں۔'
        : 'Shop official NikZorah Pakistani fabrics, unstitched suits, and curated wristwatches in PKR with Cash on Delivery nationwide across Pakistan.';

    document.title = localizedTitle;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', localizedDesc);
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', localizedTitle);
    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute('content', localizedDesc);
  }, [language]);

  const setLanguage = (lang: Language) => {
    setLanguageState(lang);
    try {
      localStorage.setItem('nz_lang', lang);
    } catch {
      // Ignore storage errors
    }
  };

  const toggleLanguage = () => {
    setLanguage(language === 'en' ? 'ur' : 'en');
  };

  const t = (key: string) => TRANSLATIONS[language][key] || TRANSLATIONS.en[key] || key;

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      setLanguage,
      toggleLanguage,
      isUrdu: language === 'ur',
      dir: language === 'ur' ? 'rtl' : 'ltr',
      t,
    }),
    [language]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used inside LanguageProvider');
  }
  return ctx;
}
