import { useState } from 'react';
import { useAuthStore } from '../store';
import { register, verifyOtp, resendOtp, login } from '../api';

export default function Auth() {
  const [isLogin, setIsLogin] = useState(true);
  const [otpStep, setOtpStep] = useState(false);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const setAuth = useAuthStore((s) => s.setAuth);

  const switchMode = () => { setIsLogin(!isLogin); setOtpStep(false); setError(''); setNotice(''); };

  const handleSubmit = async (e) => {
    e.preventDefault(); setError(''); setNotice(''); setLoading(true);
    try {
      if (otpStep) {
        const res = await verifyOtp(email.trim(), otp.trim());
        if (!res.ok) throw new Error(res.error || 'Verification failed');
        setAuth(res.user, res.token);
      } else if (isLogin) {
        const res = await login(username.trim(), password);
        if (!res.ok) throw new Error(res.error || 'Login failed');
        setAuth(res.user, res.token);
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
        <h1>{otpStep ? 'Check your email' : isLogin ? 'Welcome Back' : 'Create Account'}</h1>
        <p>{otpStep ? 'Enter the verification code to finish creating your account' : isLogin ? 'Sign in to continue chatting' : 'Join the conversation'}</p>
        <form className="auth-form" onSubmit={handleSubmit}>
          {error && <div className="auth-error" role="alert">{error}</div>}
          {notice && <div className="auth-notice" role="status">{notice}</div>}
          {otpStep ? (
            <div>
              <label htmlFor="otp" className="form-label">Verification code</label>
              <input id="otp" type="text" inputMode="numeric" pattern="[0-9]{6}" maxLength="6" className="form-input otp-input" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} required autoComplete="one-time-code" autoFocus disabled={loading} placeholder="123456" />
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
          <button type="submit" className="auth-btn" disabled={loading}>
            {loading ? 'Please wait…' : otpStep ? 'Verify & Create Account' : isLogin ? 'Sign In' : 'Send Verification Code'}
          </button>
        </form>
        {otpStep && (
          <p className="auth-switch">
            Did not get it? <button type="button" onClick={handleResend} disabled={loading}>Resend code</button>
            {' · '}<button type="button" onClick={() => setOtpStep(false)} disabled={loading}>Change details</button>
          </p>
        )}
        <p className="auth-switch">
          {isLogin ? "Don't have an account? " : 'Already have an account? '}
          <button type="button" onClick={switchMode}>{isLogin ? 'Sign Up' : 'Sign In'}</button>
        </p>
      </div>
    </div>
  );
}
