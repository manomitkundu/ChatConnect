import React from 'react';
import './BlockContactDialog.css';

export default function RemoveContactDialog({ open, contact, onCancel, onConfirm }) {
  if (!open) return null;
  const name = (contact && contact.name) || '';
  return (
    <div className="dialog-overlay" onClick={onCancel} role="presentation">
      <div
        id="remove-confirm-dialog"
        className="dialog confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label="Remove this contact?"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="warning-icon" aria-hidden="true">
          !
        </div>
        <h2>Remove this contact?</h2>
        <p className="warning-copy">
          {name
            ? `${name} will be removed from your chats along with this conversation.`
            : 'This contact will be removed from your chats along with this conversation.'}
        </p>
        <div className="confirm-actions">
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="danger"
            onClick={onConfirm}
            aria-label={name ? `Remove ${name}` : 'Remove contact'}
          >
            Remove contact
          </button>
        </div>
      </div>
    </div>
  );
}
