import { useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../store';
import { register, verifyOtp, resendOtp, login, forgotPassword, resetPassword, googleLogin, fetchAuthConfig, setTurnstileToken } from '../api';

const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY; let turnstileScriptPromise = null; function loadTurnstile() { if (window.turnstile) return Promise.resolve(); if (!turnstileScriptPromise) { turnstileScriptPromise = new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true; s.onload = resolve; s.onerror = reject; document.head.appendChild(s); }); } return turnstileScriptPromise; } function TurnstileWidget() { const ref = useRef(null); const widgetId = useRef(null); const [captchaError, setCaptchaError] = useState(''); useEffect(() => { if (!TURNSTILE_SITE_KEY) { setCaptchaError('Captcha is not configured.'); return undefined; } let cancelled = false; const onReset = () => { setTurnstileToken(''); if (window.turnstile && widgetId.current !== null) { try { window.turnstile.reset(widgetId.current); } catch { /* widget gone */ } } }; window.addEventListener('turnstile-reset', onReset); loadTurnstile().then(() => { if (cancelled || !ref.current || !window.turnstile) return; widgetId.current = window.turnstile.render(ref.current, { sitekey: TURNSTILE_SITE_KEY, action: 'auth', theme: 'auto', callback: (token) => { setCaptchaError(''); setTurnstileToken(token); }, 'expired-callback': () => setTurnstileToken(''), 'error-callback': () => { setTurnstileToken(''); setCaptchaError('Captcha failed to load. Please retry.'); } }); }).catch(() => { if (!cancelled) setCaptchaError('Captcha failed to load. Please retry.'); }); return () => { cancelled = true; window.removeEventListener('turnstile-reset', onReset); setTurnstileToken(''); if (window.turnstile && widgetId.current !== null) { try { window.turnstile.remove(widgetId.current); } catch { /* widget gone */ } } }; }, []); return (<div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, margin: '12px 0' }}><div ref={ref} aria-label="Captcha verification" />{captchaError ? <p role="alert" style={{ margin: 0 }}>{captchaError}</p> : null}</div>); } export default function Auth() {
  const [isLogin, setIsLogin] = useState(true);
  const [otpStep, setOtpStep] = useState(false); const [resetStep, setResetStep] = useState(0);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const setAuth = useAuthStore((s) => s.setAuth);

  const switchMode = () => { setIsLogin(!isLogin); setOtpStep(false); setResetStep(0); setError(''); setNotice(''); };

  const googleButtonRef = useRef(null);
  const [googleClientId, setGoogleClientId] = useState(import.meta.env.VITE_GOOGLE_CLIENT_ID || '');
  useEffect(() => { if (googleClientId) return; fetchAuthConfig().then((c) => { if (c.googleClientId) setGoogleClientId(c.googleClientId); }).catch(() => {}); }, [googleClientId]);
  const handleGoogleCredential = async (response) => { setError(''); setNotice(''); setLoading(true); try { const res = await googleLogin(response.credential); if (!res.ok) throw new Error(res.error || 'Could not sign in with Google'); setAuth(res.user, res.token, res.refreshToken); } catch (err) { setError(err.message || 'Could not sign in with Google'); } finally { setLoading(false); } };
  useEffect(() => {
    if (!googleClientId || otpStep || resetStep > 0) return undefined;
    let cancelled = false;
    const renderGoogleButton = () => { if (cancelled || !window.google?.accounts?.id || !googleButtonRef.current) return; window.google.accounts.id.initialize({ client_id: googleClientId, callback: handleGoogleCredential, auto_select: false, cancel_on_tap_outside: true }); googleButtonRef.current.innerHTML = ''; window.google.accounts.id.renderButton(googleButtonRef.current, { theme: 'outline', size: 'large', type: 'standard', shape: 'rectangular', text: 'continue_with', logo_alignment: 'left', width: 320 }); };
    if (window.google?.accounts?.id) { renderGoogleButton(); } else { const src = 'https://accounts.google.com/gsi/client'; let script = document.querySelector('script[src="' + src + '"]'); if (!script) { script = document.createElement('script'); script.src = src; script.async = true; script.defer = true; document.head.appendChild(script); } script.addEventListener('load', renderGoogleButton); }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleClientId, isLogin, otpStep, resetStep]);
  const handleSubmit = async (e) => {
    e.preventDefault(); setError(''); setNotice(''); setLoading(true);
    try {
      if (resetStep === 1) { const res = await forgotPassword(email.trim()); setNotice(res.message || 'If an account exists for that email, a reset code has been sent.'); setResetStep(2); setOtp(''); setPassword(''); } else if (resetStep === 2) { const res = await resetPassword(email.trim(), otp.trim(), password); if (!res.ok) throw new Error(res.error || 'Reset failed'); setResetStep(0); setIsLogin(true); setNotice('Password updated. Sign in with your new password.'); } else if (otpStep) {
        const res = await verifyOtp(email.trim(), otp.trim());
        if (!res.ok) throw new Error(res.error || 'Verification failed');
        setAuth(res.user, res.token, res.refreshToken);
      } else if (isLogin) {
        const res = await login(username.trim(), password);
        if (!res.ok) throw new Error(res.error || 'Login failed');
        setAuth(res.user, res.token, res.refreshToken);
      } else {
        const res = await register(username.trim(), email.trim(), password);
        if (!res.ok) throw new Error(res.error || 'Registration failed');
        setOtpStep(true);
        setNotice(`We sent a 6-digit code to ${email.trim()}. It expires in 10 minutes.`);
      }
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  };

  const handleResend = async () => {
    setError(''); setNotice(''); setLoading(true);
    try {
      const res = await resendOtp(email.trim());
      if (!res.ok) throw new Error(res.error || 'Could not resend code');
      setNotice(res.message || 'A new code has been sent.');
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  };

  return (
    <div className="auth-container">
      <div className="auth-card" role="main">
        <h1>{resetStep > 0 ? 'Reset password' : otpStep ? 'Check your email' : isLogin ? 'Welcome Back' : 'Create Account'}</h1>
        <p>{otpStep ? 'Enter the verification code to finish creating your account' : isLogin ? 'Sign in to continue chatting' : 'Join the conversation'}</p>
        <form className="auth-form" onSubmit={handleSubmit}>
          {error && <div className="auth-error" role="alert">{error}</div>}
          {notice && <div className="auth-notice" role="status">{notice}</div>}
          {(otpStep || resetStep > 0) ? (
            <div>
              {resetStep > 0 && (<><label className="form-label">Email</label><input type="email" className="form-input" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></>)} {resetStep === 2 && (<><label className="form-label">New password</label><input type="password" className="form-input" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password" /></>)} <label htmlFor="otp" className="form-label" style={{display: resetStep === 1 ? 'none' : 'block'}}>{resetStep === 2 ? 'Reset code' : 'Verification code'}</label>
              <input style={{display: resetStep === 1 ? 'none' : 'block'}} id="otp" type="text" inputMode="numeric" pattern="[0-9]{6}" maxLength="6" className="form-input otp-input" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} required autoComplete="one-time-code" autoFocus disabled={loading} placeholder="123456" />
            </div>
          ) : (
            <>
              <div>
                <label htmlFor="username" className="form-label">{isLogin ? 'Username or email' : 'Username'}</label>
                <input id="username" type="text" className="form-input" value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="username" autoFocus disabled={loading} maxLength={isLogin ? 254 : 30} />
              </div>
              {!isLogin && (
                <div>
                  <label htmlFor="email" className="form-label">Email</label>
                  <input id="email" type="email" className="form-input" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" disabled={loading} maxLength="254" />
                </div>
              )}
              <div>
                <label htmlFor="password" className="form-label">Password</label>
                <input id="password" type="password" className="form-input" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete={isLogin ? 'current-password' : 'new-password'} disabled={loading} minLength={isLogin ? undefined : 8} maxLength="72" />
                {!isLogin && <small className="form-hint">At least 8 characters. We will email you a verification code.</small>}
              </div>
            </>
          )}
          <TurnstileWidget /><button type="submit" className="auth-btn" disabled={loading}>
            {loading ? 'Please wait…' : resetStep === 1 ? 'Send Reset Code' : resetStep === 2 ? 'Update Password' : otpStep ? 'Verify & Create Account' : isLogin ? 'Sign In' : 'Send Verification Code'}
          </button>
        </form>
        {resetStep === 0 && !otpStep && googleClientId && (<><div className="auth-divider"><span>or</span></div><div className="google-signin" ref={googleButtonRef} aria-label="Continue with Google"></div></>)}
        {otpStep && (<>
          {isLogin && resetStep === 0 && !otpStep && <p className="auth-switch"><button type="button" onClick={() => { setResetStep(1); setOtp('000000'); setError(''); setNotice('Enter your account email to receive a reset code.'); }}>Forgot password?</button></p>} {resetStep > 0 && <p className="auth-switch"><button type="button" onClick={() => { setResetStep(0); setOtp(''); setError(''); setNotice(''); }}>Back to sign in</button></p>} <p className="auth-switch">Did not get it? <button type="button" onClick={handleResend} disabled={loading}>Resend code</button>
            {' · '}<button type="button" onClick={() => setOtpStep(false)} disabled={loading}>Change details</button>
          </p></>)}
        {isLogin && resetStep === 0 && !otpStep && <p className="auth-switch"><button type="button" onClick={() => { setResetStep(1); setOtp('000000'); setError(''); setNotice('Enter your account email to receive a reset code.'); }}>Forgot password?</button></p>} {resetStep > 0 && <p className="auth-switch"><button type="button" onClick={() => { setResetStep(0); setOtp(''); setError(''); setNotice(''); }}>Back to sign in</button></p>} <p className="auth-switch">
          {isLogin ? "Don't have an account? " : 'Already have an account? '}
          <button type="button" onClick={switchMode}>{isLogin ? 'Sign Up' : 'Sign In'}</button>
        </p>
      </div>
    </div>
  );
}
