import React from 'react';
import './BlockContactDialog.css';

export default function BlockContactDialog({ open, contactName, contact, onCancel, onConfirm }) {
  if (!open) return null;
  const name = contactName || (contact && contact.name) || '';
  return (
    <div className="dialog-overlay" onClick={onCancel} role="presentation">
      <div
        id="block-confirm-dialog"
        className="dialog confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label="Block this contact?"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="warning-icon" aria-hidden="true">
          !
        </div>
        <h2>Block this contact?</h2>
        <p className="warning-copy">
          Are you sure you want to block this contact? You will not be able to send messages until you unblock them.
        </p>
        <div className="confirm-actions">
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="danger"
            onClick={onConfirm}
            aria-label={name ? `Block ${name}` : 'Block contact'}
          >
            Block contact
          </button>
        </div>
      </div>
    </div>
  );
}
