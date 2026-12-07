import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { validateEmail } from '../lib/email';
import { normalizePhoneInput, validatePhone } from '../lib/phone';
import PasswordField from '../components/PasswordField';
import ThemeToggle from '../components/ThemeToggle';

function GoogleSignIn({ registration, action = 'login', onLogin, onError }) {
  const element = useRef(null);
  // Keep the latest form values and handlers in refs so typing in the form
  // does not re-initialise the Google button on every keystroke.
  const registrationRef = useRef(registration);
  registrationRef.current = registration;
  const handlers = useRef({ onLogin, onError });
  handlers.current = { onLogin, onError };
  const [status, setStatus] = useState('loading');
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;

  useEffect(() => {
    if (!clientId) return undefined;
    let cancelled = false;
    let timeout;
    let script;
    setStatus('loading');

    const showUnavailable = () => {
      if (!cancelled) setStatus('unavailable');
    };

    const render = () => {
      if (cancelled || !window.google?.accounts?.id || !element.current) return;
      try {
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: async ({ credential }) => {
            try {
              const data = await api.loginWithGoogle(credential, registrationRef.current);
              handlers.current.onLogin(data);
            } catch (error) {
              handlers.current.onError(error);
            }
          }
        });
        const width = Math.max(200, Math.min(360, element.current.clientWidth || window.innerWidth - 96));
        element.current.innerHTML = '';
        window.google.accounts.id.renderButton(element.current, {
          theme: 'outline',
          size: 'large',
          shape: 'rectangular',
          logo_alignment: 'left',
          width,
          // Google's button has a dedicated "Sign up with Google" label. Use
          // it on the Create account tab so first-time users are not told to
          // "sign in" when they do not have a TripLink account yet.
          text: action === 'register' ? 'signup_with' : 'continue_with'
        });
        setStatus('ready');
      } catch {
        showUnavailable();
      }
    };

    script = document.querySelector('script[data-triplink-google]');
    if (!script) {
      script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.dataset.triplinkGoogle = 'true';
      document.head.appendChild(script);
    }

    if (window.google?.accounts?.id) {
      render();
    } else {
      script.addEventListener('load', render);
      script.addEventListener('error', showUnavailable);
    }

    // The Google iframe cannot report a blocked script or an origin that is
    // not authorised. If nothing rendered shortly after loading, offer the
    // email/password form instead of leaving an empty gap.
    timeout = setTimeout(() => {
      if (!element.current?.childElementCount) showUnavailable();
    }, 6000);

    return () => {
      cancelled = true;
      clearTimeout(timeout);
      script?.removeEventListener('load', render);
      script?.removeEventListener('error', showUnavailable);
    };
  }, [clientId, action]);

  if (!clientId) {
    return (
      <p className="text-center text-xs text-slate-500">
        Google sign-in becomes available after the Google client ID is configured.
      </p>
    );
  }

  return (
    <div>
      <div className="flex min-h-11 w-full justify-center" ref={element} />
      {status === 'unavailable' && (
        <p className="mt-2 text-center text-xs leading-5 text-slate-500">
          Google sign-in could not load on this address. Use email and password, or add this
          deployment origin in the Google Cloud console.
        </p>
      )}
      {status === 'ready' && action === 'register' && (
        <p className="mt-2 text-center text-xs leading-5 text-slate-500">
          No TripLink password is needed. Your Google email creates the account, and the
          details above become your agency or driver profile.
        </p>
      )}
    </div>
  );
}

const features = [
  'Per-agency driver verification',
  'Live trip tracking and clear payments',
  'AI demand planning and document checks',
];

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState('login');
  const [registerRole, setRegisterRole] = useState('agency');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const emailCheck = useMemo(() => validateEmail(email), [email]);
  const phoneCheck = useMemo(() => validatePhone(phone), [phone]);

  const handleLogin = (data) => {
    login(data);
    navigate(data.user.role === 'driver' ? '/driver' : '/agency');
  };

  const switchMode = (next) => {
    setMode(next);
    setError('');
  };

  const handleGoogleError = (error) => {
    setError(error.message);
    // A first-time Google user still needs the agency/driver fields, so move
    // them to the registration form instead of leaving them on sign-in. The
    // backend echoes the verified Google email and name so the form does not
    // start empty.
    if (error.code === 'REGISTRATION_REQUIRED') {
      const google = error.google || {};
      if (google.email) setEmail((current) => current || google.email);
      if (google.name) {
        setFullName((current) => current || google.name);
        setContactPerson((current) => current || google.name);
      }
      setMode('register');
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    // A new account must use a real, correctly spelled email domain. Existing
    // accounts are still allowed to sign in even if their old domain is odd.
    if (mode === 'register' && !phoneCheck.valid) {
      setError(phoneCheck.message);
      return;
    }
    if (mode === 'register' && !emailCheck.valid) {
      setError(emailCheck.message);
      return;
    }
    setLoading(true); setError('');
    try {
      if (mode === 'register' && registerRole === 'agency') {
        await api.registerAgency({ email, password, company_name: companyName, contact_person: contactPerson, phone });
      }
      if (mode === 'register' && registerRole === 'driver') {
        await api.registerDriver({ email, password, full_name: fullName, phone });
      }
      const data = await api.login(email, password);
      handleLogin(data);
    } catch (err) {
      setError(err.message);
    } finally { setLoading(false); }
  };

  return (
    <main className="auth-shell relative grid min-h-screen place-items-center px-4 py-10 sm:px-6">
      <div className="absolute right-4 top-4 z-10 sm:right-6 sm:top-6">
        <ThemeToggle />
      </div>

      <section className="auth-card grid w-full max-w-5xl overflow-hidden lg:grid-cols-[1.05fr_1fr]">
        <aside className="auth-aside hidden flex-col p-12 text-white lg:flex">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/15 text-sm font-bold ring-1 ring-white/25">T</span>
            <span>
              <span className="block text-sm font-semibold tracking-[0.16em]">TRIPLINK</span>
              <span className="block text-xs text-teal-100">Travel operations, simplified</span>
            </span>
          </div>

          <h1 className="mt-16 max-w-sm text-4xl font-semibold leading-[1.15] tracking-tight">
            Transport coordination, without the chaos.
          </h1>
          <p className="mt-5 max-w-sm text-sm leading-7 text-teal-100">
            Publish rides, match drivers by area, and plan tomorrow with one calm workspace.
          </p>

          <ul className="mt-10 space-y-3">
            {features.map((feature) => (
              <li key={feature} className="flex items-center gap-3 text-sm text-teal-50">
                <span className="grid h-5 w-5 flex-none place-items-center rounded-full bg-white/15">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-3 w-3" aria-hidden="true">
                    <path d="m5 12.5 4.2 4.2L19 7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                {feature}
              </li>
            ))}
          </ul>

          <p className="mt-auto pt-10 text-xs text-teal-200">
            For travel agencies and independent drivers.
          </p>
        </aside>

        <div className="p-6 sm:p-10 lg:p-12">
          <div className="flex items-center gap-2.5 lg:hidden">
            <span className="brand-mark">T</span>
            <span className="text-sm font-bold tracking-tight text-slate-900">TripLink</span>
          </div>

          <h2 className="mt-8 text-2xl font-semibold tracking-tight lg:mt-0">
            {mode === 'login' ? 'Welcome back' : 'Create your account'}
          </h2>
          <p className="mt-1.5 text-sm text-slate-500">
            {mode === 'login'
              ? 'Sign in to your workspace.'
              : 'Register once, then start coordinating rides.'}
          </p>

          <div className="mt-6 grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-sm">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`rounded-lg py-2 font-semibold transition ${mode === 'login' ? 'bg-white text-teal-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`rounded-lg py-2 font-semibold transition ${mode === 'register' ? 'bg-white text-teal-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={submit} className="mt-6 space-y-4">
            {mode === 'register' && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { value: 'agency', label: 'Travel agency' },
                    { value: 'driver', label: 'Independent driver' },
                  ].map((role) => (
                    <button
                      key={role.value}
                      type="button"
                      onClick={() => setRegisterRole(role.value)}
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                        registerRole === role.value
                          ? 'border-teal-700 bg-teal-50 text-teal-700'
                          : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {role.label}
                    </button>
                  ))}
                </div>

                {registerRole === 'agency' ? (
                  <>
                    <label>
                      <span className="field-label">Agency name</span>
                      <input className="field" value={companyName} onChange={e => setCompanyName(e.target.value)} required placeholder="TripLink Travels" />
                    </label>
                    <label>
                      <span className="field-label">Contact person</span>
                      <input className="field" value={contactPerson} onChange={e => setContactPerson(e.target.value)} required placeholder="Your full name" />
                    </label>
                  </>
                ) : (
                  <label>
                    <span className="field-label">Full name</span>
                    <input className="field" value={fullName} onChange={e => setFullName(e.target.value)} required placeholder="Your full name" />
                  </label>
                )}
                <div>
                  <label htmlFor="auth-phone" className="field-label">Phone number</label>
                  <input
                    id="auth-phone"
                    className="field"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    value={phone}
                    onChange={e => setPhone(normalizePhoneInput(e.target.value))}
                    required
                    placeholder="9876543210"
                    aria-invalid={Boolean(phone) && !phoneCheck.valid}
                  />
                  {phone.length >= 10 && !phoneCheck.valid && (
                    <p className="mt-1.5 text-xs text-rose-600">{phoneCheck.message}</p>
                  )}
                </div>
              </>
            )}

            <div>
              <label htmlFor="auth-email" className="field-label">Email address</label>
              <input
                id="auth-email"
                className="field"
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
                placeholder="agency@example.com"
                autoComplete="email"
                aria-invalid={Boolean(email) && !emailCheck.valid}
              />
              {emailCheck.suggestion ? (
                <p className="mt-1.5 text-xs text-amber-700">
                  Did you mean{' '}
                  <button
                    type="button"
                    onClick={() => setEmail(emailCheck.suggestion)}
                    className="font-semibold underline decoration-amber-700/40 underline-offset-2 hover:text-amber-800"
                  >
                    {emailCheck.suggestion}
                  </button>
                  ?
                </p>
              ) : (
                mode === 'register' && email && !emailCheck.valid && (
                  <p className="mt-1.5 text-xs text-rose-600">{emailCheck.message}</p>
                )
              )}
            </div>
            <PasswordField
              label="Password"
              minLength="6"
              value={password}
              onChange={e => setPassword(e.target.value)}
              required
              placeholder="Minimum 6 characters"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              action={mode === 'login' ? (
                <Link to="/forgot-password" className="text-xs font-semibold text-teal-700 hover:underline">
                  Forgot password?
                </Link>
              ) : null}
            />

            {error && <p className="rounded-lg bg-rose-50 px-3 py-2.5 text-sm text-rose-700">{error}</p>}

            <button disabled={loading} className="btn-primary w-full py-2.5">
              {loading
                ? (mode === 'login' ? 'Signing in…' : 'Creating account…')
                : (mode === 'login' ? 'Sign in' : `Create ${registerRole} account`)}
            </button>
          </form>

          <div className="my-5 flex items-center gap-3 text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span className="h-px flex-1 bg-slate-200" />
            or
            <span className="h-px flex-1 bg-slate-200" />
          </div>
          <GoogleSignIn action={mode} registration={{ role: registerRole, company_name: companyName, contact_person: contactPerson, phone, full_name: fullName }} onLogin={handleLogin} onError={handleGoogleError} />

          {mode === 'register' && (
            <p className="mt-6 text-center text-xs text-slate-500">
              Every agency reviews each driver independently.
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
