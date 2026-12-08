import React, { useEffect, useState } from 'react';
import PasswordInput from '../auth/PasswordInput.jsx';
import './ChangePasswordDialog.css';

// Change (or, for Google-only accounts, set) the account password from
// Settings. Password accounts re-prove the current one server-side;
// Google-only accounts set their first password (the parent passes
// needsCurrent=false). Validation mirrors registration (≥8 chars) plus a
// matching confirm field. The parent closes the dialog and toasts on
// success; every server error (403 wrong current, 400 rules) shows inline.
export default function ChangePasswordDialog({
  open,
  needsCurrent = true,
  onConfirm,
  onCancel,
}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [requireCurrent, setRequireCurrent] = useState(Boolean(needsCurrent));

  // Fresh slate on every open (stays mounted like the other dialogs).
  useEffect(() => {
    if (open) {
      setCurrent('');
      setNext('');
      setConfirm('');
      setBusy(false);
      setError('');
      setRequireCurrent(Boolean(needsCurrent));
    }
  }, [open, needsCurrent]);

  if (!open) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (requireCurrent && !current) {
      setError('Enter your current password first.');
      return;
    }
    if (!next || next.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (next !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onConfirm(current, next);
      // Success never returns here: the parent closes the dialog.
    } catch (err) {
      const msg = err?.message || 'Could not change the password. Is the server running?';
      if (/current password/i.test(msg)) {
        setRequireCurrent(true);
      }
      setError(msg);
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
        id="change-password-dialog"
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={requireCurrent ? 'Change password' : 'Set password'}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{requireCurrent ? 'Change password' : 'Set a password'}</h2>
        <p className="dialog-hint">
          {requireCurrent
            ? 'Enter your current password, then the new one. Other devices are signed out; this one stays.'
            : 'Add a password so you can also log in with email. You stay signed in here.'}
        </p>
        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}
        <form onSubmit={handleSubmit}>
          {requireCurrent && (
            <div className="field">
              <label htmlFor="change-password-current">Current password</label>
              <PasswordInput
                id="change-password-current"
                name="currentPassword"
                value={current}
                onChange={(ev) => setCurrent(ev.target.value)}
                autoComplete="current-password"
                placeholder="Your current password"
              />
            </div>
          )}
          <div className="field">
            <label htmlFor="change-password-new">New password</label>
            <PasswordInput
              id="change-password-new"
              name="newPassword"
              value={next}
              onChange={(ev) => setNext(ev.target.value)}
              autoComplete="new-password"
              minLength={8}
              placeholder="At least 8 characters"
            />
          </div>
          <div className="field">
            <label htmlFor="change-password-confirm">Confirm new password</label>
            <PasswordInput
              id="change-password-confirm"
              name="confirmPassword"
              value={confirm}
              onChange={(ev) => setConfirm(ev.target.value)}
              autoComplete="new-password"
              placeholder="Repeat the new password"
            />
          </div>
          <div className="dialog-actions">
            <button type="button" className="secondary" onClick={onCancel} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Updating…' : requireCurrent ? 'Change password' : 'Set password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
