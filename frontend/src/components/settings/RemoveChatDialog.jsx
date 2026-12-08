import React from 'react';
import './BlockContactDialog.css';

export default function RemoveChatDialog({ open, contact, onCancel, onConfirm }) {
  if (!open) return null;
  const name = (contact && contact.name) || '';
  return (
    <div className="dialog-overlay" onClick={onCancel} role="presentation">
      <div
        id="remove-chat-dialog"
        className="dialog confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label="Remove this chat?"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="warning-icon" aria-hidden="true">
          !
        </div>
        <h2>Remove this chat?</h2>
        <p className="warning-copy">
          {name
            ? `This conversation will be removed from your chat list and its messages cleared for you only. ${name} stays in your contacts and keeps their copy.`
            : 'This conversation will be removed from your chat list and its messages cleared for you only. They stay in your contacts and keep their copy.'}
        </p>
        <div className="confirm-actions">
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="danger"
            onClick={onConfirm}
            aria-label={name ? `Remove chat with ${name}` : 'Remove chat'}
          >
            Remove chat
          </button>
        </div>
      </div>
    </div>
  );
}
