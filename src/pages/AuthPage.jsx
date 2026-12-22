import { AuthRequestError, submitAuth } from '../api/authRequest.js';
import MediFlowBrand from '../components/MediFlowBrand.jsx';

import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { bookingIntent, patientBookingPath } from '../components/public/bookingIntent.js';
import { INDIAN_MOBILE_HELP, normalizeIndianMobile } from '../utils/indianMobile.js';

function AuthPage() {
  const [searchParams] = useSearchParams();
  const intent = bookingIntent(searchParams.toString());
  const [isLogin, setIsLogin] = useState(searchParams.get('mode') !== 'register');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [age, setAge] = useState('');
  const [gender, setGender] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const request = useRef(null);
  const attempt = useRef(0);
  useEffect(() => () => { attempt.current += 1; request.current?.abort(); }, []);

  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();

  async function handleSubmit(event) {
    event.preventDefault();
    const id = ++attempt.current;
    request.current?.abort();
    request.current = null;
    if (!isLogin && (Array.from(password).length < 8 || new TextEncoder().encode(password).length > 72)) {
      setLoading(false);
      setError('Use a password of at least 8 characters and at most 72 UTF-8 bytes.'); return;
    }
    if (!isLogin && !normalizeIndianMobile(phone)) { setLoading(false); setError(INDIAN_MOBILE_HELP); return; }
    setError('');
    setMessage('');
    setLoading(true);
    const controller = new AbortController();
    request.current = controller;

    try {
      const endpoint = isLogin ? 'login' : 'register';

      const body = isLogin
        ? { email, password }
        : { 
          name,
          email,
          password,
          age: Number(age),
          gender,
          phone: normalizeIndianMobile(phone),
         };

      const result = await submitAuth(endpoint, body, controller.signal);
      if (controller.signal.aborted || attempt.current !== id) return;

      if (isLogin) {
        const { token, user } = result.data;

        login(user, token);

        if (user.role === 'admin') {
          navigate('/admin/dashboard');
        } else if (user.role === 'doctor') {
          navigate('/doctor/dashboard');
        } else {
          navigate(intent.requested ? patientBookingPath(intent) : '/patient/dashboard', { replace: true });
        }
      } else {
        setIsLogin(true);
        setName('');
        setPassword('');
        setMessage('Account created successfully! Please log in.');
      }
    } catch (err) {
      if (!controller.signal.aborted && attempt.current === id) setError(err instanceof AuthRequestError ? err.message : 'Unable to complete authentication. Please try again.');
    } finally {
      if (attempt.current === id) { request.current = null; setLoading(false); }
    }
  }

  return (
    <main className="theme-colors flex min-h-screen items-center justify-center bg-[var(--color-bg)] px-4 py-10 text-[var(--color-text)]">
      <section className="w-full max-w-md rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-lg sm:p-8">
        <Link
          to="/"
          className="text-sm text-[var(--color-primary)] hover:underline"
        >
          ← Back to MediFlow
        </Link>

        <div className="mt-6"><MediFlowBrand className="text-xl" /></div>
        <h1 className="mt-5 text-3xl font-bold">
          {isLogin ? 'Welcome back' : 'Create your account'}
        </h1>

        <p className="mt-2 text-sm text-mf-muted">
          {intent.requested ? 'Sign in or register to continue your appointment request.' : isLogin
            ? 'Log in to continue to MediFlow.'
            : 'Register as a patient to get started.'}
        </p>
        {intent.invalidDoctor && <p role="status" className="mt-3 text-sm text-mf-muted">The selected doctor link is invalid. You can choose a doctor after signing in.</p>}

        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-mf-danger-soft p-3 text-sm text-mf-danger">
            {error}
          </p>
        )}

        {message && (
          <p role="status" className="mt-4 rounded-lg bg-mf-success-soft p-3 text-sm text-mf-success">
            {message}
          </p>
        )}
        {location.state?.notice && (
          <p role="status" className="mt-4 rounded-lg bg-mf-soft p-3 text-sm text-mf-text">
            {location.state.notice}
          </p>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {!isLogin && (
            <div>
              <label htmlFor="name" className="mb-1 block text-sm font-medium">
                Full name
              </label>
              <input
                id="name"
                type="text"
                autoComplete="name"
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
                className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 text-[var(--color-text)] outline-none focus:ring-2 focus:ring-[var(--color-primary)]"
                placeholder="Enter your full name"
              />
            </div>
          )}
          {!isLogin && (
  <>
    <div>
      <label htmlFor="age" className="mb-1 block text-sm font-medium">
        Age
      </label>
      <input
        id="age"
        type="number"
        min="0"
        max="120"
        required
        value={age}
        onChange={(event) => setAge(event.target.value)}
        className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 text-[var(--color-text)] outline-none focus:ring-2 focus:ring-[var(--color-primary)]"
        placeholder="Enter your age"
      />
    </div>

    <div>
      <label htmlFor="gender" className="mb-1 block text-sm font-medium">
        Gender
      </label>
      <select
        id="gender"
        required
        value={gender}
        onChange={(event) => setGender(event.target.value)}
        className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 text-[var(--color-text)] outline-none focus:ring-2 focus:ring-[var(--color-primary)]"
      >
        <option value="">Select gender</option>
        <option value="Male">Male</option>
        <option value="Female">Female</option>
        <option value="Other">Other</option>
      </select>
    </div>

    <div>
      <label htmlFor="phone" className="mb-1 block text-sm font-medium">
        Phone number
      </label>
      <input
        id="phone"
        type="tel"
        autoComplete="tel"
        required
        value={phone}
        onChange={(event) => setPhone(event.target.value)}
        maxLength={13}
        className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 text-[var(--color-text)] outline-none focus:ring-2 focus:ring-[var(--color-primary)]"
        placeholder="9876543210 or +919876543210"
      />
      {phone && !normalizeIndianMobile(phone) && <span role="alert" className="mt-1 block text-xs text-mf-danger">{INDIAN_MOBILE_HELP}</span>}
    </div>
  </>
)}

          <div>
            <label htmlFor="email" className="mb-1 block text-sm font-medium">
              Email address
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 text-[var(--color-text)] outline-none focus:ring-2 focus:ring-[var(--color-primary)]"
              placeholder="you@example.com"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-1 block text-sm font-medium">
              Password
            </label>
            <input
              id="password"
              type="password"
              autoComplete={isLogin ? 'current-password' : 'new-password'}
              minLength={isLogin ? undefined : 8}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 text-[var(--color-text)] outline-none focus:ring-2 focus:ring-[var(--color-primary)]"
              placeholder={isLogin ? 'Enter your password' : 'At least 8 characters, at most 72 UTF-8 bytes'}
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-mf-accent px-4 py-3 font-semibold text-mf-on-accent transition-colors hover:bg-mf-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading
              ? 'Please wait...'
              : isLogin
                ? 'Log in'
                : 'Create account'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-mf-muted">
          {isLogin ? "Don't have an account?" : 'Already have an account?'}{' '}
          <button
            type="button"
            onClick={() => {
              attempt.current += 1;
              request.current?.abort();
              request.current = null;
              setLoading(false);
              setIsLogin(!isLogin);
              setError('');
              setMessage('');
            }}
            className="font-semibold text-[var(--color-primary)] hover:underline"
          >
            {isLogin ? 'Register' : 'Log in'}
          </button>
        </p>
      </section>
    </main>
  );
}

export default AuthPage;
