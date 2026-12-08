import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast, { Toaster } from 'react-hot-toast';
import { ChatProvider } from './context/ChatContext.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import ProtectedRoute from './routes/ProtectedRoute.jsx';
import LoadingPage from './pages/LoadingPage.jsx';
import RegisterPage from './pages/RegisterPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import ForgotPasswordPage from './pages/ForgotPasswordPage.jsx';
import ResetPasswordPage from './pages/ResetPasswordPage.jsx';
import ConfirmDeleteAccountPage from './pages/ConfirmDeleteAccountPage.jsx';
import ChooseUsernamePage from './pages/ChooseUsernamePage.jsx';
import ChatWindow from './components/chat/ChatWindow.jsx';
import ChatHeader from './components/chat/ChatHeader.jsx';
import MessageList from './components/chat/MessageList.jsx';
import MediaViewer from './components/chat/MediaViewer.jsx';
import MessageInput from './components/chat/MessageInput.jsx';
import SettingsModal from './components/settings/SettingsModal.jsx';
import BlockContactDialog from './components/settings/BlockContactDialog.jsx';
import RemoveContactDialog from './components/settings/RemoveContactDialog.jsx';
import RemoveChatDialog from './components/settings/RemoveChatDialog.jsx';
import BlockedContacts from './components/settings/BlockedContacts.jsx';
import LogoutDialog from './components/settings/LogoutDialog.jsx';
import DeleteAccountDialog from './components/settings/DeleteAccountDialog.jsx';
import ChangePasswordDialog from './components/settings/ChangePasswordDialog.jsx';
import { deleteAccount, changePassword } from './services/authService.js';
import { getSocket, clearIdentity, identify } from './socket/socket.js';
import { playSend, playReceive } from './utils/sound.js';
import logoUrl from './assets/chatconnect-logo.svg';
import logoDarkUrl from './assets/chatconnect-logo-dark.svg';
import { initialsFor } from './utils/initials.js';
import PersonAvatar from './components/common/PersonAvatar.jsx';
import './App.css';

console.log('%cChatConnect v1.2.0 loaded', 'color: #5B5BD6; font-weight: bold;');

const LS_BLOCKED = 'chatconnect-blocked';
const LS_DARK = 'chatconnect-dark';
const LS_SOUND = 'chatconnect-sound';
const LS_PROFILE = 'chatconnect-profile';
const LS_HIDDEN = 'chatconnect-hidden-chats';

const ME_INIT = {
  name: 'Jiya',
  initial: 'J',
  username: '@jiya',
  email: 'jiya@chatconnect.app',
  bio: 'Hey there! I am using ChatConnect.',
  photo: null,
  hasPassword: false,
};

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

function formatLastSeen(raw) {
  if (!raw) return 'Offline';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return 'Offline';

  const now = new Date();
  const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  // Today
  if (
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear()
  ) {
    return `last seen today at ${timeStr}`;
  }

  // Yesterday
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getDate() === yesterday.getDate() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getFullYear() === yesterday.getFullYear()
  ) {
    return `last seen yesterday at ${timeStr}`;
  }

  // Within 6 days
  const diffDays = Math.round((now - d) / (1000 * 60 * 60 * 24));
  if (diffDays >= 0 && diffDays < 7) {
    const dayName = d.toLocaleDateString([], { weekday: 'long' });
    return `last seen ${dayName} at ${timeStr}`;
  }

  const dateStr = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `last seen ${dateStr} at ${timeStr}`;
}

function nowTime() {
  const d = new Date();
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${ap}`;
}

const PALETTE = ['#DDEEEB', '#e6e9f5', '#dceee9', '#f3e8db', '#e3dff3', '#d9edf2', '#f0e2d2'];

function colorFor(seed) {
  const s = String(seed ?? '');
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

function mapUser(u) {
  if (!u || typeof u !== 'object') return null;
  const id = u.id ?? u._id ?? u.userId ?? u.username ?? u.handle ?? String(Date.now());
  const name = u.name ?? u.displayName ?? u.username ?? u.handle ?? 'Unknown';
  let handle = u.handle ?? u.username ?? '';
  if (handle && !handle.startsWith('@')) handle = `@${handle}`;
  if (!handle) {
    const slug = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '');
    handle = `@${slug || 'user'}`;
  }
  const initials = u.initials ?? u.initial ?? initialsFor(name);
  const color = u.color ?? colorFor(String(id) + String(name));
  const rawStatus =
    u.status ??
    u.statusLabel ??
    (u.online === true ? 'Active now' : u.online === false ? 'Offline' : null) ??
    (u.lastSeen ? `Active ${u.lastSeen}` : 'Offline');
  const bio = u.bio ?? u.about ?? '';
  return {
    id,
    name,
    handle,
    initials,
    initial: initials,
    status: rawStatus,
    statusLabel: u.statusLabel ?? rawStatus,
    bio,
    color,
    photoUrl: u.photoUrl ?? u.photo ?? null,
    online: u.online,
    lastSeenAt: u.lastSeenAt ?? null,
    blockedByThem: u.blockedByThem === true,
  };
}

function mapMessage(m, selfId = null) {
  if (!m || typeof m !== 'object') return null;
  const id = m.id ?? m._id ?? `m${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  let from = 'them';
  if (m.from === 'me' || m.from === 'them') from = m.from;
  else if (typeof m.sent === 'boolean') from = m.sent ? 'me' : 'them';
  else if (m.mine === true || m.outgoing === true || m.sender === 'me') from = 'me';
  else if (
    selfId != null &&
    (String(m.sender ?? '') === String(selfId) ||
      String(m.senderId ?? '') === String(selfId) ||
      String(m.userId ?? '') === String(selfId))
  ) {
    // Server docs carry ObjectId sender/recipient: resolve direction locally.
    from = 'me';
  }
  const text = m.text ?? m.body ?? m.content ?? m.message ?? '';
  // Server docs carry ISO `createdAt`; display clock time like the original
  // design (e.g. "10:31 AM") instead of the raw ISO string. Display strings
  // ("10:30 AM", "Yesterday") pass through untouched.
  const rawTime = m.time ?? m.timestamp ?? m.createdAt ?? nowTime();
  let time = rawTime;
  if (typeof rawTime === 'string' && /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(rawTime)) {
    const d = new Date(rawTime);
    if (!Number.isNaN(d.getTime())) {
      time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
  }
  const tick = m.tick === 'double' ? 'delivered' : (m.tick ?? (m.read === true ? 'read' : from === 'me' ? 'single' : undefined));
  const out = { id, from, text, time };
  if (tick) out.tick = tick;
  // Keep the raw sender so direction can be re-resolved once identity loads.
  const rawSender = m.sender ?? m.senderId ?? m.userId;
  if (rawSender != null) out.sender = rawSender;
  // Direction could not be verified (server doc, identity unknown yet):
  // re-resolved once selfId loads instead of sticking with 'them'.
  if (from === 'them' && selfId == null && (m.sender ?? m.senderId ?? m.userId)) {
    out.dirUnknown = true;
  }
  const url = m.url ?? m.fileUrl ?? m.attachmentUrl;
  if (url) out.url = url;
  const fileName = m.fileName ?? m.name;
  if (fileName && (url || m.type)) out.fileName = fileName;
  const fileSize = m.fileSize ?? m.size;
  if (typeof fileSize !== 'undefined' && (url || m.type)) out.fileSize = fileSize;
  if (m.createdAt) out.createdAt = m.createdAt;
  if (m.editedAt) out.editedAt = m.editedAt;
  if (m.deletedForAll) out.deletedForAll = true;
  // Server docs carry no `type`: derive it so attachments render after
  // refresh/relogin and on the receiver's side (else timestamp-only bubbles).
  let msgType = m.type;
  if (!msgType && url) {
    const ft = String(m.fileType ?? m.mimeType ?? '');
    const nm = String(fileName ?? '');
    msgType =
      ft.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(nm) ? 'image' : 'file';
  }
  if (msgType) out.type = msgType;
  return out;
}

function getSocketSafe() {
  try {
    if (typeof getSocket === 'function') return getSocket();
  } catch {
    /* socket unavailable */
  }
  return null;
}

function emitSocket(event, payload) {
  try {
    const s = getSocketSafe();
    if (s && typeof s.emit === 'function') s.emit(event, payload);
  } catch {
    /* socket unavailable */
  }
}

function BrandMark({ size = 31, dark = false }) {
  return (
    <img
      src={dark ? logoDarkUrl : logoUrl}
      alt="ChatConnect logo"
      className="brand-mark"
      width={size}
      height={size}
      style={{ width: size, height: size }}
    />
  );
}

function slugId(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12) || `user${Date.now()}`;
}

function normalizeId(value) {
  if (value == null) return null;
  if (typeof value === 'object') {
    const v = value.id ?? value._id ?? value.userId ?? null;
    return v == null ? null : String(v);
  }
  const s = String(value).trim();
  return s ? s : null;
}

function Dashboard() {
  // NOTE: `me` intentionally starts from generic defaults, NOT the cached
  // profile: the cache key is shared across logins on this browser, so
  // reading it here would briefly show the previous user's identity.
  const [me, setMe] = useState(() => ({ ...ME_INIT }));
  const [meId, setMeId] = useState(null);
  const [meLoaded, setMeLoaded] = useState(false);
  const selfIdRef = useRef(null);
  const prevMeIdRef = useRef(null);
  const [people, setPeople] = useState([]);
  const [history, setHistory] = useState({});
  const [unread, setUnread] = useState({});
  const [activeId, setActiveId] = useState(null);
  const [query, setQuery] = useState('');
  const [typingId, setTypingId] = useState(null);
  // Blocked list is per-user: loaded from a namespaced key once meId is known.
  const [blocked, setBlocked] = useState([]);
  // Hidden chats — "remove chat" hid the row without removing the contact —
  // are per-user too: identical namespaced localStorage scheme as blocked.
  const [hiddenChats, setHiddenChats] = useState([]);
  const [dark, setDark] = useState(() => loadJSON(LS_DARK, false));
  const [sound, setSound] = useState(() => loadJSON(LS_SOUND, true));

  const [menuOpen, setMenuOpen] = useState(false);
  const [sideCollapsed, setSideCollapsed] = useState(() => loadJSON('chatconnect-side-collapsed', false));
  const [showAdd, setShowAdd] = useState(false);
  const [addName, setAddName] = useState('');
  const [addHandle, setAddHandle] = useState('');
  const [addQuery, setAddQuery] = useState('');
  const [directoryResults, setDirectoryResults] = useState([]);
  const [contactsLoading, setContactsLoading] = useState(true);
  const [onlineIds, setOnlineIds] = useState([]);
  // Last-seen timestamps keyed by contact id: stamped when a contact drops
  // out of the online set, so offline rows show "Active HH:MM AM" + grey dot.
  const [lastSeen, setLastSeen] = useState({});
  const prevOnlineRef = useRef([]);
  const [profileId, setProfileId] = useState(null);
  const [viewerMedia, setViewerMedia] = useState(null);
  const [showEdit, setShowEdit] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showBlocked, setShowBlocked] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(null);
  const [confirmRemove, setConfirmRemove] = useState(null);
  const [confirmClear, setConfirmClear] = useState(null);
  const [showLogout, setShowLogout] = useState(false);
  // Permanent account deletion (profile menu → Delete account dialog).
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  // Change/set password (Settings → its own dialog).
  const [showChangePassword, setShowChangePassword] = useState(false);
  // The shared logout pipeline (AuthContext) clears the profile cache and
  // auth state and lands on #/login — reused as deletion's final step.
  const { logout: authLogout } = useAuth();

  const [editName, setEditName] = useState(me.name);
  const [editUsername, setEditUsername] = useState(me.username);
  const [editEmail, setEditEmail] = useState(me.email);
  const [editBio, setEditBio] = useState(me.bio);
  const [editPhoto, setEditPhoto] = useState(null);
  const [editPhotoFile, setEditPhotoFile] = useState(null);
  // True once the user chose to remove the picture in this editor session:
  // save() then clears it on the server instead of uploading anything.
  const [editPhotoRemoved, setEditPhotoRemoved] = useState(false);
  const [photoError, setPhotoError] = useState('');

  const typingTimer = useRef(null);
  const typingShowTimer = useRef(null);
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const profileIdRef = useRef(profileId);
  profileIdRef.current = profileId;
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  // My own receipt preference (server truth, default on). When off: my reads
  // are never marked/sent, and I only ever render single ticks.
  const myReceiptsRef = useRef(true);
  const onlineIdsRef = useRef([]);
  useEffect(() => {
    onlineIdsRef.current = onlineIds;
  }, [onlineIds]);

  const knownIdsRef = useRef(new Set());
  useEffect(() => {
    knownIdsRef.current = new Set(
      [...people, ...directoryResults].map((p) => String(p.id)),
    );
  }, [people, directoryResults]);

  const activeBase = useMemo(() => people.find((p) => String(p.id) === String(activeId)) || null, [people, activeId]);
  const isOnlineId = useCallback(
    (id) => onlineIds.map(String).includes(String(id)),
    [onlineIds],
  );
  // Single source of truth for presence display. Any fresh online signal
  // wins: socket ids or server flag mean green "Active now". A stale
  // server `online: false` must never veto live socket truth, so it is
  // checked last and only as a positive. Offline + server lastSeenAt (or
  // the local stamp) -> grey "Active HH:MM AM"; otherwise stored status.
  const presenceFor = useCallback(
    (p) => {
      if (!p) return { online: false, label: 'Offline' };
      if (isOnlineId(p.id)) {
        return { online: true, label: 'online' };
      }
      if (p.online === true) return { online: true, label: 'online' };
      const seenRaw = p.lastSeenAt ?? lastSeen[String(p.id)];
      if (seenRaw) {
        return {
          online: false,
          label: formatLastSeen(seenRaw),
        };
      }
      const label = p.statusLabel || p.status || 'Offline';
      return { online: false, label: label === 'Active now' ? 'online' : label };
    },
    [isOnlineId, lastSeen],
  );
  const active = useMemo(() => {
    if (!activeBase) return null;
    const presence = presenceFor(activeBase);
    return { ...activeBase, status: presence.label, statusLabel: presence.label, online: presence.online };
  }, [activeBase, presenceFor]);
  const activeHistory = active ? history[active.id] || [] : [];
  const isBlocked = active ? blocked.includes(active.id) : false;
  // Show typing regardless of online status — WhatsApp style: typing always wins
  const showTyping = !!active && typingId === active.id && !isBlocked;
  const profilePerson = useMemo(() => {
    const all = [...people, ...directoryResults];
    return all.find((p) => String(p.id) === String(profileId)) || null;
  }, [people, directoryResults, profileId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) {
      return people.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.handle || '').toLowerCase().includes(q) ||
          (p.lastMessage || '').toLowerCase().includes(q),
      );
    }
    return people;
  }, [people, query]);

  const directoryFiltered = useMemo(() => {
    if (directoryResults.length > 0) return directoryResults;
    const q = addQuery.trim().toLowerCase();
    if (!q) return people;
    return people.filter(
      (p) => p.name.toLowerCase().includes(q) || (p.handle || '').toLowerCase().includes(q),
    );
  }, [people, directoryResults, addQuery]);

  const blockedKey = (id) => (id ? `${LS_BLOCKED}:${id}` : LS_BLOCKED);
  const hiddenKey = (id) => (id ? `${LS_HIDDEN}:${id}` : LS_HIDDEN);

  useEffect(() => {
    if (!meId) return;
    saveJSON(blockedKey(meId), blocked);
  }, [blocked, meId]);
  useEffect(() => saveJSON(LS_PROFILE, me), [me]);
  useEffect(() => saveJSON(LS_DARK, dark), [dark]);
  useEffect(() => saveJSON('chatconnect-side-collapsed', sideCollapsed), [sideCollapsed]);
  useEffect(() => saveJSON(LS_SOUND, sound), [sound]);

  useEffect(() => {
    document.body.classList.toggle('dark', dark);
    document.body.classList.toggle('dark-mode', dark);
  }, [dark]);

  useEffect(() => {
    document.body.classList.toggle('chat-open', activeId !== null);
  }, [activeId]);

  // Stamp last-seen when contacts drop out of the online set.
  useEffect(() => {
    const prev = prevOnlineRef.current.map(String);
    const next = onlineIds.map(String);
    const left = prev.filter((id) => !next.includes(id));
    if (left.length) {
      const now = Date.now();
      setLastSeen((prevSeen) => {
        const merged = { ...prevSeen };
        for (const id of left) merged[id] = now;
        return merged;
      });
    }
    prevOnlineRef.current = next;
  }, [onlineIds]);

  useEffect(
    () => () => {
      if (typingTimer.current) clearTimeout(typingTimer.current);
      if (typingShowTimer.current) clearTimeout(typingShowTimer.current);
    },
    [],
  );

  const loadContacts = useCallback(async () => {
    setContactsLoading(true);
    try {
      const res = await fetch('/api/users/contacts', { credentials: 'include' });
      if (!res.ok) throw new Error('contacts failed');
      const data = await res.json();
      const arr = Array.isArray(data) ? data : data.contacts || data.users || data.data || data.results || [];
      const selfId = selfIdRef.current;
      const mapped = arr.map((u) => mapUser(u, selfId)).filter(Boolean);
      setPeople(mapped);
      const h = {};
      const u = {};
      const online = [];
      arr.forEach((raw, i) => {
        const m = mapped[i];
        if (!m) return;
        const key = m.id;
        if (raw && (raw.history || raw.messages)) {
          const list = Array.isArray(raw.history) ? raw.history : raw.messages;
          h[key] = list.map((msg) => mapMessage(msg, selfId)).filter(Boolean);
        } else if (raw && raw.lastMessage) {
          const lm = mapMessage(raw.lastMessage, selfId);
          h[key] = lm ? [lm] : [];
        } else {
          h[key] = [];
        }
        const uc = raw ? raw.unread ?? raw.unreadCount ?? raw.unread_count ?? 0 : 0;
        u[key] = Number(uc) || 0;
        if (raw && (raw.online === true || raw.status === 'online' || raw.status === 'Active now')) {
          online.push(key);
        }
      });
      setHistory(h);
      setUnread(u);
      setOnlineIds(online);
      // One-time migration: explicit adds once lived only on this
      // device — push peers up once, silently.
      (async () => {
        for (const m of mapped) {
          try {
            if (/^[0-9a-fA-F]{24}$/.test(String(m.id))) {
              await fetch('/api/users/contacts', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId: m.id }),
              }).catch(() => null);
            }
          } catch {
            /* next login retries the rest */
          }
        }
      })();
    } catch {
      /* offline: keep empty lists, fallback to local filter */
    } finally {
      setContactsLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/auth/me', { credentials: 'include' });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        const raw = data && typeof data === 'object' && 'user' in data ? data.user : data;
        if (!raw || typeof raw !== 'object' || cancelled) return;
        const id = raw._id ? String(raw._id) : raw.id ? String(raw.id) : null;
        const username = raw.username
          ? (String(raw.username).startsWith('@') ? String(raw.username) : `@${raw.username}`)
          : ME_INIT.username;
        const name = raw.name || ME_INIT.name;
        const next = {
          name,
          initial: (name.trim().charAt(0).toUpperCase() || 'J'),
          username,
          email: raw.email || ME_INIT.email,
          bio: raw.bio ?? ME_INIT.bio,
          photo: raw.photoUrl || raw.photo || null,
          readReceipts: raw.readReceipts !== false,
          showOnline: raw.showOnline !== false,
          showLastSeen: raw.showLastSeen !== false,
          // Google identity marker (kept on the profile cache); the dialog
          // gating itself derives from hasPassword below.
          googleId: raw.googleId ?? null,
          // Whether a password exists: every password gate (change /
          // delete) uses this — a Google account that set one must
          // re-prove it. Old cached profiles without the flag read true.
          hasPassword: Boolean(raw.hasPassword),
        };
        myReceiptsRef.current = next.readReceipts;
        // New login (different user than before): wipe the previous user's
        // chats, drafts and blocked list before loading the new identity.
        const changed = Boolean(id && prevMeIdRef.current && prevMeIdRef.current !== id);
        if (changed) {
          setPeople([]);
          setHistory({});
          setUnread({});
          setActiveId(null);
          setDirectoryResults([]);
          setTypingId(null);
          setProfileId(null);
        }
        if (id) {
          prevMeIdRef.current = id;
          selfIdRef.current = id;
          setMeId(id);
          try {
            identify(id);
          } catch {
            /* socket identify best-effort */
          }
          try {
            const stored = loadJSON(blockedKey(id), []);
            if (!cancelled) setBlocked(Array.isArray(stored) ? stored : []);
            // One-time migration: pre-server blocks lived only on this
            // device — push them up once, silently.
            if (!cancelled && Array.isArray(stored) && stored.length) {
              (async () => {
                for (const bid of stored) {
                  try {
                    await fetch('/api/users/block', {
                      method: 'POST',
                      credentials: 'include',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ userId: bid }),
                    });
                  } catch {
                    /* next login retries the rest */
                  }
                }
              })();
            }
            try {
              localStorage.removeItem(hiddenKey(id));
              localStorage.removeItem(LS_HIDDEN);
            } catch {
              /* ignore */
            }
            if (!cancelled) setHiddenChats([]);
          } catch {
            /* keep current */
          }
          if (changed) loadContacts();
          // Identity just became known: fix any history mapped while selfId
          // was null (own messages would otherwise stick as received).
          if (id) {
            const self = id;
            setHistory((h) => {
              let touched = false;
              const next = {};
              for (const key of Object.keys(h)) {
                const list = h[key].map((m) => {
                  if (!m.dirUnknown) return m;
                  const s = String(m.sender ?? m.senderId ?? m.userId ?? '');
                  if (!s) return m;
                  touched = true;
                  const { dirUnknown: _drop, ...rest } = m;
                  return { ...rest, from: s === String(self) ? 'me' : 'them' };
                });
                next[key] = list;
              }
              return touched ? next : h;
            });
          }
        }
        setMe(next);
        saveJSON(LS_PROFILE, next);
        setMeLoaded(true);
      } catch {
        /* offline: keep fallback profile */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadContacts]);

  useEffect(() => {
    loadContacts();
  }, [loadContacts]);

  useEffect(() => {
    if (!showAdd) return;
    const q = addQuery.trim();
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const url = q ? `/api/users/search?q=${encodeURIComponent(q)}` : '/api/users/search';
        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok) throw new Error('search failed');
        const data = await res.json();
        const arr = Array.isArray(data) ? data : data.users || data.contacts || data.results || data.data || [];
        const selfId = selfIdRef.current;
        if (!cancelled) setDirectoryResults(arr.map((u) => mapUser(u, selfId)).filter(Boolean));
      } catch {
        if (!cancelled) setDirectoryResults([]);
      }
    }, q ? 200 : 0);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [addQuery, showAdd]);

  // Refresh one person from the server (latest photo/name/bio/blocked
  // state) and merge into both lists. Stable identity so socket handlers
  // and focus listeners can call it anytime.
  const refreshPerson = useCallback(async (id) => {
    if (!id) return null;
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(id)}`, { credentials: 'include' });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      const raw = data && typeof data === 'object' && 'user' in data ? data.user : data;
      if (!raw || typeof raw !== 'object') return null;
      const fresh = mapUser(raw, selfIdRef.current);
      if (!fresh) return null;
      const same = (prev) => {
        const cur = prev.find((p) => String(p.id) === String(fresh.id));
        return (
          cur &&
          cur.name === fresh.name &&
          cur.bio === fresh.bio &&
          (cur.photoUrl ?? null) === (fresh.photoUrl ?? null) &&
          cur.handle === fresh.handle &&
          (cur.blockedByThem ?? false) === (fresh.blockedByThem ?? false)
        );
      };
      const merge = (prev) =>
        prev.map((p) => (String(p.id) === String(fresh.id) ? { ...p, ...fresh } : p));
      // Upsert: a stranger's first message (or block flip) references a
      // person with no conversation row yet — append so it appears live.
      const upsert = (prev) => {
        if (same(prev)) return prev;
        if (!prev.some((p) => String(p.id) === String(fresh.id))) return [...prev, fresh];
        return merge(prev);
      };
      setPeople((prev) => upsert(prev));
      // directoryResults stays search-pure: merge only, never append.
      setDirectoryResults((prev) => {
        if (same(prev)) return prev;
        if (!prev.some((p) => String(p.id) === String(fresh.id))) return prev;
        return merge(prev);
      });
      return fresh;
    } catch {
      return null;
    }
  }, []);

  // Refresh the opened profile from the server so a contact's latest
  // photo/name/bio is shown instead of the cached directory copy.
  useEffect(() => {
    if (!profileId) return;
    let cancelled = false;
    (async () => {
      if (!cancelled) await refreshPerson(profileId);
    })();
    return () => {
      cancelled = true;
    };
  }, [profileId, refreshPerson]);

  useEffect(() => {
    let offNew = null;
    let offMsg = null;
    let offDeleted = null;
    let offEdited = null;
    let offDelivered = null;
    let offRead = null;
    let offTStart = null;
    let offTStop = null;
    let offPresence = null;
    let offOnline = null;
    let offUserOn = null;
    let offUserOff = null;
    let offIdentified = null;
    let offUpdated = null;
    let offBlocked = null;
    let offUnblocked = null;
    try {
      if (typeof getSocket === 'function') {
        const s = getSocket();
        if (s && typeof s.on === 'function') {
          const handleIncoming = (payload) => {
            try {
              const raw = (payload && (payload.message || payload.data)) || payload;
              const selfId = selfIdRef.current;
              const senderId =
                normalizeId(raw?.sender ?? raw?.senderId ?? payload?.from ?? payload?.senderId ?? payload?.fromId) ??
                null;
              // Echo of our own message (server relay): ticks are reconciled
              // by the send path, so ignore it here to avoid duplicates.
              if (senderId && selfId && String(senderId) === String(selfId)) return;
              const msg = mapMessage(raw, selfId);
              if (!msg || (!msg.text && !msg.url)) return;
              msg.from = 'them';
              let cid = senderId ?? (payload && (payload.contactId ?? payload.contact_id)) ?? null;
              if (cid && typeof cid === 'object') cid = cid.id ?? cid._id ?? null;
              if (!cid || (typeof cid === 'string' && String(cid).startsWith('m'))) {
                cid = activeIdRef.current;
              }
              if (!cid) return;
              if (blockedRef.current.includes(cid)) return;
              // Stranger's first message: no conversation row exists until
              // refresh — upsert the person so it appears live.
              if (!knownIdsRef.current.has(String(cid))) refreshPerson(cid);
              setHistory((h) => ({
                ...h,
                [cid]: [...(h[cid] || []), msg],
              }));
              setPeople((prev) => {
                const existing = prev.find((p) => String(p.id) === String(cid));
                if (!existing) {
                  refreshPerson(cid);
                  return prev;
                }
                return prev.map((p) =>
                  String(p.id) === String(cid)
                    ? {
                        ...p,
                        lastMessage: msg.text || (msg.fileName ? `📎 ${msg.fileName}` : 'Attachment'),
                        lastMessageTime: nowTime(),
                      }
                    : p,
                );
              });
              setTypingId((t) => (t === cid ? null : t));
              if (soundRef.current) playReceive();
              // A hidden chat that receives a message re-appears: surface
              // the row before the badge lands so both appear together.
              setHiddenChats((prev) =>
                prev.includes(String(cid)) ? prev.filter((x) => x !== String(cid)) : prev,
              );
              if (activeIdRef.current !== cid) {
                setUnread((u) => ({ ...u, [cid]: (u[cid] || 0) + 1 }));
                // Chat closed: acknowledge delivery so the sender's singles
                // flip to grey-double (skipped when I disable receipts).
                if (myReceiptsRef.current !== false) {
                  emitSocket('message:delivered', { from: cid });
                }
              } else if (myReceiptsRef.current !== false) {
                // Chat is open: mark as read immediately so the sender's
                // ticks flip in realtime (skipped when I disable receipts).
                try {
                  fetch('/api/messages/read', {
                    method: 'POST',
                    credentials: 'include',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ from: cid }),
                  }).catch(() => {});
                } catch {
                  /* offline: server marks on next history fetch */
                }
                emitSocket('message:read', { from: cid });
              }
            } catch {
              /* ignore malformed socket payload */
            }
          };
          offNew = s.on('message:new', handleIncoming);
          try {
            offMsg = s.on('message', handleIncoming);
          } catch {
            offMsg = null;
          }
          try {
            offDelivered = s.on('message:delivered', (p) => {
              try {
                const by = normalizeId(p && (p.by ?? p.from ?? p.userId));
                if (!by) return;
                setHistory((h) => ({
                  ...h,
                  [by]: (h[by] || []).map((m) =>
                    m.from === 'me' && (m.tick === 'single' || !m.tick) ? { ...m, tick: 'delivered' } : m,
                  ),
                }));
              } catch {
                /* ignore */
              }
            });
          } catch {
            offDelivered = null;
          }
          try {
            offDeleted = s.on('message:deleted', (p) => {
              try {
                const id = normalizeId(p && (p.id ?? p.messageId));
                if (!id || p?.scope !== 'all') return;
                applyRemoteDelete(id, 'all');
              } catch {
                /* ignore */
              }
            });
            offEdited = s.on('message:edited', (p) => {
              try {
                const id = normalizeId(p && (p.id ?? p.messageId));
                if (!id || typeof p?.text !== 'string') return;
                applyRemoteEdit(id, p.text.slice(0, 2000), p.editedAt);
              } catch {
                /* ignore */
              }
            });
          } catch {
            /* ignore */
          }
          try {
            offRead = s.on('message:read', (p) => {
              try {
                const by = normalizeId(p && (p.by ?? p.from ?? p.userId ?? p.readerId));
                if (!by) return;
                setHistory((h) => ({
                  ...h,
                  [by]: (h[by] || []).map((m) => (m.from === 'me' ? { ...m, tick: 'read' } : m)),
                }));
              } catch {
                /* ignore */
              }
            });
          } catch {
            offRead = null;
          }
          offTStart = s.on('typing:start', (p) => {
            try {
              const cid = normalizeId(p && (p.contactId ?? p.fromId ?? p.senderId ?? p.userId ?? p.from));
              if (cid && !blockedRef.current.includes(cid)) {
                setTypingId(cid);
                // Failsafe: clear after 4s if typing:stop was dropped
                if (typingTimer.current) clearTimeout(typingTimer.current);
                typingTimer.current = setTimeout(() => {
                  setTypingId((t) => (t === cid ? null : t));
                }, 4000);
              }
            } catch {
              /* ignore */
            }
          });
          offTStop = s.on('typing:stop', (p) => {
            try {
              const cid = normalizeId(p && (p.contactId ?? p.fromId ?? p.senderId ?? p.userId ?? p.from));
              if (cid) setTypingId((t) => (t === cid ? null : t));
              else setTypingId(null);
            } catch {
              /* ignore */
            }
          });
          const handlePresence = (list) => {
            try {
              const arr = Array.isArray(list) ? list : list?.online || list?.users || list?.ids || [];
              const ids = arr
                .map((x) => (x && typeof x === 'object' ? x.id ?? x._id ?? x.userId : x))
                .filter(Boolean);
              if (ids.length) setOnlineIds(ids);
            } catch {
              /* ignore */
            }
          };
          try {
            offPresence = s.on('presence', handlePresence);
          } catch {
            offPresence = null;
          }
          try {
            offOnline = s.on('online', handlePresence);
          } catch {
            offOnline = null;
          }
          // Live presence: the server broadcasts these on every
          // connect/disconnect/heartbeat-sweep, so dots and last-seen
          // update without any refresh.
          const stampOffline = (id, at) => {
            if (!id) return;
            setOnlineIds((prev) => prev.filter((x) => String(x) !== String(id)));
            setLastSeen((prev) => {
              const ts = at && !Number.isNaN(new Date(at).getTime()) ? new Date(at).toISOString() : new Date().toISOString();
              if (prev[String(id)] === ts) return prev;
              return { ...prev, [String(id)]: ts };
            });
          };
          try {
            offUserOn = s.on('user:online', (p) => {
              try {
                const id = normalizeId(p && (p.userId ?? p.id ?? p._id));
                if (!id || blockedRef.current.includes(id)) return;
                setOnlineIds((prev) =>
                  prev.map(String).includes(String(id)) ? prev : [...prev, id],
                );
                // Peer just returned: server read flags may have flipped
                // while either side was offline — heal the open chat now.
                if (String(id) === String(activeIdRef.current)) refreshActiveChat(id);
                // Their profile may have changed while away — refresh it too.
                if (
                  String(id) === String(activeIdRef.current) ||
                  String(id) === String(profileIdRef.current)
                ) {
                  refreshPerson(id);
                }
              } catch {
                /* ignore */
              }
            });
          } catch {
            offUserOn = null;
          }
          try {
            offUserOff = s.on('user:offline', (p) => {
              try {
                const id = normalizeId(p && (p.userId ?? p.id ?? p._id));
                if (!id) return;
                stampOffline(id, p && p.lastSeenAt);
              } catch {
                /* ignore */
              }
            });
          } catch {
            offUserOff = null;
          }
          try {
            // Reconnect/re-identify: anything missed while the socket was
            // down heals on the next open, so refresh the open chat now.
            offIdentified = s.on('identified', () => {
              try {
                const id = activeIdRef.current;
                if (id) refreshActiveChat(id);
              } catch {
                /* ignore */
              }
            });
          } catch {
            offIdentified = null;
          }
          try {
            // Block state flips live: refresh the person so photo/status
            // update instantly without reopening anything.
            const onBlockFlip = (p) => {
              try {
                const id = normalizeId(p && (p.by ?? p.from ?? p.userId));
                if (!id) return;
                refreshPerson(id);
              } catch {
                /* ignore */
              }
            };
            offBlocked = s.on('user:blocked', onBlockFlip);
          } catch {
            offBlocked = null;
          }
          try {
            const onUnblockFlip = (p) => {
              try {
                const id = normalizeId(p && (p.by ?? p.from ?? p.userId));
                if (!id) return;
                refreshPerson(id);
              } catch {
                /* ignore */
              }
            };
            offUnblocked = s.on('user:unblocked', onUnblockFlip);
          } catch {
            offUnblocked = null;
          }
          try {
            // Privacy flips (showOnline/showLastSeen) from a peer: apply
            // instantly to dots, labels, and stored person fields.
            offUpdated = s.on('user:updated', (p) => {
              try {
                const id = normalizeId(p && (p.userId ?? p.id ?? p._id));
                if (!id) return;
                const showOnline = p?.showOnline !== false;
                const showLastSeen = p?.showLastSeen !== false;
                if (!showOnline) {
                  setOnlineIds((prev) => prev.filter((x) => String(x) !== String(id)));
                  setTypingId((t) => (String(t) === String(id) ? null : t));
                } else if (p?.online === true) {
                  setOnlineIds((prev) =>
                    prev.map(String).includes(String(id)) ? prev : [...prev, id],
                  );
                }
                setLastSeen((prev) => {
                  if (p?.lastSeenAt && showLastSeen) return { ...prev, [String(id)]: p.lastSeenAt };
                  if (!showLastSeen) {
                    const next = { ...prev };
                    delete next[String(id)];
                    return next;
                  }
                  return prev;
                });
                // Profile facts ride the same event: name (refreshing the
                // computed initials and seed color exactly like a fresh
                // contacts load does), username → handle, photo (null clears
                // back to initials) and bio — each applied only when the
                // payload carries the field.
                const nextName = typeof p?.name === 'string' && p.name.trim() ? p.name.trim() : null;
                const nextInitial = nextName ? initialsFor(nextName) : null;
                const nextUsername =
                  typeof p?.username === 'string' && p.username.trim() ? p.username : null;
                const nextHandle = nextUsername
                  ? (nextUsername.startsWith('@') ? nextUsername : `@${nextUsername}`)
                  : null;
                setPeople((prev) =>
                  prev.map((person) =>
                    String(person.id) === String(id)
                      ? {
                          ...person,
                          online: showOnline ? (p?.online ?? person.online) : false,
                          lastSeenAt: showLastSeen
                            ? (p?.lastSeenAt ?? person.lastSeenAt ?? null)
                            : null,
                          ...(nextName
                            ? {
                                name: nextName,
                                initial: nextInitial,
                                initials: nextInitial,
                                color: colorFor(String(id) + String(nextName)),
                              }
                            : {}),
                          ...(nextHandle ? { handle: nextHandle } : {}),
                          ...(p?.photoUrl !== undefined ? { photoUrl: p.photoUrl || null } : {}),
                          ...(typeof p?.bio === 'string' ? { bio: p.bio } : {}),
                        }
                      : person,
                  ),
                );
              } catch {
                /* ignore */
              }
            });
          } catch {
            offUpdated = null;
          }
        }
      }
    } catch {
      /* socket unavailable */
    }
    return () => {
      try {
        if (typeof offNew === 'function') offNew();
      } catch { /* ignore */ }
      try {
        if (typeof offMsg === 'function') offMsg();
      } catch { /* ignore */ }
      try {
        if (typeof offDeleted === 'function') offDeleted();
      } catch { /* ignore */ }
      try {
        if (typeof offEdited === 'function') offEdited();
      } catch { /* ignore */ }
      try {
        if (typeof offDelivered === 'function') offDelivered();
      } catch { /* ignore */ }
      try {
        if (typeof offRead === 'function') offRead();
      } catch { /* ignore */ }
      try {
        if (typeof offTStart === 'function') offTStart();
      } catch { /* ignore */ }
      try {
        if (typeof offTStop === 'function') offTStop();
      } catch { /* ignore */ }
      try {
        if (typeof offPresence === 'function') offPresence();
      } catch { /* ignore */ }
      try {
        if (typeof offOnline === 'function') offOnline();
      } catch { /* ignore */ }
      try {
        if (typeof offUserOn === 'function') offUserOn();
      } catch { /* ignore */ }
      try {
        if (typeof offUserOff === 'function') offUserOff();
      } catch { /* ignore */ }
      try {
        if (typeof offIdentified === 'function') offIdentified();
      } catch { /* ignore */ }
      try {
        if (typeof offBlocked === 'function') offBlocked();
      } catch { /* ignore */ }
      try {
        if (typeof offUnblocked === 'function') offUnblocked();
      } catch { /* ignore */ }
      try {
        if (typeof offUpdated === 'function') offUpdated();
      } catch { /* ignore */ }
    };
  }, []);

  // Presence liveness: heartbeat keeps our own entry fresh on the server,
  // and a periodic snapshot converges anything a missed socket event left
  // stale — no refresh ever needed. Also re-syncs on tab refocus.
  useEffect(() => {
    let cancelled = false;
    let timer = null;
    const syncPresence = async () => {
      try {
        emitSocket('ping', {});
      } catch {
        /* ignore */
      }
      try {
        const res = await fetch('/api/users/presence', { credentials: 'include' });
        if (!res.ok || cancelled) return;
        const data = await res.json().catch(() => null);
        const arr = Array.isArray(data) ? data : [];
        if (cancelled) return;
        const ids = [];
        const seen = {};
        for (const entry of arr) {
          const id = entry && (entry.id ?? entry._id ?? entry.userId);
          if (!id) continue;
          if (entry.online) ids.push(id);
          else if (entry.lastSeenAt) seen[String(id)] = entry.lastSeenAt;
        }
        setOnlineIds(ids);
        if (Object.keys(seen).length) {
          setLastSeen((prev) => ({ ...prev, ...seen }));
        }
      } catch {
        /* offline: socket events still apply */
      }
    };
    syncPresence();
    timer = setInterval(syncPresence, 25000);
    const activeTimer = setInterval(() => {
      const id = activeIdRef.current;
      if (id && document.visibilityState === 'visible') {
        refreshActiveChat(id);
      }
    }, 4000);
    const onFocus = () => {
      syncPresence();
      // Heal anything missed while away: missed acks leave stuck ticks and
      // cross-device reads leave stale badges until a refetch happens.
      const id = activeIdRef.current;
      if (id) {
        refreshActiveChat(id);
        refreshPerson(id);
      }
    };
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      if (activeTimer) clearInterval(activeTimer);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const showToast = (text) => {
    toast.success(text);
  };

  const showError = (text) => {
    toast.error(text);
  };

  const refreshActiveRef = useRef(false);

  // Single source of truth for opening/refreshing a chat: fetches server
  // history (whose read flags heal any ticks whose socket acks were missed)
  // and only then clears the badge, so a failed load can never hide unread.
  async function refreshActiveChat(id) {
    if (!id || refreshActiveRef.current) return false;
    refreshActiveRef.current = true;
    try {
      const res = await fetch(`/api/messages/${encodeURIComponent(id)}`, { credentials: 'include' });
      if (!res.ok) throw new Error('history failed');
      const data = await res.json();
      const arr = Array.isArray(data) ? data : data.messages || data.history || data.data || [];
      const selfId = selfIdRef.current;
      const mapped = arr.map((m) => mapMessage(m, selfId)).filter(Boolean);
      setHistory((h) => ({ ...h, [id]: mapped }));
      // Fresh server read flags are authoritative: badge clears only now.
      setUnread((u) => ({ ...u, [id]: 0 }));
      // Mark messages from this peer as read; the server will emit
      // message:read back to the sender so their ticks flip to blue.
      // Skipped when I have read receipts disabled.
      if (myReceiptsRef.current !== false) {
        try {
          fetch('/api/messages/read', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: id }),
          }).catch(() => {});
        } catch {
          /* offline: server marks on next history fetch */
        }
      }
      return true;
    } catch {
      /* offline: keep badge and optimistic history */
      return false;
    } finally {
      refreshActiveRef.current = false;
    }
  }

  const selectContact = (id) => {
    setActiveId(id);
    refreshActiveChat(id);
    emitSocket('typing:stop', { to: id });
  };

  const goBack = () => setActiveId(null);

  const applyRemoteDelete = useCallback((id, scope) => {
    if (!id) return;
    if (scope === 'all') {
      setHistory((h) => {
        const next = {};
        for (const key of Object.keys(h)) {
          next[key] = h[key].map((m) =>
            String(m.id) === String(id) ? { ...m, deletedForAll: true, url: undefined } : m,
          );
        }
        return next;
      });
    }
  }, []);

  const applyRemoteEdit = useCallback((id, text, editedAt) => {
    if (!id || typeof text !== 'string') return;
    setHistory((h) => {
      const next = {};
      for (const key of Object.keys(h)) {
        next[key] = h[key].map((m) =>
          String(m.id) === String(id) ? { ...m, text, editedAt: editedAt || new Date().toISOString() } : m,
        );
      }
      return next;
    });
  }, []);

  const deleteMessage = async (id, scope = 'me') => {
    if (!id) return;
    try {
      const res = await fetch(`/api/messages/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error((data && (data.message || data.error)) || 'Could not delete message.');
      if (scope === 'all') {
        applyRemoteDelete(id, 'all');
        emitSocket('message:deleted', { to: activeIdRef.current, id, scope: 'all' });
        showToast('Message deleted for everyone');
      } else {
        setHistory((h) => {
          const next = {};
          for (const key of Object.keys(h)) {
            next[key] = (h[key] || []).filter((m) => String(m.id) !== String(id));
          }
          return next;
        });
        showToast('Message deleted for you');
      }
    } catch (err) {
      showError(err?.message || 'Could not delete message.');
    }
  };

  const editMessageText = async (id, text) => {
    const value = String(text || '').trim().slice(0, 2000);
    if (!id || !value) return;
    try {
      const res = await fetch(`/api/messages/${encodeURIComponent(id)}`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: value }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error((data && (data.message || data.error)) || 'Could not edit message.');
      const saved = data?.message || data?.data || {};
      const editedAt = saved.editedAt || new Date().toISOString();
      applyRemoteEdit(id, value, editedAt);
      emitSocket('message:edited', { to: activeIdRef.current, id, text: value, editedAt });
      showToast('Message edited');
    } catch (err) {
      showError(err?.message || 'Could not edit message.');
    }
  };

  const sendingRef = useRef(false);
  const sendMessage = (text, attachments = []) => {
    const value = (text || '').trim();
    const files = Array.isArray(attachments) ? attachments : [];
    if ((!value && !files.length) || !active || isBlocked) return;
    // In-flight lock: rapid double submits (Enter + click, double tap)
    // otherwise POST twice and the reconcile keeps both server copies.
    if (sendingRef.current) return;
    sendingRef.current = true;
    const targetId = active.id;
    // Writing to a hidden chat re-appears it, same as receiving does.
    setHiddenChats((prevHidden) => {
      const key = String(targetId);
      return prevHidden.includes(key) ? prevHidden.filter((x) => x !== key) : prevHidden;
    });
    const outgoing = [];
    if (value) {
      outgoing.push({ id: `m${Date.now()}`, from: 'me', text: value, time: nowTime(), createdAt: new Date().toISOString(), tick: 'single', pending: true });
    }
    for (const file of files) {
      outgoing.push({
        id: `m${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        from: 'me',
        type: file.kind,
        url: file.url,
        fileName: file.name,
        fileSize: file.size,
        text: '',
        time: nowTime(),
        createdAt: new Date().toISOString(),
        tick: 'single',
        pending: true,
      });
    }
    const mine = outgoing;
    const optimisticIds = new Set(mine.map((m) => m.id));
    setHistory((h) => ({ ...h, [targetId]: [...(h[targetId] || []), ...mine] }));
    if (sound) playSend();
    // I just pressed send, so I'm no longer composing: tell the peer.
    emitSocket('typing:stop', { to: targetId });
    if (typingTimer.current) clearTimeout(typingTimer.current);
    if (typingShowTimer.current) clearTimeout(typingShowTimer.current);
    (async () => {
      try {
        // Real binaries go as multipart FormData so the server can upload
        // them to Cloudinary; plain JSON object-URLs could never persist.
        const form = new FormData();
        form.append('receiverId', targetId);
        form.append('receiver', targetId);
        form.append('to', targetId);
        if (value) form.append('text', value);
        for (const f of files) {
          if (f.file) form.append('files', f.file, f.name);
        }
        const res = await fetch('/api/messages', {
          method: 'POST',
          credentials: 'include',
          body: form,
        });
        if (res.status === 403) {
          // Blocked by the receiver: surface it, keep the text, send nothing.
          sendingRef.current = false;
          setHistory((h) => ({
            ...h,
            [targetId]: (h[targetId] || []).map((m) =>
              optimisticIds.has(m.id) ? { ...m, pending: false } : m,
            ),
          }));
          const denied = await res.json().catch(() => null);
          showError((denied && (denied.message || denied.error)) || 'You cannot message this user.');
          return;
        }
        if (!res.ok) throw new Error('send failed');
        const data = await res.json().catch(() => null);
        const serverMsg = data?.message || data?.data || data;
        const selfId = selfIdRef.current;
        let serverList = [];
        if (Array.isArray(serverMsg)) {
          serverList = serverMsg.map((m) => mapMessage(m, selfId)).filter(Boolean);
        } else if (serverMsg && typeof serverMsg === 'object' && (serverMsg.text || serverMsg.url || serverMsg.fileUrl)) {
          const mm = mapMessage(serverMsg, selfId);
          if (mm) serverList = [mm];
        }
        setHistory((h) => {
          // Server confirm means SENT (single). It becomes delivered only if
          // the recipient is online right now, read only via message:read.
          const confirmedTick = onlineIdsRef.current.map(String).includes(String(targetId))
            ? 'delivered'
            : 'single';
          const cur = [...(h[targetId] || [])];
          const used = new Set();
          const revoked = [];
          const next = cur.map((m) => {
            if (!optimisticIds.has(m.id)) return m;
            // File message: adopt the matching server doc (same fileName).
            if (m.url) {
              const srv = serverList.find(
                (s) =>
                  !used.has(s) &&
                  ((s.fileName && m.fileName && s.fileName === m.fileName) ||
                    (s.url && m.fileName && String(s.url).includes(m.fileName))),
              );
              if (srv) {
                used.add(srv);
                if (m.url !== srv.url && String(m.url || '').startsWith('blob:')) revoked.push(m.url);
                return { ...m, ...srv, id: srv.id || m.id, from: 'me', tick: confirmedTick, pending: false };
              }
              return { ...m, tick: confirmedTick, pending: false };
            }
            // Text message: adopt the matching server doc (same text).
            const srvT = serverList.find(
              (s) => !used.has(s) && !s.url && s.text && m.text && s.text === m.text,
            );
            if (srvT) {
              used.add(srvT);
              return { ...m, ...srvT, id: srvT.id || m.id, from: 'me', tick: confirmedTick, pending: false };
            }
            return { ...m, tick: confirmedTick, pending: false };
          });
          for (const srv of serverList) {
            if (used.has(srv)) continue;
            const already = next.some((m) => m.id === srv.id);
            if (already) continue;
            if (srv.from === 'me' || String(srv.sender || '') === String(selfIdRef.current)) {
              next.push({ ...srv, from: 'me', tick: confirmedTick, pending: false });
            } else if (srv.text || srv.url) {
              next.push(srv);
            }
          }
          const finalNext = next;
          for (const url of revoked) {
            try {
              URL.revokeObjectURL(url);
            } catch {
              /* ignore */
            }
          }
          return { ...h, [targetId]: finalNext };
        });
        // Relay only persisted server docs (Cloudinary URLs). Relaying the
        // optimistic copy would send blob: URLs that are dead in any other
        // browser, so on POST failure we toast instead of emitting ghosts.
        const relayDocs = serverList.length ? serverList : [];
        for (const doc of relayDocs) {
          emitSocket('message:new', {
            to: targetId,
            contactId: targetId,
            from: selfIdRef.current,
            text: doc.text || value,
            message: doc,
          });
        }
        emitSocket('typing:stop', { to: targetId });
        if (typingTimer.current) clearTimeout(typingTimer.current);
        if (typingShowTimer.current) clearTimeout(typingShowTimer.current);
        sendingRef.current = false;
      } catch {
        // Send failed: drop the pending state, keep the text so nothing is
        // lost, and explain instead of emitting ghost messages.
        sendingRef.current = false;
        // Send failed: drop the pending state, keep the text so nothing is
        // lost, and explain instead of emitting ghost messages.
        setHistory((h) => ({
          ...h,
          [targetId]: (h[targetId] || []).map((m) =>
            optimisticIds.has(m.id) ? { ...m, pending: false } : m,
          ),
        }));
        showError('Message could not be sent. Is the server running?');
      }
    })();
  };

  const addPerson = (person) => {
    if (people.some((p) => String(p.id) === String(person.id))) {
      showError('Already in your chats');
      return;
    }
    setPeople((prev) => [...prev, person]);
    setHistory((h) => ({ ...h, [person.id]: h[person.id] || [] }));
    // Persist explicit adds so strangers stop being requests after reload.
    // Local temp ids (manual entries) have nothing to persist — skip them.
    if (OBJECT_ID_RE.test(String(person.id))) {
      fetch('/api/users/contacts', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: person.id }),
      }).catch(() => null);
    }
    setShowAdd(false);
    setAddName('');
    setAddHandle('');
    setAddQuery('');
    setDirectoryResults([]);
    showToast(`${person.name} added`);
    selectContact(person.id);
  };

  const submitAddDialog = (e) => {
    e.preventDefault();
    const name = addName.trim();
    if (!name) {
      showError('Enter a name');
      return;
    }
    const handle = addHandle.trim() || `@${slugId(name)}`;
    const initials = initialsFor(name);
    addPerson({
      id: `${slugId(name)}${Date.now().toString(36)}`,
      name,
      handle: handle.startsWith('@') ? handle : `@${handle}`,
      initials,
      initial: initials,
      status: 'offline',
      statusLabel: 'Offline',
      bio: 'New contact on ChatConnect.',
      color: '#505BC7',
    });
  };

  const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;

  const dropLocalThread = (id) => {
    setPeople((prev) => prev.filter((p) => String(p.id) !== String(id)));
    setHistory((h) => {
      const next = { ...h };
      delete next[id];
      return next;
    });
    setUnread((u) => {
      const next = { ...u };
      delete next[id];
      return next;
    });
    if (String(activeIdRef.current) === String(id)) setActiveId(null);
    if (String(profileIdRef.current) === String(id)) setProfileId(null);
  };

  const confirmRemoveContact = () => {
    const person = confirmRemove;
    if (!person) return;
    const id = person.id;
    const name = person.name;
    dropLocalThread(id);
    setConfirmRemove(null);
    showToast(`${name || 'Contact'} removed`);
    (async () => {
      try {
        if (OBJECT_ID_RE.test(String(id))) {
          await fetch(`/api/users/contacts/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            credentials: 'include',
          }).catch(() => null);
          await fetch(`/api/messages/thread/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            credentials: 'include',
          }).catch(() => null);
        }
      } catch {
        /* local removal already stands */
      }
    })();
  };

  // Remove chat (keep contact): the server marks the whole shared thread
  // deleted-for-me (their copy untouched); the local row hides until the
  // peer sends a new message or the user seeks them out and writes again.
  const confirmClearChat = () => {
    const person = confirmClear;
    if (!person) return;
    const id = person.id;
    setConfirmClear(null);
    (async () => {
      try {
        const res = await fetch(`/api/messages/thread/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          credentials: 'include',
        });
        if (!res.ok) throw new Error('Could not remove chat.');
      } catch (err) {
        showError(err?.message || 'Could not remove chat.');
        return;
      }
      setHistory((h) => ({ ...h, [id]: [] }));
      setUnread((u) => ({ ...u, [id]: 0 }));
      setPeople((prev) =>
        prev.map((p) =>
          String(p.id) === String(id)
            ? { ...p, lastMessage: '', lastMessageTime: '', unread: 0 }
            : p,
        ),
      );
      if (String(profileIdRef.current) === String(id)) setProfileId(null);
      showToast('Chat history cleared');
    })();
  };

  const confirmBlockContact = () => {
    if (!confirmBlock) return;
    const id = confirmBlock.id;
    const name = confirmBlock.name;
    // Instant optimistic state; the server persists + notifies the peer.
    // On failure the local-only behavior (as before) still stands.
    setBlocked((b) => (b.includes(id) ? b : [...b, id]));
    setConfirmBlock(null);
    showToast(`${name} blocked`);
    refreshPerson(id);
    (async () => {
      try {
        const res = await fetch('/api/users/block', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: id }),
        });
        if (!res.ok) throw new Error('block failed');
      } catch {
        showError('Block saved on this device only. Is the server running?');
      }
    })();
  };

  const unblock = (id) => {
    const all = [...people, ...directoryResults];
    const person = all.find((p) => String(p.id) === String(id));
    setBlocked((b) => b.filter((x) => String(x) !== String(id)));
    showToast(`${person ? person.name : 'Contact'} unblocked`);
    refreshPerson(id);
    (async () => {
      try {
        const res = await fetch('/api/users/unblock', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: id }),
        });
        if (!res.ok) throw new Error('unblock failed');
      } catch {
        showError('Unblock saved on this device only. Is the server running?');
      }
    })();
  };

  // Change/set the account password: the server re-proves the current one
  // for password accounts (Google-only accounts set their first), signs
  // out every OTHER device, clears stale reset links and leaves this
  // session alive. Throws the server's message for the dialog to inline.
  const handleChangePassword = async (currentPassword, newPassword) => {
    await changePassword({ currentPassword, newPassword });
    setShowChangePassword(false);
    setMe((m) => ({ ...m, hasPassword: true }));
    showToast('Password updated');
  };

  // Permanent account deletion: the server removes the user document,
  // every message they sent or received (both directions), every
  // Cloudinary binary, all sessions on all devices and their live
  // presence. This device then drops the deleted identity's per-user
  // keys and socket identity, and the shared logout pipeline clears the
  // profile cache + auth state and lands on #/login. Throws with the
  // server's message so the dialog can show it inline.
  const deleteMyAccount = async (password) => {
    await deleteAccount(password);
    try {
      if (meId) {
        localStorage.removeItem(blockedKey(meId));
        localStorage.removeItem(hiddenKey(meId));
      }
      // Account-level flag on this device (never per-user keyed): the
      // deleted identity's completion state must not leak to the next
      // registration on this browser.
      localStorage.removeItem('chatconnect-username-complete');
    } catch {
      /* storage unavailable */
    }
    clearIdentity();
    await authLogout();
    showToast('Account deleted');
  };

  const lastOf = (id) => {
    const msgs = history[id] || [];
    return msgs.length ? msgs[msgs.length - 1] : null;
  };

  const openEdit = () => {
    setEditName(me.name);
    setEditUsername(me.username);
    setEditEmail(me.email);
    setEditBio(me.bio);
    setEditPhoto(me.photo);
    setEditPhotoFile(null);
    setEditPhotoRemoved(false);
    setPhotoError('');
    setMenuOpen(false);
    setShowEdit(true);
  };

  // If the server profile arrives while the editor is already open (opened
  // during load), reseed so stale fallback values can never be saved.
  useEffect(() => {
    if (meLoaded && showEdit) {
      setEditName(me.name);
      setEditUsername(me.username);
      setEditEmail(me.email);
      setEditBio(me.bio);
      setEditPhoto(me.photo);
      setEditPhotoFile(null);
      setEditPhotoRemoved(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meLoaded]);

  const onPhotoChange = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setPhotoError('Image must be smaller than 1 MB.');
      showError('Photo must be under 1MB');
      return;
    }
    setPhotoError('');
    // A fresh pick cancels a pending "remove picture" in this session.
    setEditPhotoRemoved(false);
    setEditPhotoFile(file);
    const reader = new FileReader();
    reader.onload = () => setEditPhoto(reader.result);
    reader.readAsDataURL(file);
  };

  const saveProfile = async (e) => {
    e.preventDefault();
    // Guard: never persist while the real profile is still loading, or the
    // generic fallback values would overwrite the server identity (bio etc).
    if (!meLoaded) {
      showError('Profile is still loading. Try again in a moment.');
      return;
    }
    const name = editName.trim() || me.name;
    const rawUser = editUsername.trim().replace(/^@+/, '');
    if (rawUser && !/^[A-Za-z0-9_]+$/.test(rawUser)) {
      showError('Username can only use letters, numbers and _');
      return;
    }
    const email = editEmail.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showError('Enter a valid email address.');
      return;
    }
    try {
      const res = await fetch('/api/users/me', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          username: rawUser || undefined,
          bio: editBio,
          email,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showError((data && (data.message || data.error)) || 'Could not save profile.');
        return;
      }
      const saved = data && typeof data === 'object' && 'user' in data ? data.user : data;
      let photoUrl = saved?.photoUrl ?? saved?.photo ?? editPhoto;
      if (editPhotoRemoved && !editPhotoFile) {
        // Remove the picture entirely: server clears the record (and its
        // Cloudinary copy), every surface falls back to initials.
        try {
          const del = await fetch('/api/upload/profile-photo', {
            method: 'DELETE',
            credentials: 'include',
          });
          const delData = await del.json().catch(() => null);
          if (!del.ok) throw new Error((delData && (delData.message || delData.error)) || 'Photo removal failed.');
        } catch (err) {
          showError(err?.message || 'Photo removal failed.');
          return;
        }
        photoUrl = null;
      } else if (editPhotoFile) {
        try {
          const form = new FormData();
          form.append('photo', editPhotoFile);
          const up = await fetch('/api/upload/profile-photo', {
            method: 'POST',
            credentials: 'include',
            body: form,
          });
          const upData = await up.json().catch(() => null);
          if (!up.ok) throw new Error((upData && (upData.message || upData.error)) || 'Photo upload failed.');
          photoUrl = upData?.url ?? upData?.photoUrl ?? photoUrl;
        } catch (err) {
          showError(err?.message || 'Photo upload failed.');
          return;
        }
      }
      const next = {
        name: saved?.name || name,
        initial: (name.trim().charAt(0).toUpperCase() || 'J'),
        username: saved?.username
          ? (String(saved.username).startsWith('@') ? String(saved.username) : `@${saved.username}`)
          : (rawUser ? `@${rawUser}` : me.username),
        email: saved?.email || email,
        bio: saved?.bio ?? editBio,
        photo: photoUrl || null,
      };
      setMe(next);
      saveJSON(LS_PROFILE, next);
      setEditPhotoFile(null);
      setShowEdit(false);
      showToast('Profile updated');
    } catch {
      showError('Could not save profile. Is the server running?');
    }
  };

  const isOnline = (p) => {
    if (!p) return false;
    if (onlineIds.map(String).includes(String(p.id))) return true;
    return p.status === 'online' || p.status === 'Active now';
  };

  // Privacy settings are server-backed: flipping them PUTs /users/me so
  // other users' views (presence, last-seen, ticks) change accordingly.
  const persistPrivacy = async (patch, fallbackMessage) => {
    try {
      const res = await fetch('/api/users/me', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error((data && (data.message || data.error)) || fallbackMessage);
      const saved = data && typeof data === 'object' && 'user' in data ? data.user : data;
      if (saved && typeof saved === 'object') {
        setMe((prev) => {
          const next = { ...prev };
          if (saved.readReceipts !== undefined) next.readReceipts = saved.readReceipts;
          if (saved.showOnline !== undefined) next.showOnline = saved.showOnline;
          if (saved.showLastSeen !== undefined) next.showLastSeen = saved.showLastSeen;
          if (typeof next.readReceipts === 'boolean') myReceiptsRef.current = next.readReceipts;
          return next;
        });
      }
      return true;
    } catch (err) {
      showError(err?.message || fallbackMessage);
      return false;
    }
  };

  const handleToggleReceipt = async (e) => {
    const checked = !!(e && e.target && 'checked' in e.target ? e.target.checked : !me.readReceipts);
    const prev = me.readReceipts !== false;
    setMe((m) => ({ ...m, readReceipts: checked }));
    myReceiptsRef.current = checked;
    const ok = await persistPrivacy({ readReceipts: checked }, 'Could not save receipt setting.');
    if (!ok) {
      setMe((m) => ({ ...m, readReceipts: prev }));
      myReceiptsRef.current = prev;
    }
  };

  const handleToggleOnlineStatus = async (e) => {
    const checked = !!(e && e.target && 'checked' in e.target ? e.target.checked : me.showOnline === false);
    const prevOnline = me.showOnline !== false;
    const prevSeen = me.showLastSeen !== false;
    const selfId = meId || selfIdRef.current;
    setMe((m) => ({ ...m, showOnline: checked, showLastSeen: checked }));
    // Instant local presence: don't wait for the 25s sync sweep or refresh.
    const refreshPresenceNow = async () => {
      try {
        const res = await fetch('/api/users/presence', { credentials: 'include' });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        const arr = Array.isArray(data) ? data : [];
        const ids = [];
        const seen = {};
        for (const entry of arr) {
          const id = entry && (entry.id ?? entry._id ?? entry.userId);
          if (!id) continue;
          if (entry.online) ids.push(id);
          else if (entry.lastSeenAt) seen[String(id)] = entry.lastSeenAt;
        }
        setOnlineIds(ids);
        if (Object.keys(seen).length) {
          setLastSeen((prev) => ({ ...prev, ...seen }));
        }
      } catch {
        /* offline: socket events still apply */
      }
    };
    if (selfId) {
      if (!checked) {
        const now = new Date().toISOString();
        setLastSeen((prev) => ({ ...prev, [String(selfId)]: now }));
        setOnlineIds((prev) => prev.filter((x) => String(x) !== String(selfId)));
        setTypingId((t) => (t === selfId ? null : t));
        emitSocket('user:offline', { userId: selfId, lastSeenAt: now });
      } else {
        // Re-attach visibly: the server only re-checks visibility on
        // identify/connect, so ON would otherwise wait for a reconnect.
        emitSocket('identify', { userId: selfId });
      }
      emitSocket('ping', {});
      refreshPresenceNow();
    }
    const ok = await persistPrivacy(
      { showOnline: checked, showLastSeen: checked },
      'Could not save online status.',
    );
    if (!ok) {
      setMe((m) => ({ ...m, showOnline: prevOnline, showLastSeen: prevSeen }));
      refreshPresenceNow();
    }
  };

  return (
    <div className="dash">
      <header className="topbar">
        <div className="brand">
          <BrandMark size={31} dark={dark} />
          <span className="brand-name" style={{ fontSize: 22, fontWeight: 700 }}>
            ChatConnect
          </span>
        </div>
        <div className="top-actions">
          <button
            type="button"
            className={`theme-toggle${dark ? ' is-dark' : ''}`}
            onClick={() => setDark((d) => !d)}
            aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-pressed={dark}
            title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            <span className="theme-knob" aria-hidden="true">
              <svg className="icon-sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="12" cy="12" r="4.2" />
                <path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5 5l1.7 1.7M17.3 17.3L19 19M19 5l-1.7 1.7M6.7 17.3L5 19" />
              </svg>
              <svg className="icon-moon" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M20.4 14.2A8.5 8.5 0 0 1 9.8 3.6a.7.7 0 0 0-.9-.9A10 10 0 1 0 21.3 15a.7.7 0 0 0-.9-.8z" />
              </svg>
            </span>
          </button>
          <div className="profile-menu">
          <button
            type="button"
            className="profile-trigger"
            onClick={() => setMenuOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="Profile menu"
          >
            <span className="avatar own"><PersonAvatar src={me.photo} name={me.name} fallback={initialsFor(me.name)} alt={me.name} /></span>
          </button>
          {menuOpen && (
            <>
              <div className="menu-scrim" onClick={() => setMenuOpen(false)} />
              <div className="menu" role="menu">
                <button type="button" role="menuitem" onClick={openEdit}>
                  <span aria-hidden="true">✎</span> Edit profile
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setShowSettings(true);
                  }}
                >
                  <span aria-hidden="true">⚙</span> Settings
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="delete"
                  onClick={() => {
                    setMenuOpen(false);
                    setShowDeleteAccount(true);
                  }}
                >
                  <span aria-hidden="true">⚠</span> Delete account
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="logout"
                  onClick={() => {
                    setMenuOpen(false);
                    setShowLogout(true);
                  }}
                >
                  <span aria-hidden="true">↪</span> Log out
                </button>
              </div>
            </>
          )}
          </div>
        </div>
      </header>

      <main className={`layout${sideCollapsed ? ' side-collapsed' : ''}`}>
        {sideCollapsed && (
          <button
            type="button"
            className="side-collapse-btn"
            onClick={() => setSideCollapsed(false)}
            aria-label="Expand chat list"
            aria-expanded={false}
            title="Expand chat list"
          >
            <span className="chev" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="3" />
                <path d="M9 4v16" />
                <path d="M14 9l-2.5 3L14 15" />
              </svg>
            </span>
          </button>
        )}
        <aside className="sidebar" aria-label="Chats">
          <div className="side-top">
            <div className="heading-row">
              <h1>Chats</h1>
              <span className="heading-actions">
                <button type="button" className="add-btn" onClick={() => setShowAdd(true)} aria-label="Add contact">
                  + Add contact
                </button>
                <button
                  type="button"
                  className="side-collapse-inline"
                  onClick={() => setSideCollapsed(true)}
                  aria-label="Collapse chat list"
                  aria-expanded={!sideCollapsed}
                  title="Collapse chat list"
                >
                  <span className="chev" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="3" y="4" width="18" height="16" rx="3" />
                      <path d="M9 4v16" />
                      <path d="M15 9l-2.5 3L15 15" />
                    </svg>
                  </span>
                </button>
              </span>
            </div>
            <div className="search">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search your chats…"
                aria-label="Search your chats"
              />
            </div>
            <p className="section-label">YOUR CONVERSATIONS</p>
            <ul className="contacts">
              {contactsLoading && people.length === 0
                ? [0, 1, 2].map((i) => (
                    <li key={`skeleton-${i}`} aria-hidden="true">
                      <div className="contact skeleton-row">
                        <span className="skeleton-avatar" />
                        <span className="skeleton-lines">
                          <span className="skeleton-line" />
                          <span className="skeleton-line short" />
                        </span>
                      </div>
                    </li>
                  ))
                : filtered.map((p) => {
                const last = lastOf(p.id);
                const count = unread[p.id] || 0;
                const presence = presenceFor(p);
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      className={`contact ${p.id === activeId ? 'active' : ''}`}
                      onClick={() => selectContact(p.id)}
                    >
                      <span className="avatar" style={p.color ? { backgroundColor: p.color } : undefined}>
                        <PersonAvatar src={p.photoUrl} name={p.name} fallback={p.initial} />
                        <span
                          className={`presence-dot${presence.online ? ' on' : ''}`}
                          aria-label={presence.online ? 'Online' : presence.label}
                        />
                      </span>
                      <span className="contact-copy">
                        <span className="contact-name">{p.name}</span>
                        <span className="contact-preview">
                          {blocked.includes(p.id)
                            ? 'You blocked this contact'
                            : typingId === p.id
                            ? <span style={{ color: '#25D366', fontWeight: 600, fontStyle: 'italic' }}>typing...</span>
                            : last
                            ? last.deletedForAll
                              ? 'This message was deleted'
                              : last.text || last.fileName || 'No messages yet'
                            : 'No messages yet'}
                        </span>
                      </span>
                      <span className="contact-meta">
                        {last && <span className="time">{last.time}</span>}
                        {count > 0 && <span className="unread-badge">{count}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {filtered.length === 0 && !contactsLoading && (
              <p className="muted pad">No chats match your search.</p>
            )}
          </div>
        </aside>

        <ChatWindow contact={active}>
          {!active ? (
            <div className="empty">
              <BrandMark size={56} dark={dark} />
              <h2>Select a conversation</h2>
              <p className="muted">Choose a contact from the list to start chatting.</p>
              <button type="button" className="primary" onClick={() => setShowAdd(true)}>
                Find a contact
              </button>
            </div>
          ) : (
            <>
              <ChatHeader contact={active} online={presenceFor(active).online} typing={showTyping} onBack={goBack} onOpenProfile={() => setProfileId(active.id)} />
              <MessageList messages={activeHistory} typing={showTyping} contact={active} receiptsOff={me.readReceipts === false} onView={setViewerMedia} onEditMessage={editMessageText} onDeleteMessage={deleteMessage} />
              <div className="composer-area">
                {isBlocked ? (
                  <div className="blocked-notice">
                    You blocked {active.name}.{' '}
                    <button type="button" className="secondary" onClick={() => unblock(active.id)}>
                      Unblock
                    </button>{' '}
                    to send messages.
                  </div>
                ) : active.blockedByThem ? (
                  <div className="blocked-notice">You cannot message this contact.</div>
                ) : (
                  <MessageInput
                    onSend={sendMessage}
                    disabled={isBlocked}
                    onError={showError}
                    onTypingStart={() => {
                      if (active && !isBlocked) {
                        emitSocket('typing:start', { to: active.id, from: selfIdRef.current });
                      }
                    }}
                    onTypingStop={() => {
                      if (active) {
                        emitSocket('typing:stop', { to: active.id, from: selfIdRef.current });
                      }
                    }}
                  />
                )}
                <p className="caption">Messages are delivered instantly. Press Enter to send.</p>
              </div>
            </>
          )}
        </ChatWindow>
      </main>

      {showAdd && (
        <div className="dialog-overlay" onClick={() => setShowAdd(false)} role="presentation">
          <div
            className="dialog add"
            role="dialog"
            aria-modal="true"
            aria-label="Add contact"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dialog-head">
              <h2>Add a contact</h2>
              <button type="button" className="icon-btn" onClick={() => setShowAdd(false)} aria-label="Close">
                &times;
              </button>
            </div>
            <p className="add-sub">Search by name or username.</p>
            <div className="search">
              <input
                type="search"
                value={addQuery}
                onChange={(e) => setAddQuery(e.target.value)}
                placeholder="Name or username…"
                aria-label="Search contacts"
              />
            </div>
            {directoryFiltered.length === 0 ? (
              <p className="muted">No contacts found.</p>
            ) : (
              <ul id="results" className="add-results">
                {directoryFiltered.map((s) => {
                  const isAdded = people.some((p) => String(p.id) === String(s.id));
                  return (
                    <li key={s.id} className="add-row">
                      <span className="avatar avatar-small" style={s.color ? { backgroundColor: s.color } : undefined}>
                        <PersonAvatar src={s.photoUrl} name={s.name} fallback={s.initial} />
                      </span>
                      <span className="add-copy">
                        <span className="add-name">{s.name}</span>
                        <span className="add-handle">{s.handle}</span>
                      </span>
                      {isAdded ? (
                        <button type="button" className="add-action" disabled>
                          Added
                        </button>
                      ) : (
                        <button type="button" className="add-action" onClick={() => addPerson(s)}>
                          Add
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {profilePerson && (
        <div className="dialog-overlay" onClick={() => setProfileId(null)} role="presentation">
          <div
            className="dialog user-card"
            role="dialog"
            aria-modal="true"
            aria-label={`${profilePerson.name} profile`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dialog-head">
              <h2>Profile</h2>
              <button type="button" className="icon-btn" onClick={() => setProfileId(null)} aria-label="Close profile">
                &#10005;
              </button>
            </div>
            <span className="photo" style={profilePerson.color ? { backgroundColor: profilePerson.color } : undefined}>
              <PersonAvatar src={profilePerson.photoUrl} name={profilePerson.name} fallback={profilePerson.initial} />
            </span>
            <h3>{profilePerson.name}</h3>
            <p className="handle">{profilePerson.handle}</p>
            {profilePerson.blockedByThem ? (
              <span className="profile-status blocked">Blocked</span>
            ) : (
              (() => {
                const presence = presenceFor(profilePerson);
                return (
                  <span className={`profile-status${presence.online ? '' : ' off'}`}>
                    {presence.label}
                  </span>
                );
              })()
            )}
            <p className="section-label">ABOUT</p>
            <p className="bio">{profilePerson.bio}</p>
            {profilePerson.blockedByThem && (
              <p className="blocked-by-note" role="note">
                {profilePerson.name} has blocked you. You can&apos;t see their photo or presence,
                and you can&apos;t message them.
              </p>
            )}
            {blocked.includes(profilePerson.id) && (
              <p className="blocked-by-note mine" role="note">
                You blocked {profilePerson.name}. They can&apos;t message you until you unblock them.
              </p>
            )}
            {blocked.includes(profilePerson.id) ? (
              <button type="button" className="danger full" onClick={() => unblock(profilePerson.id)}>
                Unblock
              </button>
            ) : (
              <button type="button" className="danger full" onClick={() => setConfirmBlock(profilePerson)}>
                Block
              </button>
            )}
            <button type="button" className="secondary full" onClick={() => setConfirmClear(profilePerson)}>
              Remove chat
            </button>
            <button type="button" className="secondary full" onClick={() => setConfirmRemove(profilePerson)}>
              Remove contact
            </button>
          </div>
        </div>
      )}

      {showEdit && (
        <div className="dialog-overlay" onClick={() => setShowEdit(false)} role="presentation">
          <div
            className="dialog profile-form"
            role="dialog"
            aria-modal="true"
            aria-label="Edit profile"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dialog-head">
              <h2>Edit profile</h2>
              <button type="button" className="icon-btn" onClick={() => setShowEdit(false)} aria-label="Close editor">
                &#10005;
              </button>
            </div>
            <form onSubmit={saveProfile}>
              <div className="photo-control">
                <span className="avatar edit-avatar">
                  <PersonAvatar src={editPhoto} fallback={initialsFor(editName.trim() || me.name)} alt="Preview" />
                </span>
                <div className="photo-meta">
                  <label className="secondary photo-btn">
                    Change profile picture
                    <input type="file" accept="image/jpeg,image/png,image/webp" onChange={onPhotoChange} hidden />
                  </label>
                  {(editPhoto || editPhotoFile) && !editPhotoRemoved && (
                    <button
                      type="button"
                      className="danger photo-btn"
                      onClick={() => {
                        setEditPhoto(null);
                        setEditPhotoFile(null);
                        setEditPhotoRemoved(true);
                      }}
                    >
                      Remove profile picture
                    </button>
                  )}
                  <p className={`hint${photoError ? ' error' : ''}`}>{photoError || 'JPG, PNG or WebP · maximum 1 MB'}</p>
                </div>
              </div>
              <label className="field">
                Display name
                <input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Your display name" maxLength={40} />
              </label>
              <label className="field">
                Username
                <input
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value)}
                  placeholder="username"
                  pattern="@?[A-Za-z0-9_]+"
                  title="Letters, numbers and _ only"
                />
              </label>
              <label className="field">
                Email address
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                />
              </label>
              <label className="field">
                Bio
                <textarea
                  value={editBio}
                  onChange={(e) => setEditBio(e.target.value)}
                  rows={3}
                  placeholder="Tell people a little about yourself"
                  maxLength={120}
                />
              </label>
              <div className="dialog-actions">
                <button type="button" className="secondary" onClick={() => setShowEdit(false)}>
                  Cancel
                </button>
                <button type="submit" className="primary" disabled={!meLoaded}>
                  Save profile
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <SettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        dark={dark}
        sound={sound}
        receipt={me.readReceipts !== false}
        online={me.showOnline !== false}
        onToggleDark={() => setDark((d) => !d)}
        onToggleSound={() => setSound((s) => !s)}
        onToggleReceipt={handleToggleReceipt}
        onToggleOnline={handleToggleOnlineStatus}
        onOpenBlocked={() => {
          setShowSettings(false);
          setShowBlocked(true);
        }}
        onChangePassword={() => {
          setShowSettings(false);
          setShowChangePassword(true);
        }}
        passwordSet={me.hasPassword === true}
        blockedCount={blocked.length}
        profileName={me.name}
        profilePhoto={me.photo}
      />

      <BlockedContacts
        open={showBlocked}
        onClose={() => setShowBlocked(false)}
        blocked={blocked}
        people={[...people, ...directoryResults]}
        onUnblock={unblock}
      />

      <BlockContactDialog
        contact={confirmBlock}
        open={!!confirmBlock}
        onConfirm={confirmBlockContact}
        onCancel={() => setConfirmBlock(null)}
      />

      <RemoveContactDialog
        contact={confirmRemove}
        open={!!confirmRemove}
        onConfirm={confirmRemoveContact}
        onCancel={() => setConfirmRemove(null)}
      />

      <RemoveChatDialog
        contact={confirmClear}
        open={!!confirmClear}
        onConfirm={confirmClearChat}
        onCancel={() => setConfirmClear(null)}
      />

      <LogoutDialog
        open={showLogout}
        onCancel={() => setShowLogout(false)}
        onConfirm={() => {
          window.location.href = '#/login';
        }}
      />

      <DeleteAccountDialog
        open={showDeleteAccount}
        defaultEmail={me.email}
        onCancel={() => setShowDeleteAccount(false)}
      />

      <ChangePasswordDialog
        open={showChangePassword}
        needsCurrent={me.hasPassword === true}
        onConfirm={handleChangePassword}
        onCancel={() => setShowChangePassword(false)}
      />

      <MediaViewer media={viewerMedia} onClose={() => setViewerMedia(null)} />

    </div>
  );
}

function useHashRoute() {
  const getRoute = () => {
    const h = window.location.hash;
    if (!h || h === '#') return '#/loading';
    return h;
  };
  const [route, setRoute] = useState(getRoute);
  useEffect(() => {
    const onChange = () => setRoute(getRoute());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export default function App() {
  const route = useHashRoute();
  return (
    <AuthProvider>
      <ThemeProvider>
        <ChatProvider>
          {route === '#/loading' ? (
            <LoadingPage />
          ) : route === '#/register' ? (
            <RegisterPage />
          ) : route === '#/login' ? (
            <LoginPage />
          ) : route === '#/forgot' ? (
            <ForgotPasswordPage />
          ) : route.startsWith('#/reset') ? (
            <ResetPasswordPage />
          ) : route.startsWith('#/delete-account') ? (
            <ConfirmDeleteAccountPage />
          ) : route === '#/username' ? (
            <ChooseUsernamePage />
          ) : (
            <ProtectedRoute>
              <Dashboard />
            </ProtectedRoute>
          )}
          <Toaster
            position="top-center"
            containerStyle={{ top: 20 }}
            toastOptions={{
              duration: 2600,
              style: {
                background: '#ffffff',
                color: '#1A1C35',
                border: '1px solid #e1e7ef',
                borderRadius: '12px',
                boxShadow: '0 12px 32px rgba(91, 91, 214, 0.18)',
                padding: '12px 16px',
                fontSize: '14px',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                maxWidth: 'min(440px, calc(100vw - 32px))',
              },
              success: {
                iconTheme: { primary: '#2f9e72', secondary: '#ffffff' },
              },
              error: {
                iconTheme: { primary: '#a34040', secondary: '#ffffff' },
              },
            }}
          />
        </ChatProvider>
      </ThemeProvider>
    </AuthProvider>
  );
}
