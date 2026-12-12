import React, { useEffect, useState } from 'react';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
} from 'firebase/auth';
import { AlertCircle, KeyRound, Loader2, ShieldAlert, X } from 'lucide-react';
import { auth } from '../../lib/firebase';
import { apiFetch } from '../../lib/apiClient';
import { checkServerAdminRecentReauth } from '../../lib/adminSecurityClient';
import { useApp } from '../../contexts/AppContext';

export interface AdminReauthModalProps {
  open: boolean;
  actionLabel: string;
  onVerified: () => Promise<void> | void;
  onCancel: () => void;
}

export const AdminReauthModal: React.FC<AdminReauthModalProps> = ({
  open,
  actionLabel,
  onVerified,
  onCancel,
}) => {
  const { user, language, showToast } = useApp();
  const isUr = language === 'ur';

  const [checkingFreshness, setCheckingFreshness] = useState(false);
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeUser = auth.currentUser || user;
  const hasPasswordProvider = Boolean(
    activeUser?.providerData?.some((p) => p.providerId === 'password')
  );
  const hasGoogleProvider = Boolean(
    activeUser?.providerData?.some((p) => p.providerId === 'google.com')
  );

  useEffect(() => {
    if (!open) {
      setPassword('');
      setErrorMsg(null);
      setSubmitting(false);
      return;
    }

    let cancelled = false;
    setCheckingFreshness(true);
    setErrorMsg(null);

    void (async () => {
      const check = await checkServerAdminRecentReauth(auth.currentUser || user, true);
      if (cancelled) return;
      if (check.reauthenticated) {
        setCheckingFreshness(false);
        try {
          await onVerified();
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Action failed after verification.');
        }
        return;
      }
      setCheckingFreshness(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const verifyServerAndContinue = async () => {
    const refreshedUser = auth.currentUser || user;
    if (!refreshedUser) {
      setErrorMsg(isUr ? 'براہ کرم دوبارہ سائن ان کریں۔' : 'No active Admin session. Sign in again.');
      return;
    }
    const serverCheck = await checkServerAdminRecentReauth(refreshedUser, true);
    if (!serverCheck.reauthenticated) {
      setErrorMsg(
        serverCheck.error ||
          (isUr
            ? 'سرور نے حالیہ ایڈمن تصدیق کی توثیق نہیں کی۔ دوبارہ کوشش کریں۔'
            : 'Server could not confirm recent reauthentication. Please retry.')
      );
      return;
    }
    showToast(isUr ? 'ایڈمن شناخت کی دوبارہ تصدیق ہو گئی۔' : 'Admin identity re-verified.', 'success');
    await onVerified();
  };

  const handlePasswordReauth = async (e: React.FormEvent) => {
    e.preventDefault();
    const current = auth.currentUser || user;
    if (!current || !password) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (typeof current.getIdToken === 'function') {
        try {
          const token = await current.getIdToken();
          if (token) headers.Authorization = `Bearer ${token}`;
        } catch {
          // Cookie session fallback
        }
      }
      const resp = await apiFetch('/api/admin/auth/reauth-password', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ password }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        reauthenticated?: boolean;
        error?: string;
      };
      if (resp.ok && json.reauthenticated) {
        showToast(isUr ? 'ایڈمن شناخت کی دوبارہ تصدیق ہو گئی۔' : 'Admin identity re-verified.', 'success');
        await onVerified();
        return;
      }

      if (hasPasswordProvider && current.email && typeof current.getIdToken === 'function') {
        const credential = EmailAuthProvider.credential(current.email, password);
        await reauthenticateWithCredential(current, credential);
        await verifyServerAndContinue();
        return;
      }

      setErrorMsg(
        json.error ||
          (isUr ? 'غلط ایڈمن پاس ورڈ۔ برائے مہربانی دوبارہ کوشش کریں۔' : 'Incorrect Admin password. Please try again.')
      );
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code.includes('wrong-password') || code.includes('invalid-credential')) {
        setErrorMsg(isUr ? 'غلط پاس ورڈ۔ برائے مہربانی دوبارہ کوشش کریں۔' : 'Incorrect password. Please try again.');
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : isUr
            ? 'دوبارہ تصدیق ناکام ہو گئی۔'
            : 'Password reauthentication failed.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleReauth = async () => {
    const current = auth.currentUser || user;
    if (!current) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'login' });
      await reauthenticateWithPopup(current, provider);
      await verifyServerAndContinue();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isUr
          ? 'گوگل تصدیق مکمل نہیں ہو سکی۔'
          : 'Google reauthentication failed.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#161B22] border border-[#E5E7EB] dark:border-white/10 shadow-xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#1E242B] dark:text-white">
                {isUr ? 'ایڈمن دوبارہ تصدیق درکار ہے' : 'Admin Reauthentication Required'}
              </h3>
              <p className="text-[11px] text-[#64748B]">
                {isUr ? 'حساس کارروائی: ' : 'Sensitive action: '}
                <strong className="text-[#1E242B] dark:text-white">{actionLabel}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close reauthentication dialog"
            className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F4F2EE] dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {checkingFreshness ? (
          <div className="py-6 flex flex-col items-center justify-center gap-2 text-xs text-[#64748B]">
            <Loader2 className="w-5 h-5 animate-spin text-[#6366F1]" />
            <span>{isUr ? 'سیکیورٹی ٹوکن چیک ہو رہا ہے...' : 'Checking fresh session status...'}</span>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-xs text-[#475569] dark:text-[#9CA3AF] leading-relaxed">
              {isUr
                ? 'پروڈکٹس، کیٹیگریز، اخراجات، پالیسیاں یا صارفین کے مستقل ریکارڈ حذف کرنے سے پہلے گزشتہ 2 منٹ میں ایڈمن شناخت کی دوبارہ تصدیق لازمی ہے۔'
                : 'Deleting products, categories, expenses, policies, or executing permanent account deletions requires confirming your Admin credentials within the last 2 minutes.'}
            </p>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {activeUser && (
              <form onSubmit={handlePasswordReauth} className="space-y-3">
                <div>
                  <label className="text-[11px] font-medium text-[#64748B] block mb-1">
                    {isUr
                      ? 'ایڈمن پاس ورڈ درج کریں'
                      : `Confirm Admin password${activeUser.email ? ` for ${activeUser.email}` : ''}`}
                  </label>
                  <div className="relative">
                    <KeyRound className="w-3.5 h-3.5 text-[#64748B] absolute start-3 top-2.5" />
                    <input
                      type="password"
                      required
                      autoFocus
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={isUr ? 'اپنا ایڈمن پاس ورڈ درج کریں' : 'Enter your Admin password'}
                      className="w-full ps-9 pe-3 py-2 text-xs rounded-lg border border-[#E5E7EB] dark:border-white/15 bg-white dark:bg-[#0D1117] focus:outline-none focus:border-[#6366F1]"
                    />
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={submitting || !password}
                    className="flex-1 py-2 px-4 rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {submitting
                      ? isUr
                        ? 'تصدیق ہو رہی ہے...'
                        : 'Verifying...'
                      : isUr
                      ? 'تصدیق کریں اور جاری رکھیں'
                      : 'Confirm & Proceed'}
                  </button>
                  <button
                    type="button"
                    onClick={onCancel}
                    className="px-4 py-2 rounded-lg border border-[#E5E7EB] dark:border-white/15 text-xs font-medium"
                  >
                    {isUr ? 'منسوخ' : 'Cancel'}
                  </button>
                </div>
              </form>
            )}

            {hasGoogleProvider && (
              <div className="space-y-2 pt-1">
                {hasPasswordProvider && (
                  <div className="relative text-center text-[11px] text-[#64748B]">
                    <span className="px-2 bg-white dark:bg-[#161B22]">
                      {isUr ? 'یا' : 'or'}
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleGoogleReauth()}
                  className="w-full py-2 px-4 rounded-lg border border-[#E5E7EB] dark:border-white/15 bg-[#F8F9FB] dark:bg-[#0D1117] hover:border-[#6366F1] text-xs font-semibold text-[#1E242B] dark:text-white disabled:opacity-50"
                >
                  {submitting
                    ? isUr
                      ? 'تصدیق ہو رہی ہے...'
                      : 'Verifying...'
                    : isUr
                    ? 'گوگل کے ساتھ دوبارہ تصدیق کریں'
                    : 'Reauthenticate with Google'}
                </button>
                {!hasPasswordProvider && (
                  <button
                    type="button"
                    onClick={onCancel}
                    className="w-full py-2 px-4 rounded-lg border border-[#E5E7EB] dark:border-white/15 text-xs font-medium"
                  >
                    {isUr ? 'منسوخ' : 'Cancel'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
