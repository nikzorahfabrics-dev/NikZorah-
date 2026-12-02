import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  RecaptchaVerifier,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  updateProfile,
  type ConfirmationResult,
} from 'firebase/auth';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Package,
  Phone,
  RefreshCw,
  ShieldCheck,
  User as UserIcon,
  Zap,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import firebaseConfig from '../../firebase-applet-config.json';
import { isAuthorizedAdminEmail, PRIMARY_ADMIN_EMAIL } from '../../shared/businessPolicy';
import { useApp } from '../contexts/AppContext';
import { BrandLogo } from '../components/BrandLogo';

type AuthTab = 'login' | 'register' | 'otp';

function formatAuthError(err: unknown, isUr: boolean): {
  message: string;
  isOperationNotAllowed: boolean;
  isUnauthorizedDomain: boolean;
} {
  const code = (err as { code?: string })?.code || '';
  if (code.includes('operation-not-allowed')) {
    return {
      message: isUr
        ? 'یہ سائن ان طریقہ ابھی فائر بیس میں فعال نہیں ہے۔ آپ نیچے گوگل کے ذریعے فوراً جاری رکھ سکتے ہیں۔'
        : 'This sign-in method (Email/Password or Phone) is not enabled in Firebase Authentication yet. You can continue immediately with Google below, or enable this provider in Firebase Console.',
      isOperationNotAllowed: true,
      isUnauthorizedDomain: false,
    };
  }
  if (code.includes('unauthorized-domain')) {
    return {
      message: isUr
        ? 'یہ ڈومین ابھی فائر بیس آتھنٹیکیشن میں مجاز نہیں ہے۔ برائے مہربانی ڈومین شامل کریں یا ای میل/پاس ورڈ سے سائن ان کریں۔'
        : 'This domain is not authorized in Firebase Authentication yet. Add the hostname below under Firebase Console → Authentication → Settings → Authorized domains, or sign in with Email/Password below.',
      isOperationNotAllowed: false,
      isUnauthorizedDomain: true,
    };
  }
  if (code.includes('wrong-password') || code.includes('invalid-credential')) {
    return {
      message: isUr
        ? 'ای میل یا پاس ورڈ غلط ہے۔ برائے مہربانی دوبارہ چیک کریں۔'
        : 'Incorrect email or password. Please check your credentials and try again.',
      isOperationNotAllowed: false,
      isUnauthorizedDomain: false,
    };
  }
  if (code.includes('invalid-email')) {
    return {
      message: isUr ? 'برائے مہربانی درست ای میل ایڈریس درج کریں۔' : 'Please enter a valid email address.',
      isOperationNotAllowed: false,
      isUnauthorizedDomain: false,
    };
  }
  if (code.includes('user-not-found')) {
    return {
      message: isUr
        ? 'اس ای میل کے ساتھ نک زورا کا کوئی اکاؤنٹ موجود نہیں ہے۔'
        : 'No NikZorah account found with this email address.',
      isOperationNotAllowed: false,
      isUnauthorizedDomain: false,
    };
  }
  if (code.includes('email-already-in-use')) {
    return {
      message: isUr
        ? 'اس ای میل پر اکاؤنٹ پہلے سے موجود ہے۔ سائن ان کر کے دیکھیں۔'
        : 'An account with this email already exists. Try signing in instead.',
      isOperationNotAllowed: false,
      isUnauthorizedDomain: false,
    };
  }
  if (code.includes('weak-password')) {
    return {
      message: isUr
        ? 'پاس ورڈ کم از کم 6 حروف کا ہونا چاہیے۔'
        : 'Password should be at least 6 characters long.',
      isOperationNotAllowed: false,
      isUnauthorizedDomain: false,
    };
  }
  if (code.includes('popup-closed-by-user') || code.includes('cancelled-popup-request')) {
    return {
      message: isUr
        ? 'گوگل سائن ان ونڈو مکمل ہونے سے پہلے بند ہو گئی۔ برائے مہربانی دوبارہ کوشش کریں۔'
        : 'Google sign-in popup was closed before completing. Please try again.',
      isOperationNotAllowed: false,
      isUnauthorizedDomain: false,
    };
  }
  if (code.includes('popup-blocked')) {
    return {
      message: isUr
        ? 'آپ کے براؤزر نے سائن ان پاپ اپ بلاک کر دیا ہے۔ برائے مہربانی پاپ اپس کی اجازت دیں۔'
        : 'Sign-in popup was blocked by your browser. Please allow popups and try again.',
      isOperationNotAllowed: false,
      isUnauthorizedDomain: false,
    };
  }
  if (code.includes('too-many-requests')) {
    return {
      message: isUr
        ? 'بہت زیادہ کوششیں کی گئیں۔ برائے مہربانی چند لمحے انتظار کریں۔'
        : 'Too many attempts. Please wait a few moments before trying again.',
      isOperationNotAllowed: false,
      isUnauthorizedDomain: false,
    };
  }
  return {
    message:
      (err as { message?: string })?.message ||
      (isUr ? 'سائن ان ناکام ہو گیا۔ برائے مہربانی دوبارہ کوشش کریں۔' : 'Authentication failed. Please try again.'),
    isOperationNotAllowed: false,
    isUnauthorizedDomain: false,
  };
}

export const AuthPage: React.FC<{ initialTab?: AuthTab }> = ({ initialTab = 'login' }) => {
  const { user, refreshAuthUser, logout, showToast, language } = useApp();
  const isUr = language === 'ur';
  const navigate = useNavigate();
  const location = useLocation();
  const redirectPath = new URLSearchParams(location.search).get('redirect') || '/account';
  const isAdminRedirect = redirectPath.startsWith('/admin');

  const [tab, setTab] = useState<AuthTab>(initialTab);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [phone, setPhone] = useState('+92');
  const [otpCode, setOtpCode] = useState('');
  const [confirmResult, setConfirmResult] = useState<ConfirmationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [providerDisabledNotice, setProviderDisabledNotice] = useState<'email' | 'phone' | null>(null);
  const [domainNotice, setDomainNotice] = useState(false);
  const [copiedHost, setCopiedHost] = useState<string | null>(null);
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);

  const firebaseProvidersUrl = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;
  const firebaseAuthSettingsUrl = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;
  const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
  const suggestedDomains = React.useMemo(() => {
    const hosts: string[] = [];
    if (currentHost) hosts.push(currentHost);
    if (currentHost.startsWith('ais-dev-')) {
      hosts.push(currentHost.replace(/^ais-dev-/, 'ais-pre-'));
    } else if (currentHost.startsWith('ais-pre-')) {
      hosts.push(currentHost.replace(/^ais-pre-/, 'ais-dev-'));
    }
    return Array.from(new Set(hosts));
  }, [currentHost]);

  const handleCopyHost = async (host: string) => {
    try {
      await navigator.clipboard.writeText(host);
      setCopiedHost(host);
      showToast(`Copied: ${host}`, 'success');
      setTimeout(() => setCopiedHost((prev) => (prev === host ? null : prev)), 2500);
    } catch {
      showToast('Select and copy the hostname manually.', 'info');
    }
  };

  const disposeRecaptcha = useCallback(() => {
    if (recaptchaRef.current) {
      try {
        recaptchaRef.current.clear();
      } catch {
        // ignore clear errors if widget was already torn down
      }
      recaptchaRef.current = null;
    }
    if (typeof document !== 'undefined') {
      const container = document.getElementById('nz-recaptcha-container');
      if (container) {
        container.innerHTML = '';
      }
      const badges = document.querySelectorAll('.grecaptcha-badge');
      badges.forEach((b) => b.remove());
    }
  }, []);

  useEffect(() => {
    setTab(initialTab);
    setErrorMsg(null);
    setProviderDisabledNotice(null);
    setDomainNotice(false);
    setConfirmResult(null);
    disposeRecaptcha();
  }, [initialTab, disposeRecaptcha]);

  useEffect(() => {
    if (tab !== 'otp') {
      setConfirmResult(null);
      disposeRecaptcha();
    }
  }, [tab, disposeRecaptcha]);

  useEffect(() => {
    return () => {
      disposeRecaptcha();
    };
  }, [disposeRecaptcha]);

  useEffect(() => {
    if (!user) return;
    if (isAdminRedirect && !isAuthorizedAdminEmail(user.email)) {
      return;
    }
    if (user.emailVerified || !user.email) {
      navigate(redirectPath, { replace: true });
    }
  }, [user, isAdminRedirect, navigate, redirectPath]);

  const handleGoogleSignIn = async () => {
    setGoogleLoading(true);
    setLoading(true);
    setErrorMsg(null);
    setProviderDisabledNotice(null);
    setDomainNotice(false);
    try {
      if (isAdminRedirect && auth.currentUser && !isAuthorizedAdminEmail(auth.currentUser.email)) {
        await signOut(auth);
      }
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, provider);
      if (isAdminRedirect && !isAuthorizedAdminEmail(cred.user.email)) {
        const deniedMsg = isUr
          ? `اکاؤنٹ ${cred.user.email || cred.user.uid} ایڈمن پینل کے لیے مجاز نہیں ہے۔ صرف ${PRIMARY_ADMIN_EMAIL} سے سائن ان کریں۔`
          : `Account ${cred.user.email || cred.user.uid} is not authorized for Admin access. Please sign in with ${PRIMARY_ADMIN_EMAIL}.`;
        setErrorMsg(deniedMsg);
        showToast(deniedMsg, 'error');
        return;
      }
      showToast(
        language === 'ur' ? 'نک زورا میں خوش آمدید۔' : 'Signed in to NikZorah.',
        'success'
      );
      navigate(redirectPath, { replace: true });
    } catch (err) {
      const { message, isUnauthorizedDomain } = formatAuthError(err, isUr);
      setErrorMsg(message);
      if (isUnauthorizedDomain) setDomainNotice(true);
      showToast(message, 'error');
    } finally {
      setGoogleLoading(false);
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setProviderDisabledNotice(null);
    setDomainNotice(false);

    if (tab === 'register' && password !== confirmPassword) {
      setErrorMsg(isUr ? 'پاس ورڈ آپس میں میل نہیں کھاتے۔' : 'Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      if (isAdminRedirect && auth.currentUser && !isAuthorizedAdminEmail(auth.currentUser.email)) {
        await signOut(auth);
      }
      if (tab === 'login') {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        if (isAdminRedirect && !isAuthorizedAdminEmail(cred.user.email)) {
          const deniedMsg = isUr
            ? `اکاؤنٹ ${cred.user.email || cred.user.uid} ایڈمن پینل کے لیے مجاز نہیں ہے۔ صرف ${PRIMARY_ADMIN_EMAIL} سے سائن ان کریں۔`
            : `Account ${cred.user.email || cred.user.uid} is not authorized for Admin access. Sign in with ${PRIMARY_ADMIN_EMAIL}.`;
          setErrorMsg(deniedMsg);
          showToast(deniedMsg, 'error');
          return;
        }
        if (!cred.user.emailVerified) {
          showToast(
            isUr ? 'چیک آؤٹ کھولنے کے لیے اپنا ای میل تصدیق کریں۔' : 'Please verify your email address to unlock checkout.',
            'info'
          );
        } else {
          showToast(isUr ? 'نک زورا میں خوش آمدید۔' : 'Welcome back to NikZorah.', 'success');
          navigate(redirectPath, { replace: true });
        }
      } else if (tab === 'register') {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (name.trim()) {
          await updateProfile(cred.user, { displayName: name.trim() });
        }
        await sendEmailVerification(cred.user);
        showToast(
          isUr
            ? 'اکاؤنٹ بن گیا! تصدیقی لنک کے لیے اپنا ای میل ان باکس چیک کریں۔'
            : 'Account created! Check your inbox for the verification link.',
          'success'
        );
      }
    } catch (err) {
      const { message, isOperationNotAllowed, isUnauthorizedDomain } = formatAuthError(err, isUr);
      setErrorMsg(message);
      if (isOperationNotAllowed) setProviderDisabledNotice('email');
      if (isUnauthorizedDomain) setDomainNotice(true);
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    const targetEmail = email.trim();
    setErrorMsg(null);
    setResetMessage(null);
    if (!targetEmail || !targetEmail.includes('@')) {
      setErrorMsg(
        isUr
          ? 'پاس ورڈ ری سیٹ لنک حاصل کرنے کے لیے پہلے اوپر اپنا درست ای میل ایڈریس درج کریں۔'
          : 'Enter your email address above first to receive a password reset link.'
      );
      return;
    }
    setResetSending(true);
    try {
      await sendPasswordResetEmail(auth, targetEmail);
      const msg = isUr
        ? `پاس ورڈ ری سیٹ لنک ${targetEmail} پر بھیج دیا گیا ہے۔ برائے مہربانی ان باکس اور اسپیم فولڈر چیک کریں۔`
        : `Password reset link sent to ${targetEmail}. Check your inbox and spam folder.`;
      setResetMessage(msg);
      showToast(msg, 'success');
    } catch (err) {
      const { message, isUnauthorizedDomain } = formatAuthError(err, isUr);
      setErrorMsg(message);
      if (isUnauthorizedDomain) setDomainNotice(true);
      showToast(message, 'error');
    } finally {
      setResetSending(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    setProviderDisabledNotice(null);
    setDomainNotice(false);
    try {
      disposeRecaptcha();
      recaptchaRef.current = new RecaptchaVerifier(auth, 'nz-recaptcha-container', {
        size: 'invisible',
      });
      const result = await signInWithPhoneNumber(auth, phone.trim(), recaptchaRef.current);
      setConfirmResult(result);
      showToast(isUr ? 'تصدیقی او ٹی پی آپ کے فون پر بھیج دیا گیا ہے۔' : 'Verification OTP sent to your phone.', 'success');
    } catch (err) {
      disposeRecaptcha();
      const { message, isOperationNotAllowed, isUnauthorizedDomain } = formatAuthError(err, isUr);
      setErrorMsg(message);
      if (isOperationNotAllowed) setProviderDisabledNotice('phone');
      if (isUnauthorizedDomain) setDomainNotice(true);
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmResult) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      await confirmResult.confirm(otpCode.trim());
      showToast(isUr ? 'فون نمبر تصدیق ہو گیا اور آپ سائن ان ہو گئے۔' : 'Phone number verified and signed in.', 'success');
      navigate(redirectPath, { replace: true });
    } catch (err) {
      const { message } = formatAuthError(err, isUr);
      setErrorMsg(message);
      showToast(isUr ? 'غلط تصدیقی کوڈ۔' : 'Invalid verification code.', 'error');
    } finally {
      setLoading(false);
    }
  };

  if (user && !user.emailVerified && user.email) {
    const nonAdminRedirectBlock = isAdminRedirect && !isAuthorizedAdminEmail(user.email);
    return (
      <div className="min-h-[75vh] bg-[#F8F9FB] dark:bg-[#0F1419] py-14 px-4 flex items-center justify-center">
        <div className="max-w-md w-full p-8 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] shadow-sm space-y-5 text-center">
          <div className="w-12 h-12 rounded-full bg-[#FFF4EE] text-[#F06A28] mx-auto flex items-center justify-center">
            <Mail className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-semibold">
              {nonAdminRedirectBlock
                ? isUr
                  ? 'ایڈمن اکاؤنٹ درکار ہے'
                  : 'Admin Account Required'
                : isUr
                ? 'اپنا ای میل تصدیق کریں'
                : 'Verify Your Email'}
            </h1>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
              {nonAdminRedirectBlock ? (
                isUr ? (
                  <>
                    آپ فی الحال غیر تصدیق شدہ اکاؤنٹ <strong dir="ltr" className="text-[#1E242B] dark:text-white">{user.email}</strong> سے سائن ان ہیں جو ایڈمن نہیں ہے۔ صرف <strong dir="ltr" className="text-[#1E242B] dark:text-white">{PRIMARY_ADMIN_EMAIL}</strong> ایڈمن پینل کھول سکتا ہے۔
                  </>
                ) : (
                  <>
                    You are currently signed in with non-admin account <strong className="text-[#1E242B] dark:text-white">{user.email}</strong>. Sign out below to log in with exclusive primary admin <strong className="text-[#1E242B] dark:text-white">{PRIMARY_ADMIN_EMAIL}</strong>.
                  </>
                )
              ) : isUr ? (
                <>
                  ہم نے <strong dir="ltr" className="text-[#1E242B] dark:text-white">{user.email}</strong> پر تصدیقی لنک بھیجا ہے۔ آرڈر دینے اور ڈلیوری ٹریک کرنے کے لیے ای میل کی تصدیق کریں۔
                </>
              ) : (
                <>
                  We sent a verification link to{' '}
                  <strong className="text-[#1E242B] dark:text-white">{user.email}</strong>. Verify your
                  email so you can place orders and track deliveries.
                </>
              )}
            </p>
          </div>
          <div className="space-y-2.5">
            {!nonAdminRedirectBlock && (
              <>
                <button
                  type="button"
                  disabled={loading}
                  onClick={async () => {
                    setLoading(true);
                    const verified = await refreshAuthUser();
                    if (verified || auth.currentUser?.emailVerified) {
                      showToast(isUr ? 'ای میل تصدیق ہو گیا! آگے بڑھ رہے ہیں...' : 'Email verified! Redirecting...', 'success');
                      navigate(redirectPath, { replace: true });
                    } else {
                      showToast(
                        isUr ? 'ابھی تک تصدیق نہیں ہوئی۔ برائے مہربانی ای میل لنک پر کلک کریں۔' : 'Not verified yet. Please click the link in your email.',
                        'info'
                      );
                    }
                    setLoading(false);
                  }}
                  className="w-full py-2.5 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isUr ? 'میں نے تصدیق کر دی ہے — جاری رکھیں' : "I've Verified — Continue"}</span>
                </button>
                <button
                  type="button"
                  disabled={resending}
                  onClick={async () => {
                    setResending(true);
                    try {
                      await sendEmailVerification(user);
                      showToast(isUr ? 'تصدیقی ای میل دوبارہ بھیج دی گئی۔' : 'Verification email resent.', 'success');
                    } catch {
                      showToast(isUr ? 'دوبارہ بھیجنے سے پہلے ایک منٹ انتظار کریں۔' : 'Please wait a minute before resending.', 'error');
                    } finally {
                      setResending(false);
                    }
                  }}
                  className="w-full py-2.5 inline-flex items-center justify-center gap-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E] hover:bg-[#F8F9FB] dark:hover:bg-[#1A222B] disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>
                    {resending
                      ? isUr
                        ? 'بھیجا جا رہا ہے...'
                        : 'Sending...'
                      : isUr
                      ? 'تصدیقی ای میل دوبارہ بھیجیں'
                      : 'Resend Verification Email'}
                  </span>
                </button>
              </>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={async () => {
                setLoading(true);
                await logout();
                setLoading(false);
              }}
              className={`w-full py-2.5 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg ${
                nonAdminRedirectBlock
                  ? 'bg-[#F06A28] text-white hover:bg-[#D9581A]'
                  : 'border border-[#E5E7EB] dark:border-[#26313E] text-[#1E242B] dark:text-white hover:bg-[#F8F9FB] dark:hover:bg-[#1A222B]'
              } disabled:opacity-50`}
            >
              <span>{isUr ? 'سائن آؤٹ کریں / اکاؤنٹ تبدیل کریں' : 'Sign Out & Switch Account'}</span>
            </button>
            {!nonAdminRedirectBlock && (
              <Link to="/account" className="block text-xs text-[#64748B] hover:text-[#1E242B] pt-1">
                {isUr ? 'اکاؤنٹ پورٹل پر جائیں' : 'Go to Account Portal'}
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[80vh] bg-[#F8F9FB] dark:bg-[#0F1419] py-10 sm:py-14 px-4 flex items-center justify-center">
      <div className="max-w-4xl w-full grid grid-cols-1 md:grid-cols-12 rounded-2xl overflow-hidden bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] shadow-sm">
        {/* Left Brand & Fast Onboarding Column */}
        <div className="md:col-span-5 bg-[#F4F2EE] dark:bg-[#121820] p-7 sm:p-8 flex flex-col justify-between border-b md:border-b-0 md:border-e border-[#E5E7EB] dark:border-[#26313E] space-y-6">
          <div className="space-y-5">
            <BrandLogo size="md" />
            <div className="space-y-2">
              <p className="text-[11px] uppercase tracking-[0.18em] font-semibold text-[#F06A28]">
                {language === 'ur' ? 'نک زورا ممبر پورٹل' : 'NikZorah Member Access'}
              </p>
              <h2 className="font-display text-2xl font-semibold text-[#1E242B] dark:text-white leading-snug">
                {language === 'ur'
                  ? 'چند سیکنڈ میں اپنا اکاؤنٹ بنائیں یا سائن ان کریں'
                  : 'Effortless Sign-In for Pakistani Fabrics & Watches'}
              </h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
                {language === 'ur'
                  ? 'گوگل کے ساتھ فوری رجسٹریشن کریں اور ملک بھر میں کیش آن ڈلیوری آرڈرز کا آغاز کریں۔'
                  : 'Use one-click Google sign-in for instant registration, or verify with email or phone.'}
              </p>
            </div>

            <div className="space-y-3.5 pt-2">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-white dark:bg-[#1A222B] border border-[#E5E7EB] dark:border-[#26313E] flex items-center justify-center shrink-0">
                  <Zap className="w-4 h-4 text-[#F06A28]" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
                    {language === 'ur' ? 'فوری اکاؤنٹ سیٹ اپ' : '1-Click Account Setup'}
                  </p>
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    {isUr
                      ? 'پہلے گوگل سائن ان پر نئے خریدار خودکار رجسٹر ہو جاتے ہیں۔'
                      : 'New shoppers are registered automatically on first Google sign-in.'}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-white dark:bg-[#1A222B] border border-[#E5E7EB] dark:border-[#26313E] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4 text-[#F06A28]" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
                    {isUr ? 'تصدیق شدہ چیک آؤٹ' : 'Verified COD Checkout'}
                  </p>
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    {isUr
                      ? 'تیز تر آرڈرنگ کے لیے گوگل سائن ان فوری طور پر آپ کے ای میل کی تصدیق کرتا ہے۔'
                      : 'Google sign-in verifies your email right away for faster ordering.'}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-white dark:bg-[#1A222B] border border-[#E5E7EB] dark:border-[#26313E] flex items-center justify-center shrink-0">
                  <Package className="w-4 h-4 text-[#F06A28]" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-[#1E242B] dark:text-white">
                    {isUr ? 'آرڈرز اور وش لسٹ' : 'Saved Orders & Wishlist'}
                  </p>
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    {isUr
                      ? 'کسی بھی وقت انوائسز، ڈلیوری پتے اور محفوظ کردہ آئٹمز دیکھیں۔'
                      : 'Access invoices, delivery addresses, and saved items anytime.'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-[#E5E7EB] dark:border-[#26313E] text-xs text-[#64748B] dark:text-[#94A3B8]">
            {tab === 'login' ? (
              <p>
                {isUr ? 'نک زورا پر نئے ہیں؟ ' : 'New to NikZorah? '}
                <button
                  type="button"
                  onClick={() => {
                    setTab('register');
                    setErrorMsg(null);
                  }}
                  className="text-[#F06A28] font-semibold hover:underline"
                >
                  {isUr ? 'نیا اکاؤنٹ بنائیں' : 'Create an account'}
                </button>
              </p>
            ) : (
              <p>
                {isUr ? 'پہلے سے رجسٹرڈ ہیں؟ ' : 'Already registered? '}
                <button
                  type="button"
                  onClick={() => {
                    setTab('login');
                    setErrorMsg(null);
                  }}
                  className="text-[#F06A28] font-semibold hover:underline"
                >
                  {isUr ? 'سائن ان کریں' : 'Sign in instead'}
                </button>
              </p>
            )}
          </div>
        </div>

        {/* Right Authentication Form Column */}
        <div className="md:col-span-7 p-7 sm:p-8 space-y-5">
          <div className="space-y-1">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1E242B] dark:text-white">
              {tab === 'login'
                ? isUr
                  ? 'نک زورا میں سائن ان کریں'
                  : 'Sign In to NikZorah'
                : tab === 'register'
                ? isUr
                  ? 'نیا اکاؤنٹ بنائیں'
                  : 'Create Your Account'
                : isUr
                ? 'فون نمبر کی تصدیق'
                : 'Phone Verification'}
            </h1>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              {tab === 'register'
                ? isUr
                  ? 'ایک کلک میں گوگل سے آغاز کریں یا نیچے ای میل سے رجسٹر ہوں۔'
                  : 'Start with Google in one click, or register with your email below.'
                : isUr
                ? 'گوگل یا اپنے ای میل اور پاس ورڈ سے فوری سائن ان کریں۔'
                : 'Sign in quickly with Google or use your email and password.'}
            </p>
          </div>

          {isAdminRedirect && (
            <div className="p-3.5 rounded-xl bg-[#EEF2FF] dark:bg-[#1E293B] border border-[#C7D2FE] dark:border-[#3730A3] text-xs space-y-2">
              <p className="font-semibold text-[#1E242B] dark:text-white">
                {isUr ? 'محفوظ ایڈمن سائن ان' : 'Exclusive Primary Admin Sign-In'}
              </p>
              <p className="text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
                {user && !isAuthorizedAdminEmail(user.email) ? (
                  isUr ? (
                    <>
                      آپ فی الحال <span dir="ltr" className="font-mono-tabular font-semibold">{user.email || user.uid}</span> سے سائن ان ہیں جو ایڈمن نہیں ہے۔ صرف{' '}
                      <span dir="ltr" className="font-mono-tabular font-semibold">{PRIMARY_ADMIN_EMAIL}</span> ایڈمن پینل کھول سکتا ہے۔
                    </>
                  ) : (
                    <>
                      Currently signed in as <span className="font-mono-tabular font-semibold">{user.email || user.uid}</span> (non-admin). Sign in with{' '}
                      <span className="font-mono-tabular font-semibold">{PRIMARY_ADMIN_EMAIL}</span> below to switch accounts.
                    </>
                  )
                ) : isUr ? (
                  <>
                    فوری تصدیق کے لیے <span dir="ltr" className="font-mono-tabular font-semibold">{PRIMARY_ADMIN_EMAIL}</span> کے ساتھ گوگل سائن ان استعمال کریں۔
                  </>
                ) : (
                  <>
                    Sign in with <span className="font-mono-tabular font-semibold">{PRIMARY_ADMIN_EMAIL}</span> using Google for instant verified Admin activation, or register/sign in with Email &amp; Password below.
                  </>
                )}
              </p>
              {user && !isAuthorizedAdminEmail(user.email) && (
                <button
                  type="button"
                  onClick={() => logout()}
                  className="px-3 py-1 rounded-md bg-white dark:bg-[#0F1419] border border-[#E5E7EB] dark:border-[#26313E] text-[11px] font-semibold text-[#1E242B] dark:text-white hover:border-[#F06A28]"
                >
                  {isUr ? 'موجودہ سیشن سائن آؤٹ کریں' : 'Sign Out Current Account'}
                </button>
              )}
            </div>
          )}

          {/* Social Login Section */}
          <div className="space-y-2.5" role="region" aria-label="Social login options">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#64748B] dark:text-[#94A3B8]">
              {isUr ? 'فوری سوشل لاگ ان' : 'Quick Social Login'}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={loading}
                className={`${
                  tab === 'otp' ? 'sm:col-span-2' : ''
                } w-full py-2.5 px-4 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white text-[#1E242B] hover:bg-[#F8F9FB] hover:border-[#1E242B]/30 dark:bg-[#0F1419] dark:text-white dark:hover:bg-[#1A222B] transition-colors inline-flex items-center justify-center gap-2.5 shadow-xs disabled:opacity-50`}
              >
                {googleLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#F06A28]" />
                ) : (
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                )}
                <span>
                  {googleLoading
                    ? isUr
                      ? 'گوگل سے منسلک ہو رہا ہے...'
                      : 'Connecting Google...'
                    : tab === 'register'
                    ? isUr
                      ? 'گوگل کے ساتھ رجسٹر کریں'
                      : 'Sign up with Google'
                    : isUr
                    ? 'گوگل کے ساتھ سائن ان کریں'
                    : 'Continue with Google'}
                </span>
              </button>

              {tab !== 'otp' && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setTab('otp');
                    setErrorMsg(null);
                    setProviderDisabledNotice(null);
                    setDomainNotice(false);
                  }}
                  className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-[#F8F9FB] text-[#1E242B] hover:border-[#F06A28] dark:bg-[#1A222B] dark:text-white transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Phone className="w-3.5 h-3.5 text-[#F06A28]" />
                  <span>{isUr ? 'فون او ٹی پی' : 'Phone SMS Login'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="relative py-0.5">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-[#E5E7EB] dark:border-[#26313E]" />
            </div>
            <div className="relative flex justify-center text-[11px] uppercase tracking-wider">
              <span className="bg-white dark:bg-[#161D24] px-3 text-[#64748B]">
                {isUr ? 'یا ای میل / فون استعمال کریں' : 'Or use email / phone'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#F4F2EE] dark:bg-[#1A222B] text-xs font-medium">
            {(
              [
                { id: 'login', label: isUr ? 'سائن ان' : 'Sign In' },
                { id: 'register', label: isUr ? 'رجسٹر' : 'Register' },
                { id: 'otp', label: isUr ? 'فون' : 'Phone' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setErrorMsg(null);
                  setProviderDisabledNotice(null);
                  setDomainNotice(false);
                }}
                className={`py-2 rounded-lg transition-colors whitespace-nowrap ${
                  tab === item.id
                    ? 'bg-white dark:bg-[#0F1419] text-[#1E242B] dark:text-white shadow-sm font-semibold'
                    : 'text-[#64748B] hover:text-[#1E242B] dark:text-[#94A3B8]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 space-y-2.5">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{errorMsg}</p>
            </div>
            {(providerDisabledNotice || domainNotice) && (
              <div className="pt-2 border-t border-red-200/80 dark:border-red-900/60 space-y-2.5 text-[11px]">
                <p className="font-semibold text-[#1E242B] dark:text-white">
                  {domainNotice
                    ? `Authorize Domain in Firebase Console (${firebaseConfig.projectId}):`
                    : `Enable ${providerDisabledNotice === 'email' ? 'Email/Password' : 'Phone'} in Firebase Console:`}
                </p>
                {domainNotice ? (
                  <div className="space-y-2 text-[#475569] dark:text-slate-300">
                    <ol className="list-decimal list-inside space-y-1">
                      <li>Open Firebase Console → Authentication → Settings → Authorized domains.</li>
                      <li>Click <strong>Add domain</strong> and paste the domain(s) below:</li>
                    </ol>
                    <div className="space-y-1.5">
                      {suggestedDomains.map((host) => (
                        <div
                          key={host}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/90 dark:bg-[#0F1419] border border-red-200/70 dark:border-red-900/60"
                        >
                          <code className="font-mono-tabular text-[11px] text-[#1E242B] dark:text-white truncate">
                            {host}
                          </code>
                          <button
                            type="button"
                            onClick={() => handleCopyHost(host)}
                            className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F4F2EE] dark:bg-[#1A222B] text-[#1E242B] dark:text-white hover:text-[#F06A28] font-medium"
                          >
                            {copiedHost === host ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <ol className="list-decimal list-inside space-y-1 text-[#475569] dark:text-slate-300">
                    <li>Open Firebase Console → Authentication → Sign-in method.</li>
                    <li>
                      Enable <strong>{providerDisabledNotice === 'email' ? 'Email/Password' : 'Phone'}</strong> and click Save.
                    </li>
                    <li>Also ensure Authorized domains includes <code className="px-1 py-0.5 rounded bg-white/80 dark:bg-[#0F1419] font-mono-tabular">{currentHost}</code>.</li>
                  </ol>
                )}
                <div className="flex flex-wrap gap-2 pt-0.5">
                  {!domainNotice && (
                    <button
                      type="button"
                      onClick={handleGoogleSignIn}
                      className="px-3 py-1.5 rounded-md bg-[#F06A28] text-white font-semibold hover:bg-[#D9581A]"
                    >
                      Sign In with Google
                    </button>
                  )}
                  <a
                    href={domainNotice ? firebaseAuthSettingsUrl : firebaseProvidersUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-[#F06A28] text-white font-semibold hover:bg-[#D9581A]"
                  >
                    <span>{domainNotice ? 'Open Authorized Domains' : 'Open Sign-in Providers'}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  {domainNotice && tab !== 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setTab('login');
                        setErrorMsg(null);
                        setDomainNotice(false);
                      }}
                      className="px-3 py-1.5 rounded-md border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] text-[#1E242B] dark:text-white font-medium hover:border-[#F06A28]"
                    >
                      Use Email / Password
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {tab !== 'otp' ? (
          <form onSubmit={handleEmailAuth} className="space-y-3.5">
            {tab === 'register' && (
              <div className="relative">
                <UserIcon className="w-4 h-4 absolute start-3.5 top-3 text-[#64748B]" />
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={isUr ? 'مکمل نام' : 'Full Name'}
                  className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] focus:outline-none focus:border-[#F06A28]"
                />
              </div>
            )}
            <div className="relative">
              <Mail className="w-4 h-4 absolute start-3.5 top-3 text-[#64748B]" />
              <input
                type="email"
                required
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={isUr ? 'ای میل ایڈریس' : 'Email Address'}
                className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] focus:outline-none focus:border-[#F06A28]"
              />
            </div>
            <div className="relative">
              <Lock className="w-4 h-4 absolute start-3.5 top-3 text-[#64748B]" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isUr ? 'پاس ورڈ (کم از کم 6 حروف)' : 'Password (min 6 characters)'}
                className="w-full ps-10 pe-10 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] focus:outline-none focus:border-[#F06A28]"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={
                  showPassword
                    ? isUr
                      ? 'پاس ورڈ چھپائیں'
                      : 'Hide password'
                    : isUr
                    ? 'پاس ورڈ دکھائیں'
                    : 'Show password'
                }
                className="absolute end-3 top-2.5 p-0.5 text-[#64748B] hover:text-[#1E242B]"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {tab === 'login' && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  disabled={resetSending || loading}
                  onClick={handleForgotPassword}
                  className="text-[#F06A28] font-medium hover:underline disabled:opacity-50"
                >
                  {resetSending
                    ? isUr
                      ? 'ری سیٹ لنک بھیجا جا رہا ہے...'
                      : 'Sending reset link...'
                    : isUr
                    ? 'پاس ورڈ بھول گئے؟'
                    : 'Forgot password?'}
                </button>
              </div>
            )}
            {resetMessage && (
              <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
                {resetMessage}
              </div>
            )}
            {tab === 'register' && (
              <div className="relative">
                <Lock className="w-4 h-4 absolute start-3.5 top-3 text-[#64748B]" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={isUr ? 'پاس ورڈ کی تصدیق کریں' : 'Confirm Password'}
                  className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] focus:outline-none focus:border-[#F06A28]"
                />
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] transition-colors disabled:opacity-50"
            >
              {loading
                ? isUr
                  ? 'برائے مہربانی انتظار کریں...'
                  : 'Please wait...'
                : tab === 'login'
                ? isUr
                  ? 'سائن ان کریں'
                  : 'Sign In'
                : isUr
                ? 'اکاؤنٹ بنائیں'
                : 'Create Account'}
            </button>
          </form>
        ) : !confirmResult ? (
          <form onSubmit={handleSendOtp} className="space-y-3.5">
            <div className="relative">
              <Phone className="w-4 h-4 absolute start-3.5 top-3 text-[#64748B]" />
              <input
                type="tel"
                required
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+923001234567"
                className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] font-mono-tabular"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A]"
            >
              {loading
                ? isUr
                  ? 'او ٹی پی بھیجا جا رہا ہے...'
                  : 'Sending OTP...'
                : isUr
                ? 'ایس ایم ایس تصدیقی کوڈ بھیجیں'
                : 'Send SMS Verification Code'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-3.5">
            <input
              type="text"
              required
              dir="ltr"
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value)}
              placeholder={isUr ? '6 ہندسوں کا ایس ایم ایس کوڈ درج کریں' : 'Enter 6-digit SMS Code'}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] font-mono-tabular"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A]"
            >
              {isUr ? 'تصدیق کریں اور سائن ان ہوں' : 'Verify & Sign In'}
            </button>
          </form>
        )}

          <div id="nz-recaptcha-container" />

          <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#26313E] text-center text-[11px] text-[#64748B]">
            {isUr ? 'مدد درکار ہے؟ ' : 'Need assistance? '}
            <Link to="/contact" className="text-[#F06A28] font-medium hover:underline">
              {isUr ? 'نک زورا سپورٹ سے رابطہ کریں' : 'Contact NikZorah Support'}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};
