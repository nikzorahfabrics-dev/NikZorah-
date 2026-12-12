import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  GoogleAuthProvider,
  signInWithCustomToken,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Phone,
  Shield,
  ShieldAlert,
  User as UserIcon,
} from 'lucide-react';
import { auth, resolveFirebaseUserEmail } from '../lib/firebase';
import { apiFetch } from '../lib/apiClient';
import { useApp } from '../contexts/AppContext';
import {
  CUSTOMER_PASSWORD_MIN_LENGTH,
  validateCustomerPasswordPolicy,
} from '../../shared/businessPolicy';

export type AuthTab = 'login' | 'register' | 'reset';

const GoogleMark: React.FC = () => (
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
);

export const AuthPage: React.FC<{ initialTab?: AuthTab; adminMode?: boolean }> = ({
  initialTab = 'login',
  adminMode = false,
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    user,
    authReady,
    isSuperAdmin,
    serverAdminChecking,
    customerVerifiedSession,
    refreshServerSessions,
    showToast,
    language,
    logout,
  } = useApp();
  const isUr = language === 'ur';

  const queryParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const queryMode = queryParams.get('mode') || '';
  const queryOobCode = (queryParams.get('oobCode') || '').trim();

  const rawRedirect = queryParams.get('redirect') || '';
  const safeCustomerRedirect =
    rawRedirect.startsWith('/') && !rawRedirect.startsWith('//') && !rawRedirect.startsWith('/admin')
      ? rawRedirect
      : '/account';
  const isAdminPortal = adminMode || rawRedirect.startsWith('/admin');

  const [tab, setTab] = useState<AuthTab>(() => {
    if (!isAdminPortal && (initialTab === 'reset' || (queryMode === 'resetPassword' && queryOobCode))) {
      return 'reset';
    }
    return initialTab;
  });

  // Customer login method switcher
  const [customerLoginMethod, setCustomerLoginMethod] = useState<'email' | 'phone'>('email');

  // Shared / Customer inputs
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPhone, setLoginPhone] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Customer Signup (5 mandatory fields)
  const [fullName, setFullName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPhone, setSignupPhone] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Customer Forgot Password (Email Link Only)
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSentMsg, setForgotSentMsg] = useState<string | null>(null);

  // Customer Password Reset Confirm (/reset-password?oobCode=...)
  const [resetOobCode, setResetOobCode] = useState(queryOobCode);
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);

  // Admin Login inputs
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);

  // UI Status
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lockSeconds, setLockSeconds] = useState(0);

  useEffect(() => {
    if (!isAdminPortal && (initialTab === 'reset' || (queryMode === 'resetPassword' && queryOobCode))) {
      setTab('reset');
      if (queryOobCode) setResetOobCode(queryOobCode);
    } else if (!isAdminPortal) {
      setTab(initialTab);
    } else {
      setTab('login');
    }
    setErrorMsg(null);
  }, [initialTab, isAdminPortal, queryMode, queryOobCode]);

  useEffect(() => {
    if (lockSeconds <= 0) return;
    const t = window.setInterval(() => {
      setLockSeconds((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [lockSeconds]);

  // Redirect already-authenticated sessions away from login/register pages cleanly
  useEffect(() => {
    if (!authReady || serverAdminChecking) return;
    if (tab === 'reset') return;

    if (isAdminPortal) {
      if (isSuperAdmin) {
        navigate('/admin', { replace: true });
      }
      return;
    }

    if (isSuperAdmin) {
      navigate('/admin', { replace: true });
      return;
    }

    if (user && customerVerifiedSession.checked && customerVerifiedSession.verified) {
      navigate(safeCustomerRedirect, { replace: true });
    }
  }, [
    authReady,
    serverAdminChecking,
    isAdminPortal,
    isSuperAdmin,
    user,
    customerVerifiedSession.checked,
    customerVerifiedSession.verified,
    navigate,
    safeCustomerRedirect,
    tab,
  ]);

  const signupPolicy = useMemo(() => validateCustomerPasswordPolicy(signupPassword), [signupPassword]);
  const resetPolicy = useMemo(() => validateCustomerPasswordPolicy(resetPassword), [resetPassword]);

  const formatCountdown = (seconds: number): string => {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, '0')}m`;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  // ==================== ADMIN LOGIN HANDLERS ====================
  const handleAdminGoogleLogin = async () => {
    setErrorMsg(null);
    setGoogleLoading(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const credential = await signInWithPopup(auth, provider);
      const signedInUser = credential.user;
      const freshToken = await signedInUser.getIdToken(true);

      const resp = await apiFetch('/api/admin/auth/google', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshToken}`,
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify({}),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        authorized?: boolean;
        role?: string;
        code?: string;
        error?: string;
      };

      if (!resp.ok || !data.ok || !data.authorized) {
        await signOut(auth).catch(() => {});
        setErrorMsg(
          data.error ||
            `Account ${resolveFirebaseUserEmail(signedInUser) || 'selected'} is not authorized for NikZorah Admin access.`
        );
        return;
      }

      refreshServerSessions();
      showToast(
        data.role === 'main_admin'
          ? 'Main Admin Google sign-in verified.'
          : 'Secondary Admin Google sign-in verified.',
        'success'
      );
      navigate('/admin', { replace: true });
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code.includes('popup-closed-by-user')) {
        setErrorMsg('Google sign-in popup was closed before completing.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Admin Google sign-in failed.');
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleAdminPasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      const resp = await apiFetch('/api/admin/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          email: adminEmail.trim(),
          password: adminPassword,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        authorized?: boolean;
        customToken?: string | null;
        role?: string;
        code?: string;
        error?: string;
      };

      if (!resp.ok || !data.ok || !data.authorized) {
        setErrorMsg(data.error || 'Invalid Admin email or password.');
        return;
      }

      if (data.customToken) {
        await signInWithCustomToken(auth, data.customToken).catch(() => {});
      }

      refreshServerSessions();
      showToast(
        data.role === 'main_admin'
          ? 'Welcome back, Main Admin.'
          : 'Secondary Admin session verified.',
        'success'
      );
      navigate('/admin', { replace: true });
    } catch {
      setErrorMsg('Unable to reach the NikZorah Admin authentication service.');
    } finally {
      setLoading(false);
    }
  };

  // ==================== CUSTOMER LOGIN & SIGNUP HANDLERS ====================
  const handleCustomerGoogleLogin = async () => {
    setErrorMsg(null);
    setGoogleLoading(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const credential = await signInWithPopup(auth, provider);
      const signedInUser = credential.user;
      const freshToken = await signedInUser.getIdToken(true);

      const estResp = await apiFetch('/api/customer/auth/session/establish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshToken}`,
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify({}),
      });
      const estData = (await estResp.json().catch(() => ({}))) as {
        ok?: boolean;
        verified?: boolean;
        code?: string;
        error?: string;
        lockedUntilMs?: number;
        remainingSeconds?: number;
      };

      if (!estResp.ok || !estData.verified) {
        await signOut(auth).catch(() => {});
        if (estData.code === 'ADMIN_SEPARATE_LOGIN') {
          // Admin identities must use the dedicated Admin portal. Redirect there
          // instead of leaving the user on the customer login page with a dead-end error.
          showToast(
            isUr
              ? 'یہ ایڈمن اکاؤنٹ ہے۔ مخصوص ایڈمن لاگ ان صفحہ کھولا جا رہا ہے۔'
              : 'This is an administrator account. Redirecting to the dedicated Admin Login page.',
            'info'
          );
          navigate('/admin/login', { replace: true });
          return;
        } else if (estResp.status === 423 || estData.code === 'CUSTOMER_LOCKED_OUT') {
          setLockSeconds(estData.remainingSeconds || 3600);
          setErrorMsg(
            estData.error ||
              'Account temporarily locked due to failed login attempts. Please use Forgot Password via Email or try again later.'
          );
        } else {
          setErrorMsg(estData.error || 'Unable to establish customer session.');
        }
        return;
      }

      await apiFetch('/api/customer/profile/sync-google', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshToken}`,
        },
        credentials: 'same-origin',
        body: JSON.stringify({}),
      }).catch(() => {});

      refreshServerSessions();
      showToast(isUr ? 'گوگل اکاؤنٹ سے لاگ ان مکمل ہو گیا!' : 'Signed in with Google!', 'success');
      navigate(safeCustomerRedirect, { replace: true });
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code.includes('popup-closed-by-user')) {
        setErrorMsg(isUr ? 'گوگل سائن ان ونڈو بند کر دی گئی۔' : 'Google sign-in popup was closed.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in with Google.');
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleCustomerPasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    const identifier = customerLoginMethod === 'phone' ? loginPhone.trim() : loginEmail.trim();
    try {
      const resp = await apiFetch('/api/customer/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          method: customerLoginMethod,
          identifier,
          ...(customerLoginMethod === 'phone' ? { phone: identifier } : { email: identifier }),
          password: loginPassword,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        verified?: boolean;
        customToken?: string | null;
        locked?: boolean;
        remainingSeconds?: number;
        code?: string;
        error?: string;
      };

      if (!resp.ok || !data.ok) {
        if (resp.status === 423 || data.locked || data.code === 'CUSTOMER_LOCKED_OUT') {
          setLockSeconds(data.remainingSeconds || 3600);
        }
        setErrorMsg(data.error || 'Invalid credentials. Please check and try again.');
        return;
      }

      if (data.customToken) {
        await signInWithCustomToken(auth, data.customToken).catch(() => {});
      }

      refreshServerSessions();
      showToast(
        isUr ? 'خوش آمدید! آپ کامیابی سے لاگ ان ہو چکے ہیں۔' : 'Welcome back to NikZorah!',
        'success'
      );
      navigate(safeCustomerRedirect, { replace: true });
    } catch {
      setErrorMsg(
        isUr ? 'سرور سے رابطہ ممکن نہ ہو سکا۔ دوبارہ کوشش کریں۔' : 'Network error. Please retry.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCustomerSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (fullName.trim().length < 2) {
      setErrorMsg(isUr ? 'براہ کرم اپنا مکمل نام درج کریں۔' : 'Please enter your full name.');
      return;
    }
    if (!signupPolicy.valid) {
      setErrorMsg(
        signupPolicy.error ||
          `Password must be at least ${CUSTOMER_PASSWORD_MIN_LENGTH} characters and include 1 special character.`
      );
      return;
    }
    if (signupPassword !== confirmPassword) {
      setErrorMsg(
        isUr ? 'پاس ورڈ اور تصدیقی پاس ورڈ آپس میں نہیں ملتے۔' : 'Password and Confirm Password do not match.'
      );
      return;
    }

    setLoading(true);
    try {
      const resp = await apiFetch('/api/customer/auth/signup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: signupEmail.trim(),
          phoneNumber: signupPhone.trim(),
          password: signupPassword,
          confirmPassword,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        verified?: boolean;
        customToken?: string | null;
        code?: string;
        error?: string;
      };

      if (!resp.ok || !data.ok) {
        setErrorMsg(data.error || 'Unable to create customer account.');
        return;
      }

      if (data.customToken) {
        await signInWithCustomToken(auth, data.customToken).catch(() => {});
      }

      refreshServerSessions();
      showToast(
        isUr ? 'آپ کا نک زورا اکاؤنٹ فوری طور پر فعال ہو گیا ہے!' : 'Account created and activated!',
        'success'
      );
      navigate(safeCustomerRedirect, { replace: true });
    } catch {
      setErrorMsg(
        isUr ? 'اکاؤنٹ بنانے میں مسئلہ پیش آیا۔' : 'Unable to reach signup service. Please retry.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setForgotSentMsg(null);
    setLoading(true);
    try {
      const resp = await apiFetch('/api/customer/auth/forgot-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify({ email: forgotEmail.trim() }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setErrorMsg(data.error || 'Unable to send password reset link.');
        return;
      }
      setForgotSentMsg(
        data.message ||
          'If an account exists for that email address, a password reset link has been sent.'
      );
    } catch {
      setErrorMsg('Unable to send password reset request right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!resetOobCode.trim()) {
      setErrorMsg('Password reset link token is missing or invalid.');
      return;
    }
    if (!resetPolicy.valid) {
      setErrorMsg(
        resetPolicy.error ||
          `Password must be at least ${CUSTOMER_PASSWORD_MIN_LENGTH} characters and include 1 special character.`
      );
      return;
    }
    if (resetPassword !== resetConfirmPassword) {
      setErrorMsg('New password and confirmation do not match.');
      return;
    }

    setLoading(true);
    try {
      const resp = await apiFetch('/api/customer/auth/reset-password/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          oobCode: resetOobCode.trim(),
          newPassword: resetPassword,
          confirmPassword: resetConfirmPassword,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setErrorMsg(data.error || 'This reset link is invalid or has expired.');
        return;
      }
      await signOut(auth).catch(() => {});
      refreshServerSessions();
      showToast(
        isUr
          ? 'پاس ورڈ کامیابی سے تبدیل ہو گیا۔ اب نئے پاس ورڈ سے لاگ ان کریں۔'
          : 'Password updated successfully! Please sign in with your new password.',
        'success'
      );
      setResetPassword('');
      setResetConfirmPassword('');
      navigate('/login', { replace: true });
    } catch {
      setErrorMsg('Unable to update password right now.');
    } finally {
      setLoading(false);
    }
  };

  // ==================== DEDICATED ADMIN PORTAL VIEW (/admin/login) ====================
  if (isAdminPortal) {
    return (
      <div className="min-h-[88vh] bg-[#0B0F17] text-slate-100 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md space-y-6">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-400/30 text-indigo-400 flex items-center justify-center mx-auto">
              <Shield className="w-6 h-6" />
            </div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-indigo-400">
              NikZorah Admin Portal
            </p>
            <h1 className="text-2xl font-semibold text-white">
              {isUr ? 'محفوظ ایڈمن لاگ ان' : 'Administrator Sign In'}
            </h1>
            <p className="text-xs text-slate-400">
              {isUr
                ? 'صرف مجاز مین ایڈمن اور منظور شدہ سیکنڈری ایڈمنز کے لیے علیحدہ سیکیورٹی لاگ ان۔'
                : 'Restricted administrative access. Separate Admin credentials required.'}
            </p>
          </div>

          <div className="rounded-2xl bg-[#131924] border border-slate-800 shadow-2xl p-6 sm:p-7 space-y-5">
            {user && !isSuperAdmin && (
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 space-y-2">
                <p>
                  Currently signed in as <strong>{resolveFirebaseUserEmail(user) || user.uid}</strong> (non-admin session). Sign out before signing in as an Administrator.
                </p>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-semibold text-[11px]"
                >
                  Sign Out Current Session
                </button>
              </div>
            )}

            {errorMsg && (
              <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="button"
              disabled={googleLoading || loading}
              onClick={() => void handleAdminGoogleLogin()}
              className="w-full py-3 px-4 rounded-xl bg-white hover:bg-slate-100 text-slate-900 text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors disabled:opacity-50"
            >
              <GoogleMark />
              <span>
                {googleLoading
                  ? isUr
                    ? 'گوگل سے تصدیق جاری ہے...'
                    : 'Verifying Admin Google Account...'
                  : isUr
                  ? 'گوگل کے ساتھ ایڈمن لاگ ان'
                  : 'Continue with Google'}
              </span>
            </button>

            <div className="relative text-center text-[11px] uppercase tracking-wider text-slate-500">
              <span className="px-3 bg-[#131924] relative z-10">
                {isUr ? 'یا ایڈمن ای میل اور پاس ورڈ سے' : 'or Admin Email & Separate Password'}
              </span>
              <div className="absolute inset-x-0 top-1/2 border-t border-slate-800" />
            </div>

            <form onSubmit={handleAdminPasswordLogin} className="space-y-4">
              <div>
                <label className="text-xs font-medium text-slate-300 block mb-1.5">
                  {isUr ? 'ایڈمن ای میل' : 'Admin Email Address'}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-500 absolute start-3.5 top-3" />
                  <input
                    type="email"
                    required
                    dir="ltr"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder="admin@nikzorah.com"
                    className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-xl border border-slate-700 bg-[#0B0F17] text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-300 block mb-1.5">
                  {isUr ? 'مخصوص ایڈمن پاس ورڈ' : 'Separate Admin Password'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute start-3.5 top-3" />
                  <input
                    type={showAdminPassword ? 'text' : 'password'}
                    required
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Enter your separate Admin password"
                    className="w-full ps-10 pe-10 py-2.5 text-sm rounded-xl border border-slate-700 bg-[#0B0F17] text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminPassword((v) => !v)}
                    aria-label={showAdminPassword ? 'Hide password' : 'Show password'}
                    className="absolute end-3 top-2.5 p-1 text-slate-400 hover:text-white"
                  >
                    {showAdminPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || googleLoading}
                className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition-colors disabled:opacity-50"
              >
                {loading
                  ? isUr
                    ? 'ایڈمن سیشن کی تصدیق جاری ہے...'
                    : 'Authenticating Admin Session...'
                  : isUr
                  ? 'ایڈمن پینل میں لاگ ان کریں'
                  : 'Sign In to Admin Portal'}
              </button>
            </form>
          </div>

          <div className="text-center">
            <Link to="/" className="text-xs text-slate-400 hover:text-white transition-colors">
              ← {isUr ? 'نک زورا اسٹور فرنٹ پر واپس جائیں' : 'Return to NikZorah Storefront'}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // ==================== PASSWORD RESET CONFIRMATION VIEW (/reset-password) ====================
  if (tab === 'reset') {
    return (
      <div className="bg-[#FAF8F5] dark:bg-[#0F1419] min-h-[82vh] flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] rounded-2xl shadow-sm p-6 sm:p-8 space-y-5">
          <div className="text-center space-y-1.5">
            <div className="w-11 h-11 rounded-2xl bg-[#FFF7ED] dark:bg-[#F06A28]/15 text-[#F06A28] flex items-center justify-center mx-auto">
              <KeyRound className="w-5 h-5" />
            </div>
            <h1 className="font-display text-2xl font-semibold text-[#1E242B] dark:text-white">
              {isUr ? 'نیا پاس ورڈ مقرر کریں' : 'Set a New Password'}
            </h1>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              {isUr
                ? 'پاس ورڈ تبدیلی کے بعد پرانے تمام سیشنز منسوخ ہو جائیں گے اور اکاؤنٹ لاک ختم ہو جائے گا۔'
                : 'Resetting your password immediately clears any account lockout and revokes old sessions.'}
            </p>
          </div>

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleConfirmResetSubmit} className="space-y-4">
            {!queryOobCode && (
              <div>
                <label className="text-xs font-medium block mb-1">Reset Code</label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={resetOobCode}
                  onChange={(e) => setResetOobCode(e.target.value)}
                  placeholder="Paste code from your email reset link"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular"
                />
              </div>
            )}

            <div>
              <label className="text-xs font-medium block mb-1">
                {isUr ? 'نیا پاس ورڈ' : 'New Password'}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#94A3B8] absolute start-3.5 top-3" />
                <input
                  type={showResetPassword ? 'text' : 'password'}
                  required
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  placeholder={`At least ${CUSTOMER_PASSWORD_MIN_LENGTH} chars & 1 special char`}
                  className="w-full ps-10 pe-10 py-2.5 text-sm rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
                />
                <button
                  type="button"
                  onClick={() => setShowResetPassword((v) => !v)}
                  aria-label={showResetPassword ? 'Hide password' : 'Show password'}
                  className="absolute end-3 top-2.5 p-1 text-[#64748B]"
                >
                  {showResetPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <p className={`text-[11px] mt-1 ${resetPolicy.valid ? 'text-emerald-600' : 'text-[#64748B]'}`}>
                {isUr
                  ? `کم از کم ${CUSTOMER_PASSWORD_MIN_LENGTH} حروف اور 1 خاص علامت (!@#$%...) ضروری ہے۔`
                  : `Minimum ${CUSTOMER_PASSWORD_MIN_LENGTH} characters + at least 1 special character (!@#$%...).`}
              </p>
            </div>

            <div>
              <label className="text-xs font-medium block mb-1">
                {isUr ? 'نئے پاس ورڈ کی تصدیق' : 'Confirm New Password'}
              </label>
              <input
                type={showResetPassword ? 'text' : 'password'}
                required
                value={resetConfirmPassword}
                onChange={(e) => setResetConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-transparent"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-[#F06A28] hover:bg-[#D9581A] text-white text-sm font-semibold transition-colors disabled:opacity-50"
            >
              {loading
                ? isUr
                  ? 'اپ ڈیٹ ہو رہا ہے...'
                  : 'Updating Password...'
                : isUr
                ? 'نیا پاس ورڈ محفوظ کریں'
                : 'Update Password'}
            </button>
          </form>

          <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#26313E] text-center">
            <Link to="/login" className="text-xs font-medium text-[#F06A28] hover:underline">
              {isUr ? 'کسٹمر لاگ ان پر واپس جائیں' : 'Back to Customer Login'}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // ==================== CUSTOMER LOGIN & SIGNUP PORTAL ====================
  return (
    <div className="bg-[#FAF8F5] dark:bg-[#0F1419] min-h-[82vh] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md space-y-5">
        <div className="text-center space-y-1.5">
          <p className="text-[11px] uppercase tracking-[0.2em] font-semibold text-[#F06A28]">
            NikZorah Customer Account
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#1E242B] dark:text-white">
            {tab === 'login'
              ? isUr
                ? 'خوش آمدید'
                : 'Welcome Back'
              : isUr
              ? 'نیا اکاؤنٹ بنائیں'
              : 'Create Your Account'}
          </h1>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
            {tab === 'login'
              ? isUr
                ? 'گوگل، ای میل یا فون نمبر اور پاس ورڈ سے فوری لاگ ان کریں۔'
                : 'Sign in with Google, Email + Password, or Phone Number + Password.'
              : isUr
              ? 'اکاؤنٹ بنانے کے فوراً بعد خریداری شروع کریں — کسی OTP کی ضرورت نہیں۔'
              : 'Immediate access upon signup — no OTP or email confirmation barrier.'}
          </p>
        </div>

        <div className="bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] rounded-2xl shadow-sm p-6 sm:p-7 space-y-5">
          {/* Customer Login / Create Account Mode Tabs */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F4F2EE] dark:bg-[#0F1419]">
            <Link
              to="/login"
              onClick={() => {
                setTab('login');
                setForgotOpen(false);
                setErrorMsg(null);
              }}
              className={`py-2 text-center text-xs font-semibold rounded-lg transition-colors ${
                tab === 'login'
                  ? 'bg-white dark:bg-[#161D24] text-[#1E242B] dark:text-white shadow-xs'
                  : 'text-[#64748B] hover:text-[#1E242B] dark:hover:text-white'
              }`}
            >
              {isUr ? 'لاگ ان' : 'Login'}
            </Link>
            <Link
              to="/register"
              onClick={() => {
                setTab('register');
                setForgotOpen(false);
                setErrorMsg(null);
              }}
              className={`py-2 text-center text-xs font-semibold rounded-lg transition-colors ${
                tab === 'register'
                  ? 'bg-white dark:bg-[#161D24] text-[#1E242B] dark:text-white shadow-xs'
                  : 'text-[#64748B] hover:text-[#1E242B] dark:hover:text-white'
              }`}
            >
              {isUr ? 'نیا اکاؤنٹ' : 'Create Account'}
            </Link>
          </div>

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p>{errorMsg}</p>
                {lockSeconds > 0 && (
                  <p dir="ltr" className="font-mono-tabular font-semibold">
                    Retry in: {formatCountdown(lockSeconds)}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Continue with Google (available on Login and Register) */}
          <button
            type="button"
            disabled={googleLoading || loading}
            onClick={() => void handleCustomerGoogleLogin()}
            className="w-full py-2.5 px-4 rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] hover:border-[#F06A28] text-sm font-semibold text-[#1E242B] dark:text-white flex items-center justify-center gap-2.5 transition-colors disabled:opacity-50"
          >
            <GoogleMark />
            <span>
              {googleLoading
                ? isUr
                  ? 'گوگل سے سائن ان جاری ہے...'
                  : 'Connecting with Google...'
                : isUr
                ? 'گوگل کے ساتھ جاری رکھیں'
                : 'Continue with Google'}
            </span>
          </button>

          <div className="relative text-center text-[11px] uppercase tracking-wider text-[#94A3B8]">
            <span className="px-3 bg-white dark:bg-[#161D24] relative z-10">
              {isUr ? 'یا' : 'or'}
            </span>
            <div className="absolute inset-x-0 top-1/2 border-t border-[#E5E7EB] dark:border-[#26313E]" />
          </div>

          {tab === 'login' && !forgotOpen && (
            <div className="space-y-4">
              {/* Switch between Email Login & Phone Number Login */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setCustomerLoginMethod('email');
                    setErrorMsg(null);
                  }}
                  className={`py-2 px-3 rounded-xl border font-medium flex items-center justify-center gap-1.5 transition-colors ${
                    customerLoginMethod === 'email'
                      ? 'border-[#F06A28] bg-[#FFF7ED] dark:bg-[#F06A28]/15 text-[#F06A28]'
                      : 'border-[#E5E7EB] dark:border-[#26313E] text-[#64748B]'
                  }`}
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>{isUr ? 'ای میل لاگ ان' : 'Email Login'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCustomerLoginMethod('phone');
                    setErrorMsg(null);
                  }}
                  className={`py-2 px-3 rounded-xl border font-medium flex items-center justify-center gap-1.5 transition-colors ${
                    customerLoginMethod === 'phone'
                      ? 'border-[#F06A28] bg-[#FFF7ED] dark:bg-[#F06A28]/15 text-[#F06A28]'
                      : 'border-[#E5E7EB] dark:border-[#26313E] text-[#64748B]'
                  }`}
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>{isUr ? 'فون نمبر لاگ ان' : 'Phone Login'}</span>
                </button>
              </div>

              <form onSubmit={handleCustomerPasswordLogin} className="space-y-4">
                {customerLoginMethod === 'email' ? (
                  <div>
                    <label className="text-xs font-medium block mb-1">
                      {isUr ? 'ای میل ایڈریس' : 'Email Address'}
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[#94A3B8] absolute start-3.5 top-3" />
                      <input
                        type="email"
                        required
                        dir="ltr"
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-transparent focus:outline-none focus:border-[#F06A28]"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="text-xs font-medium block mb-1">
                      {isUr ? 'موبائل نمبر' : 'Mobile Number'}
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-[#94A3B8] absolute start-3.5 top-3" />
                      <input
                        type="tel"
                        required
                        dir="ltr"
                        value={loginPhone}
                        onChange={(e) => setLoginPhone(e.target.value)}
                        placeholder="03001234567 or +923001234567"
                        className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular focus:outline-none focus:border-[#F06A28]"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium">
                      {isUr ? 'پاس ورڈ' : 'Password'}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setForgotOpen(true);
                        setForgotEmail(customerLoginMethod === 'email' ? loginEmail : '');
                        setForgotSentMsg(null);
                        setErrorMsg(null);
                      }}
                      className="text-[11px] font-medium text-[#F06A28] hover:underline"
                    >
                      {isUr ? 'پاس ورڈ بھول گئے؟' : 'Forgot Password?'}
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#94A3B8] absolute start-3.5 top-3" />
                    <input
                      type={showLoginPassword ? 'text' : 'password'}
                      required
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full ps-10 pe-10 py-2.5 text-sm rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-transparent focus:outline-none focus:border-[#F06A28]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((v) => !v)}
                      aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                      className="absolute end-3 top-2.5 p-1 text-[#64748B]"
                    >
                      {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading || googleLoading}
                  className="w-full py-3 rounded-xl bg-[#F06A28] hover:bg-[#D9581A] text-white text-sm font-semibold transition-colors disabled:opacity-50"
                >
                  {loading
                    ? isUr
                      ? 'لاگ ان ہو رہا ہے...'
                      : 'Signing In...'
                    : isUr
                    ? 'لاگ ان کریں'
                    : 'Login'}
                </button>
              </form>

              <p className="text-center text-xs text-[#64748B]">
                {isUr ? 'نئے صارف ہیں؟' : "Don't have an account?"}{' '}
                <Link
                  to="/register"
                  onClick={() => setTab('register')}
                  className="font-semibold text-[#F06A28] hover:underline"
                >
                  {isUr ? 'نیا اکاؤنٹ بنائیں' : 'Create New Account'}
                </Link>
              </p>
            </div>
          )}

          {tab === 'login' && forgotOpen && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#0F1419] border border-[#E5E7EB] dark:border-[#26313E] text-xs text-[#475569] dark:text-[#94A3B8] space-y-1">
                <p className="font-semibold text-[#1E242B] dark:text-white">
                  {isUr ? 'ای میل کے ذریعے پاس ورڈ ری سیٹ' : 'Email Password Reset Link'}
                </p>
                <p>
                  {isUr
                    ? 'پاس ورڈ ری سیٹ لنک صرف آپ کے رجسٹرڈ ای میل ایڈریس پر بھیجا جاتا ہے (چاہے آپ فون نمبر سے لاگ ان کرتے ہوں)۔'
                    : 'Password reset is sent via Email Reset Link only (even if you sign in with your mobile number). Enter your registered email address.'}
                </p>
              </div>

              {forgotSentMsg && (
                <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{forgotSentMsg}</span>
                </div>
              )}

              <form onSubmit={handleForgotPasswordSubmit} className="space-y-3.5">
                <div>
                  <label className="text-xs font-medium block mb-1">
                    {isUr ? 'رجسٹرڈ ای میل ایڈریس' : 'Registered Email Address'}
                  </label>
                  <input
                    type="email"
                    required
                    dir="ltr"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-transparent focus:outline-none focus:border-[#F06A28]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 rounded-xl bg-[#F06A28] hover:bg-[#D9581A] text-white text-sm font-semibold disabled:opacity-50"
                >
                  {loading
                    ? isUr
                      ? 'لنک بھیجا جا رہا ہے...'
                      : 'Sending Reset Link...'
                    : isUr
                    ? 'ای میل ری سیٹ لنک بھیجیں'
                    : 'Send Email Reset Link'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setForgotOpen(false);
                    setErrorMsg(null);
                  }}
                  className="w-full py-2 text-xs font-medium text-[#64748B] hover:text-[#1E242B] dark:hover:text-white"
                >
                  ← {isUr ? 'لاگ ان پر واپس جائیں' : 'Back to Login'}
                </button>
              </form>
            </div>
          )}

          {tab === 'register' && (
            <form onSubmit={handleCustomerSignup} className="space-y-3.5">
              <div>
                <label className="text-xs font-medium block mb-1">
                  {isUr ? 'مکمل نام *' : 'Full Name *'}
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-[#94A3B8] absolute start-3.5 top-3" />
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Ayesha Khan"
                    className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-transparent focus:outline-none focus:border-[#F06A28]"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium block mb-1">
                  {isUr ? 'ای میل ایڈریس *' : 'Email Address *'}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#94A3B8] absolute start-3.5 top-3" />
                  <input
                    type="email"
                    required
                    dir="ltr"
                    value={signupEmail}
                    onChange={(e) => setSignupEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-transparent focus:outline-none focus:border-[#F06A28]"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium block mb-1">
                  {isUr ? 'موبائل نمبر *' : 'Mobile Number *'}
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-[#94A3B8] absolute start-3.5 top-3" />
                  <input
                    type="tel"
                    required
                    dir="ltr"
                    value={signupPhone}
                    onChange={(e) => setSignupPhone(e.target.value)}
                    placeholder="03001234567"
                    className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-transparent font-mono-tabular focus:outline-none focus:border-[#F06A28]"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium block mb-1">
                  {isUr ? 'پاس ورڈ *' : 'Password *'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#94A3B8] absolute start-3.5 top-3" />
                  <input
                    type={showSignupPassword ? 'text' : 'password'}
                    required
                    value={signupPassword}
                    onChange={(e) => setSignupPassword(e.target.value)}
                    placeholder={`Min ${CUSTOMER_PASSWORD_MIN_LENGTH} chars & 1 special char`}
                    className="w-full ps-10 pe-10 py-2.5 text-sm rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-transparent focus:outline-none focus:border-[#F06A28]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignupPassword((v) => !v)}
                    aria-label={showSignupPassword ? 'Hide password' : 'Show password'}
                    className="absolute end-3 top-2.5 p-1 text-[#64748B]"
                  >
                    {showSignupPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p
                  className={`text-[11px] mt-1 ${
                    signupPassword
                      ? signupPolicy.valid
                        ? 'text-emerald-600'
                        : 'text-amber-600'
                      : 'text-[#64748B]'
                  }`}
                >
                  {isUr
                    ? `کم از کم ${CUSTOMER_PASSWORD_MIN_LENGTH} حروف اور 1 خاص علامت (!@#$%...) لازمی ہے۔`
                    : `Minimum ${CUSTOMER_PASSWORD_MIN_LENGTH} characters + at least 1 special character (!@#$%...).`}
                </p>
              </div>

              <div>
                <label className="text-xs font-medium block mb-1">
                  {isUr ? 'پاس ورڈ کی تصدیق *' : 'Confirm Password *'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#94A3B8] absolute start-3.5 top-3" />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full ps-10 pe-10 py-2.5 text-sm rounded-xl border border-[#E5E7EB] dark:border-[#26313E] bg-transparent focus:outline-none focus:border-[#F06A28]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute end-3 top-2.5 p-1 text-[#64748B]"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || googleLoading}
                className="w-full py-3 rounded-xl bg-[#F06A28] hover:bg-[#D9581A] text-white text-sm font-semibold transition-colors disabled:opacity-50"
              >
                {loading
                  ? isUr
                    ? 'اکاؤنٹ بنایا جا رہا ہے...'
                    : 'Creating Account...'
                  : isUr
                  ? 'اکاؤنٹ بنائیں'
                  : 'Create Account'}
              </button>

              <p className="text-center text-xs text-[#64748B]">
                {isUr ? 'پہلے سے اکاؤنٹ موجود ہے؟' : 'Already have an account?'}{' '}
                <Link
                  to="/login"
                  onClick={() => setTab('login')}
                  className="font-semibold text-[#F06A28] hover:underline"
                >
                  {isUr ? 'لاگ ان کریں' : 'Login'}
                </Link>
              </p>
            </form>
          )}
        </div>

        {/* Separate administrator entry point: visible from the customer auth page,
            but always routed to the dedicated, independently protected Admin portal. */}
        <div className="text-center pt-1">
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
            {isUr ? 'کیا آپ ویب سائٹ کے ایڈمن ہیں؟' : 'Are you a website administrator?'}
          </p>
          <Link
            to="/admin/login"
            className="inline-flex items-center justify-center mt-2 px-5 py-2.5 rounded-xl border border-[#F06A28]/50 text-sm font-semibold text-[#F06A28] hover:bg-[#F06A28]/10 transition-colors"
          >
            {isUr ? 'ایڈمن لاگ ان' : 'Admin Login'}
          </Link>
        </div>
      </div>
    </div>
  );
};
