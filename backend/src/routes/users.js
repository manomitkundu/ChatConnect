import express from 'express';
import User from '../models/User.js';
import Message from '../models/Message.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { freshPresenceIds, emitToUser } from '../socket/chat.js';

const router = express.Router();

// Public: live username availability for the signup/username pages.
// Boolean-only (no user data leaks); the PUT /me unique index + 409 remain
// the race-safe truth at submit time. Must stay above requireAuth.
router.get('/check-username', async (req, res) => {
  try {
    const username = String(req.query.username ?? '')
      .trim()
      .replace(/^@+/, '')
      .toLowerCase();
    if (!/^[a-z0-9_]{3,30}$/.test(username)) {
      return res.json({ available: false, reason: 'invalid' });
    }
    // Exclude myself: a brand-new account already owns its derived
    // placeholder, so my own natural name must read as available here —
    // matching the submit-time PUT /me check, which also excludes self.
    // Route stays public; without a session there is nothing to exclude.
    const selfId = req.session?.userId ?? null;
    const filter = selfId ? { username, _id: { $ne: selfId } } : { username };
    const taken = await User.findOne(filter).lean();
    return res.json({ available: !taken });
  } catch {
    return res.status(500).json({ error: 'Check failed' });
  }
});

router.use(requireAuth);

function getSelfId(req) {
  return req.session?.userId ?? req.userId ?? req.user?._id ?? req.user?.id ?? null;
}

// If any listed user blocked the viewer, strip what the viewer may see:
// no photo, no presence, and a flag so the client can render the red
// "blocked" state. Applied server-side — never trust the client to hide.
function isBlockedBy(viewerId, u) {
  if (!viewerId || !u || !Array.isArray(u.blockedIds)) return false;
  return u.blockedIds.map(String).includes(String(viewerId));
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Profile/privacy changes must reach message peers instantly (no refresh):
// broadcast the author's current visible facts — name, bio, photoUrl and the
// privacy-governed presence fields — as one user:updated per peer. Peers who
// blocked the author are excluded exactly as the ones the author blocked:
// their fetches strip photo/presence (isBlockedBy), and a live broadcast
// must never leak what the per-direction stripping hides.
export async function broadcastProfileUpdate(authorId) {
  if (!authorId) return;
  const [pairs, author, blockers] = await Promise.all([
    Message.find({ $or: [{ sender: authorId }, { receiver: authorId }] })
      .select('sender receiver')
      .lean(),
    User.findById(authorId)
      // username rides the broadcast too — omitted here it would always
      // emit as an empty string and the client would never update handle.
      .select('name username bio photoUrl blockedIds showOnline showLastSeen lastSeenAt')
      .lean(),
    User.find({ blockedIds: authorId }).select('_id').lean(),
  ]);
  if (!author) return;
  const hidden = new Set((author.blockedIds || []).map(String));
  const blockedViewers = new Set((blockers || []).map((b) => String(b._id)));
  const peerIds = [
    ...new Set(
      (pairs || [])
        .map((m) => {
          const s = String(m.sender);
          const r = String(m.receiver);
          return s === String(authorId) ? r : s;
        })
        .filter((id) => id && !hidden.has(id) && !blockedViewers.has(id)),
    ),
  ];
  if (peerIds.length === 0) return;
  // Global presence across all instances (fresh DB read, never throws).
  const onlineSet = await freshPresenceIds([authorId]);
  const payload = {
    userId: String(authorId),
    name: author.name,
    username: author.username ?? '',
    bio: author.bio ?? '',
    photoUrl: author.photoUrl ?? null,
    showOnline: author.showOnline !== false,
    showLastSeen: author.showLastSeen !== false,
    online: author.showOnline !== false && onlineSet.has(String(authorId)),
    lastSeenAt: author.showLastSeen !== false ? author.lastSeenAt ?? null : null,
  };
  for (const pid of peerIds) emitToUser(pid, 'user:updated', payload);
}

router.put('/me', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    if (!selfId) return res.status(401).json({ error: 'Unauthorized' });
    const updates = {};
    if (req.body?.username !== undefined) {
      const username = String(req.body.username ?? '')
        .trim()
        .replace(/^@+/, '')
        .toLowerCase();
      if (!/^[a-z0-9_]{3,30}$/.test(username)) {
        return res.status(400).json({ error: 'Username must be 3-30 chars: letters, numbers and _' });
      }
      const taken = await User.findOne({ username, _id: { $ne: selfId } }).lean();
      if (taken) return res.status(409).json({ error: 'Username is already taken' });
      updates.username = username;
    }
    if (req.body?.name !== undefined) {
      const name = String(req.body.name ?? '').trim();
      if (!name) return res.status(400).json({ error: 'Name is required' });
      if (name.length > 80) return res.status(400).json({ error: 'Name is too long' });
      updates.name = name;
    }
    if (req.body?.bio !== undefined) {
      updates.bio = String(req.body.bio ?? '').slice(0, 120);
    }
    for (const key of ['showOnline', 'showLastSeen', 'readReceipts']) {
      if (req.body?.[key] !== undefined) {
        updates[key] = req.body[key] === true || req.body[key] === 'true';
      }
    }
    if (req.body?.email !== undefined) {
      const email = String(req.body.email ?? '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Enter a valid email address.' });
      }
      const taken = await User.findOne({ email, _id: { $ne: selfId } }).lean();
      if (taken) return res.status(409).json({ error: 'Email is already in use' });
      updates.email = email;
    }
    const user = await User.findByIdAndUpdate(selfId, updates, { new: true })
      .select('-passwordHash -resetTokenHash')
      .lean();
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    // Profile (name/username/bio) and privacy flips must reach peers
    // instantly (no refresh): one broadcast carrying the author's current
    // visible facts.
    if (
      updates.name !== undefined ||
      updates.username !== undefined ||
      updates.bio !== undefined ||
      updates.showOnline !== undefined ||
      updates.showLastSeen !== undefined
    ) {
      try {
        await broadcastProfileUpdate(selfId);
      } catch {
        /* best-effort: pollers converge anyway */
      }
    }
    return res.json({ user });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({ error: 'Username is already taken' });
    }
    return res.status(500).json({ error: 'Update failed' });
  }
});

router.get('/search', async (req, res) => {
  try {
    const q = String(req.query.q ?? '').trim();
    const selfId = getSelfId(req);
    const filter = {};
    if (q) {
      const rx = new RegExp(escapeRegExp(q), 'i');
      filter.$or = [{ name: { $regex: rx } }, { username: { $regex: rx } }];
    }
    if (selfId) filter._id = { $ne: selfId };
    const users = await User.find(filter)
      .limit(50)
      .select('_id name username bio photoUrl showOnline showLastSeen lastSeenAt blockedIds')
      .lean();
    // Global presence across all instances (fresh DB read, never throws).
    const onlineSet = await freshPresenceIds((users || []).map((u) => u._id));
    const out = (users || []).map((u) => {
      const blocked = isBlockedBy(selfId, u);
      return {
        id: String(u._id),
        _id: u._id,
        name: u.name,
        username: u.username,
        bio: u.bio ?? '',
        photoUrl: blocked ? null : (u.photoUrl ?? null),
        online: blocked ? false : (u.showOnline !== false && onlineSet.has(String(u._id))),
        lastSeenAt: blocked ? null : (u.showLastSeen !== false ? u.lastSeenAt ?? null : null),
        blockedByThem: blocked,
      };
    });
    return res.json(out);
  } catch (err) {
    return res.status(500).json({ error: 'Search failed' });
  }
});

// GET /presence — lightweight presence snapshot for my conversation
// peers: [{ id, online, lastSeenAt }]. Polled as a fallback so a missed
// socket event can never leave presence stale until refresh.
router.get('/presence', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    if (!selfId) return res.status(401).json({ error: 'Unauthorized' });
    const me = await User.findById(selfId).select('contacts').lean();
    const explicitContactIds = (me?.contacts || []).map(String);
    const pairs = await Message.find({
      $or: [{ sender: selfId }, { receiver: selfId }],
    })
      .select('sender receiver')
      .lean();
    const peerIds = [...new Set([
      ...explicitContactIds,
      ...(pairs || []).map((m) => {
        const s = String(m.sender);
        const r = String(m.receiver);
        return s === String(selfId) ? r : s;
      }),
    ].filter(Boolean))];
    if (!peerIds.length) return res.json([]);
    const users = await User.find({ _id: { $in: peerIds } })
      .select('_id showOnline showLastSeen lastSeenAt blockedIds')
      .lean();
    // Global presence across all instances (fresh DB read, never throws).
    const onlineSet = await freshPresenceIds(users.map((u) => u._id));
    return res.json(
      users.map((u) => {
        const blocked = isBlockedBy(selfId, u);
        return {
          id: String(u._id),
          online: blocked ? false : (u.showOnline !== false && onlineSet.has(String(u._id))),
          lastSeenAt: blocked ? null : (u.showLastSeen !== false ? u.lastSeenAt ?? null : null),
          blockedByThem: blocked,
        };
      }),
    );
  } catch {
    return res.status(500).json({ error: 'Failed to load presence' });
  }
});

router.get('/contacts', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    if (!selfId) return res.status(401).json({ error: 'Unauthorized' });

    const me = await User.findById(selfId).select('contacts').lean();
    const explicitContactIds = (me?.contacts || []).map(String);

    const pairs = await Message.find({
      $or: [{ sender: selfId }, { receiver: selfId }],
    })
      .select('sender receiver text fileName fileUrl createdAt read')
      .lean();

    const peerIds = [...new Set([
      ...explicitContactIds,
      ...(pairs || []).map((m) => {
        const s = String(m.sender);
        const r = String(m.receiver);
        return s === String(selfId) ? r : s;
      }),
    ].filter(Boolean))];

    if (peerIds.length === 0) return res.json([]);

    const [users, lastMsgs] = await Promise.all([
      User.find({ _id: { $in: peerIds } })
        .select('_id name username bio photoUrl showOnline showLastSeen lastSeenAt blockedIds')
        .lean(),
      Promise.all(
        peerIds.map((pid) =>
          Message.findOne({
            $or: [
              { sender: selfId, receiver: pid },
              { sender: pid, receiver: selfId },
            ],
            // A thread the viewer removed for themselves has no preview.
            deletedFor: { $ne: selfId },
          })
            .sort({ createdAt: -1 })
            .select('text fileName sender receiver createdAt read deletedForAll')
            .lean(),
        ),
      ),
    ]);

    // A peer who has visible messages OR is in my contacts list stays visible.
    const visiblePeerIds = peerIds.filter((pid, i) => {
      const hasMsg = Boolean(lastMsgs[i]);
      const isExplicit = explicitContactIds.includes(String(pid));
      return hasMsg || isExplicit;
    });
    if (visiblePeerIds.length === 0) return res.json([]);

    const unreadByPeer = new Map();
    await Promise.all(
      visiblePeerIds.map(async (pid) => {
        // Messages the viewer cleared (or removed) for themselves never count.
        const c = await Message.countDocuments({
          sender: pid,
          receiver: selfId,
          read: false,
          deletedFor: { $ne: selfId },
        });
        unreadByPeer.set(String(pid), c);
      }),
    );

    const lastByPeer = new Map();
    peerIds.forEach((pid, i) => lastByPeer.set(String(pid), lastMsgs[i] || null));

    const userById = new Map((users || []).map((u) => [String(u._id), u]));

    // Global presence across all instances (fresh DB read, never throws;
    // visiblePeerIds already excludes peers with no visible thread).
    const onlineSet = await freshPresenceIds(visiblePeerIds);

    const contacts = visiblePeerIds
      .map((pid) => {
        const u = userById.get(String(pid));
        if (!u) return null;
        const last = lastByPeer.get(String(pid));
        const unreadCount = unreadByPeer.get(String(pid)) ?? 0;
        const blocked = isBlockedBy(selfId, u);
        return {
          id: String(u._id),
          _id: u._id,
          name: u.name,
          username: u.username,
          bio: u.bio ?? '',
          photoUrl: blocked ? null : (u.photoUrl ?? null),
          online: blocked ? false : (u.showOnline !== false && onlineSet.has(String(u._id))),
          lastSeenAt: blocked ? null : (u.showLastSeen !== false ? u.lastSeenAt ?? null : null),
          blockedByThem: blocked,
          lastMessage: last
            ? {
                text: last.text ?? last.fileName ?? '',
                time: last.createdAt,
                createdAt: last.createdAt,
                sender: last.sender,
                // Preserved by the client preview: delete-for-everyone
                // placeholder shows even after a reload.
                deletedForAll: last.deletedForAll === true,
              }
            : null,
          unreadCount,
          unread: unreadCount,
        };
      })
      .filter(Boolean)
      .sort((a, b) => {
        const ta = a.lastMessage?.createdAt ? new Date(a.lastMessage.createdAt).getTime() : 0;
        const tb = b.lastMessage?.createdAt ? new Date(b.lastMessage.createdAt).getTime() : 0;
        return tb - ta;
      });

    return res.json(contacts);
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load contacts' });
  }
});

const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;

function targetIdFrom(req) {
  const raw = req.body?.userId ?? req.body?.id;
  if (raw == null) return null;
  const s = String(raw).trim();
  return OBJECT_ID_RE.test(s) ? s : null;
}

// POST /block { userId } — hide my photo/presence from them and stop
// receiving their messages. Notifies them live so their UI flips instantly.
router.post('/block', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    if (!selfId) return res.status(401).json({ error: 'Unauthorized' });
    const targetId = targetIdFrom(req);
    if (!targetId) return res.status(400).json({ error: 'userId required' });
    if (String(targetId) === String(selfId)) {
      return res.status(400).json({ error: 'You cannot block yourself' });
    }
    const target = await User.findById(targetId).select('_id').lean();
    if (!target) return res.status(404).json({ error: 'User not found' });
    await User.updateOne({ _id: selfId }, { $addToSet: { blockedIds: targetId } });
    emitToUser(targetId, 'user:blocked', { by: String(selfId) });
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Could not block user' });
  }
});

// POST /unblock { userId } — reverse of block; peer UI restores instantly.
router.post('/unblock', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    if (!selfId) return res.status(401).json({ error: 'Unauthorized' });
    const targetId = targetIdFrom(req);
    if (!targetId) return res.status(400).json({ error: 'userId required' });
    await User.updateOne({ _id: selfId }, { $pull: { blockedIds: targetId } });
    emitToUser(targetId, 'user:unblocked', { by: String(selfId) });
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Could not unblock user' });
  }
});

// POST /contacts { userId } — explicitly add a contact (strangers land
// in requests until added).
router.post('/contacts', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    if (!selfId) return res.status(401).json({ error: 'Unauthorized' });
    const targetId = targetIdFrom(req);
    if (!targetId) return res.status(400).json({ error: 'userId required' });
    if (String(targetId) === String(selfId)) {
      return res.status(400).json({ error: 'You cannot add yourself' });
    }
    const target = await User.findById(targetId).select('_id').lean();
    if (!target) return res.status(404).json({ error: 'User not found' });
    await User.updateOne({ _id: selfId }, { $addToSet: { contacts: targetId } });
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Could not add contact' });
  }
});

// DELETE /contacts/:id — remove from my contacts (thread removal is the
// separate DELETE /api/messages/thread/:id).
router.delete('/contacts/:id', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    if (!selfId) return res.status(401).json({ error: 'Unauthorized' });
    const id = String(req.params.id ?? '');
    if (!OBJECT_ID_RE.test(id)) return res.status(404).json({ error: 'User not found' });
    await User.updateOne({ _id: selfId }, { $pull: { contacts: id } });
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Could not remove contact' });
  }
});

// GET /:id — single profile with the same block visibility as search.
// Must stay after all named routes so 'block' etc. never match here.
router.get('/:id', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    if (!selfId) return res.status(401).json({ error: 'Unauthorized' });
    const id = String(req.params.id ?? '');
    if (!OBJECT_ID_RE.test(id)) return res.status(404).json({ error: 'User not found' });
    const u = await User.findById(id)
      .select('_id name username bio photoUrl showOnline showLastSeen lastSeenAt blockedIds')
      .lean();
    if (!u) return res.status(404).json({ error: 'User not found' });
    const blocked = isBlockedBy(selfId, u);
    // Global presence across all instances (fresh DB read, never throws).
    const onlineSet = await freshPresenceIds([u._id]);
    return res.json({
      user: {
        id: String(u._id),
        _id: u._id,
        name: u.name,
        username: u.username,
        bio: u.bio ?? '',
        photoUrl: blocked ? null : (u.photoUrl ?? null),
        online: blocked ? false : (u.showOnline !== false && onlineSet.has(String(u._id))),
        lastSeenAt: blocked ? null : (u.showLastSeen !== false ? u.lastSeenAt ?? null : null),
        blockedByThem: blocked,
      },
    });
  } catch {
    return res.status(500).json({ error: 'Failed to load user' });
  }
});

export default router;
