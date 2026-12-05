import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  isSignInWithEmailLink,
  linkWithPhoneNumber,
  reauthenticateWithPhoneNumber,
  RecaptchaVerifier,
  sendEmailVerification,
  sendPasswordResetEmail,
  sendSignInLinkToEmail,
  signInWithEmailAndPassword,
  signInWithEmailLink,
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
  Clock,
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
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
  Zap,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import firebaseConfig from '../../firebase-applet-config.json';
import { isMainAdminEmail } from '../../shared/businessPolicy';
import type { User } from 'firebase/auth';
import { useApp } from '../contexts/AppContext';
import { BrandLogo } from '../components/BrandLogo';
import {
  reportFailedAdminLoginAttempt,
  sendAdminAuditEvent,
} from '../lib/adminSecurityClient';

type AuthTab = 'login' | 'register' | 'otp';
type CustomerFlowType = 'signup' | 'login' | 'google' | 'existing';
type Step2Channel = 'email' | 'phone';

interface PendingChallengeState {
  challengeId: string;
  flowId: string;
  flowType: CustomerFlowType;
  channel: Step2Channel;
  issuedAtMs: number;
  expiresAtMs: number;
  sendsUsed: number;
  sendsRemaining: number;
  maxSends: number;
}

const SESSION_EMAIL_LINK_CTX_KEY = 'nz_pending_email_link';

function formatCountdownSeconds(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatAuthError(err: unknown, isUr: boolean): {
  message: string;
  isOperationNotAllowed: boolean;
  isUnauthorizedDomain: boolean;
} {
  const code = (err as { code?: string })?.code || '';
  if (code.includes('operation-not-allowed')) {
    return {
      message: isUr
        ? 'یہ سائن ان طریقہ ابھی فائر بیس میں فعال نہیں ہے۔ براہ کرم فائر بیس کنسول میں اسے فعال کریں۔'
        : 'This sign-in method (Email/Password, Email Link, or Phone) is not enabled in Firebase Authentication yet. Enable this provider in Firebase Console.',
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

async function verifyServerAdminSession(firebaseUser: User): Promise<boolean> {
  if (!firebaseUser.emailVerified) return false;
  if (isMainAdminEmail(firebaseUser.email)) return true;
  try {
    const token = await firebaseUser.getIdToken(true);
    const resp = await fetch('/api/admin/auth/verify', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
    if (!resp.ok) return false;
    const data = (await resp.json().catch(() => ({}))) as { authorized?: boolean };
    return data.authorized === true;
  } catch {
    return false;
  }
}

export const AuthPage: React.FC<{ initialTab?: AuthTab }> = ({ initialTab = 'login' }) => {
  const {
    user,
    authReady,
    isSuperAdmin,
    adminSessionExpired,
    customerVerifiedSession,
    refreshCustomerVerificationSession,
    refreshAuthUser,
    logout,
    showToast,
    language,
  } = useApp();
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

  const [flowId, setFlowId] = useState<string>(
    () => `nzflow_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  );
  const [flowType, setFlowType] = useState<CustomerFlowType>('existing');
  const [step2Channel, setStep2Channel] = useState<Step2Channel>('email');
  const [activeChallenge, setActiveChallenge] = useState<PendingChallengeState | null>(null);
  const [emailLinkDispatched, setEmailLinkDispatched] = useState(false);
  const [step2Phone, setStep2Phone] = useState('+92');
  const [step2ConfirmResult, setStep2ConfirmResult] = useState<ConfirmationResult | null>(null);
  const [step2OtpCode, setStep2OtpCode] = useState('');
  const [step2Busy, setStep2Busy] = useState(false);
  const [step2Error, setStep2Error] = useState<string | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState<number>(0);
  const [completingEmailLink, setCompletingEmailLink] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const step2RecaptchaRef = useRef<RecaptchaVerifier | null>(null);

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
    if (step2RecaptchaRef.current) {
      try {
        step2RecaptchaRef.current.clear();
      } catch {
        // ignore clear errors
      }
      step2RecaptchaRef.current = null;
    }
    if (typeof document !== 'undefined') {
      ['nz-recaptcha-container', 'nz-step2-recaptcha-container'].forEach((id) => {
        const container = document.getElementById(id);
        if (container) container.innerHTML = '';
      });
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

  // Countdown tick for 30s challenge expiry & lockout timers
  useEffect(() => {
    if (!activeChallenge && lockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
      setLockoutSeconds((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeChallenge, lockoutSeconds]);

  // Pre-fill step2Phone from signed-in user if available
  useEffect(() => {
    if (user?.phoneNumber) {
      setStep2Phone(user.phoneNumber);
    }
    if (customerVerifiedSession.locked && customerVerifiedSession.remainingSeconds) {
      setLockoutSeconds(customerVerifiedSession.remainingSeconds);
    }
  }, [user?.phoneNumber, customerVerifiedSession.locked, customerVerifiedSession.remainingSeconds]);

  // Complete Passwordless Email Link callback when returning from email link
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!isSignInWithEmailLink(auth, window.location.href)) return;

    let cancelled = false;
    setCompletingEmailLink(true);
    setStep2Error(null);

    (async () => {
      try {
        const raw = sessionStorage.getItem(SESSION_EMAIL_LINK_CTX_KEY);
        const parsed = raw
          ? (JSON.parse(raw) as {
              flowId?: string;
              challengeId?: string;
              email?: string;
              flowType?: CustomerFlowType;
            })
          : {};
        const targetEmail = (parsed.email || auth.currentUser?.email || '').trim();
        if (!targetEmail) {
          throw new Error(
            isUr
              ? 'ای میل لنک مکمل کرنے کے لیے براہ کرم اپنا ای میل دوبارہ درج کر کے لاگ ان کریں۔'
              : 'Please return to Sign In on this browser to finish verification.'
          );
        }

        const cred = await signInWithEmailLink(auth, targetEmail, window.location.href);
        sessionStorage.removeItem(SESSION_EMAIL_LINK_CTX_KEY);
        const token = await cred.user.getIdToken(true);

        const verifyResp = await fetch('/api/customer/auth/challenge/verify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          credentials: 'same-origin',
          body: JSON.stringify({
            challengeId: parsed.challengeId || '',
            channel: 'email',
          }),
        });
        const verifyData = (await verifyResp.json().catch(() => ({}))) as {
          ok?: boolean;
          verified?: boolean;
          error?: string;
          remainingSeconds?: number;
        };
        if (!verifyResp.ok || !verifyData.verified) {
          if (verifyData.remainingSeconds) {
            setLockoutSeconds(verifyData.remainingSeconds);
          }
          throw new Error(verifyData.error || 'Verification link expired or already used. Please request a fresh link.');
        }

        if (typeof window !== 'undefined') {
          const cleanSearch = redirectPath ? `?redirect=${encodeURIComponent(redirectPath)}` : '';
          window.history.replaceState({}, document.title, `${window.location.pathname}${cleanSearch}`);
        }
        await refreshCustomerVerificationSession();
        if (!cancelled) {
          showToast(
            isUr ? 'دوسری مرحلے کی تصدیق مکمل ہو گئی!' : 'Two-step customer verification complete!',
            'success'
          );
          navigate(redirectPath, { replace: true });
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'Unable to complete email link verification.';
          setStep2Error(msg);
          showToast(msg, 'error');
        }
      } finally {
        if (!cancelled) setCompletingEmailLink(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isUr, navigate, redirectPath, refreshCustomerVerificationSession]);

  // Redirect once verified (Admins skip customer OTP flow; Customers require 7-day verified cookie session)
  useEffect(() => {
    if (!authReady || !user) return;
    if (isAdminRedirect) {
      if (isSuperAdmin && user.emailVerified && !adminSessionExpired) {
        navigate(redirectPath, { replace: true });
      }
      return;
    }
    if (customerVerifiedSession.checked && customerVerifiedSession.verified) {
      navigate(redirectPath, { replace: true });
    }
  }, [
    authReady,
    user,
    isAdminRedirect,
    isSuperAdmin,
    adminSessionExpired,
    customerVerifiedSession.checked,
    customerVerifiedSession.verified,
    navigate,
    redirectPath,
  ]);

  const startStep2Challenge = async (
    targetUser: User,
    requestedFlowType: CustomerFlowType,
    channel: Step2Channel
  ) => {
    setStep2Busy(true);
    setStep2Error(null);
    setEmailLinkDispatched(false);
    setStep2ConfirmResult(null);
    setStep2OtpCode('');

    try {
      const activeFlowId = flowId || `nzflow_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const token = await targetUser.getIdToken(true);
      const startResp = await fetch('/api/customer/auth/challenge/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          flowId: activeFlowId,
          flowType: requestedFlowType,
          channel,
        }),
      });
      const startData = (await startResp.json().catch(() => ({}))) as {
        ok?: boolean;
        challengeId?: string;
        channel?: Step2Channel;
        flowId?: string;
        issuedAtMs?: number;
        expiresAtMs?: number;
        sendsUsed?: number;
        sendsRemaining?: number;
        maxSends?: number;
        remainingSeconds?: number;
        code?: string;
        error?: string;
      };

      if (!startResp.ok || !startData.ok || !startData.challengeId) {
        if (startData.remainingSeconds) {
          setLockoutSeconds(startData.remainingSeconds);
        }
        throw new Error(startData.error || 'Unable to initiate verification step.');
      }

      const challengeState: PendingChallengeState = {
        challengeId: startData.challengeId,
        flowId: startData.flowId || activeFlowId,
        flowType: requestedFlowType,
        channel,
        issuedAtMs: startData.issuedAtMs || Date.now(),
        expiresAtMs: startData.expiresAtMs || Date.now() + 30_000,
        sendsUsed: startData.sendsUsed ?? 1,
        sendsRemaining: startData.sendsRemaining ?? 2,
        maxSends: startData.maxSends ?? 3,
      };
      setActiveChallenge(challengeState);
      setNowMs(Date.now());

      if (channel === 'email') {
        if (!targetUser.email) {
          throw new Error(
            isUr
              ? 'اس اکاؤنٹ میں ای میل موجود نہیں ہے۔ براہ کرم فون ایس ایم ایس تصدیق منتخب کریں۔'
              : 'No email address on this account. Switch to Phone SMS verification below.'
          );
        }
        if (requestedFlowType === 'signup' && !targetUser.emailVerified) {
          await sendEmailVerification(targetUser);
          setEmailLinkDispatched(true);
          showToast(
            isUr
              ? 'تصدیقی لنک آپ کے ای میل پر بھیج دیا گیا ہے۔ لنک پر کلک کریں اور نیچے تصدیق مکمل کریں۔'
              : 'Verification email sent. Click the link in your inbox, then complete sign-in below.',
            'success'
          );
        } else {
          const actionCodeSettings = {
            url: `${window.location.origin}/login?redirect=${encodeURIComponent(redirectPath)}`,
            handleCodeInApp: true,
          };
          sessionStorage.setItem(
            SESSION_EMAIL_LINK_CTX_KEY,
            JSON.stringify({
              flowId: challengeState.flowId,
              challengeId: challengeState.challengeId,
              email: targetUser.email,
              flowType: requestedFlowType,
            })
          );
          await sendSignInLinkToEmail(auth, targetUser.email, actionCodeSettings);
          setEmailLinkDispatched(true);
          showToast(
            isUr
              ? 'لاگ ان تصدیقی لنک آپ کے ای میل پر بھیج دیا گیا ہے۔'
              : 'Second-step verification link sent to your email.',
            'success'
          );
        }
      } else {
        const cleanPhone = step2Phone.trim();
        if (!cleanPhone.startsWith('+') || cleanPhone.length < 10) {
          throw new Error(
            isUr
              ? 'براہ کرم درست موبائل نمبر +92 کے ساتھ درج کریں (مثلاً +923001234567)۔'
              : 'Enter a valid phone number in international format (e.g. +923001234567).'
          );
        }
        disposeRecaptcha();
        step2RecaptchaRef.current = new RecaptchaVerifier(auth, 'nz-step2-recaptcha-container', {
          size: 'invisible',
        });
        const phoneConfirm = targetUser.phoneNumber
          ? await reauthenticateWithPhoneNumber(targetUser, cleanPhone, step2RecaptchaRef.current)
          : await linkWithPhoneNumber(targetUser, cleanPhone, step2RecaptchaRef.current);
        setStep2ConfirmResult(phoneConfirm);
        showToast(
          isUr ? 'تصدیقی ایس ایم ایس کوڈ آپ کے فون پر بھیج دیا گیا ہے۔' : 'Verification SMS code sent to your phone.',
          'success'
        );
      }
    } catch (err) {
      disposeRecaptcha();
      const formatted = formatAuthError(err, isUr);
      setStep2Error(formatted.message);
      if (formatted.isOperationNotAllowed) setProviderDisabledNotice('email');
      if (formatted.isUnauthorizedDomain) setDomainNotice(true);
      showToast(formatted.message, 'error');
    } finally {
      setStep2Busy(false);
    }
  };

  const handleCompleteSignupOrEmailStep2 = async () => {
    const current = auth.currentUser || user;
    if (!current || !activeChallenge) return;
    setStep2Busy(true);
    setStep2Error(null);
    try {
      await refreshAuthUser();
      const reloaded = auth.currentUser || current;
      const freshToken = await reloaded.getIdToken(true);
      const resp = await fetch('/api/customer/auth/challenge/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshToken}`,
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          challengeId: activeChallenge.challengeId,
          channel: 'email',
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        verified?: boolean;
        error?: string;
        remainingSeconds?: number;
      };
      if (!resp.ok || !data.verified) {
        if (data.remainingSeconds) setLockoutSeconds(data.remainingSeconds);
        throw new Error(
          data.error ||
            (isUr
              ? 'ابھی تک تصدیق مکمل نہیں ہوئی۔ براہ کرم ای میل لنک پر کلک کریں۔'
              : 'Not verified yet. Please click the verification link in your email first.')
        );
      }
      await refreshCustomerVerificationSession();
      showToast(isUr ? 'اکاؤنٹ کی تصدیق مکمل ہو گئی!' : 'Verification complete!', 'success');
      navigate(redirectPath, { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete verification.';
      setStep2Error(msg);
      showToast(msg, 'error');
    } finally {
      setStep2Busy(false);
    }
  };

  const handleConfirmStep2PhoneOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const current = auth.currentUser || user;
    if (!current || !activeChallenge || !step2ConfirmResult) return;
    setStep2Busy(true);
    setStep2Error(null);
    try {
      await step2ConfirmResult.confirm(step2OtpCode.trim());
      const freshToken = await (auth.currentUser || current).getIdToken(true);
      const resp = await fetch('/api/customer/auth/challenge/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshToken}`,
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          challengeId: activeChallenge.challengeId,
          channel: 'phone',
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        verified?: boolean;
        error?: string;
        remainingSeconds?: number;
      };
      if (!resp.ok || !data.verified) {
        if (data.remainingSeconds) setLockoutSeconds(data.remainingSeconds);
        throw new Error(data.error || 'Verification failed. Please request a fresh code.');
      }
      await refreshCustomerVerificationSession();
      showToast(isUr ? 'فون تصدیق مکمل ہو گئی!' : 'Two-step phone verification complete!', 'success');
      navigate(redirectPath, { replace: true });
    } catch (err) {
      try {
        const token = await (auth.currentUser || current).getIdToken();
        const failResp = await fetch('/api/customer/auth/challenge/verify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          credentials: 'same-origin',
          body: JSON.stringify({
            challengeId: activeChallenge.challengeId,
            channel: 'phone',
            reportFailure: true,
          }),
        });
        const failData = (await failResp.json().catch(() => ({}))) as {
          error?: string;
          remainingSeconds?: number;
        };
        if (failData.remainingSeconds) {
          setLockoutSeconds(failData.remainingSeconds);
        }
        setStep2Error(
          failData.error ||
            (isUr ? 'غلط تصدیقی کوڈ۔ براہ کرم دوبارہ کوشش کریں۔' : 'Invalid verification code. Please try again.')
        );
      } catch {
        const msg = err instanceof Error ? err.message : 'Invalid verification code.';
        setStep2Error(msg);
      }
    } finally {
      setStep2Busy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setGoogleLoading(true);
    setLoading(true);
    setErrorMsg(null);
    setProviderDisabledNotice(null);
    setDomainNotice(false);
    try {
      if (isAdminRedirect && auth.currentUser && !isSuperAdmin) {
        await signOut(auth);
      }
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, provider);
      if (isAdminRedirect) {
        const isAllowedAdmin = await verifyServerAdminSession(cred.user);
        if (!isAllowedAdmin) {
          await reportFailedAdminLoginAttempt(cred.user.email || cred.user.uid, 'unauthorized_google_admin_attempt');
          const deniedMsg = isUr
            ? `اکاؤنٹ ${cred.user.email || cred.user.uid} ایڈمن پینل کے لیے مجاز نہیں ہے۔ صرف مجاز ایڈمن اکاؤنٹ سے سائن ان کریں۔`
            : `Account ${cred.user.email || cred.user.uid} is not authorized for Admin access. Please sign in with an authorized Admin account.`;
          setErrorMsg(deniedMsg);
          showToast(deniedMsg, 'error');
          return;
        }
        await sendAdminAuditEvent(cred.user, {
          action: 'admin_login',
          targetPath: 'admin/session',
          summary: `Admin signed in with Google (${cred.user.email})`,
          result: 'success',
        });
        showToast(language === 'ur' ? 'نک زورا میں خوش آمدید۔' : 'Signed in to NikZorah Admin.', 'success');
        navigate(redirectPath, { replace: true });
        return;
      }

      const freshFlow = `nzflow_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      setFlowId(freshFlow);
      setFlowType('google');
      setStep2Channel(cred.user.email ? 'email' : 'phone');
      setActiveChallenge(null);
      setEmailLinkDispatched(false);
      await refreshCustomerVerificationSession();
      showToast(
        isUr
          ? 'گوگل سائن ان مکمل ہو گیا۔ اب نیچے دوسرا تصدیقی مرحلہ مکمل کریں۔'
          : 'Google sign-in successful. Complete second-step verification below.',
        'info'
      );
    } catch (err) {
      const { message, isUnauthorizedDomain } = formatAuthError(err, isUr);
      setErrorMsg(message);
      if (isUnauthorizedDomain) setDomainNotice(true);
      if (isAdminRedirect && email.trim()) {
        await reportFailedAdminLoginAttempt(email.trim(), 'google_admin_signin_error');
      }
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
      if (isAdminRedirect && auth.currentUser && !isSuperAdmin) {
        await signOut(auth);
      }
      if (tab === 'login') {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        if (isAdminRedirect) {
          if (!cred.user.emailVerified) {
            showToast(
              isUr ? 'ایڈمن تصدیق کھولنے کے لیے اپنا ای میل تصدیق کریں۔' : 'Please verify your email address first.',
              'info'
            );
            return;
          }
          const isAllowedAdmin = await verifyServerAdminSession(cred.user);
          if (!isAllowedAdmin) {
            await reportFailedAdminLoginAttempt(cred.user.email || email.trim(), 'unauthorized_email_admin_attempt');
            const deniedMsg = isUr
              ? `اکاؤنٹ ${cred.user.email || cred.user.uid} ایڈمن پینل کے لیے مجاز نہیں ہے۔ صرف مجاز ایڈمن اکاؤنٹ سے سائن ان کریں۔`
              : `Account ${cred.user.email || cred.user.uid} is not authorized for Admin access. Sign in with an authorized Admin account.`;
            setErrorMsg(deniedMsg);
            showToast(deniedMsg, 'error');
            return;
          }
          await sendAdminAuditEvent(cred.user, {
            action: 'admin_login',
            targetPath: 'admin/session',
            summary: `Admin signed in with Email/Password (${cred.user.email})`,
            result: 'success',
          });
          showToast(isUr ? 'نک زورا میں خوش آمدید۔' : 'Welcome back to NikZorah Admin.', 'success');
          navigate(redirectPath, { replace: true });
          return;
        }

        const freshFlow = `nzflow_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        setFlowId(freshFlow);
        setFlowType('login');
        setStep2Channel('email');
        setActiveChallenge(null);
        setEmailLinkDispatched(false);
        await refreshCustomerVerificationSession();
      } else if (tab === 'register') {
        const captchaSiteKey =
          typeof import.meta !== 'undefined' &&
          import.meta.env &&
          typeof import.meta.env.VITE_RECAPTCHA_SITE_KEY === 'string'
            ? import.meta.env.VITE_RECAPTCHA_SITE_KEY.trim()
            : '';
        let captchaToken = '';
        if (captchaSiteKey && typeof window !== 'undefined') {
          const grecaptcha = (window as unknown as {
            grecaptcha?: { execute?: (key: string, opts: { action: string }) => Promise<string> };
          }).grecaptcha;
          if (grecaptcha?.execute) {
            captchaToken = await grecaptcha.execute(captchaSiteKey, { action: 'signup' }).catch(() => '');
          }
        }
        const captchaResp = await fetch('/api/auth/verify-captcha', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ token: captchaToken }),
        });
        if (!captchaResp.ok) {
          const captchaData = (await captchaResp.json().catch(() => ({}))) as { error?: string };
          throw new Error(
            captchaData.error ||
              (isUr
                ? 'انسانی تصدیق (CAPTCHA) مکمل کریں اور دوبارہ کوشش کریں۔'
                : 'Please complete human verification before creating an account.')
          );
        }

        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (name.trim()) {
          await updateProfile(cred.user, { displayName: name.trim() });
        }
        const freshFlow = `nzflow_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        setFlowId(freshFlow);
        setFlowType('signup');
        setStep2Channel('email');
        await startStep2Challenge(cred.user, 'signup', 'email');
      }
    } catch (err) {
      const { message, isOperationNotAllowed, isUnauthorizedDomain } = formatAuthError(err, isUr);
      setErrorMsg(message);
      if (isOperationNotAllowed) setProviderDisabledNotice('email');
      if (isUnauthorizedDomain) setDomainNotice(true);
      if (isAdminRedirect && email.trim()) {
        await reportFailedAdminLoginAttempt(email.trim(), 'email_admin_wrong_credentials');
      }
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
      const cred = await confirmResult.confirm(otpCode.trim());
      const freshFlow = `nzflow_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      setFlowId(freshFlow);
      setFlowType('login');
      setStep2Phone(cred.user.phoneNumber || phone.trim());
      setStep2Channel(cred.user.email ? 'email' : 'phone');
      setActiveChallenge(null);
      await refreshCustomerVerificationSession();
      showToast(
        isUr
          ? 'پہلا مرحلہ مکمل! اب نیچے دوسرا تصدیقی مرحلہ مکمل کریں۔'
          : 'Step 1 complete. Now complete your second verification step below.',
        'info'
      );
    } catch (err) {
      const { message } = formatAuthError(err, isUr);
      setErrorMsg(message);
      showToast(isUr ? 'غلط تصدیقی کوڈ۔' : 'Invalid verification code.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const challengeRemainingSec = activeChallenge
    ? Math.max(0, Math.ceil((activeChallenge.expiresAtMs - nowMs) / 1000))
    : 0;
  const challengeExpired = Boolean(activeChallenge && challengeRemainingSec === 0);

  if (completingEmailLink) {
    return (
      <div className="min-h-[75vh] bg-[#F8F9FB] dark:bg-[#0F1419] py-14 px-4 flex items-center justify-center">
        <div className="max-w-md w-full p-8 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] shadow-sm text-center space-y-4">
          <Loader2 className="w-8 h-8 animate-spin text-[#F06A28] mx-auto" />
          <h1 className="font-display text-2xl font-semibold">
            {isUr ? 'دوسرا مرحلہ تصدیق مکمل ہو رہا ہے...' : 'Completing Customer Verification'}
          </h1>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
            {isUr ? 'براہ کرم انتظار کریں...' : 'Validating your single-use verification link with NikZorah servers...'}
          </p>
        </div>
      </div>
    );
  }

  // Admin unverified email gate (no customer OTP flow)
  if (isAdminRedirect && user && !user.emailVerified) {
    return (
      <div className="min-h-[75vh] bg-[#F8F9FB] dark:bg-[#0F1419] py-14 px-4 flex items-center justify-center">
        <div className="max-w-md w-full p-8 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] shadow-sm space-y-5 text-center">
          <div className="w-12 h-12 rounded-full bg-[#FFF4EE] text-[#F06A28] mx-auto flex items-center justify-center">
            <Mail className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-semibold">
              {isUr ? 'اپنا ایڈمن ای میل تصدیق کریں' : 'Verify Your Admin Email'}
            </h1>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
              {isUr
                ? `ہم نے ${user.email} پر تصدیقی لنک بھیجا ہے۔ ایڈمن سیشن فعال کرنے کے لیے ای میل کی تصدیق کریں۔`
                : `We sent a verification link to ${user.email}. Verify your email to activate your Admin session.`}
            </p>
          </div>
          <div className="space-y-2.5">
            <button
              type="button"
              disabled={loading}
              onClick={async () => {
                setLoading(true);
                await refreshAuthUser();
                if (auth.currentUser?.emailVerified) {
                  navigate(redirectPath, { replace: true });
                } else {
                  showToast(isUr ? 'ابھی تک تصدیق نہیں ہوئی۔' : 'Not verified yet. Click the link in your email.', 'info');
                }
                setLoading(false);
              }}
              className="w-full py-2.5 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg bg-[#F06A28] text-white"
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
                  showToast(isUr ? 'براہ کرم ایک منٹ انتظار کریں۔' : 'Please wait a minute before resending.', 'error');
                } finally {
                  setResending(false);
                }
              }}
              className="w-full py-2.5 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
            >
              {resending ? (isUr ? 'بھیجا جا رہا ہے...' : 'Sending...') : isUr ? 'تصدیقی ای میل دوبارہ بھیجیں' : 'Resend Verification Email'}
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="w-full py-2.5 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
            >
              {isUr ? 'سائن آؤٹ کریں / اکاؤنٹ تبدیل کریں' : 'Sign Out & Switch Account'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Mandatory Customer Step-2 Verification Screen (after Login, Register, Google, Phone, or Existing Session)
  if (!isAdminRedirect && user && customerVerifiedSession.checked && !customerVerifiedSession.verified) {
    const isLocked = lockoutSeconds > 0 || Boolean(customerVerifiedSession.locked);
    return (
      <div className="min-h-[80vh] bg-[#F8F9FB] dark:bg-[#0F1419] py-10 sm:py-14 px-4 flex items-center justify-center">
        <div className="max-w-lg w-full p-7 sm:p-8 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] shadow-sm space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#FFF4EE] dark:bg-[#F06A28]/15 text-[#F06A28] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="text-[11px] uppercase tracking-wider font-semibold text-[#F06A28]">
                {isUr ? 'مرحلہ 2 از 2 · کسٹمر اکاؤنٹ تحفظ' : 'Step 2 of 2 · Customer Security Check'}
              </p>
              <h1 className="font-display text-2xl font-semibold text-[#1E242B] dark:text-white">
                {isUr ? 'اپنے سائن ان کی مزید تصدیق کریں' : 'Complete Second-Step Verification'}
              </h1>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                {isUr
                  ? `آپ کا اکاؤنٹ (${user.email || user.phoneNumber}) محفوظ ہے اور 7 روزہ سیشن کھولنے کے لیے ہر بار اضافی تصدیق درکار ہے۔`
                  : `Signed in as ${user.email || user.phoneNumber}. An additional verification step is required before accessing account actions or checkout.`}
              </p>
            </div>
          </div>

          {isLocked && (
            <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 space-y-1.5">
              <p className="font-semibold flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{isUr ? 'عارضی لاک آؤٹ فعال ہے' : 'Temporary Security Lockout Active'}</span>
              </p>
              <p>
                {isUr
                  ? `3 غلط کوششوں کی وجہ سے تصدیق عارضی طور پر لاک ہے۔ باقی وقت: ${formatCountdownSeconds(lockoutSeconds)}`
                  : `Too many wrong verification attempts. Try again in ${formatCountdownSeconds(lockoutSeconds)}.`}
              </p>
            </div>
          )}

          {step2Error && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{step2Error}</span>
            </div>
          )}

          {/* Verification Channel Selector */}
          {flowType !== 'signup' && (
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#F4F2EE] dark:bg-[#1A222B] text-xs font-medium">
              <button
                type="button"
                disabled={!user.email}
                onClick={() => {
                  setStep2Channel('email');
                  setStep2Error(null);
                  setStep2ConfirmResult(null);
                }}
                className={`py-2 px-3 rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 ${
                  step2Channel === 'email'
                    ? 'bg-white dark:bg-[#0F1419] text-[#1E242B] dark:text-white shadow-sm font-semibold'
                    : 'text-[#64748B]'
                }`}
              >
                <Mail className="w-3.5 h-3.5 text-[#F06A28]" />
                <span>{isUr ? 'ای میل لنک' : 'Email Link'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep2Channel('phone');
                  setStep2Error(null);
                  setEmailLinkDispatched(false);
                }}
                className={`py-2 px-3 rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors ${
                  step2Channel === 'phone'
                    ? 'bg-white dark:bg-[#0F1419] text-[#1E242B] dark:text-white shadow-sm font-semibold'
                    : 'text-[#64748B]'
                }`}
              >
                <Phone className="w-3.5 h-3.5 text-[#F06A28]" />
                <span>{isUr ? 'فون ایس ایم ایس' : 'Phone SMS OTP'}</span>
              </button>
            </div>
          )}

          {activeChallenge && (
            <div className="p-3 rounded-xl bg-[#F8F9FB] dark:bg-[#0F1419] border border-[#E5E7EB] dark:border-[#26313E] flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#1E242B] dark:text-white">
                <Clock className={`w-3.5 h-3.5 ${challengeExpired ? 'text-red-500' : 'text-[#F06A28]'}`} />
                {challengeExpired ? (
                  <span className="text-red-600 dark:text-red-400">
                    {isUr ? 'تصدیقی ونڈو (30 سیکنڈ) ختم ہو گئی — نیا کوڈ/لنک بھیجیں' : '30s verification window expired — resend below'}
                  </span>
                ) : (
                  <span dir="ltr" className="font-mono-tabular">
                    {isUr ? `میعاد باقی: ${challengeRemainingSec}s` : `Expires in ${challengeRemainingSec}s`}
                  </span>
                )}
              </span>
              <span dir="ltr" className="font-mono-tabular text-[#64748B]">
                {activeChallenge.sendsRemaining} / {activeChallenge.maxSends} sends left
              </span>
            </div>
          )}

          {step2Channel === 'email' ? (
            <div className="space-y-3">
              <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#0F1419] border border-[#E5E7EB] dark:border-[#26313E] text-xs space-y-1.5">
                <p className="font-semibold text-[#1E242B] dark:text-white">
                  {flowType === 'signup'
                    ? isUr
                      ? 'ای میل کی تصدیق کا لنک بھیجیں'
                      : 'Email Registration Verification'
                    : isUr
                    ? 'بغیر پاس ورڈ ای میل تصدیقی لنک'
                    : 'Passwordless Email Verification Link'}
                </p>
                <p className="text-[#64748B] dark:text-[#94A3B8]">
                  {emailLinkDispatched
                    ? isUr
                      ? `${user.email} پر ایک بار استعمال ہونے والا لنک بھیجا گیا ہے۔ اپنا ان باکس کھولیں اور لنک پر کلک کریں۔`
                      : `A single-use verification link was sent to ${user.email}. Click it in your inbox within 30 seconds or confirm below.`
                    : isUr
                    ? `اپنے ای میل (${user.email}) پر ایک محفوظ سنگل یوز تصدیقی لنک حاصل کریں۔`
                    : `Request a single-use Firebase verification link sent to ${user.email}.`}
                </p>
              </div>

              <button
                type="button"
                disabled={step2Busy || isLocked || (activeChallenge?.sendsRemaining ?? 3) <= 0}
                onClick={() => void startStep2Challenge(user, flowType, 'email')}
                className="w-full py-2.5 px-4 rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white text-xs font-semibold disabled:opacity-50"
              >
                {step2Busy
                  ? isUr
                    ? 'لنک بھیجا جا رہا ہے...'
                    : 'Sending verification link...'
                  : emailLinkDispatched
                  ? isUr
                    ? 'نیا تصدیقی لنک دوبارہ بھیجیں'
                    : 'Resend Verification Link'
                  : isUr
                  ? 'تصدیقی ای میل لنک بھیجیں'
                  : 'Send Verification Email Link'}
              </button>

              {flowType === 'signup' && (
                <button
                  type="button"
                  disabled={step2Busy || isLocked || !activeChallenge}
                  onClick={() => void handleCompleteSignupOrEmailStep2()}
                  className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {isUr ? 'میں نے ای میل تصدیق کر دی — سائن ان مکمل کریں' : "I've Verified — Complete Sign-In"}
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {!step2ConfirmResult ? (
                <div className="space-y-2.5">
                  <div className="relative">
                    <Phone className="w-4 h-4 absolute start-3.5 top-3 text-[#64748B]" />
                    <input
                      type="tel"
                      dir="ltr"
                      value={step2Phone}
                      onChange={(e) => setStep2Phone(e.target.value)}
                      placeholder="+923001234567"
                      className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] font-mono-tabular"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={step2Busy || isLocked || (activeChallenge?.sendsRemaining ?? 3) <= 0}
                    onClick={() => void startStep2Challenge(user, flowType, 'phone')}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {step2Busy
                      ? isUr
                        ? 'او ٹی پی بھیجا جا رہا ہے...'
                        : 'Sending SMS OTP...'
                      : isUr
                      ? 'ایس ایم ایس او ٹی پی بھیجیں (30 سیکنڈ)'
                      : 'Send SMS OTP (30s Expiry)'}
                  </button>
                </div>
              ) : (
                <form onSubmit={handleConfirmStep2PhoneOtp} className="space-y-2.5">
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={step2OtpCode}
                    onChange={(e) => setStep2OtpCode(e.target.value)}
                    placeholder={isUr ? '6 ہندسوں کا ایس ایم ایس کوڈ درج کریں' : 'Enter 6-digit SMS verification code'}
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] font-mono-tabular"
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={step2Busy || isLocked || challengeExpired}
                      className="flex-1 py-2.5 px-4 rounded-lg bg-[#F06A28] hover:bg-[#D9581A] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      {step2Busy
                        ? isUr
                          ? 'تصدیق ہو رہی ہے...'
                          : 'Verifying...'
                        : isUr
                        ? 'او ٹی پی کی تصدیق کریں'
                        : 'Verify OTP & Enter'}
                    </button>
                    <button
                      type="button"
                      disabled={step2Busy || isLocked || (activeChallenge?.sendsRemaining ?? 3) <= 0}
                      onClick={() => void startStep2Challenge(user, flowType, 'phone')}
                      className="px-3.5 py-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#26313E] text-xs font-medium disabled:opacity-50"
                    >
                      {isUr ? 'دوبارہ بھیجیں' : 'Resend'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          <div id="nz-step2-recaptcha-container" />

          <div className="p-3 rounded-xl bg-[#F8F9FB] dark:bg-[#0F1419] border border-[#E5E7EB] dark:border-[#26313E] text-[11px] text-[#64748B] dark:text-[#94A3B8] space-y-1">
            <p className="font-semibold text-[#1E242B] dark:text-white">
              {isUr ? 'کیا آپ پرانے ای میل یا فون تک رسائی کھو چکے ہیں؟' : 'Lost access to your previous email or phone?'}
            </p>
            <p>
              {isUr
                ? 'آپ نیا تصدیق شدہ اکاؤنٹ رجسٹر کر سکتے ہیں۔ سیکیورٹی کے تحفظ کے لیے پچھلے اکاؤنٹ کے آرڈرز نئے اکاؤنٹ میں خودکار منتقل نہیں کیے جاتے۔'
                : 'Sign out and register a fresh verified account. For your account protection, past orders are never transferred automatically to a new account.'}
            </p>
          </div>

          <button
            type="button"
            disabled={step2Busy}
            onClick={() => void logout()}
            className="w-full py-2.5 inline-flex items-center justify-center gap-2 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E] text-[#1E242B] dark:text-white hover:bg-[#F8F9FB] dark:hover:bg-[#1A222B]"
          >
            <span>{isUr ? 'سائن آؤٹ کریں / نیا اکاؤنٹ استعمال کریں' : 'Sign Out / Switch or Register New Account'}</span>
          </button>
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
                {isUr ? 'محفوظ ایڈمن سائن ان' : 'Protected Admin Sign-In (Separate Flow)'}
              </p>
              {adminSessionExpired && (
                <p className="text-amber-700 dark:text-amber-300 font-semibold">
                  {isUr
                    ? 'آپ کا 8 گھنٹے کا ایڈمن سیشن ختم ہو چکا ہے۔ جاری رکھنے کے لیے دوبارہ سائن ان کریں۔'
                    : 'Your 8-hour Admin session expired. Please sign in again to continue.'}
                </p>
              )}
              <p className="text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
                {user && !isSuperAdmin ? (
                  isUr ? (
                    <>
                      آپ فی الحال <span dir="ltr" className="font-mono-tabular font-semibold">{user.email || user.uid}</span> سے سائن ان ہیں جو ایڈمن نہیں ہے۔ برائے مہربانی مجاز ایڈمن اکاؤنٹ سے سائن ان کریں۔
                    </>
                  ) : (
                    <>
                      Currently signed in as <span className="font-mono-tabular font-semibold">{user.email || user.uid}</span> (non-admin). Sign out below and log in with an authorized Admin account.
                    </>
                  )
                ) : isUr ? (
                  <>فوری تصدیق کے لیے اپنے مجاز ایڈمن گوگل یا ای میل اکاؤنٹ سے سائن ان کریں۔</>
                ) : (
                  <>Sign in with your verified Main Admin or approved Secondary Admin account using Google or Email &amp; Password below. Customer OTP checks do not apply to Admins.</>
                )}
              </p>
              {user && !isSuperAdmin && (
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
