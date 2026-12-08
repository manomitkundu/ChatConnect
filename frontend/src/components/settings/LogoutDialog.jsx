import React from 'react';
import './LogoutDialog.css';

export default function LogoutDialog({ open, onCancel, onConfirm }) {
  if (!open) return null;
  return (
    <div className="dialog-overlay" onClick={onCancel} role="presentation">
      <div
        id="logout-confirm-dialog"
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label="Log out?"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="warning-icon" aria-hidden="true">
          !
        </div>
        <h2>Log out?</h2>
        <p className="warning-copy">
          Are you sure you want to log out? You will need to log in again to continue chatting.
        </p>
        <div className="confirm-actions">
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="danger" onClick={onConfirm} aria-label="Log out">
            Log out
          </button>
        </div>
      </div>
    </div>
  );
}
