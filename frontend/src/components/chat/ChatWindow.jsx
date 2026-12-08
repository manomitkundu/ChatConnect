import React from 'react';
import './ChatWindow.css';

export default function ChatWindow({ contact, children, onFindContact }) {
  // The dashboard passes its own branded empty state as children: prefer it
  // over this fallback so the original logo always shows for empty chats.
  if (!contact && React.Children.count(children) === 0) {
    return (
      <section className="workspace" aria-label="Conversation">
        <div className="empty">
          <svg
            width="65"
            height="65"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
          </svg>
          <h2>Your conversations start here</h2>
          <p>Choose a chat on the left, or add a contact to say hello.</p>
          <button type="button" className="primary" onClick={onFindContact}>
            Find a contact
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="workspace" aria-label="Conversation">
      {children}
    </section>
  );
}
