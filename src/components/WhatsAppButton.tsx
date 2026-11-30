import React from 'react';
import { MessageCircle } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useApp } from '../contexts/AppContext';

export const OFFICIAL_WHATSAPP_DISPLAY = '+92-306-5257564';

export function buildWhatsAppUrl(rawNumber?: string, message?: string): string {
  const digits = (rawNumber || OFFICIAL_WHATSAPP_DISPLAY).replace(/\D/g, '');
  const intl = digits.startsWith('0') ? `92${digits.slice(1)}` : digits.startsWith('92') ? digits : `92${digits}`;
  const text = message || 'Assalam-o-Alaikum NikZorah, I would like to inquire about your products.';
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
}

export const WhatsAppButton: React.FC = () => {
  const { publicSettings, language, aiOpen } = useApp();
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith('/admin');

  // Prevent overlapping the Customer Assistant dialog input & send controls when open
  if (aiOpen && !isAdminRoute) {
    return null;
  }

  const href = buildWhatsAppUrl(publicSettings.whatsappNumber || OFFICIAL_WHATSAPP_DISPLAY);

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Chat on WhatsApp (${OFFICIAL_WHATSAPP_DISPLAY})`}
      title={OFFICIAL_WHATSAPP_DISPLAY}
      className="fixed bottom-20 md:bottom-6 right-5 z-40 group inline-flex items-center gap-2.5 px-4 py-3 rounded-full bg-[#F06A28] hover:bg-[#D9581A] text-white shadow-md shadow-[#1E242B]/15 ring-1 ring-white/15 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg"
    >
      <MessageCircle className="w-5 h-5 fill-current shrink-0" />
      <span className="text-xs font-semibold tracking-wide whitespace-nowrap">
        {language === 'ur' ? 'واٹس ایپ رابطہ' : 'WhatsApp Us'}
      </span>
    </a>
  );
};
