import React, { useEffect, useLayoutEffect, useRef } from 'react';
import MessageBubble from './MessageBubble.jsx';
import TypingIndicator from './TypingIndicator.jsx';
import './MessageList.css';

export default function MessageList({ messages = [], typingFor = false, contact = null, typing = false, receiptsOff = false, onView, onEditMessage, onDeleteMessage }) {
  const bottomRef = useRef(null);
  const scrollerRef = useRef(null);
  const openedAtRef = useRef(0);
  const showTyping = Boolean(typingFor || typing);
  const contactId = contact?.id ?? null;

  const pinToBottom = () => {
    const el = scrollerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  // Open/switch chat: pin before paint so no stale position ever flashes.
  useLayoutEffect(() => {
    openedAtRef.current = Date.now();
    pinToBottom();
  }, [contactId]);

  // New/changed messages + typing indicator: same autoscroll as before,
  // driven directly on the scroller instead of scrollIntoView.
  useEffect(() => {
    pinToBottom();
  }, [messages, typingFor, typing, showTyping]);

  // Late image layout: shared pictures decode after the scroll and expand
  // bubbles, drifting the viewport mid-history. Re-pin while opening or
  // when already near the bottom.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return undefined;
    const onLoad = () => {
      const sinceOpen = Date.now() - openedAtRef.current;
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      if (sinceOpen < 2500 || nearBottom) pinToBottom();
    };
    el.addEventListener('load', onLoad, true);
    return () => el.removeEventListener('load', onLoad, true);
  }, []);

  return (
    <div ref={scrollerRef} className="messages" id="messages" aria-label="Message history">
      <p className="day">Conversation</p>
      {messages.map((m, i) => {
        const sent = typeof m.sent === 'boolean' ? m.sent : m.from === 'me';
        // When I disable read receipts, every tick renders single instantly.
        const tick = receiptsOff ? 'single' : m.tick;
        // ReadReceipt understands 'single' | 'delivered' | 'read'
        // ('Active now' is the legacy alias for delivered).
        // receiptsOff must also override a stored status, or blues persist till refresh.
        const status = receiptsOff ? 'single' : (m.status ?? tick ?? 'sent');
        const time = m.time ?? m.timestamp ?? '';
        // Last two rows flip their ⋯ menu upward so it never clips
        // behind the composer edge.
        const flipUp = i >= messages.length - 2;
        return (
          <MessageBubble
            key={m.id ?? i}
            text={m.text}
            sent={sent}
            time={time}
            status={status}
            type={m.type}
            url={m.url}
            fileName={m.fileName}
            fileSize={m.fileSize}
            pending={m.pending}
            onView={onView}
            messageId={m.id}
            mine={sent}
            createdAt={m.createdAt}
            editedAt={m.editedAt}
            deletedForAll={m.deletedForAll}
            canEdit={sent && !m.url}
            flipUp={flipUp}
            onEdit={onEditMessage}
            onDelete={onDeleteMessage}
          />
        );
      })}
      {showTyping && <TypingIndicator name={contact?.name ?? 'Contact'} />}
      <div ref={bottomRef} />
    </div>
  );
}
