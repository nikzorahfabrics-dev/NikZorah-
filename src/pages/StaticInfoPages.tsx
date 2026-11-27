import React, { useState } from 'react';
import { MessageCircle, Mail, Copy, Phone } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { NikZorahCoverageMap } from '../components/GoogleMapsSupport';
import { TrackOrderForm } from '../components/TrackOrderForm';

const BUSINESS_WHATSAPP = '03065257564';
const BUSINESS_EMAIL = 'nikzorahfabrics@gmail.com';

export const AboutPage: React.FC = () => {
  const { language, publicSettings } = useApp();
  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-14 space-y-12">
      <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
        <div className="md:col-span-6 space-y-4">
          <p className="text-xs uppercase tracking-widest text-[#F06A28] font-semibold">Our Story</p>
          <h1 className="font-display text-4xl font-semibold">About NikZorah</h1>
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8] leading-relaxed whitespace-pre-line">
            {language === 'ur' ? publicSettings.aboutUsUr : publicSettings.aboutUsEn}
          </p>
        </div>
        <div className="md:col-span-6 rounded-2xl overflow-hidden aspect-[4/3] bg-[#F4F2EE]">
          <img
            src="/src/assets/images/nikzorah_studio_fabrics_1795620182206.jpg"
            alt="NikZorah studio fabrics"
            className="w-full h-full object-cover"
          />
        </div>
      </div>
    </div>
  );
};

export const ContactPage: React.FC = () => {
  const { showToast, language } = useApp();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');

  const whatsapp = BUSINESS_WHATSAPP;
  const contactEmail = BUSINESS_EMAIL;
  const waHref = 'https://wa.me/923065257564';

  const copyContact = (value: string, label: string) => {
    navigator.clipboard?.writeText(value);
    showToast(`${label} (${value}) copied.`, 'success');
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-14 space-y-12">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
        <div className="space-y-5">
          <p className="text-xs uppercase tracking-widest text-[#F06A28] font-semibold">Customer Care</p>
          <h1 className="font-display text-4xl font-semibold">
            {language === 'ur' ? 'نک زورا سے رابطہ کریں' : 'Contact NikZorah'}
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
            {language === 'ur'
              ? 'آرڈرز، ڈلیوری یا پروڈکٹ معلومات کے لیے ہمارے آفیشل واٹس ایپ نمبر یا ای میل پر براہِ راست رابطہ کریں۔'
              : 'Reach our customer support team directly via official WhatsApp, email, or phone for order updates and product questions.'}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
            <div className="p-4 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[#1E242B] dark:text-white text-xs font-semibold">
                  <MessageCircle className="w-4 h-4 text-[#F06A28]" />
                  <span>{language === 'ur' ? 'واٹس ایپ' : 'Business WhatsApp'}</span>
                </div>
                <button
                  type="button"
                  onClick={() => copyContact(whatsapp, 'WhatsApp number')}
                  aria-label="Copy WhatsApp number"
                  className="p-1 text-[#64748B] hover:text-[#1E242B] dark:hover:text-white"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="block font-mono-tabular text-base font-semibold hover:underline"
              >
                03065257564
              </a>
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                {language === 'ur' ? 'آرڈرز اور ٹریکنگ کے لیے' : 'Orders, Sizing & Delivery Help'}
              </p>
            </div>

            <div className="p-4 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[#1E242B] dark:text-white text-xs font-semibold">
                  <Mail className="w-4 h-4 text-[#F06A28]" />
                  <span>{language === 'ur' ? 'ای میل' : 'Business Email'}</span>
                </div>
                <button
                  type="button"
                  onClick={() => copyContact(contactEmail, 'Email address')}
                  aria-label="Copy email address"
                  className="p-1 text-[#64748B] hover:text-[#1E242B] dark:hover:text-white"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
              <a
                href="mailto:nikzorahfabrics@gmail.com"
                className="block text-sm font-semibold break-all hover:underline"
              >
                nikzorahfabrics@gmail.com
              </a>
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                {language === 'ur' ? 'آفیشل سپورٹ ای میل' : 'Official Store Support Email'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              <span>Chat on WhatsApp</span>
            </a>
            <a
              href="tel:03065257564"
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E] hover:border-[#1E242B]"
            >
              <Phone className="w-4 h-4" />
              <span>Call 03065257564</span>
            </a>
            <a
              href="mailto:nikzorahfabrics@gmail.com"
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E] hover:border-[#1E242B]"
            >
              <Mail className="w-4 h-4" />
              <span>Email nikzorahfabrics@gmail.com</span>
            </a>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            showToast(
              `Thank you! For quick help, message WhatsApp ${whatsapp} or email ${contactEmail}.`,
              'success'
            );
            setName('');
            setEmail('');
            setMessage('');
          }}
          className="p-6 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-4"
        >
          <h2 className="font-display text-2xl font-semibold">Send an Inquiry</h2>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your Name"
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
          />
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email Address"
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
          />
          <textarea
            required
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="How can our team assist you?"
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
          />
          <button
            type="submit"
            className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#1E242B] text-white dark:bg-[#F06A28]"
          >
            Submit Inquiry
          </button>
        </form>
      </div>

      <NikZorahCoverageMap />
    </div>
  );
};

export const TrackOrderPage: React.FC = () => {
  const { t } = useApp();

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14 space-y-8">
      <div className="space-y-2">
        <p className="text-xs uppercase tracking-widest text-[#F06A28] font-semibold">TCS &amp; Dispatch</p>
        <h1 className="font-display text-4xl font-semibold">{t('trackOrder')}</h1>
        <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">
          Enter your Firestore <span className="font-mono-tabular">order_id</span> or order number to view live shipment status, or check a TCS consignment number.
        </p>
      </div>

      <TrackOrderForm />

      <NikZorahCoverageMap />
    </div>
  );
};

export const PolicyPage: React.FC<{
  type: 'faq' | 'shipping' | 'return' | 'privacy' | 'terms';
}> = ({ type }) => {
  const { publicSettings } = useApp();
  const content: Record<typeof type, { title: string; sections: Array<{ h: string; p: string }> }> = {
    faq: {
      title: 'Frequently Asked Questions',
      sections: [
        { h: 'How do I place an order on NikZorah?', p: 'Add your chosen fabric suit or watch to your Cart, sign in to your NikZorah account, enter or select your shipping address, and confirm your Cash on Delivery order.' },
        { h: 'Which payment methods are supported?', p: 'Cash on Delivery (COD) is currently active nationwide across Pakistan. Additional digital payment methods will be enabled in a future update.' },
        { h: 'How can I contact NikZorah support?', p: 'Message us directly on WhatsApp at 03065257564 or email nikzorahfabrics@gmail.com for quick order or product support.' },
      ],
    },
    shipping: {
      title: 'Shipping Policy',
      sections: [
        { h: 'Nationwide Delivery', p: `Standard nationwide shipping across Pakistan is PKR ${publicSettings.shippingFeePkr}, and free on qualifying orders above PKR ${publicSettings.freeShippingThresholdPkr.toLocaleString()}.` },
        { h: 'Courier Dispatch', p: 'Dispatches are handled via TCS Express and verified regional partners. Tracking numbers are issued once your parcel is handed over to the courier.' },
      ],
    },
    return: {
      title: 'Return & Refund Policy',
      sections: [
        { h: 'Return Eligibility', p: 'Unstitched fabric suits and watches must remain unused, unwashed, unworn, and in original packaging with tags/seals intact. Return requests can be initiated from your Account Returns portal.' },
        { h: 'Pre-Order Cancellation', p: 'Pre-order items follow the expected availability schedule listed on the product page and can be cancelled prior to dispatch.' },
      ],
    },
    privacy: {
      title: 'Privacy Policy',
      sections: [
        { h: 'Customer Data Protection', p: 'Personal contact details, addresses, and private order records are strictly isolated in Firestore and accessible only to you and authorized NikZorah staff.' },
        { h: 'Marketing Consent', p: 'Email and WhatsApp updates are sent strictly with explicit user consent.' },
      ],
    },
    terms: {
      title: 'Terms & Conditions',
      sections: [
        { h: 'Official Brand Storefront', p: 'This platform is the official retail online store for NikZorah Pakistan offering Pakistani Fabrics and Watches.' },
        { h: 'Pricing & Verification', p: 'All prices and stock levels are validated prior to order confirmation.' },
      ],
    },
  };

  const docData = content[type];
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14 space-y-8">
      <h1 className="font-display text-4xl font-semibold">{docData.title}</h1>
      <div className="space-y-6">
        {docData.sections.map((s) => (
          <div key={s.h} className="p-6 rounded-xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] space-y-2">
            <h2 className="font-display text-xl font-semibold">{s.h}</h2>
            <p className="text-sm text-[#64748B] dark:text-[#94A3B8] leading-relaxed">{s.p}</p>
          </div>
        ))}
      </div>
    </div>
  );
};
