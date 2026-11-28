import React, { useEffect, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { FileCheck2, RotateCcw, Save } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  DEFAULT_POLICIES,
  DEFAULT_PUBLICATION_INFO,
  POLICY_ORDER,
} from '../../data/finalizedPolicies';
import type { PolicySlug, PublicationInfoDoc } from '../../types/nikzorah';

const POLICY_LABELS: Record<PolicySlug, string> = {
  shipping: 'Shipping & Delivery',
  terms: 'Terms & Conditions',
  return: 'Return & Refund',
  privacy: 'Privacy Policy',
  cancellation: 'Cancellation Policy',
  faq: 'Customer FAQ',
};

const cardCls =
  'rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-6 space-y-5';
const inputCls =
  'w-full px-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/10 bg-white dark:bg-[#0D1117] text-[#1E242B] dark:text-white focus:outline-none focus:border-[#6366F1]';

export const AdminPoliciesManager: React.FC<{
  onAudit?: (action: string, targetPath: string, summary: string) => void;
}> = ({ onAudit }) => {
  const { user, policyDocs, publicationInfo, showToast, language } = useApp();
  const isUr = language === 'ur';

  const [selectedSlug, setSelectedSlug] = useState<PolicySlug>('shipping');
  const [titleEn, setTitleEn] = useState('');
  const [titleUr, setTitleUr] = useState('');
  const [bodyEn, setBodyEn] = useState('');
  const [bodyUr, setBodyUr] = useState('');
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [pubForm, setPubForm] = useState<Omit<PublicationInfoDoc, 'policyId'>>({
    effectiveDate: publicationInfo.effectiveDate,
    lastUpdatedDate: publicationInfo.lastUpdatedDate,
    legalBusinessName: publicationInfo.legalBusinessName,
    registeredBusinessAddress: publicationInfo.registeredBusinessAddress,
    returnAddress: publicationInfo.returnAddress,
    applicableLawEn: publicationInfo.applicableLawEn || '',
    applicableLawUr: publicationInfo.applicableLawUr || '',
  });
  const [savingPub, setSavingPub] = useState(false);

  useEffect(() => {
    const active = policyDocs[selectedSlug] || DEFAULT_POLICIES[selectedSlug];
    setTitleEn(active.titleEn);
    setTitleUr(active.titleUr);
    setBodyEn(active.bodyEn);
    setBodyUr(active.bodyUr);
  }, [selectedSlug, policyDocs]);

  useEffect(() => {
    setPubForm({
      effectiveDate: publicationInfo.effectiveDate,
      lastUpdatedDate: publicationInfo.lastUpdatedDate,
      legalBusinessName: publicationInfo.legalBusinessName,
      registeredBusinessAddress: publicationInfo.registeredBusinessAddress,
      returnAddress: publicationInfo.returnAddress,
      applicableLawEn: publicationInfo.applicableLawEn || '',
      applicableLawUr: publicationInfo.applicableLawUr || '',
    });
  }, [publicationInfo]);

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || savingPolicy) return;
    setSavingPolicy(true);
    try {
      await setDoc(
        doc(db, 'policies', selectedSlug),
        {
          policyId: selectedSlug,
          titleEn: titleEn.trim().slice(0, 200),
          titleUr: titleUr.trim().slice(0, 200),
          bodyEn: bodyEn.trim().slice(0, 25000),
          bodyUr: bodyUr.trim().slice(0, 25000),
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      onAudit?.('UPDATE_POLICY', `policies/${selectedSlug}`, `Updated ${POLICY_LABELS[selectedSlug]} (EN & UR)`);
      showToast(`${POLICY_LABELS[selectedSlug]} saved in English & Urdu.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `policies/${selectedSlug}`);
      showToast('Failed to save policy document.', 'error');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleRestoreDefault = () => {
    const def = DEFAULT_POLICIES[selectedSlug];
    setTitleEn(def.titleEn);
    setTitleUr(def.titleUr);
    setBodyEn(def.bodyEn);
    setBodyUr(def.bodyUr);
    showToast(`Loaded finalized official text for ${POLICY_LABELS[selectedSlug]}. Click Save to publish.`, 'info');
  };

  const handleSavePublication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || savingPub) return;
    setSavingPub(true);
    try {
      await setDoc(
        doc(db, 'policies', 'publication'),
        {
          policyId: 'publication',
          effectiveDate: pubForm.effectiveDate.trim().slice(0, 160),
          lastUpdatedDate: pubForm.lastUpdatedDate.trim().slice(0, 160),
          legalBusinessName: pubForm.legalBusinessName.trim().slice(0, 240),
          registeredBusinessAddress: pubForm.registeredBusinessAddress.trim().slice(0, 500),
          returnAddress: pubForm.returnAddress.trim().slice(0, 500),
          applicableLawEn: (pubForm.applicableLawEn || '').trim().slice(0, 400),
          applicableLawUr: (pubForm.applicableLawUr || '').trim().slice(0, 400),
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      onAudit?.('UPDATE_POLICY_PUBLICATION', 'policies/publication', 'Updated legal business & publication fields');
      showToast('Publication & legal business fields saved.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'policies/publication');
      showToast('Failed to save publication info.', 'error');
    } finally {
      setSavingPub(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Editable Policy Documents (EN + UR) */}
      <form onSubmit={handleSavePolicy} className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-[#6366F1]" />
              <span>
                {isUr ? 'دو لسانی ویب سائٹ پالیسیز ایڈیٹر (English & اردو)' : 'Bilingual Website Policies Editor (English & اردو)'}
              </span>
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              {isUr
                ? '6 پالیسی دستاویزات میں سے کسی میں بھی ترمیم کریں۔ اردو پالیسی خودکار طور پر جمیل نوری نستعلیق میں ظاہر ہوتی ہے۔'
                : 'Edit any of the 6 policy documents. Urdu policy pages render automatically in Jameel Noori Nastaleeq 14px.'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleRestoreDefault}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-white/15 hover:border-[#F06A28]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{isUr ? 'حتمی ڈیفالٹ لوڈ کریں' : 'Load Official Default'}</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 border-b border-[#E5E7EB] dark:border-white/10 pb-3">
          {POLICY_ORDER.map((slug) => (
            <button
              key={slug}
              type="button"
              onClick={() => setSelectedSlug(slug)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                selectedSlug === slug
                  ? 'bg-[#6366F1] text-white'
                  : 'bg-[#F8F9FB] dark:bg-[#0D1117] text-[#64748B] dark:text-[#9CA3AF] hover:text-[#1E242B] dark:hover:text-white'
              }`}
            >
              {POLICY_LABELS[slug]}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="space-y-3">
            <div>
              <label className="text-[11px] font-medium text-[#64748B] block mb-1">Title (English)</label>
              <input
                required
                value={titleEn}
                onChange={(e) => setTitleEn(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                Policy Content (English — Markdown headings ### allowed)
              </label>
              <textarea
                required
                rows={14}
                value={bodyEn}
                onChange={(e) => setBodyEn(e.target.value)}
                className={`${inputCls} font-mono-tabular leading-relaxed`}
              />
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="text-[11px] font-medium text-[#64748B] block mb-1">Title (اردو)</label>
              <input
                required
                dir="rtl"
                value={titleUr}
                onChange={(e) => setTitleUr(e.target.value)}
                className={`${inputCls} font-urdu-policy`}
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                Policy Content (اردو — Jameel Noori Nastaleeq 14px)
              </label>
              <textarea
                required
                rows={14}
                dir="rtl"
                value={bodyUr}
                onChange={(e) => setBodyUr(e.target.value)}
                className={`${inputCls} font-urdu-policy`}
              />
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={savingPolicy}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#6366F1] hover:bg-[#4F46E5] text-white disabled:opacity-50"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{savingPolicy ? 'Saving Policy...' : `Publish ${POLICY_LABELS[selectedSlug]} Updates`}</span>
        </button>
      </form>

      {/* Configurable Publication & Legal Business Fields (Never Invented) */}
      <form onSubmit={handleSavePublication} className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[#1E242B] dark:text-white">
              Publication Information &amp; Legal Placeholders
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Update these fields only with confirmed legal business details and publication dates. Unconfirmed placeholders remain clearly marked until filled.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              setPubForm({
                effectiveDate: DEFAULT_PUBLICATION_INFO.effectiveDate,
                lastUpdatedDate: DEFAULT_PUBLICATION_INFO.lastUpdatedDate,
                legalBusinessName: DEFAULT_PUBLICATION_INFO.legalBusinessName,
                registeredBusinessAddress: DEFAULT_PUBLICATION_INFO.registeredBusinessAddress,
                returnAddress: DEFAULT_PUBLICATION_INFO.returnAddress,
                applicableLawEn: DEFAULT_PUBLICATION_INFO.applicableLawEn || '',
                applicableLawUr: DEFAULT_PUBLICATION_INFO.applicableLawUr || '',
              })
            }
            className="text-xs text-[#64748B] hover:text-[#F06A28]"
          >
            Reset Placeholders
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">Effective Date</label>
            <input
              value={pubForm.effectiveDate}
              onChange={(e) => setPubForm({ ...pubForm, effectiveDate: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">Last Updated Date</label>
            <input
              value={pubForm.lastUpdatedDate}
              onChange={(e) => setPubForm({ ...pubForm, lastUpdatedDate: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">Legal Business Name</label>
            <input
              value={pubForm.legalBusinessName}
              onChange={(e) => setPubForm({ ...pubForm, legalBusinessName: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">Registered Business Address</label>
            <input
              value={pubForm.registeredBusinessAddress}
              onChange={(e) => setPubForm({ ...pubForm, registeredBusinessAddress: e.target.value })}
              className={inputCls}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">
              Authorized Return Address
            </label>
            <input
              value={pubForm.returnAddress}
              onChange={(e) => setPubForm({ ...pubForm, returnAddress: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">Applicable Law (EN)</label>
            <input
              value={pubForm.applicableLawEn || ''}
              onChange={(e) => setPubForm({ ...pubForm, applicableLawEn: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#64748B] block mb-1">Applicable Law (اردو)</label>
            <input
              dir="rtl"
              value={pubForm.applicableLawUr || ''}
              onChange={(e) => setPubForm({ ...pubForm, applicableLawUr: e.target.value })}
              className={`${inputCls} font-urdu-policy`}
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={savingPub}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#6366F1] hover:bg-[#4F46E5] text-white disabled:opacity-50"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{savingPub ? 'Saving...' : 'Save Publication Information'}</span>
        </button>
      </form>
    </div>
  );
};
