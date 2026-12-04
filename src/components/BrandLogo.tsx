import React from 'react';
import { useApp } from '../contexts/AppContext';

export const DEFAULT_BRAND_LOGO_URL =
  '/assets/aistudio/WhatsApp_Image_2026-11-25_at_9.44.23_PM_37d2ae27-160.webp';
const LEGACY_JPEG_LOGO_URL =
  '/assets/aistudio/WhatsApp_Image_2026-11-25_at_9.44.23_PM_37d2ae27.jpeg';
const LEGACY_BADGE_URL = '/assets/aistudio/NikZorah_Luxury_E-Commerce_Badge_532064a8.png';

export const BrandLogo: React.FC<{
  size?: 'sm' | 'md' | 'lg';
  inverted?: boolean;
}> = ({ size = 'md', inverted = false }) => {
  const { publicSettings, language } = useApp();

  const badgeSize =
    size === 'lg' ? 'w-10 h-10' : size === 'sm' ? 'w-7 h-7' : 'w-8 h-8';
  const textClass =
    size === 'lg' ? 'text-2xl' : size === 'sm' ? 'text-base' : 'text-lg sm:text-xl';
  const wordmarkColor = inverted
    ? 'text-white'
    : 'text-[#1E242B] dark:text-[#F1F5F9]';

  const savedLogo = (publicSettings.logoUrl || '').trim();
  const logoSrc =
    savedLogo && savedLogo !== LEGACY_BADGE_URL && savedLogo !== LEGACY_JPEG_LOGO_URL
      ? savedLogo
      : DEFAULT_BRAND_LOGO_URL;

  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <span
        className={`${badgeSize} rounded-full overflow-hidden shrink-0 ring-1 ring-black/10 dark:ring-white/15 bg-white inline-flex items-center justify-center`}
      >
        <img
          src={logoSrc}
          alt="NikZorah"
          width={40}
          height={40}
          decoding="async"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover scale-[1.04]"
        />
      </span>
      <span className={`font-semibold tracking-tight ${wordmarkColor} ${textClass}`}>
        {language === 'ur' ? 'نک زورا' : 'NikZorah'}
      </span>
    </span>
  );
};
