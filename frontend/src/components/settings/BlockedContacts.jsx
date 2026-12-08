import React from 'react';
import { initialsFor } from '../../utils/initials.js';
import PersonAvatar from '../common/PersonAvatar.jsx';
import './BlockedContacts.css';

function resolveList(blocked = [], people = []) {
  if (!Array.isArray(blocked) || blocked.length === 0) return [];
  const first = blocked[0];
  // blocked already contains person objects
  if (first && typeof first === 'object') return blocked;
  // blocked contains ids; resolve via people when available
  if (Array.isArray(people) && people.length > 0) {
    const ids = new Set(blocked);
    return people.filter((p) => ids.has(p.id));
  }
  return [];
}

export default function BlockedContacts({ open, blocked = [], people = [], onUnblock, onClose }) {
  if (!open) return null;
  const list = resolveList(blocked, people);
  return (
    <div className="dialog-overlay" onClick={onClose} role="presentation">
      <div
        id="blocked-dialog"
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Blocked contacts"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-head">
          <h2>Blocked contacts</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close blocked contacts">
            ×
          </button>
        </div>
        {list.length === 0 ? (
          <p className="blocked-empty">No blocked contacts.</p>
        ) : (
          <div id="blocked-list">
            {list.map((p) => (
              <div key={p.id} className="blocked-row">
                <span className="avatar" style={p.color ? { backgroundColor: p.color } : undefined}>
                  <PersonAvatar src={p.photoUrl} name={p.name} fallback={p.initial || initialsFor(p.name)} alt="" />
                </span>
                <span className="blocked-info">
                  <strong>{p.name}</strong>
                  <small>{p.handle || `@${(p.name || 'user').replace(/\s+/g, '').toLowerCase()}`}</small>
                </span>
                <button type="button" className="secondary" onClick={() => onUnblock && onUnblock(p.id)}>
                  Unblock
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
