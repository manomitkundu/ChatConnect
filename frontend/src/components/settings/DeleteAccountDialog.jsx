import React, { useEffect, useState } from 'react';
import { requestDeleteAccount } from '../../services/authService.js';
import './DeleteAccountDialog.css';

export default function DeleteAccountDialog({
  open,
  defaultEmail = '',
  onCancel,
}) {
  const [email, setEmail] = useState(defaultEmail || '');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (open) {
      setEmail(defaultEmail || '');
      setChecked(false);
      setBusy(false);
      setError('');
      setSent(false);
    }
  }, [open, defaultEmail]);

  if (!open) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!checked) {
      setError('Please tick the confirmation box.');
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Please enter your email address.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await requestDeleteAccount(cleanEmail);
      setSent(true);
    } catch (err) {
      setError(err?.message || 'Could not send delete confirmation email. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="dialog-overlay"
      onClick={busy ? undefined : onCancel}
      role="presentation"
    >
      <div
        id="delete-account-dialog"
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label="Delete account permanently?"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="warning-icon" aria-hidden="true">
          !
        </div>
        <h2>Delete account permanently?</h2>
        <p className="warning-copy">
          This removes your profile and{' '}
          <strong>every message and attachment you ever sent or received</strong> — for
          you and for the people you chatted with. It cannot be undone.
        </p>

        {sent ? (
          <div className="delete-sent-notice" style={{ margin: '16px 0', textAlign: 'center' }}>
            <p style={{ color: '#2f9e72', fontWeight: 600, fontSize: '15px', marginBottom: '8px' }}>
              ✓ Delete confirmation email sent!
            </p>
            <p style={{ fontSize: '13px', color: '#67798d', lineHeight: 1.5 }}>
              We sent a deletion link to <strong>{email}</strong>. Open the link in your email to permanently delete your account.
            </p>
            <div className="confirm-actions" style={{ marginTop: '20px' }}>
              <button type="button" className="primary" onClick={onCancel}>
                Close
              </button>
            </div>
          </div>
        ) : (
          <>
            {error && (
              <p className="delete-error" role="alert">
                {error}
              </p>
            )}
            <form onSubmit={handleSubmit}>
              <div className="field">
                <label htmlFor="delete-account-email">Your email address</label>
                <input
                  id="delete-account-email"
                  type="email"
                  required
                  value={email}
                  onChange={(ev) => setEmail(ev.target.value)}
                  placeholder="Enter your registered email"
                  autoComplete="email"
                />
              </div>

              <label className="confirm-check">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(ev) => setChecked(ev.target.checked)}
                />
                <span>I understand everything will be removed permanently.</span>
              </label>

              <div className="confirm-actions">
                <button type="button" className="secondary" onClick={onCancel} disabled={busy}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="danger"
                  disabled={busy}
                  aria-label="Send delete account link"
                >
                  {busy ? 'Sending link…' : 'Send delete link'}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
