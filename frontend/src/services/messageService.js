import formatTime from '../utils/formatTime.js';
import { history as seedHistory } from '../data/mockContacts.js';

// In-memory mock store (no backend). Seeded from mockContacts.
const store = {};
for (const [key, messages] of Object.entries(seedHistory || {})) {
  store[key] = [...messages];
}

export function getHistory(contactId) {
  if (!contactId) return [];
  return [...(store[contactId] || [])];
}

export function sendMessageService(contactIdOrText, textArg) {
  // Support sendMessageService(text) and sendMessageService(contactId, text).
  let contactId = null;
  let text = contactIdOrText;
  if (typeof textArg !== 'undefined') {
    contactId = contactIdOrText;
    text = textArg;
  }
  const msg = { text, sent: true, time: formatTime(new Date()) };
  if (contactId) {
    if (!store[contactId]) store[contactId] = [];
    store[contactId].push(msg);
  }
  return msg;
}

// Aliases for alternative import names (same impl, no behavior change).
export const sendMessage = sendMessageService;
export const send = sendMessageService;
export const getLast = getLastMessage;
export const search = searchContacts;

export function getLastMessage(contactIdOrMessages) {
  if (Array.isArray(contactIdOrMessages)) {
    const list = contactIdOrMessages;
    return list.length ? list[list.length - 1] : null;
  }
  const msgs = getHistory(contactIdOrMessages);
  return msgs.length ? msgs[msgs.length - 1] : null;
}

export function searchContacts(contactsOrQuery, queryArg) {
  let contacts = contactsOrQuery;
  let query = queryArg;

  // Support searchContacts(query) overload (no list passed).
  if (typeof contactsOrQuery === 'string') {
    query = contactsOrQuery;
    contacts = null;
  }

  const q = String(query ?? '').trim().toLowerCase();
  if (!contacts) {
    // No list supplied and no store for contacts here; nothing to filter.
    return [];
  }
  if (!q) return [...contacts];
  return contacts.filter((c) => {
    const name = String(c?.name ?? '').toLowerCase();
    const handle = String(c?.handle ?? '').toLowerCase();
    return name.includes(q) || handle.includes(q);
  });
}

export default { getHistory, sendMessageService, sendMessage, send, getLastMessage, getLast, searchContacts, search };
