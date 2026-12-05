// pages/ForgotPassword.jsx
// Three-step password recovery: request a code by email or phone, verify it,
// then choose a new password. The backend stores only a hash of the code.

import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { looksLikeEmail, validateEmail } from '../lib/email';
import PasswordField from '../components/PasswordField';
import ThemeToggle from '../components/ThemeToggle';

const STEP_COPY = {
  request: {
    title: 'Reset your password',
    text: 'Enter the email address or phone number on your TripLink account.'
  },
  verify: {
    title: 'Enter the verification code',
    text: 'We need to confirm it is really you before changing the password.'
  },
  reset: {
    title: 'Choose a new password',
    text: 'Use at least 6 characters. You will sign in with this password next time.'
  },
  done: {
    title: 'Password updated',
    text: 'Your new password is ready to use.'
  }
};

export default function ForgotPassword() {
  const navigate = useNavigate();
  const [step, setStep] = useState('request');
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [delivery, setDelivery] = useState(null);
  const [resetToken, setResetToken] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const copy = STEP_COPY[step];
  const emailCheck = useMemo(
    () => (looksLikeEmail(identifier) ? validateEmail(identifier) : null),
    [identifier]
  );

  const startOver = () => {
    setStep('request');
    setCode('');
    setResetToken('');
    setPassword('');
    setConfirm('');
    setDelivery(null);
    setError('');
  };

  const requestCode = async (event) => {
    event?.preventDefault();
    // Only email-shaped input is checked here; a phone number is passed through
    // and validated by the backend.
    if (looksLikeEmail(identifier) && !emailCheck?.valid) {
      setError(emailCheck?.message || 'Enter a valid email address');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await api.forgotPassword(identifier.trim());
      setDelivery(data);
      setStep('verify');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const verifyCode = async (event) => {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      const data = await api.verifyPasswordReset(identifier.trim(), code.trim());
      setResetToken(data.reset_token);
      setStep('reset');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const savePassword = async (event) => {
    event.preventDefault();
    if (password !== confirm) {
      setError('The two passwords do not match');
      return;
    }
    setLoading(true);
    setError('');
    try {
      await api.resetPassword(resetToken, password);
      setStep('done');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="auth-shell relative grid min-h-screen place-items-center px-4 py-10 sm:px-6">
      <div className="absolute right-4 top-4 z-10 sm:right-6 sm:top-6">
        <ThemeToggle />
      </div>

      <section className="auth-card w-full max-w-md p-6 sm:p-10">
        <div className="flex items-center gap-2.5">
          <span className="brand-mark">T</span>
          <div>
            <span className="block text-sm font-bold tracking-tight text-slate-900">TripLink</span>
            <span className="block text-xs text-slate-500">Account recovery</span>
          </div>
        </div>

        <h1 className="mt-8 text-2xl font-semibold tracking-tight">{copy.title}</h1>
        <p className="mt-1.5 text-sm text-slate-500">{copy.text}</p>

        {step === 'request' && (
          <form onSubmit={requestCode} className="mt-6 space-y-4">
            <div>
              <label htmlFor="reset-identifier" className="field-label">Email address or phone number</label>
              <input
                id="reset-identifier"
                className="field"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                required
                autoComplete="username"
                placeholder="agency@example.com or 9876543210"
                aria-invalid={Boolean(emailCheck && !emailCheck.valid && !emailCheck.empty)}
              />
              {emailCheck?.suggestion ? (
                <p className="mt-1.5 text-xs text-amber-700">
                  Did you mean{' '}
                  <button
                    type="button"
                    onClick={() => setIdentifier(emailCheck.suggestion)}
                    className="font-semibold underline decoration-amber-700/40 underline-offset-2 hover:text-amber-800"
                  >
                    {emailCheck.suggestion}
                  </button>
                  ?
                </p>
              ) : (
                emailCheck && !emailCheck.valid && !emailCheck.empty && (
                  <p className="mt-1.5 text-xs text-rose-600">{emailCheck.message}</p>
                )
              )}
            </div>

            {error && <p className="rounded-lg bg-rose-50 px-3 py-2.5 text-sm text-rose-700">{error}</p>}

            <button disabled={loading} className="btn-primary w-full py-2.5">
              {loading ? 'Sending code…' : 'Send verification code'}
            </button>
          </form>
        )}

        {step === 'verify' && (
          <form onSubmit={verifyCode} className="mt-6 space-y-4">
            <p className="rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-600">
              Code sent by {delivery?.channel === 'email' ? 'email' : 'SMS'} to{' '}
              <span className="font-semibold">{delivery?.destination}</span>.
            </p>

            {delivery?.demo && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
                <p className="font-semibold">Demo delivery</p>
                <p className="mt-0.5">
                  Email/SMS delivery is not configured on this server. Use this code:
                </p>
                <p className="mt-1 font-mono text-xl font-semibold tracking-[0.3em]">{delivery.demo_code}</p>
              </div>
            )}

            <label>
              <span className="field-label">6-digit verification code</span>
              <input
                className="field tracking-[0.3em]"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                required
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                autoComplete="one-time-code"
                placeholder="000000"
              />
            </label>

            {error && <p className="rounded-lg bg-rose-50 px-3 py-2.5 text-sm text-rose-700">{error}</p>}

            <button disabled={loading || code.length !== 6} className="btn-primary w-full py-2.5">
              {loading ? 'Verifying…' : 'Verify code'}
            </button>

            <div className="flex items-center justify-between text-xs">
              <button type="button" onClick={startOver} className="font-semibold text-slate-500 hover:underline">
                Start over
              </button>
              <button
                type="button"
                onClick={() => requestCode()}
                disabled={loading}
                className="font-semibold text-teal-700 hover:underline disabled:opacity-50"
              >
                Resend code
              </button>
            </div>
          </form>
        )}

        {step === 'reset' && (
          <form onSubmit={savePassword} className="mt-6 space-y-4">
            <PasswordField
              label="New password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
              autoComplete="new-password"
              placeholder="Minimum 6 characters"
            />
            <PasswordField
              label="Confirm new password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
              minLength={6}
              autoComplete="new-password"
              placeholder="Type the password again"
            />

            {error && <p className="rounded-lg bg-rose-50 px-3 py-2.5 text-sm text-rose-700">{error}</p>}

            <button disabled={loading} className="btn-primary w-full py-2.5">
              {loading ? 'Updating password…' : 'Update password'}
            </button>
          </form>
        )}

        {step === 'done' && (
          <div className="mt-6 space-y-4">
            <div className="rounded-lg bg-emerald-50 px-3 py-3 text-sm text-emerald-800">
              Your password has been changed. Sign in with the new password.
            </div>
            <button onClick={() => navigate('/', { replace: true })} className="btn-primary w-full py-2.5">
              Go to sign in
            </button>
          </div>
        )}

        {step !== 'done' && (
          <p className="mt-6 text-center text-xs text-slate-500">
            <Link to="/" className="font-semibold text-teal-700 hover:underline">
              Back to sign in
            </Link>
          </p>
        )}
      </section>
    </main>
  );
}
