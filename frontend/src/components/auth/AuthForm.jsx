import { useState } from 'react';
import toast from 'react-hot-toast';
import PasswordInput from './PasswordInput';
import { register as registerRequest, login as loginRequest, requestPasswordReset } from '../../services/authService.js';

export default function AuthForm({ mode = 'register', onSuccess }) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  const isRegister = mode === 'register';
  const isLogin = mode === 'login';
  const isForgot = mode === 'forgot';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setInfo('');

    const cleanEmail = email.trim();

    if (isRegister) {
      const cleanName = fullName.trim();

      if (!cleanName) {
        setError('Enter your full name.');
        return;
      }
      if (!cleanEmail) {
        setError('Enter your email address.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (confirm !== password) {
        setError('Passwords do not match.');
        return;
      }

      setBusy(true);
      try {
        const result = await registerRequest({ name: cleanName, email: cleanEmail, password });
        if (typeof onSuccess === 'function') {
          onSuccess({ mode, fullName: cleanName, email: cleanEmail, user: result?.user });
        }
        toast.success('Account created. Choose your username.');
        window.location.hash = '#/username';
      } catch (err) {
        const message = err?.message || 'Registration failed. Try a different email.';
        setError(message);
        toast.error(message);
      } finally {
        setBusy(false);
      }
      return;
    }

    if (isLogin) {
      if (!cleanEmail) {
        setError('Enter your email address.');
        return;
      }
      if (!password) {
        setError('Enter your password.');
        return;
      }

      setBusy(true);
      try {
        const result = await loginRequest(cleanEmail, password);
        if (typeof onSuccess === 'function') {
          onSuccess({ mode, email: cleanEmail, user: result?.user });
        }
        toast.success('Welcome back.');
        window.location.hash = '#/';
      } catch (err) {
        const message = err?.message || 'Invalid email or password.';
        setError(message);
        toast.error(message);
      } finally {
        setBusy(false);
      }
      return;
    }

    // Forgot: real reset request; server always returns ok (never reveals
    // whether the email exists).
    if (!cleanEmail) {
      setError('Enter your email address.');
      return;
    }
    setBusy(true);
    try {
      await requestPasswordReset(cleanEmail);
      setInfo('If an account exists for this email, a reset link has been requested.');
      if (typeof onSuccess === 'function') {
        onSuccess({ mode, email: cleanEmail });
      }
    } catch (err) {
      setError(err?.message || 'Could not request a reset link. Is the server running?');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form id="auth" onSubmit={handleSubmit} noValidate={false} aria-label={`${mode} form`}>
      {isRegister && (
          <div className="field">
            <label htmlFor="auth-fullname">Full name</label>
            <input
              id="auth-fullname"
              name="fullName"
              type="text"
              value={fullName}
              onChange={(ev) => setFullName(ev.target.value)}
              placeholder="Your name"
              maxLength={80}
              required
              autoComplete="name"
            />
          </div>
      )}

      {(isRegister || isLogin || isForgot) && (
        <div className="field">
          <label htmlFor="auth-email">{isRegister ? 'Email address' : 'Email'}</label>
          <input
            id="auth-email"
            name="email"
            type="email"
            value={email}
            onChange={(ev) => setEmail(ev.target.value)}
            placeholder="you@example.com"
            required
            autoComplete="email"
          />
        </div>
      )}

      {isRegister && (
        <>
          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <PasswordInput
              id="auth-password"
              name="password"
              value={password}
              onChange={(ev) => setPassword(ev.target.value)}
              autoComplete="new-password"
              minLength={8}
              required
              placeholder="At least 8 characters"
            />
          </div>

          <div className="field">
            <label htmlFor="auth-confirm">Confirm password</label>
            <PasswordInput
              id="auth-confirm"
              name="confirmPassword"
              value={confirm}
              onChange={(ev) => setConfirm(ev.target.value)}
              autoComplete="new-password"
              minLength={8}
              required
              placeholder="Enter your password again"
            />
          </div>
        </>
      )}

      {isLogin && (
        <>
          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <PasswordInput
              id="auth-password"
              name="password"
              value={password}
              onChange={(ev) => setPassword(ev.target.value)}
              autoComplete="current-password"
              minLength={1}
              required
              placeholder="Your password"
            />
          </div>
          <p className="muted">
            <a href="#/forgot">Forgot password?</a>
          </p>
        </>
      )}

      {error && (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}

      {info && (
        <p className="hint info" role="status">
          {info}
        </p>
      )}

      <button type="submit" className="primary full" disabled={busy}>
        {isRegister ? 'Create account' : isLogin ? 'Log in' : 'Send reset link'}
      </button>
    </form>
  );
}
