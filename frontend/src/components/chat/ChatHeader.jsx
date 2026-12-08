import React from 'react';
import { initialsFor } from '../../utils/initials.js';
import PersonAvatar from '../common/PersonAvatar.jsx';
import './ChatHeader.css';

function activateOnKey(onOpenProfile) {
  return (e) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      if (onOpenProfile) onOpenProfile();
    }
  };
}

export default function ChatHeader({ contact, online, typing = false, onBack, onOpenProfile }) {
  if (!contact) return null;

  const initials =
    contact.initials || contact.initial || initialsFor(contact.name);
  const handle = contact.handle
    ? (contact.handle.startsWith('@') ? contact.handle : `@${contact.handle}`)
    : '';

  // Blocked by them: show red state instead of presence
  const blockedThem = contact.blockedByThem === true;

  // Exactly like WhatsApp:
  // - typing → "typing..."
  // - online  → "Online"
  // - offline → "last seen H:MM AM/PM"  (or just "Offline" if no timestamp)
  let statusText;
  let isOnline;
  if (blockedThem) {
    statusText = 'Blocked';
    isOnline = false;
  } else if (typing) {
    statusText = 'typing...';
    isOnline = true; // green dot while typing
  } else if (online) {
    statusText = 'Online';
    isOnline = true;
  } else {
    isOnline = false;
    statusText = contact.status || 'Offline';
  }

  return (
    <div className="chat-head">
      <button type="button" className="back" onClick={onBack} aria-label="Back to chats">
        &#8249;
      </button>
      <button
        type="button"
        id="chat-avatar"
        className="avatar"
        style={contact.color ? { backgroundColor: contact.color } : undefined}
        title="View profile"
        aria-label={`View ${contact.name} profile`}
        onClick={onOpenProfile}
        onKeyDown={activateOnKey(onOpenProfile)}
      >
        <PersonAvatar
          src={contact.photoUrl}
          name={contact.name}
          fallback={initials}
        />
      </button>
      <div className="chat-head-copy">
        <h2
          id="chat-name"
          role="button"
          tabIndex={0}
          title="View profile"
          onClick={onOpenProfile}
          onKeyDown={activateOnKey(onOpenProfile)}
        >
          {contact.name}
        </h2>
        <span
          className={`status${blockedThem ? ' blocked' : typing ? ' typing-status' : isOnline ? '' : ' off'}`}
        >
          {statusText}
        </span>
      </div>
      {handle && <span className="handle">{handle}</span>}
    </div>
  );
}
