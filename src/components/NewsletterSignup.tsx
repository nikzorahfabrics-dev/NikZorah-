import React, { useState } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { CheckCircle2, Mail } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useApp } from '../contexts/AppContext';

export const NewsletterSignup: React.FC<{
  variant?: 'footer' | 'card';
}> = ({ variant = 'footer' }) => {
  const { language, showToast, t } = useApp();
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [subscribed, setSubscribed] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail.length < 5 || !cleanEmail.includes('@')) {
      showToast(
        language === 'ur' ? 'براہ کرم درست ای میل درج کریں۔' : 'Please enter a valid email address.',
        'error'
      );
      return;
    }
    if (!consent) {
      showToast(
        language === 'ur'
          ? 'براہ کرم سبسکرائب کرنے کی رضامندی منتخب کریں۔'
          : 'Please confirm consent before subscribing.',
        'error'
      );
      return;
    }

    setSubmitting(true);
    try {
      await addDoc(collection(db, 'newsletterSubscribers'), {
        email: cleanEmail.slice(0, 200),
        consent: true,
        language,
        createdAt: serverTimestamp(),
      });
      setSubscribed(true);
      setEmail('');
      showToast(
        language === 'ur'
          ? 'شکریہ! آپ کا ای میل نیوز لیٹر میں شامل کر لیا گیا ہے۔'
          : 'Thank you for subscribing to NikZorah updates.',
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'newsletterSubscribers');
    } finally {
      setSubmitting(false);
    }
  };

  if (variant === 'card') {
    return (
      <form onSubmit={handleSubmit} className="max-w-md mx-auto space-y-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Mail className="w-4 h-4 text-[#64748B] absolute start-3.5 top-3 pointer-events-none" />
            <input
              type="email"
              required
              minLength={5}
              maxLength={200}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (subscribed) setSubscribed(false);
              }}
              placeholder={t('newsletterPlaceholder')}
              className="w-full ps-10 pe-4 py-2.5 text-xs rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] focus:outline-none focus:border-[#F06A28]"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="px-6 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] transition-colors whitespace-nowrap disabled:opacity-50"
          >
            {submitting ? '...' : t('subscribe')}
          </button>
        </div>
        <label className="inline-flex items-center gap-2 text-[11px] text-[#64748B] dark:text-[#94A3B8] cursor-pointer">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            className="accent-[#F06A28]"
          />
          <span>{t('newsletterConsent')}</span>
        </label>
        {subscribed && (
          <p className="text-xs text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>
              {language === 'ur' ? 'کامیابی سے سبسکرائب ہو گیا' : 'Subscribed to NikZorah dispatches'}
            </span>
          </p>
        )}
      </form>
    );
  }

  return (
    <div className="space-y-2.5">
      <p className="text-xs text-slate-300 leading-relaxed">
        {language === 'ur'
          ? 'نئی فیبرکس اور گھڑیوں کی کلیکشن کی بروقت اطلاع ای میل پر حاصل کریں۔'
          : 'Get notified about new fabric drops, seasonal watches, and exclusive offers.'}
      </p>
      <form onSubmit={handleSubmit} className="space-y-2">
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="email"
            required
            minLength={5}
            maxLength={200}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (subscribed) setSubscribed(false);
            }}
            placeholder={t('newsletterPlaceholder')}
            aria-label={t('newsletterPlaceholder')}
            className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400 focus:outline-none focus:border-[#F06A28]"
          />
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white transition-colors whitespace-nowrap disabled:opacity-50"
          >
            {submitting ? '...' : t('subscribe')}
          </button>
        </div>
        <label className="flex items-start gap-2 text-[11px] text-slate-400 cursor-pointer">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            className="mt-0.5 accent-[#F06A28]"
          />
          <span>{t('newsletterConsent')}</span>
        </label>
        {subscribed && (
          <p className="text-[11px] text-emerald-400 inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              {language === 'ur' ? 'آپ کا ای میل محفوظ ہو گیا ہے۔' : 'Subscribed! Check your inbox for future drops.'}
            </span>
          </p>
        )}
      </form>
    </div>
  );
};
