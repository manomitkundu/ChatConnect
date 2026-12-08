import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { people as seedPeople, contacts as seedContacts, history as seedHistory, unreadCounts as seedUnread } from '../data/mockContacts.js';

const BLOCKED_KEY = 'chatconnect-blocked';

export const ChatContext = createContext(null);

function loadBlocked() {
  try {
    const raw = localStorage.getItem(BLOCKED_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function nowTime() {
  const d = new Date();
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${ap}`;
}

export function ChatProvider({ children }) {
  const [people] = useState(seedPeople);
  const [contacts] = useState(seedContacts);
  const [history, setHistory] = useState(seedHistory);
  const [unread, setUnread] = useState(seedUnread);
  const [activeId, setActiveId] = useState(null);
  const [typingFor, setTypingFor] = useState(null);
  const [blockedIds, setBlockedIds] = useState(loadBlocked);
  const typingTimer = useRef(null);
  const typingShowTimer = useRef(null);

  useEffect(() => {
    try {
      localStorage.setItem(BLOCKED_KEY, JSON.stringify(blockedIds));
    } catch {
      /* storage unavailable */
    }
  }, [blockedIds]);

  useEffect(
    () => () => {
      if (typingTimer.current) clearTimeout(typingTimer.current);
      if (typingShowTimer.current) clearTimeout(typingShowTimer.current);
    },
    [],
  );

  const openChat = (id) => {
    setActiveId(id);
    setUnread((u) => ({ ...u, [id]: 0 }));
    setTypingFor((t) => (t === id ? t : t));
  };

  const showTyping = (id) => {
    const person = people.find((p) => p.id === id);
    if (!person) return;
    if (person.status !== 'Active now') return;
    if (blockedIds.includes(id)) return;
    if (typingTimer.current) clearTimeout(typingTimer.current);
    if (typingShowTimer.current) clearTimeout(typingShowTimer.current);
    typingShowTimer.current = setTimeout(() => {
      setTypingFor(id);
      typingTimer.current = setTimeout(() => {
        setTypingFor((t) => (t === id ? null : t));
      }, 2600);
    }, 650);
  };

  const sendMessage = (idOrText, maybeText) => {
    let targetId = activeId;
    let value = '';
    if (typeof maybeText === 'string') {
      targetId = idOrText;
      value = maybeText.trim();
    } else if (typeof idOrText === 'string') {
      value = idOrText.trim();
    }
    if (!value || targetId === null || targetId === undefined) return;
    if (blockedIds.includes(targetId)) return;
    const mine = { text: value, time: nowTime(), sent: true };
    setHistory((h) => ({ ...h, [targetId]: [...(h[targetId] || []), mine] }));
    showTyping(targetId);
  };

  const block = (id) => {
    setBlockedIds((b) => (b.includes(id) ? b : [...b, id]));
    setTypingFor((t) => (t === id ? null : t));
  };

  const unblock = (id) => {
    setBlockedIds((b) => b.filter((x) => x !== id));
  };

  const value = useMemo(
    () => ({
      people,
      contacts,
      history,
      unread,
      typingFor,
      blockedIds,
      // aliases for existing consumers
      blocked: blockedIds,
      activeId,
      activeChat: activeId,
      openChat,
      sendMessage,
      showTyping,
      block,
      unblock,
      blockContact: block,
      unblockContact: unblock,
    }),
    [people, contacts, history, unread, typingFor, blockedIds, activeId],
  );

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat() {
  return useContext(ChatContext);
}

export default ChatProvider;
