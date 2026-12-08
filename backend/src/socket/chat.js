/**
 * Realtime chat handlers (Socket.IO).
 *
 * Usage (server/src/index.js):
 *   import { registerChatHandlers } from './socket/chat.js';
 *   registerChatHandlers(io);
 *
 * Auth strategy:
 * - Preferred: express-session shared into Socket.IO (see index.js `io.use(...)`),
 *   so `socket.request.session` / `socket.handshake.session` may carry `userId`.
 * - Fallback (simpler, works cross-origin without cookie hassle): after loading,
 *   the client emits `identify` with its userId. The socket then joins room
 *   `user:{id}` and is tracked in `onlineUsers`.
 *
 * Cross-instance fanout: every fan-out path here ALSO publishes to the
 * Atlas-backed bus (./bus.js) so OTHER backend processes — e.g. both
 * laptops running their own copy of this project on the same database —
 * relay the same event to their local sockets (~≤300 ms). Local delivery
 * stays instant and unchanged; every event is delivered exactly once per
 * instance (the bus skips this process's own publications, and hybrid
 * delivery means the originating instance emits locally at the call site).
 */

import User from '../models/User.js';
import mongoose from 'mongoose';
import {
  busNodeId,
  startBus,
  publishRelay,
  publishBroadcast,
  publishPresenceDrop,
  publishUserKilled,
} from './bus.js';

export const onlineUsers = new Map();
// Map<userId: string, Set<socketId: string>>

// Cached io for server-side emits from REST routes (block/unblock notify,
// profile/photo broadcasts). Local first, then cross-instance via the bus.
let cachedIo = null;

export function emitToUser(userId, event, payload) {
  if (userId == null) return;
  try {
    if (cachedIo) {
      cachedIo.to(`user:${String(userId)}`).emit(event, payload);
    }
  } catch {
    /* best-effort */
  }
  // Cross-instance echo so backend processes on other machines holding
  // this user's room relay it to their local sockets too. This process
  // skips its own publication (nodeId) — no double delivery anywhere.
  publishRelay(`user:${String(userId)}`, event, payload);
}

// Last heartbeat per userId; ghosts (killed tabs, dead NAT) are swept when
// their ping goes stale even if no clean disconnect ever arrived.
const lastPingAt = new Map();
const PRESENCE_STALE_MS = 45000;
let sweeperStarted = false;

function touchPresence(userId) {
  if (userId != null) lastPingAt.set(String(userId), Date.now());
}

function startPresenceSweeper(io) {
  if (sweeperStarted) return;
  sweeperStarted = true;
  setInterval(() => {
    try {
      const now = Date.now();
      for (const [id, set] of [...onlineUsers.entries()]) {
        const last = lastPingAt.get(id) ?? 0;
        if (set.size === 0 || now - last > PRESENCE_STALE_MS) {
          onlineUsers.delete(id);
          lastPingAt.delete(id);
          const payload = { userId: id, lastSeenAt: new Date(last || now).toISOString() };
          io.emit('user:offline', payload);
          syncLastSeen(id);
          // Cross-instance mirror of the ghost cleanup: other instances
          // relay the flip and re-affirm online if they hold a live slot,
          // then this instance's global presence row goes away.
          publishBroadcast('user:offline', payload);
          publishPresenceDrop(id, '*'); // '*' = "this node lost its whole slot"
          markGone(id);
        }
      }
    } catch {
      /* sweeper must never crash the process */
    }
  }, 30000);
}

function syncLastSeen(userId) {
  try {
    if (!userId) return;
    User.updateOne({ _id: userId }, { $set: { lastSeenAt: new Date() } }).exec().catch(() => {});
  } catch {
    /* best-effort */
  }
}

async function visibilityOf(userId) {
  try {
    const u = await User.findById(userId).select('showOnline').lean();
    // Missing document = deleted account or bogus id: attaching it as
    // visible would broadcast a ghost "user:online". Invisible attach
    // (room join only) still lets any final relays land, nothing more.
    if (!u) return { showOnline: false };
    return { showOnline: u.showOnline !== false };
  } catch {
    return { showOnline: true };
  }
}

export function isOnline(userId) {
  if (userId == null) return false;
  const set = onlineUsers.get(String(userId));
  return Boolean(set && set.size > 0);
}

export function getOnlineUserIds() {
  return [...onlineUsers.keys()];
}

// ---- Cross-instance presence (Atlas-backed) --------------------------------
// The RAM maps above are per-process socket truth. The `presence`
// collection below is the GLOBAL union across all instances: one row per
// (userId, nodeId) — { userId, nodeId, visible, seenAt }, unique on
// {userId, nodeId}, TTL'd via PRESENCE_TTL_SECONDS so rows from a crashed
// instance die on their own. A user is globally online when ANY instance
// holds a visible row stamped within PRESENCE_FRESH_MS (client pings flow
// every ~25s; 45s leaves a safe margin). Rows are per-nodeId on purpose:
// several devices on several instances join into one union without
// flicker between instances. All writes are fire-and-forget — presence
// must never break messaging.
const PRESENCE_COLLECTION = 'presence';
const PRESENCE_FRESH_MS = 45000;
const PRESENCE_TTL_SECONDS = 120;
const PRESENCE_STAMP_THROTTLE_MS = 20000;

function presenceCollection() {
  return mongoose.connection.collection(PRESENCE_COLLECTION);
}

let presenceIndexesReady = false;

function ensurePresenceIndexes() {
  if (presenceIndexesReady || mongoose.connection.readyState !== 1) return;
  presenceIndexesReady = true;
  const col = presenceCollection();
  col
    .createIndex({ userId: 1, nodeId: 1 }, { unique: true })
    .catch(() => {
      presenceIndexesReady = false;
    });
  col
    .createIndex({ seenAt: 1 }, { expireAfterSeconds: PRESENCE_TTL_SECONDS })
    .catch(() => {
      presenceIndexesReady = false;
    });
}

const lastPresenceStampAt = new Map(); // userId → ms of last DB stamp

/**
 * `visible` rows mean "this instance holds at least one online slot for
 * the user right now". Attach stamps immediately; client pings only
 * re-stamp when the row could age out (throttled to ≥20s DB writes).
 */
function markVisible(userId, { immediate = false } = {}) {
  try {
    const id = String(userId);
    if (!id) return;
    const now = Date.now();
    const last = lastPresenceStampAt.get(id) ?? 0;
    if (!immediate && now - last < PRESENCE_STAMP_THROTTLE_MS) return;
    lastPresenceStampAt.set(id, now);
    if (mongoose.connection.readyState !== 1) return;
    ensurePresenceIndexes();
    presenceCollection()
      .updateOne(
        { userId: id, nodeId: busNodeId },
        { $set: { userId: id, nodeId: busNodeId, visible: true, seenAt: new Date(now) } },
        { upsert: true }
      )
      .catch(() => {});
  } catch {
    /* presence must never break messaging */
  }
}

/** This instance lost its own presence row for the user. */
function markGone(userId) {
  try {
    const id = String(userId);
    if (!id || mongoose.connection.readyState !== 1) return;
    ensurePresenceIndexes();
    lastPresenceStampAt.delete(id);
    presenceCollection().deleteOne({ userId: id, nodeId: busNodeId }).catch(() => {});
  } catch {
    /* best-effort */
  }
}

/** The account itself went away (deletion): every instance's rows drop. */
function markAllGone(userId) {
  try {
    const id = String(userId);
    if (!id || mongoose.connection.readyState !== 1) return;
    ensurePresenceIndexes();
    lastPresenceStampAt.delete(id);
    presenceCollection().deleteMany({ userId: id }).catch(() => {});
  } catch {
    /* best-effort */
  }
}

/**
 * Global presence read for REST routes: the set of userIds considered
 * online right now across ALL instances. Never throws — callers degrade
 * to "offline" for a beat if the shared DB hiccups, and the request keeps
 * flowing (message persistence never depends on presence).
 */
export async function freshPresenceIds(userIds) {
  const set = new Set();
  try {
    const ids = [...new Set((userIds || []).map((v) => String(v)).filter(Boolean))];
    if (!ids.length) return set;

    // Fast-path: check in-memory onlineUsers on this process first
    for (const id of ids) {
      if (onlineUsers.has(String(id)) && onlineUsers.get(String(id)).size > 0) {
        set.add(String(id));
      }
    }

    if (mongoose.connection.readyState !== 1) return set;
    ensurePresenceIndexes();
    const rows = await presenceCollection()
      .find({
        userId: { $in: ids },
        visible: true,
        seenAt: { $gte: new Date(Date.now() - PRESENCE_FRESH_MS) },
      })
      .project({ userId: 1 })
      .toArray();
    for (const row of rows) set.add(String(row.userId));
  } catch {
    /* degenerate to what was already collected */
  }
  return set;
}

export async function getAllOnlineUserIds() {
  const set = new Set();
  for (const [id, sockets] of onlineUsers.entries()) {
    if (sockets && sockets.size > 0) {
      set.add(String(id));
    }
  }
  try {
    if (mongoose.connection.readyState === 1) {
      ensurePresenceIndexes();
      const rows = await presenceCollection()
        .find({
          visible: true,
          seenAt: { $gte: new Date(Date.now() - PRESENCE_FRESH_MS) },
        })
        .project({ userId: 1 })
        .toArray();
      for (const row of rows) set.add(String(row.userId));
    }
  } catch {
    /* best-effort */
  }
  return [...set];
}

function normalizeUserId(value) {
  if (value == null) return null;
  if (typeof value === 'string' || typeof value === 'number') {
    const s = String(value).trim();
    return s ? s : null;
  }
  if (typeof value === 'object') {
    return (
      normalizeUserId(value.userId) ??
      normalizeUserId(value.id) ??
      normalizeUserId(value._id) ??
      null
    );
  }
  return null;
}

function getSessionUserId(socket) {
  const session =
    socket?.handshake?.session ?? socket?.request?.session ?? null;
  if (!session) return null;
  return (
    normalizeUserId(session.userId) ??
    normalizeUserId(session.user_id) ??
    normalizeUserId(session.passport?.user) ??
    null
  );
}

function attachUser(io, socket, userId, { visible = true } = {}) {
  const id = String(userId);
  const prev = socket.data?.userId ? String(socket.data.userId) : null;
  if (prev && prev !== id) {
    detachSocket(io, socket, prev);
  }
  socket.data.userId = id;
  socket.join(`user:${id}`);
  touchPresence(id);
  if (!visible) return id;
  // Global presence: this instance now holds a live slot for the user.
  markVisible(id, { immediate: true });
  if (!onlineUsers.has(id)) onlineUsers.set(id, new Set());
  const wasOffline = onlineUsers.get(id).size === 0;
  onlineUsers.get(id).add(socket.id);
  if (wasOffline) {
    socket.broadcast.emit('user:online', { userId: id });
    // Cross-instance: other instances relay the flip to their browsers.
    publishBroadcast('user:online', { userId: id });
  }
  return id;
}

function detachSocket(io, socket, userId, { stampSeen = true } = {}) {
  const id = userId != null ? String(userId) : null;
  if (!id) return;
  const set = onlineUsers.get(id);
  if (set) {
    set.delete(socket.id);
    if (set.size === 0) {
      onlineUsers.delete(id);
      const payload = { userId: id, lastSeenAt: new Date().toISOString() };
      io.emit('user:offline', payload);
      if (stampSeen) syncLastSeen(id);
      // Cross-instance: other instances relay the flip, drop this
      // now-dead socket's presence slot, and any instance that still
      // holds a slot for the same account re-affirms online.
      publishBroadcast('user:offline', payload);
      publishPresenceDrop(id, socket.id);
      markGone(id);
    }
  }
  socket.leave(`user:${id}`);
  if (socket.data?.userId && String(socket.data.userId) === id) {
    socket.data.userId = null;
  }
}

// Account-deletion teardown (routes/auth.js): every socket this user still
// holds is force-closed so a stale client can never linger as online, the
// presence maps are purged, and the shared user:offline event fires once.
// The id comes from the server-side caller (authoritative) — payload ids
// play no role here, unlike the client's self-hide handler below.
// Cross-instance: user:killed makes every OTHER instance run the same
// purge for the deleted account.
export function forceOfflineUser(userId) {
  const id = normalizeUserId(userId);
  if (!id) return;
  const set = onlineUsers.get(id);
  const hadSockets = Boolean(set && set.size > 0);
  // Purge FIRST so each socket's disconnect handler (fired by the
  // force-close below) finds nothing to delete and emits nothing — no
  // duplicate user:offline.
  onlineUsers.delete(id);
  lastPingAt.delete(id);
  markAllGone(id);
  if (cachedIo && hadSockets) {
    try {
      cachedIo.in(`user:${id}`).disconnectSockets(true);
    } catch {
      /* force-disconnect best-effort */
    }
    try {
      cachedIo.emit('user:offline', { userId: id, lastSeenAt: new Date().toISOString() });
    } catch {
      /* broadcast best-effort */
    }
  }
  publishUserKilled(id);
}

// ---- Cross-instance bus wiring ---------------------------------------------
// Types the bus delivers here (transport-agnostic docs, see bus.js):
// - 'emit'          → relay into the given local user rooms
// - 'broadcast'     → local io-wide emit (presence online/offline flips)
// - 'presence:drop' → purge a (userId, socketId) slot; if this instance
//                     still holds a slot, re-affirm user:online globally
// - 'user:killed'   → purge maps, then force-close the account's local
//                     sockets (purge-first ⇒ detach becomes a no-op)

function handlePresenceDropFromBus(userId, socketId) {
  try {
    const id = String(userId);
    const set = onlineUsers.get(id);
    if (set) {
      set.delete(String(socketId));
      if (set.size === 0) {
        onlineUsers.delete(id);
        lastPingAt.delete(id);
      }
    }
    // Same account on two instances: one side dropped its slot, but if a
    // live slot exists HERE the user is still globally online — say so
    // again so no other browser stays flipped red by the other node's
    // offline echo. Hybrid: local emit reaches THIS instance's browsers
    // instantly; the bus publish carries it to the other instances,
    // whose own readers skip their own echo back (no double delivery).
    if ((onlineUsers.get(id)?.size ?? 0) > 0) {
      try {
        cachedIo.emit('user:online', { userId: id });
      } catch {
        /* best-effort */
      }
      publishBroadcast('user:online', { userId: id });
    }
  } catch {
    /* best-effort */
  }
}

function handleUserKilledFromBus(userId) {
  try {
    const id = String(userId || '');
    if (!id) return;
    // Purge BEFORE force-closing the room's sockets: the per-socket
    // detach handlers then find nothing to delete (no duplicate events).
    onlineUsers.delete(id);
    lastPingAt.delete(id);
    markAllGone(id);
    try {
      if (cachedIo) cachedIo.in(`user:${id}`).disconnectSockets(true);
    } catch {
      /* force-disconnect best-effort */
    }
    try {
      if (cachedIo) cachedIo.emit('user:offline', { userId: id, lastSeenAt: new Date().toISOString() });
    } catch {
      /* broadcast best-effort */
    }
  } catch {
    /* best-effort */
  }
}

function busDeliver(doc) {
  try {
    if (!cachedIo || !doc || typeof doc.type !== 'string') return;
    if (doc.type === 'emit' && typeof doc.event === 'string') {
      const rooms = Array.isArray(doc.rooms) ? doc.rooms : [];
      for (const room of rooms) {
        if (typeof room !== 'string' || !room) continue;
        try {
          cachedIo.to(room).emit(doc.event, doc.payload);
        } catch {
          /* room-level best-effort */
        }
      }
      return;
    }
    if (doc.type === 'broadcast' && typeof doc.event === 'string') {
      try {
        cachedIo.emit(doc.event, doc.payload);
      } catch {
        /* best-effort */
      }
      return;
    }
    if (doc.type === 'presence:drop') {
      handlePresenceDropFromBus(doc.userId, doc.socketId);
      return;
    }
    if (doc.type === 'user:killed') {
      handleUserKilledFromBus(doc.userId);
    }
  } catch {
    /* the bus may never take the socket layer down */
  }
}

export function registerChatHandlers(io) {
  cachedIo = io;
  startBus(busDeliver);
  startPresenceSweeper(io);
  io.on('connection', (socket) => {
    // 1) Try session-derived identity (when index.js shares session middleware).
    const sessionUserId = getSessionUserId(socket);
    const authUserId = normalizeUserId(socket?.handshake?.auth?.userId);
    const initialUserId = authUserId ?? sessionUserId;
    if (initialUserId) {
      visibilityOf(initialUserId).then(async ({ showOnline }) => {
        try {
          attachUser(io, socket, initialUserId, { visible: showOnline });
          const online = await getAllOnlineUserIds();
          socket.emit('presence', { online });
        } catch {
          /* ignore */
        }
      }).catch(() => {});
    }

    // 2) Explicit client identification (simple + reliable cross-origin).
    //    Client: socket.emit('identify', userId) or socket.emit('identify', { userId })
    socket.on('identify', async (payload) => {
      const userId = normalizeUserId(payload);
      if (!userId) return;
      const { showOnline } = await visibilityOf(userId);
      attachUser(io, socket, userId, { visible: showOnline });
      socket.emit('identified', { userId: String(userId) });

      // Immediately inform the client who is currently online
      try {
        const online = await getAllOnlineUserIds();
        socket.emit('presence', { online });
      } catch {
        /* best-effort */
      }
    });

    const fromId = () =>
      socket.data?.userId != null
        ? String(socket.data.userId)
        : (authUserId ?? sessionUserId ?? null);

    // 3) Typing indicators: relay to the recipient's room. Cross-instance:
    //    the recipient's room may live on another backend process — the
    //    other process replays via the bus (this process's own readers
    //    skip it: no double delivery).
    socket.on('typing:start', (payload = {}) => {
      const to = normalizeUserId(payload?.to);
      if (!to) return;
      const from = fromId() || normalizeUserId(payload?.from);
      if (!from) return;
      const out = { from, userId: from, contactId: from };
      io.to(`user:${to}`).emit('typing:start', out);
      publishRelay(`user:${to}`, 'typing:start', out);
    });

    socket.on('typing:stop', (payload = {}) => {
      const to = normalizeUserId(payload?.to);
      if (!to) return;
      const from = fromId() || normalizeUserId(payload?.from);
      if (!from) return;
      const out = { from, userId: from, contactId: from };
      io.to(`user:${to}`).emit('typing:stop', out);
      publishRelay(`user:${to}`, 'typing:stop', out);
    });

    // 4) Chat messages: relay to the recipient's room so delivery is
    //    realtime. The sender already persists via POST /api/messages, so
    //    this handler is relay-only (same split as typing/read receipts).
    socket.on('message:new', (payload = {}) => {
      const to = normalizeUserId(payload?.to ?? payload?.contactId ?? payload?.receiverId);
      if (!to) return;
      const from = fromId();
      const out = {
        message: payload?.message ?? payload,
        from,
        contactId: from,
      };
      io.to(`user:${to}`).emit('message:new', out);
      publishRelay(`user:${to}`, 'message:new', out);
    });

    // 4b) Delivery acks: recipient confirms receipt (chat closed);
    //    relay to the sender so singles flip to grey-double.
    socket.on('message:delivered', (payload = {}) => {
      const to = normalizeUserId(payload?.to);
      const from = fromId();
      if (!to) return;
      const out = { by: from, from };
      io.to(`user:${to}`).emit('message:delivered', out);
      publishRelay(`user:${to}`, 'message:delivered', out);
    });

    // 4c) Delete + edit relays: sender notifies the room; payloads carry
    //    ids only (no content), persistence lives in the REST layer above.
    socket.on('message:deleted', (payload = {}) => {
      const to = normalizeUserId(payload?.to);
      if (!to) return;
      const out = {
        id: payload?.id ?? payload?.messageId ?? null,
        scope: payload?.scope === 'all' ? 'all' : 'me',
        from: fromId(),
      };
      io.to(`user:${to}`).emit('message:deleted', out);
      publishRelay(`user:${to}`, 'message:deleted', out);
    });

    socket.on('message:edited', (payload = {}) => {
      const to = normalizeUserId(payload?.to);
      if (!to) return;
      const out = {
        id: payload?.id ?? payload?.messageId ?? null,
        text: String(payload?.text ?? ''),
        editedAt: payload?.editedAt ?? new Date().toISOString(),
        from: fromId(),
      };
      io.to(`user:${to}`).emit('message:edited', out);
      publishRelay(`user:${to}`, 'message:edited', out);
    });

    // 5) Read receipts: client B emits { from: <senderId> } after reading;
    //    relay to sender so their UI can mark messages as read.
    //    DB persistence (Message.updateMany read:true) is handled in the
    //    REST layer (see routes/messages.js); this handler is relay-only
    //    to keep the socket layer decoupled from models.
    socket.on('message:read', (payload = {}) => {
      const from = normalizeUserId(payload?.from);
      const by = fromId();
      if (!from) return;
      const out = { by, from: by };
      io.to(`user:${from}`).emit('message:read', out);
      publishRelay(`user:${from}`, 'message:read', out);
    });

    // Presence heartbeat: clients ping every ~25s so ghosts are swept
    // even when no clean disconnect arrives. Also keeps the global
    // presence row fresh (throttled DB stamp inside markVisible).
    socket.on('ping', async () => {
      const id = fromId();
      if (id) {
        touchPresence(id);
        markVisible(id);
      }
      try {
        const online = await getAllOnlineUserIds();
        socket.emit('presence', { online });
      } catch {
        /* best-effort */
      }
    });

    // Self-hide request (online toggle OFF): the client's own socket asks
    // to disappear from everyone else's presence while staying reachable
    // for messages (room membership is kept). Identity comes from the
    // socket itself — payload ids are ignored so no client can ever hide
    // anyone else. Toggle-ON re-attaches via a fresh `identify`.
    socket.on('user:offline', () => {
      try {
        const id = fromId();
        if (!id) return;
        const key = String(id);
        const set = onlineUsers.get(key);
        if (set) {
          set.delete(socket.id);
          if (set.size === 0) {
            onlineUsers.delete(key);
            const payload = { userId: key, lastSeenAt: new Date().toISOString() };
            io.emit('user:offline', payload);
            syncLastSeen(id);
            // Cross-instance mirror of the detach path above.
            publishBroadcast('user:offline', payload);
            publishPresenceDrop(key, socket.id);
            markGone(key);
          }
        }
      } catch {
        /* ignore */
      }
    });

    socket.on('disconnect', () => {
      const current = socket.data?.userId;
      if (current) detachSocket(io, socket, current);
    });
  });

  return { onlineUsers, isOnline, getOnlineUserIds };
}

export default registerChatHandlers;
