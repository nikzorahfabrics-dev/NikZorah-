import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { apiFetch } from '../lib/apiClient';
import firebaseConfig from '../../firebase-applet-config.json';
import { isMainAdminEmail, CUSTOMER_PASSWORD_MIN_LENGTH } from '../../shared/businessPolicy';
import { useApp } from '../contexts/AppContext';
import { BrandLogo } from '../components/BrandLogo';
import {
  reportFailedAdminLoginAttempt,
  sendAdminAuditEvent,
} from '../lib/adminSecurityClient';

type AuthTab = 'login' | 'register';

const COMMONLY_COMPROMISED_PASSWORDS = new Set([
  'password12345',
  '123456789012',
  '1234567890123',
  'qwertyuiop12',
  'admin12345678',
  'administrator',
  'nikzorah12345',
  'pakistan12345',
  'welcome123456',
  'password123456',
  'iloveyou12345',
  'monkey1234567',
  'dragon1234567',
]);

function validatePasswordPolicy(password: string, isUr: boolean): { valid: boolean; error?: string } {
  if (!password || password.length < CUSTOMER_PASSWORD_MIN_LENGTH) {
    return {
      valid: false,
      error: isUr
        ? `پاس ورڈ کم از کم ${CUSTOMER_PASSWORD_MIN_LENGTH} حروف پر مشتمل ہونا چاہیے۔`
        : `Password must be at least ${CUSTOMER_PASSWORD_MIN_LENGTH} characters long.`,
    };
  }
  const lower = password.toLowerCase().trim();
  if (COMMONLY_COMPROMISED_PASSWORDS.has(lower) || /^(.)\1{11,}$/.test(lower)) {
    return {
      valid: false,
      error: isUr
        ? 'یہ پاس ورڈ بہت عام یا غیر محفوظ ہے۔ براہ کرم ایک مضبوط پاس ورڈ منتخب کریں۔'
        : 'This password is too common or easily guessed. Please choose a more secure password.',
    };
  }
  return { valid: true };
}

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
        : 'This sign-in method (Email/Password or Google) is not enabled in Firebase Authentication yet. Enable this provider in Firebase Console.',
      isOperationNotAllowed: true,
      isUnauthorizedDomain: false,
    };
  }
  if (code.includes('unauthorized-domain')) {
    return {
      message: isUr
        ? 'یہ ڈومین ابھی فائر بیس آتھنٹیکیشن میں مجاز نہیں ہے۔ برائے مہربانی ڈومین شامل کریں۔'
        : 'This domain is not authorized in Firebase Authentication yet. Add the hostname below under Firebase Console → Authentication → Settings → Authorized domains.',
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
        ? `پاس ورڈ کم از کم ${CUSTOMER_PASSWORD_MIN_LENGTH} حروف کا ہونا چاہیے۔`
        : `Password should be at least ${CUSTOMER_PASSWORD_MIN_LENGTH} characters long.`,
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
  try {
    // Always refresh the authenticated principal before checking Admin privileges.
    // Firebase may still hold an older user snapshot during account switching.
    await firebaseUser.reload().catch(() => {});
    const token = await firebaseUser.getIdToken(true);
    const resp = await apiFetch('/api/admin/auth/verify', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
    if (!resp.ok) return false;
    const data = (await resp.json().catch(() => ({}))) as {
      authorized?: boolean;
      emailVerified?: boolean;
    };
    return data.authorized === true && data.emailVerified === true;
  } catch {
    return false;
  }
}

export const AuthPage: React.FC<{ initialTab?: AuthTab; adminMode?: boolean }> = ({
  initialTab = 'login',
  adminMode = false,
}) => {
  const {
    user,
    authReady,
    isSuperAdmin,
    customerVerifiedSession,
    refreshCustomerVerificationSession,
    showToast,
    language,
  } = useApp();
  const isUr = language === 'ur';
  const navigate = useNavigate();
  const location = useLocation();
  const redirectPath = adminMode
    ? '/admin'
    : new URLSearchParams(location.search).get('redirect') || '/account';
  const isAdminRedirect = adminMode || redirectPath.startsWith('/admin');

  const [tab, setTab] = useState<AuthTab>(initialTab === 'register' ? 'register' : 'login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState<number>(0);
  const [attemptsRemaining, setAttemptsRemaining] = useState<number | null>(null);
  const [providerDisabledNotice, setProviderDisabledNotice] = useState<'email' | 'google' | null>(null);
  const [domainNotice, setDomainNotice] = useState(false);
  const [copiedHost, setCopiedHost] = useState<string | null>(null);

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

  useEffect(() => {
    setTab(initialTab === 'register' ? 'register' : 'login');
    setErrorMsg(null);
    setProviderDisabledNotice(null);
    setDomainNotice(false);
  }, [initialTab]);

  // Lockout countdown tick
  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutSeconds((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutSeconds]);

  // Check customer session locked status on load
  useEffect(() => {
    if (customerVerifiedSession.locked && customerVerifiedSession.remainingSeconds) {
      setLockoutSeconds(customerVerifiedSession.remainingSeconds);
    }
  }, [customerVerifiedSession.locked, customerVerifiedSession.remainingSeconds]);

  // Main Admin accounts must never be redirected through the customer session.
  // Re-check the server directly while AppContext is refreshing its Admin state.
  useEffect(() => {
    if (!authReady || !user) return;
    const isMainAdminUser = isMainAdminEmail(user.email);

    if (isAdminRedirect || isSuperAdmin || isMainAdminUser) {
      if (isSuperAdmin) {
        navigate(isAdminRedirect ? redirectPath : '/admin', { replace: true });
        return;
      }

      if (isMainAdminUser) {
        let cancelled = false;
        void verifyServerAdminSession(user).then((allowed) => {
          if (cancelled) return;
          if (allowed) {
            navigate(isAdminRedirect ? redirectPath : '/admin', { replace: true });
          } else {
            setErrorMsg(
              isUr
                ? 'مین ایڈمن کی سرور تصدیق مکمل نہیں ہوئی۔ براہ کرم اسی مجاز ای میل سے دوبارہ سائن اِن کریں۔'
                : 'Main Admin server verification failed. Please sign in again with the authorized email.'
            );
          }
        });
        return () => {
          cancelled = true;
        };
      }
      return;
    }

    if (customerVerifiedSession.checked && customerVerifiedSession.verified) {
      navigate(redirectPath, { replace: true });
    }
  }, [authReady, user, isAdminRedirect, isSuperAdmin, customerVerifiedSession, navigate, redirectPath, isUr]);

  // Try establishing session automatically for signed-in non-admin customers when cookie is missing
  useEffect(() => {
    if (!authReady || !user || isAdminRedirect || isSuperAdmin || isMainAdminEmail(user.email)) return;
    if (customerVerifiedSession.checked && !customerVerifiedSession.verified && !customerVerifiedSession.locked) {
      (async () => {
        try {
          const idToken = await user.getIdToken();
          const resp = await apiFetch('/api/customer/auth/session/establish', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            credentials: 'same-origin',
          });
          if (resp.ok) {
            await refreshCustomerVerificationSession();
          }
        } catch {
          // ignore background sync errors
        }
      })();
    }
  }, [authReady, user, isAdminRedirect, isSuperAdmin, customerVerifiedSession.checked, customerVerifiedSession.verified, customerVerifiedSession.locked, refreshCustomerVerificationSession]);

  const handleGoogleSignIn = async () => {
    setGoogleLoading(true);
    setLoading(true);
    setErrorMsg(null);
    setProviderDisabledNotice(null);
    setDomainNotice(false);

    try {
      if (isAdminRedirect && auth.currentUser && !isSuperAdmin) {
        await apiFetch('/api/customer/auth/logout', {
          method: 'POST',
          credentials: 'same-origin',
        }).catch(() => {});
        await signOut(auth);
      }
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, provider);
      if (!cred.user.email) {
        await cred.user.reload().catch(() => {});
      }
      // Use the identity returned by this exact Google sign-in, never a stale
      // auth.currentUser snapshot left over from a previous customer session.
      const resolvedUser = cred.user;
      const resolvedEmail = resolvedUser.email || '';
      const isMainAdminAccount = isMainAdminEmail(resolvedEmail);

      if (isAdminRedirect || isMainAdminAccount) {
        if (!resolvedEmail) {
          const missingEmailMsg = isUr
            ? 'آپ کے گوگل اکاؤنٹ سے ای میل حاصل نہیں ہو سکی۔ برائے مہربانی مجاز ایڈمن ای میل استعمال کریں۔'
            : 'Unable to verify an email address for this Google sign-in.';
          setErrorMsg(missingEmailMsg);
          showToast(missingEmailMsg, 'error');
          return;
        }
        await apiFetch('/api/customer/auth/logout', {
          method: 'POST',
          credentials: 'same-origin',
        }).catch(() => {});

        const isAllowedAdmin = await verifyServerAdminSession(resolvedUser);
        if (!isAllowedAdmin) {
          await reportFailedAdminLoginAttempt(
            resolvedEmail || resolvedUser.uid,
            'unauthorized_google_admin_attempt'
          );
          const deniedMsg = isUr
            ? `اکاؤنٹ ${resolvedEmail || resolvedUser.uid} ایڈمن پینل کے لیے مجاز نہیں ہے۔ صرف مجاز ایڈمن اکاؤنٹ سے سائن ان کریں۔`
            : `Account ${resolvedEmail || resolvedUser.uid} is not authorized for Admin access. Sign in with the authorized Admin account.`;
          setErrorMsg(deniedMsg);
          showToast(deniedMsg, 'error');
          return;
        }
        await sendAdminAuditEvent(resolvedUser, {
          action: 'admin_login',
          targetPath: 'admin/session',
          summary: `Admin signed in with Google (${resolvedEmail})`,
          result: 'success',
        });
        await refreshCustomerVerificationSession();
        showToast(isUr ? 'نک زورا میں خوش آمدید۔' : 'Welcome to NikZorah Admin.', 'success');
        navigate(isAdminRedirect ? redirectPath : '/admin', { replace: true });
        return;
      }

      // Customer Google Sign-In: Google accounts have verified email by definition.
      // Establish 7-day verified session immediately without any OTP!
      const idToken = await resolvedUser.getIdToken();
      const estResp = await apiFetch('/api/customer/auth/session/establish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        credentials: 'same-origin',
      });

      const estData = (await estResp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        locked?: boolean;
        remainingSeconds?: number;
      };

      if (!estResp.ok || !estData.ok) {
        if (estData.locked && estData.remainingSeconds) {
          setLockoutSeconds(estData.remainingSeconds);
        }
        throw new Error(estData.error || 'Failed to establish customer session.');
      }

      await refreshCustomerVerificationSession();
      showToast(
        isUr ? 'گوگل سے کامیابی کے ساتھ سائن ان ہو گیا۔' : 'Signed in with Google successfully.',
        'success'
      );
      navigate(redirectPath, { replace: true });
    } catch (err) {
      const { message, isUnauthorizedDomain, isOperationNotAllowed } = formatAuthError(err, isUr);
      setErrorMsg(message);
      if (isUnauthorizedDomain) setDomainNotice(true);
      if (isOperationNotAllowed) setProviderDisabledNotice('google');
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

    const targetEmail = email.trim();
    if (!targetEmail) {
      setErrorMsg(isUr ? 'برائے مہربانی ای میل ایڈریس درج کریں۔' : 'Please enter your email address.');
      return;
    }

    if (tab === 'register') {
      if (!name.trim()) {
        setErrorMsg(isUr ? 'برائے مہربانی اپنا مکمل نام درج کریں۔' : 'Please enter your full name.');
        return;
      }
      const passValidation = validatePasswordPolicy(password, isUr);
      if (!passValidation.valid) {
        setErrorMsg(passValidation.error || 'Password does not meet security requirements.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg(isUr ? 'پاس ورڈ آپس میں میل نہیں کھاتے۔' : 'Passwords do not match.');
        return;
      }
    }

    setLoading(true);
    try {
      const isMainAdminEmailLogin = isMainAdminEmail(targetEmail);
      if (
        (isAdminRedirect || isMainAdminEmailLogin) &&
        auth.currentUser &&
        !isMainAdminEmail(auth.currentUser.email)
      ) {
        await apiFetch('/api/customer/auth/logout', {
          method: 'POST',
          credentials: 'same-origin',
        }).catch(() => {});
        await signOut(auth);
      }

      if (tab === 'login') {
        // Step 1: Pre-check customer lockout
        if (!isAdminRedirect && !isMainAdminEmailLogin) {
          const lockCheckResp = await apiFetch('/api/customer/auth/password/check-lockout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: targetEmail }),
          });
          const lockData = (await lockCheckResp.json().catch(() => ({}))) as {
            locked?: boolean;
            remainingSeconds?: number;
            error?: string;
          };
          if (lockData.locked) {
            setLockoutSeconds(lockData.remainingSeconds || 3600);
            throw new Error(
              lockData.error ||
                (isUr
                  ? `آپ کا اکاؤنٹ عارضی طور پر لاک ہے۔ باقی وقت: ${formatCountdownSeconds(lockData.remainingSeconds || 3600)}`
                  : `Account temporarily locked. Try again in ${formatCountdownSeconds(lockData.remainingSeconds || 3600)}.`)
            );
          }
        }

        // Step 2: Firebase Email + Password authentication
        let cred;
        try {
          cred = await signInWithEmailAndPassword(auth, targetEmail, password);
        } catch (authErr) {
          // If login failed, record failed attempt on backend to track wrong password lockout
          if (!isAdminRedirect && !isMainAdminEmail(targetEmail)) {
            const failResp = await apiFetch('/api/customer/auth/password/record-failure', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: targetEmail }),
            });
            const failData = (await failResp.json().catch(() => ({}))) as {
              locked?: boolean;
              remainingSeconds?: number;
              attemptsRemaining?: number;
              error?: string;
            };
            if (failData.locked) {
              setLockoutSeconds(failData.remainingSeconds || 3600);
              setErrorMsg(failData.error || 'Account locked out after repeated failed password attempts.');
              showToast(failData.error || 'Account locked out.', 'error');
              return;
            }
            if (typeof failData.attemptsRemaining === 'number') {
              setAttemptsRemaining(failData.attemptsRemaining);
            }
          }
          throw authErr;
        }

        if (!cred.user.email) {
          await cred.user.reload().catch(() => {});
        }
        // The successful Firebase credential is authoritative. Do not let a stale
        // customer auth.currentUser value classify this sign-in as a customer.
        const resolvedUser = cred.user;
        const resolvedEmail = resolvedUser.email || targetEmail;
        const isMainAdminAccount =
          isMainAdminEmail(targetEmail) || isMainAdminEmail(resolvedEmail);

        // Admin flow (both explicit /login?redirect=/admin and Main Admin signing in on /login)
        if (isAdminRedirect || isMainAdminAccount) {
          await apiFetch('/api/customer/auth/logout', {
            method: 'POST',
            credentials: 'same-origin',
          }).catch(() => {});
          const isAllowedAdmin = await verifyServerAdminSession(resolvedUser);
          if (!isAllowedAdmin) {
            await resolvedUser.reload().catch(() => {});
            if (isMainAdminAccount && !resolvedUser.emailVerified) {
              let verificationEmailSent = false;
              try {
                await sendEmailVerification(resolvedUser);
                verificationEmailSent = true;
              } catch {
                // The message below still identifies the verified-email requirement.
              }
              const verificationMsg = verificationEmailSent
                ? isUr
                  ? 'مین ایڈمن ای میل ابھی Firebase میں تصدیق شدہ نہیں ہے۔ تصدیقی لنک آپ کے ای میل پر بھیج دیا گیا ہے۔ Gmail میں لنک کھول کر تصدیق کریں، پھر دوبارہ لاگ اِن کریں۔'
                  : 'The Main Admin email is not verified in Firebase yet. A verification link was sent to your email. Open it in Gmail, verify the address, then sign in again.'
                : isUr
                  ? 'مین ایڈمن ای میل Firebase میں تصدیق شدہ نہیں ہے۔ براہ کرم Firebase verification email سے ای میل کی تصدیق کریں، پھر دوبارہ لاگ اِن کریں۔'
                  : 'The Main Admin email is not verified in Firebase. Verify the address using the Firebase verification email, then sign in again.';
              setErrorMsg(verificationMsg);
              showToast(verificationMsg, 'info');
              return;
            }
            await reportFailedAdminLoginAttempt(
              resolvedEmail || resolvedUser.uid,
              'unauthorized_email_admin_attempt'
            );
            const deniedMsg = isUr
              ? `اکاؤنٹ ${resolvedEmail || resolvedUser.uid} ایڈمن پینل کے لیے مجاز نہیں ہے۔ صرف مجاز ایڈمن اکاؤنٹ سے سائن ان کریں۔`
              : `Account ${resolvedEmail || resolvedUser.uid} is not authorized for Admin access. Sign in with the authorized Admin account.`;
            setErrorMsg(deniedMsg);
            showToast(deniedMsg, 'error');
            return;
          }
          await sendAdminAuditEvent(resolvedUser, {
            action: 'admin_login',
            targetPath: 'admin/session',
            summary: `Admin signed in with Email/Password (${resolvedEmail})`,
            result: 'success',
          });
          await refreshCustomerVerificationSession();
          showToast(isUr ? 'نک زورا میں خوش آمدید۔' : 'Welcome back to NikZorah Admin.', 'success');
          navigate(isAdminRedirect ? redirectPath : '/admin', { replace: true });
          return;
        }

        // Customer flow: establish 7-day session (no email verification required)
        const idToken = await cred.user.getIdToken();
        const estResp = await apiFetch('/api/customer/auth/session/establish', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          credentials: 'same-origin',
        });
        const estData = (await estResp.json().catch(() => ({}))) as {
          ok?: boolean;
          verified?: boolean;
          locked?: boolean;
          remainingSeconds?: number;
          error?: string;
        };

        if (estResp.status === 423 || estData.locked) {
          setLockoutSeconds(estData.remainingSeconds || 3600);
          throw new Error(estData.error || 'Account temporarily locked. Please try again later.');
        }

        if (!estResp.ok || !estData.verified) {
          throw new Error(estData.error || 'Failed to establish customer session.');
        }

        setAttemptsRemaining(null);
        setLockoutSeconds(0);
        await refreshCustomerVerificationSession();
        showToast(isUr ? 'خوش آمدید!' : 'Welcome back!', 'success');
        navigate(redirectPath, { replace: true });
      } else if (tab === 'register') {
        // Human abuse protection / CAPTCHA check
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
        const captchaResp = await apiFetch('/api/auth/verify-captcha', {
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
                : 'Please complete verification before creating an account.')
          );
        }

        // Firebase registration with Email and Password (NO email verification required)
        const cred = await createUserWithEmailAndPassword(auth, targetEmail, password);
        if (name.trim()) {
          await updateProfile(cred.user, { displayName: name.trim() });
        }

        const idToken = await cred.user.getIdToken();
        const estResp = await apiFetch('/api/customer/auth/session/establish', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          credentials: 'same-origin',
        });
        const estData = (await estResp.json().catch(() => ({}))) as {
          ok?: boolean;
          verified?: boolean;
          error?: string;
        };
        if (!estResp.ok || !estData.verified) {
          throw new Error(estData.error || 'Failed to activate customer session.');
        }

        await refreshCustomerVerificationSession();
        showToast(
          isUr
            ? 'اکاؤنٹ بن گیا! نک زورا میں خوش آمدید۔'
            : 'Account created! Welcome to NikZorah.',
          'success'
        );
        navigate(redirectPath, { replace: true });
      }
    } catch (err) {
      const { message, isOperationNotAllowed, isUnauthorizedDomain } = formatAuthError(err, isUr);
      setErrorMsg(message);
      if (isOperationNotAllowed) setProviderDisabledNotice('email');
      if (isUnauthorizedDomain) setDomainNotice(true);
      if (isAdminRedirect && targetEmail) {
        await reportFailedAdminLoginAttempt(targetEmail, 'email_admin_wrong_credentials');
      }
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSendPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmail = forgotEmail.trim() || email.trim();
    setErrorMsg(null);
    setResetMessage(null);
    if (!targetEmail || !targetEmail.includes('@')) {
      setErrorMsg(
        isUr
          ? 'پاس ورڈ ری سیٹ لنک حاصل کرنے کے لیے درست ای میل ایڈریس درج کریں۔'
          : 'Please enter a valid email address to receive a password reset link.'
      );
      return;
    }
    setResetSending(true);
    try {
      await sendPasswordResetEmail(auth, targetEmail);

      const msg = isUr
        ? `اگر اس ای میل (${targetEmail}) سے اکاؤنٹ موجود ہے تو پاس ورڈ ری سیٹ لنک بھیج دیا گیا ہے۔ برائے مہربانی ان باکس اور اسپیم چیک کریں۔`
        : `If an account exists for ${targetEmail}, a password reset link has been sent. Check your inbox and spam folder.`;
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

  return (
    <div className="min-h-[80vh] bg-[#F8F9FB] dark:bg-[#0F1419] py-10 sm:py-14 px-4 flex items-center justify-center">
      <div className="max-w-md w-full space-y-6">
        <div className="text-center space-y-2">
          <div className="flex justify-center pb-1">
            <BrandLogo size="lg" />
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1E242B] dark:text-white">
            {isAdminRedirect
              ? isUr
                ? 'نک زورا ایڈمن پورٹل'
                : 'NikZorah Admin Portal'
              : tab === 'login'
              ? isUr
                ? 'اپنے اکاؤنٹ میں سائن ان کریں'
                : 'Sign in to your account'
              : isUr
              ? 'نیا نک زورا اکاؤنٹ بنائیں'
              : 'Create your NikZorah account'}
          </h1>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
            {isAdminRedirect
              ? isUr
                ? 'مجاز ایڈمن اکاؤنٹ سے لاگ ان کریں۔'
                : 'Sign in with your authorized Admin account using Google or Email & Password.'
              : tab === 'login'
              ? isUr
                ? 'اپنے آرڈرز، خواہشات اور پروفائل دیکھنے کے لیے لاگ ان کریں۔'
                : 'Manage your orders, saved addresses, and shopping profile.'
              : isUr
              ? 'محفوظ کسٹمر اکاؤنٹ بنائیں اور پریمیئم شاپنگ کا تجربہ حاصل کریں۔'
              : 'Join NikZorah for secure ordering and order tracking.'}
          </p>
        </div>

        <div className="p-7 sm:p-8 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] shadow-sm space-y-5">
          {/* Active Lockout Banner */}
          {lockoutSeconds > 0 && (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200 space-y-2">
              <div className="flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    {isUr ? 'عارضی سیکیورٹی لاک آؤٹ فعال ہے' : 'Temporary Security Lockout Active'}
                  </p>
                  <p>
                    {isUr
                      ? `3 غلط پاس ورڈ کی کوششوں کے بعد پاس ورڈ لاگ ان عارضی طور پر بند ہے۔ باقی وقت: ${formatCountdownSeconds(lockoutSeconds)}`
                      : `Password login is temporarily blocked after 3 incorrect attempts. Try again in ${formatCountdownSeconds(lockoutSeconds)}.`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowForgotModal(true);
                  setForgotEmail(email);
                }}
                className="text-xs font-semibold text-amber-900 dark:text-amber-100 underline hover:no-underline"
              >
                {isUr ? 'پاس ورڈ ری سیٹ لنک بھیجیں' : 'Reset password via email to unlock'}
              </button>
            </div>
          )}

          {/* Continue with Google button */}
          <div>
            <button
              type="button"
              disabled={loading || googleLoading}
              onClick={handleGoogleSignIn}
              className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-[#F8F9FB] hover:border-[#F06A28] dark:bg-[#1A222B] text-[#1E242B] dark:text-white transition-colors inline-flex items-center justify-center gap-2.5 disabled:opacity-50 shadow-xs"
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
                  : isUr
                  ? 'گوگل کے ساتھ جاری رکھیں'
                  : 'Continue with Google'}
              </span>
            </button>
          </div>

          <div className="relative py-0.5">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-[#E5E7EB] dark:border-[#26313E]" />
            </div>
            <div className="relative flex justify-center text-[11px] uppercase tracking-wider">
              <span className="bg-white dark:bg-[#161D24] px-3 text-[#64748B]">
                {isUr ? 'یا ای میل اور پاس ورڈ استعمال کریں' : 'Or use email & password'}
              </span>
            </div>
          </div>

          {/* Tab Switcher */}
          {!isAdminRedirect && (
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F4F2EE] dark:bg-[#1A222B] text-xs font-medium">
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setErrorMsg(null);
                }}
                className={`py-2 rounded-lg transition-colors ${
                  tab === 'login'
                    ? 'bg-white dark:bg-[#0F1419] text-[#1E242B] dark:text-white shadow-sm font-semibold'
                    : 'text-[#64748B] hover:text-[#1E242B] dark:text-[#94A3B8]'
                }`}
              >
                {isUr ? 'سائن ان' : 'Sign In'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('register');
                  setErrorMsg(null);
                }}
                className={`py-2 rounded-lg transition-colors ${
                  tab === 'register'
                    ? 'bg-white dark:bg-[#0F1419] text-[#1E242B] dark:text-white shadow-sm font-semibold'
                    : 'text-[#64748B] hover:text-[#1E242B] dark:text-[#94A3B8]'
                }`}
              >
                {isUr ? 'رجسٹر کریں' : 'Register'}
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 space-y-1.5">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <p className="leading-relaxed">{errorMsg}</p>
              </div>
              {attemptsRemaining !== null && attemptsRemaining > 0 && (
                <p className="font-semibold text-[11px]">
                  {isUr
                    ? `باقی کوششیں: ${attemptsRemaining} (3 غلط کوششوں پر 1 گھنٹے کا لاک آؤٹ ہوگا)`
                    : `${attemptsRemaining} attempt(s) remaining before a 1-hour temporary lockout.`}
                </p>
              )}
            </div>
          )}

          {/* Email + Password Form */}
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
                minLength={CUSTOMER_PASSWORD_MIN_LENGTH}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  isUr
                    ? `پاس ورڈ (کم از کم ${CUSTOMER_PASSWORD_MIN_LENGTH} حروف)`
                    : `Password (min ${CUSTOMER_PASSWORD_MIN_LENGTH} characters)`
                }
                className="w-full ps-10 pe-10 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] focus:outline-none focus:border-[#F06A28]"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute end-3 top-2.5 p-0.5 text-[#64748B] hover:text-[#1E242B]"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {tab === 'register' && (
              <div className="relative">
                <Lock className="w-4 h-4 absolute start-3.5 top-3 text-[#64748B]" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={CUSTOMER_PASSWORD_MIN_LENGTH}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={isUr ? 'پاس ورڈ کی تصدیق کریں' : 'Confirm Password'}
                  className="w-full ps-10 pe-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] focus:outline-none focus:border-[#F06A28]"
                />
              </div>
            )}

            {tab === 'login' && (
              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setShowForgotModal(true);
                    setForgotEmail(email);
                  }}
                  className="text-[#F06A28] font-medium hover:underline"
                >
                  {isUr ? 'پاس ورڈ بھول گئے؟' : 'Forgot Password?'}
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={loading || lockoutSeconds > 0}
              className="w-full py-2.5 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] transition-colors disabled:opacity-50"
            >
              {loading
                ? isUr
                  ? 'برائے مہربانی انتظار کریں...'
                  : 'Please wait...'
                : lockoutSeconds > 0
                ? isUr
                  ? `عارضی لاک آؤٹ (${formatCountdownSeconds(lockoutSeconds)})`
                  : `Locked Out (${formatCountdownSeconds(lockoutSeconds)})`
                : tab === 'login'
                ? isUr
                  ? 'سائن ان کریں'
                  : 'Sign In'
                : isUr
                ? 'اکاؤنٹ بنائیں'
                : 'Create Account'}
            </button>
          </form>

          {/* Forgot Password Modal */}
          {showForgotModal && (
            <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="max-w-md w-full p-6 rounded-2xl bg-white dark:bg-[#161D24] border border-[#E5E7EB] dark:border-[#26313E] shadow-xl space-y-4">
                <div className="flex items-start justify-between">
                  <div className="space-y-1">
                    <h2 className="font-display text-lg font-semibold text-[#1E242B] dark:text-white">
                      {isUr ? 'پاس ورڈ ری سیٹ کریں' : 'Reset Your Password'}
                    </h2>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                      {isUr
                        ? 'اپنا رجسٹرڈ ای میل درج کریں۔ ہم آپ کو پاس ورڈ ری سیٹ لنک بھیجیں گے۔'
                        : 'Enter your registered email. We\'ll send a secure password reset link.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowForgotModal(false);
                      setResetMessage(null);
                    }}
                    className="text-[#64748B] hover:text-[#1E242B] text-lg font-bold"
                  >
                    ×
                  </button>
                </div>

                {resetMessage ? (
                  <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 space-y-2">
                    <p>{resetMessage}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setShowForgotModal(false);
                        setResetMessage(null);
                      }}
                      className="text-xs font-semibold underline text-emerald-800 dark:text-emerald-200"
                    >
                      {isUr ? 'سائن ان پر واپس جائیں' : 'Back to Sign In'}
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSendPasswordReset} className="space-y-3.5">
                    <input
                      type="email"
                      required
                      dir="ltr"
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder={isUr ? 'ای میل ایڈریس' : 'Email Address'}
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#0F1419] focus:outline-none focus:border-[#F06A28]"
                    />
                    <div className="flex gap-2 justify-end">
                      <button
                        type="button"
                        onClick={() => setShowForgotModal(false)}
                        className="py-2 px-3 text-xs font-medium rounded-lg border border-[#E5E7EB] dark:border-[#26313E]"
                      >
                        {isUr ? 'منسوخ کریں' : 'Cancel'}
                      </button>
                      <button
                        type="submit"
                        disabled={resetSending}
                        className="py-2 px-4 text-xs font-semibold rounded-lg bg-[#F06A28] text-white hover:bg-[#D9581A] disabled:opacity-50"
                      >
                        {resetSending
                          ? isUr
                            ? 'بھیجا جا رہا ہے...'
                            : 'Sending...'
                          : isUr
                          ? 'ری سیٹ لنک بھیجیں'
                          : 'Send Reset Link'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#26313E] text-center text-[11px] text-[#64748B]">
            {isUr ? 'مدد درکار ہے؟ ' : 'Need assistance? '}
            <Link to="/contact" className="text-[#F06A28] font-medium hover:underline">
              {isUr ? 'نک زورا کسٹمر سپورٹ سے رابطہ کریں' : 'Contact NikZorah Support'}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};
