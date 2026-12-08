import { useState } from 'react';
import toast from 'react-hot-toast';
import logoUrl from '../assets/chatconnect-auth-logo.svg';
import PasswordInput from '../components/auth/PasswordInput.jsx';
import '../components/auth/PasswordInput.css';
import './ForgotPasswordPage.css';

function tokenFromHash() {
  try {
    const hash = window.location.hash || '';
    const query = hash.includes('?') ? hash.slice(hash.indexOf('?')) : '';
    return new URLSearchParams(query).get('token') || '';
  } catch {
    return '';
  }
}

export default function ResetPasswordPage() {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const token = tokenFromHash();

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (!token) {
      setError('Reset link is missing or invalid. Request a new one.');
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
      const res = await fetch('/api/auth/reset', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword: password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error((data && (data.message || data.error)) || 'Password reset failed.');
      setDone(true);
      toast.success('Password updated. Log in with your new password.');
    } catch (err) {
      const message = err?.message || 'Password reset failed.';
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="register-page">
      <section className="register-intro" aria-label="About ChatConnect">
        <div className="register-brand">
          <img src={logoUrl} alt="ChatConnect logo" width={36} height={36} style={{ width: 36, height: 36 }} />
          <span>ChatConnect</span>
        </div>

        <div className="register-story">
          <p className="register-eyebrow">ChatConnect</p>
          <h1>Choose a fresh password.</h1>
          <p className="register-sub">Pick something strong — at least 8 characters.</p>
        </div>
      </section>

      <section className="register-panel">
        <div className="register-form-wrap">
          <h2>Set a new password</h2>
          <p className="register-form-sub">Enter and confirm your new password below.</p>

          {done ? (
            <>
              <p className="feedback" role="status">
                Your password has been updated.
              </p>
              <p className="register-alt">
                Ready to chat? <a href="#/login" style={{ textDecoration: 'underline' }}>Back to login</a>
              </p>
            </>
          ) : (
            <form className="register-form" onSubmit={handleSubmit}>
              <div className="register-field">
                <label htmlFor="reset-password">New password</label>
                <PasswordInput
                  id="reset-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  required
                  placeholder="At least 8 characters"
                />
              </div>
              <div className="register-field">
                <label htmlFor="reset-confirm">Confirm password</label>
                <PasswordInput
                  id="reset-confirm"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  required
                  placeholder="Enter your password again"
                />
              </div>
              {error && (
                <p className="feedback" role="alert">
                  {error}
                </p>
              )}
              <button type="submit" className="register-primary" disabled={busy}>
                Update password
              </button>
            </form>
          )}

          {!done && (
            <p className="register-alt">
              Remember your password? <a href="#/login" style={{ textDecoration: 'underline' }}>Back to login</a>
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
