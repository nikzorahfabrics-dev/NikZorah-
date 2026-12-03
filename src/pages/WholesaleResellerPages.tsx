import React from 'react';
import { Link } from 'react-router-dom';
import { ShoppingBag } from 'lucide-react';
import { useApp } from '../contexts/AppContext';

const RetailOnlyNoticeCard: React.FC = () => {
  const { language } = useApp();
  const isUr = language === 'ur';

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-16">
      <div className="p-8 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-[#F06A28]/10 text-[#F06A28] flex items-center justify-center mx-auto">
          <ShoppingBag className="w-6 h-6" />
        </div>
        <h1 className="font-display text-3xl font-semibold">
          {isUr ? 'نک زورا ریٹیل اسٹور' : 'NikZorah Retail-Only Store'}
        </h1>
        <p className="text-sm text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
          {isUr
            ? 'نک زورا گروپ آف کمپنیز اب خالصتاً ریٹیل ای کامرس ماڈل پر کام کرتا ہے۔ برائے مہربانی ریٹیل کلیکشن دیکھنے کے لیے شاپ پر جائیں۔'
            : 'NikZorah Group of Companies operates strictly on a Retail-Only E-Commerce model. Browse all unstitched collections and watches directly in our retail shop.'}
        </p>
        <Link
          to="/shop"
          className="inline-block px-6 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] transition-colors"
        >
          {isUr ? 'شاپ پر جائیں' : 'Browse Retail Shop'}
        </Link>
      </div>
    </div>
  );
};

export const PartnerInfoPage: React.FC<{ type: 'wholesale' | 'reseller' }> = () => (
  <RetailOnlyNoticeCard />
);

export const PartnerRegisterPage: React.FC<{ type: 'wholesale' | 'reseller' }> = () => (
  <RetailOnlyNoticeCard />
);

export const PartnerDashboardPage: React.FC<{ type: 'wholesale' | 'reseller' }> = () => (
  <RetailOnlyNoticeCard />
);
