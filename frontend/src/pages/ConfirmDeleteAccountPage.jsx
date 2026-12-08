import { useState } from 'react';
import toast from 'react-hot-toast';
import logoUrl from '../assets/chatconnect-auth-logo.svg';
import { confirmDeleteAccount } from '../services/authService.js';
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

export default function ConfirmDeleteAccountPage() {
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const token = tokenFromHash();

  const handleConfirm = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (!token) {
      setError('Deletion link is missing or invalid. Please request a new deletion link from settings.');
      return;
    }
    setBusy(true);
    try {
      await confirmDeleteAccount(token);
      setDone(true);
      toast.success('Your account has been permanently deleted.');
    } catch (err) {
      const message = err?.message || 'Could not delete account. Link may be expired.';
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
          <p className="register-eyebrow">Account Deletion</p>
          <h1>Permanently delete account</h1>
          <p className="register-sub">This action will remove all your data, chats, and files forever.</p>
        </div>
      </section>

      <section className="register-panel">
        <div className="register-form-wrap">
          <h2>Confirm account deletion</h2>
          <p className="register-form-sub">
            Warning: This action cannot be undone. All your messages and media will be wiped permanently.
          </p>

          {done ? (
            <>
              <p className="feedback" role="status" style={{ color: '#d64545', fontWeight: 600 }}>
                Your account and all associated data have been permanently deleted.
              </p>
              <p className="register-alt">
                <a href="#/login" style={{ textDecoration: 'underline' }}>Back to login</a>
              </p>
            </>
          ) : (
            <form className="register-form" onSubmit={handleConfirm}>
              {error && (
                <p className="register-error" role="alert">
                  {error}
                </p>
              )}
              <p style={{ fontSize: '14px', color: '#67798d', lineHeight: 1.5, margin: '8px 0 16px' }}>
                You are about to permanently delete your ChatConnect account. Click the button below to confirm.
              </p>
              <button
                type="submit"
                className="primary"
                disabled={busy}
                style={{ backgroundColor: '#d64545', borderColor: '#d64545' }}
              >
                {busy ? 'Deleting account…' : 'Permanently delete my account'}
              </button>
              <p className="register-alt">
                Changed your mind? <a href="#/login" style={{ textDecoration: 'underline' }}>Cancel and return to login</a>
              </p>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
