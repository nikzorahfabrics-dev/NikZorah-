import React, { useEffect, useRef, useState } from 'react';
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
  updateProfile,
  type ConfirmationResult,
} from 'firebase/auth';
import { Mail, Lock, Phone, User as UserIcon, Eye, EyeOff, CheckCircle2, RefreshCw } from 'lucide-react';
import { auth } from '../lib/firebase';
import { useApp } from '../contexts/AppContext';
import { BrandLogo } from '../components/BrandLogo';

type AuthTab = 'login' | 'register' | 'otp' | 'forgot';

function formatAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  if (code.includes('wrong-password') || code.includes('invalid-credential')) {
    return 'Incorrect email or password. Please check your credentials and try again.';
  }
  if (code.includes('user-not-found')) {
    return 'No NikZorah account found with this email address.';
  }
  if (code.includes('email-already-in-use')) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (code.includes('weak-password')) {
    return 'Password should be at least 6 characters long.';
  }
  if (code.includes('too-many-requests')) {
    return 'Too many attempts. Please wait a few moments before trying again.';
  }
  return (err as { message?: string })?.message || 'Authentication failed. Please try again.';
}

export const AuthPage: React.FC<{ initialTab?: AuthTab }> = ({ initialTab = 'login' }) => {
  const { user, showToast, language } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectPath = new URLSearchParams(location.search).get('redirect') || '/account';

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
  const [resending, setResending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);

  useEffect(() => {
    setTab(initialTab);
    setErrorMsg(null);
  }, [initialTab]);

  useEffect(() => {
    if (user?.emailVerified) {
      navigate(redirectPath, { replace: true });
    }
  }, [user, navigate, redirectPath]);

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
      showToast('Signed in to NikZorah.', 'success');
      navigate(redirectPath);
    } catch (err) {
      const msg = formatAuthError(err);
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (tab === 'register' && password !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      if (tab === 'login') {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        if (!cred.user.emailVerified) {
          showToast('Please verify your email address to unlock checkout.', 'info');
        } else {
          showToast('Welcome back to NikZorah.', 'success');
          navigate(redirectPath);
        }
      } else if (tab === 'register') {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (name.trim()) {
          await updateProfile(cred.user, { displayName: name.trim() });
        }
        await sendEmailVerification(cred.user);
        showToast('Account created! Check your inbox for the verification link.', 'success');
      } else if (tab === 'forgot') {
        await sendPasswordResetEmail(auth, email.trim());
        showToast('Password reset link sent to your email.', 'success');
        setTab('login');
      }
    } catch (err) {
      const msg = formatAuthError(err);
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    try {
      if (!recaptchaRef.current) {
        recaptchaRef.current = new RecaptchaVerifier(auth, 'nz-recaptcha-container', {
          size: 'invisible',
        });
      }
      const result = await signInWithPhoneNumber(auth, phone.trim(), recaptchaRef.current);
      setConfirmResult(result);
      showToast('Verification OTP sent to your phone.', 'success');
    } catch (err) {
      const msg = formatAuthError(err);
      setErrorMsg(msg);
      showToast(msg, 'error');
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
      showToast('Phone number verified and signed in.', 'success');
      navigate(redirectPath);
    } catch (err) {
      const msg = formatAuthError(err);
      setErrorMsg(msg);
      showToast('Invalid verification code.', 'error');
    } finally {
      setLoading(false);
    }
  };

  if (user && !user.emailVerified && user.email) {
    return (
      <div className="min-h-[75vh] bg-[#F8F9FB] dark:bg-[#0F1419] py-14 px-4 flex items-center justify-center">
        <div className="max-w-md w-full p-8 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] shadow-sm space-y-5 text-center">
          <div className="w-12 h-12 rounded-full bg-[#FFF4EE] text-[#F06A28] mx-auto flex items-center justify-center">
            <Mail className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-semibold">Verify Your Email</h1>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
              We sent a verification link to <strong className="text-[#1E242B] dark:text-white">{user.email}</strong>. Verify your email so you can place orders and track deliveries.
            </p>
          </div>
          <div className="space-y-2.5">
            <button
              type="button"
              disabled={loading}
              onClick={async () => {
                setLoading(true);
                await user.reload();
                if (auth.currentUser?.emailVerified) {
                  showToast('Email verified! Redirecting...', 'success');
                  navigate(redirectPath, { replace: true });
                } else {
                  showToast('Not verified yet. Please click the link in your email.', 'info');
                }
                setLoading(false);
              }}
              className="w-full py-2.5 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>I&apos;ve Verified — Continue</span>
            </button>
            <button
              type="button"
              disabled={resending}
              onClick={async () => {
                setResending(true);
                try {
                  await sendEmailVerification(user);
                  showToast('Verification email resent.', 'success');
                } catch {
                  showToast('Please wait a minute before resending.', 'error');
                } finally {
                  setResending(false);
                }
              }}
              className="w-full py-2.5 inline-flex items-center justify-center gap-2 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E] hover:bg-[#F8F9FB] dark:hover:bg-[#1A222B] disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{resending ? 'Sending...' : 'Resend Verification Email'}</span>
            </button>
            <Link to="/account" className="block text-xs text-[#64748B] hover:text-[#1E242B] pt-1">
              Go to Account Portal
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[78vh] bg-[#F8F9FB] dark:bg-[#0F1419] py-12 px-4 flex items-center justify-center">
      <div className="max-w-md w-full p-7 sm:p-8 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] shadow-sm space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex justify-center">
            <BrandLogo size="md" />
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold pt-1">
            {tab === 'login'
              ? language === 'ur' ? 'نک زورا میں سائن ان کریں' : 'Sign In to NikZorah'
              : tab === 'register'
              ? language === 'ur' ? 'نیا اکاؤنٹ بنائیں' : 'Create Your Account'
              : tab === 'otp'
              ? 'Phone Verification'
              : 'Reset Password'}
          </h1>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
            Manage your orders, wishlist, saved addresses, and Cash on Delivery checkout.
          </p>
        </div>

        <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#F4F2EE] dark:bg-[#1A222B] text-xs font-medium">
          {(
            [
              { id: 'login', label: 'Sign In' },
              { id: 'register', label: 'Register' },
              { id: 'otp', label: 'Phone' },
              { id: 'forgot', label: 'Reset' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setErrorMsg(null);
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
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {errorMsg}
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
                  placeholder="Full Name"
                  className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] focus:outline-none focus:border-[#F06A28]"
                />
              </div>
            )}
            <div className="relative">
              <Mail className="w-4 h-4 absolute start-3.5 top-3 text-[#64748B]" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email Address"
                className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] focus:outline-none focus:border-[#F06A28]"
              />
            </div>
            {tab !== 'forgot' && (
              <div className="relative">
                <Lock className="w-4 h-4 absolute start-3.5 top-3 text-[#64748B]" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password (min 6 characters)"
                  className="w-full ps-10 pe-10 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] focus:outline-none focus:border-[#F06A28]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute end-3 top-2.5 p-0.5 text-[#64748B] hover:text-[#1E242B]"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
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
                  placeholder="Confirm Password"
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
                ? 'Please wait...'
                : tab === 'login'
                ? 'Sign In'
                : tab === 'register'
                ? 'Create Account'
                : 'Send Reset Email'}
            </button>
          </form>
        ) : !confirmResult ? (
          <form onSubmit={handleSendOtp} className="space-y-3.5">
            <div className="relative">
              <Phone className="w-4 h-4 absolute start-3.5 top-3 text-[#64748B]" />
              <input
                type="tel"
                required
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
              {loading ? 'Sending OTP...' : 'Send SMS Verification Code'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-3.5">
            <input
              type="text"
              required
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value)}
              placeholder="Enter 6-digit SMS Code"
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] font-mono-tabular"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A]"
            >
              Verify &amp; Sign In
            </button>
          </form>
        )}

        <div id="nz-recaptcha-container" />

        <div className="relative py-1">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-[#E5E7EB] dark:border-[#26313E]" />
          </div>
          <div className="relative flex justify-center text-[11px] uppercase tracking-wider">
            <span className="bg-white dark:bg-[#161D24] px-3 text-[#64748B]">Or</span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={loading}
          className="w-full py-2.5 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] hover:bg-[#F8F9FB] dark:hover:bg-[#1A222B] transition-colors inline-flex items-center justify-center gap-2.5"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
            <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
            <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
          </svg>
          <span>Continue with Google</span>
        </button>

        <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#26313E] text-center text-[11px] text-[#64748B]">
          Need assistance?{' '}
          <Link to="/contact" className="text-[#F06A28] font-medium hover:underline">
            Contact NikZorah Support
          </Link>
        </div>
      </div>
    </div>
  );
};
