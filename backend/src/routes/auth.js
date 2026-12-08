import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Message from '../models/Message.js';
import { publicIdFromUrl } from './upload.js';
import { forceOfflineUser } from '../socket/chat.js';
import requireAuth from '../middleware/requireAuth.js';

const router = Router();

if (!process.env.GOOGLE_CLIENT_ID) {
  console.warn('Google sign-in is not configured (missing GOOGLE_CLIENT_ID in backend/.env).');
}

function toSafeUser(doc) {
  if (!doc) return null;
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const _pw = (obj.passwordHash && obj.passwordHash.length > 0) || (doc.passwordHash && doc.passwordHash.length > 0);
  obj.hasPassword = Boolean(_pw);
  delete obj.passwordHash;
  delete obj.resetTokenHash;
  return obj;
}

function normalizeEmail(email) {
  return String(email ?? '').trim().toLowerCase();
}

function normalizeUsername(username) {
  return String(username ?? '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidUsername(username) {
  return /^[a-z0-9_]{3,30}$/.test(username);
}

function hashResetToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// POST /register { name, username, email, password }
router.post('/register', async (req, res) => {
  try {
    const name = String(req.body?.name ?? '').trim();
    const email = normalizeEmail(req.body?.email);
    let username = normalizeUsername(req.body?.username);
    const password = String(req.body?.password ?? '');

    if (!name) return res.status(400).json({ error: 'Name is required' });
    if (name.length > 80) return res.status(400).json({ error: 'Name is too long' });
    if (!email || !isValidEmail(email)) return res.status(400).json({ error: 'Valid email is required' });
    if (!username) {
      // Username is chosen later on the username page: derive a unique
      // placeholder from the email local part so registration can succeed.
      const base = normalizeEmail(email)
        .split('@')[0]
        .replace(/[^a-z0-9_]/g, '')
        .slice(0, 20) || 'user';
      username = base.length >= 3 ? base : `user_${base}`;
      let suffix = 0;
      let candidate = username;
      while (await User.findOne({ username: candidate }).lean()) {
        suffix += 1;
        candidate = `${username}_${suffix}`.slice(0, 30);
      }
      username = candidate;
    }
    if (!isValidUsername(username)) {
      return res
        .status(400)
        .json({ error: 'Username must be 3-30 chars: letters, numbers and _' });
    }
    if (!password || password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    const existing = await User.findOne({
      $or: [{ email }, { username }],
    }).lean();
    if (existing) {
      const field = existing.email === email ? 'email' : 'username';
      return res.status(409).json({
        error: field === 'email' ? 'Email is already in use' : 'Username is already taken',
        field,
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({ name, username, email, passwordHash });

    req.session.userId = user._id;
    return res.status(201).json({ user: toSafeUser(user) });
  } catch (err) {
    if (err?.code === 11000) {
      const field = err?.keyValue && 'email' in err.keyValue ? 'email' : 'username';
      return res.status(409).json({
        error: field === 'email' ? 'Email is already in use' : 'Username is already taken',
        field,
      });
    }
    console.error('register error:', err);
    return res.status(500).json({ error: 'Registration failed' });
  }
});

// POST /login { email, password }
router.post('/login', async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const password = String(req.body?.password ?? '');

    if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });

    const user = await User.findOne({ email });
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    if (!user.passwordHash) {
      return res.status(401).json({ error: 'This account uses Google sign-in' });
    }

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

    req.session.userId = user._id;
    return res.json({ user: toSafeUser(user) });
  } catch (err) {
    console.error('login error:', err);
    return res.status(500).json({ error: 'Login failed' });
  }
});

// POST /google { credential } — Google Identity Services ID token.
// Requires GOOGLE_CLIENT_ID in backend/.env (else 501 with a clear message).
router.post('/google', async (req, res) => {
  try {
    const clientId = process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID;
    if (!clientId) {
      return res.status(501).json({ error: 'Google sign-in is not configured yet.' });
    }
    const credential = String(req.body?.credential ?? '');
    if (!credential) return res.status(400).json({ error: 'Google credential is required' });
    // Honest 503 (not a misleading 500/401) when the database is down:
    // the client shows "waking up" and retries once automatically.
    if (mongoose.connection?.readyState !== 1) {
      console.error('[Google Auth] MongoDB not connected:', {
        readyState: mongoose.connection?.readyState
      });

      return res.status(503).json({
        error: 'Service temporarily unavailable. Try again in a moment.'
      });
    }
    const { OAuth2Client } = await import('google-auth-library');
    const client = new OAuth2Client(clientId);
    // First verification on a freshly started server fetches Google's
    // public signing keys over HTTPS — that fetch can transiently fail or
    // time out on a slow network, and it previously surfaced as a confusing
    // failure even though a second attempt always succeeded. Retry once
    // before giving up; server-side latency only, never a double login.
    let ticket = null;
    let verifyErr = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
        verifyErr = null;
        break;
      } catch (err) {
        verifyErr = err;
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 700));
        }
      }
    }
    if (!ticket) throw verifyErr;
    const payload = ticket.getPayload() || {};
    if (!payload.sub || !payload.email) {
      return res.status(401).json({ error: 'Invalid Google credential' });
    }
    const googleId = String(payload.sub);
    const email = normalizeEmail(payload.email);
    let user = await User.findOne({ googleId });
    let isNew = false;
    if (!user) {
      user = await User.findOne({ email });
      if (user) {
        // Email already registered (password account or another Google
        // account): never silently link or open the old account. The owner
        // must log in with the original method instead.
        return res.status(409).json({
          error: 'This email is already registered. Log in with your password instead.',
          field: 'email',
        });
      } else {
        const base = email
          .split('@')[0]
          .replace(/[^a-z0-9_]/g, '')
          .slice(0, 20) || 'user';
        let username = base.length >= 3 ? base : `user_${base}`;
        let suffix = 0;
        let candidate = username;
        while (await User.findOne({ username: candidate }).lean()) {
          suffix += 1;
          candidate = `${username}_${suffix}`.slice(0, 30);
        }
        user = await User.create({
          name: String(payload.name || base).slice(0, 80),
          username: candidate,
          email,
          passwordHash: '',
          googleId,
          photoUrl: payload.picture ? String(payload.picture) : '',
        });
        isNew = true;
      }
    }
    req.session.userId = user._id;
    return res.json({ user: toSafeUser(user), isNew });
  } catch (err) {
    const msg = String(err?.message || err || '');
    console.error('google auth error:', msg || err);
    if (/expired|too late/i.test(msg)) {
      return res.status(401).json({ error: 'Google sign-in expired. Try again.' });
    }
    // Transient network/availability faults (Google key fetch, sockets,
    // DNS): answer the honest "waking up" 503 the client auto-retries,
    // instead of a misleading failure fixed only by a manual second try.
    if (
      /ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNRESET|ECONNABORTED|fetch failed|unable to obtain public keys|timeout|socket hang up|network/i.test(
        msg,
      )
    ) {
      return res.status(503).json({ error: 'Service temporarily unavailable. Try again in a moment.' });
    }
    if (/audience|recipient|client/i.test(msg)) {
      return res.status(401).json({ error: 'Google sign-in misconfigured. Check GOOGLE_CLIENT_ID.' });
    }
    return res.status(401).json({ error: 'Google sign-in failed. Try again.' });
  }
});

// POST /logout
router.post('/logout', (req, res) => {
  const uid = req.session?.userId;
  if (uid) {
    User.updateOne({ _id: uid }, { $set: { lastSeenAt: new Date() } }).exec().catch(() => {});
  }
  if (!req.session) return res.json({ ok: true });
  req.session.destroy((err) => {
    if (err) {
      console.error('logout error:', err);
      return res.status(500).json({ error: 'Logout failed' });
    }
    res.clearCookie('connect.sid', { path: '/' });
    return res.json({ ok: true });
  });
});

// GET /me
router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).lean();
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    const { passwordHash: _pw, resetTokenHash: _rt, ...safe } = user;
    // Plain visibility flag for dialog gating (delete needs a password /
    // change needs the current one; Google-only accounts report false
    // until they set one).
    return res.json({ user: { ...safe, hasPassword: Boolean(_pw) } });
  } catch (err) {
    console.error('me error:', err);
    return res.status(500).json({ error: 'Failed to load user' });
  }
});

// POST /forgot { email }
router.post('/forgot', async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email);
    if (email) {
      const user = await User.findOne({ email });
      if (user) {
        const token = crypto.randomBytes(32).toString('hex');
        user.resetTokenHash = hashResetToken(token);
        user.resetExpires = new Date(Date.now() + 60 * 60 * 1000);
        await user.save();
        const origin = process.env.CLIENT_URL
          || process.env.FRONTEND_URL
          || req.get('origin')
          || (req.headers['x-forwarded-host'] ? `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers['x-forwarded-host']}` : null)
          || 'http://localhost:5173';
        const base = String(origin).replace(/\/+$/, '');
        const resetUrl = `${base}/#/reset?token=${token}`;
        try {
          const { sendPasswordResetEmail } = await import('../config/mailer.js');
          const result = await sendPasswordResetEmail(email, resetUrl);
          if (!result.sent) {
            // Never write reset tokens to production logs.
            if (process.env.NODE_ENV !== 'production') {
              console.log(`[auth] password reset token for ${email}: ${token}`);
            } else {
              console.error('[auth] password reset email not sent:', result.reason || 'unknown reason');
            }
          }
        } catch (mailErr) {
          console.error('reset email error:', mailErr?.message || mailErr);
        }
      }
    }
    // Always return ok to avoid account enumeration.
    return res.json({ ok: true });
  } catch (err) {
    console.error('forgot error:', err);
    return res.json({ ok: true });
  }
});

// POST /reset { token, newPassword }
router.post('/reset', async (req, res) => {
  try {
    const token = String(req.body?.token ?? '').trim();
    const newPassword = String(req.body?.newPassword ?? '');

    if (!token) return res.status(400).json({ error: 'Reset token is required' });
    if (!newPassword || newPassword.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    const user = await User.findOne({
      resetTokenHash: hashResetToken(token),
      resetExpires: { $gt: new Date() },
    });
    if (!user) return res.status(400).json({ error: 'Invalid or expired reset token' });

    user.passwordHash = await bcrypt.hash(newPassword, 10);
    user.resetTokenHash = '';
    user.resetExpires = undefined;
    await user.save();

    return res.json({ ok: true });
  } catch (err) {
    console.error('reset error:', err);
    return res.status(500).json({ error: 'Password reset failed' });
  }
});

// POST /request-delete { email } — sends delete confirmation link to email
router.post('/request-delete', async (req, res) => {
  try {
    const selfId = req.session?.userId ?? req.userId;
    const email = normalizeEmail(req.body?.email);
    if (!email) {
      return res.status(400).json({ error: 'Please enter your email address' });
    }

    let user = null;
    if (selfId) {
      user = await User.findById(selfId);
      if (user && user.email.toLowerCase() !== email.toLowerCase()) {
        return res.status(400).json({ error: 'Entered email does not match your account email' });
      }
    }
    if (!user) {
      user = await User.findOne({ email });
    }

    if (user) {
      const token = crypto.randomBytes(32).toString('hex');
      user.deleteTokenHash = hashResetToken(token);
      user.deleteExpires = new Date(Date.now() + 60 * 60 * 1000);
      await user.save();

      const origin = process.env.CLIENT_URL
        || process.env.FRONTEND_URL
        || req.get('origin')
        || (req.headers['x-forwarded-host'] ? `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers['x-forwarded-host']}` : null)
        || 'http://localhost:5173';
      const base = String(origin).replace(/\/+$/, '');
      const deleteUrl = `${base}/#/delete-account?token=${token}`;

      try {
        const { sendDeleteAccountEmail } = await import('../config/mailer.js');
        const result = await sendDeleteAccountEmail(user.email, deleteUrl);
        if (!result.sent) {
          // Never write account-deletion tokens to production logs.
          if (process.env.NODE_ENV !== 'production') {
            console.log(`[auth] delete account token for ${user.email}: ${token}`);
          } else {
            console.error('[auth] account deletion email not sent:', result.reason || 'unknown reason');
          }
        }
      } catch (mailErr) {
        console.error('delete email error:', mailErr?.message || mailErr);
      }
    }

    return res.json({ ok: true, message: 'Delete confirmation email sent' });
  } catch (err) {
    console.error('request-delete error:', err);
    return res.status(500).json({ error: 'Could not send delete confirmation email' });
  }
});

// POST /confirm-delete { token } — executes permanent account deletion when link is clicked
router.post('/confirm-delete', async (req, res) => {
  try {
    const token = String(req.body?.token ?? '').trim();
    if (!token) return res.status(400).json({ error: 'Deletion token is required' });

    const user = await User.findOne({
      deleteTokenHash: hashResetToken(token),
      deleteExpires: { $gt: new Date() },
    });
    if (!user) {
      return res.status(400).json({ error: 'Invalid or expired account deletion link' });
    }

    // Collect every Cloudinary binary FIRST
    const linked = await Message.find({
      $or: [{ sender: user._id }, { receiver: user._id }],
    })
      .select('filePublicId')
      .lean();
    const destroyIds = [
      ...new Set((linked || []).map((m) => m.filePublicId).filter(Boolean)),
    ];
    const avatarId = user.photoPublicId || publicIdFromUrl(user.photoUrl);
    if (avatarId) destroyIds.push(avatarId);

    // Delete all messages and user document
    await Message.deleteMany({ $or: [{ sender: user._id }, { receiver: user._id }] });
    await User.deleteOne({ _id: user._id });

    // Clean up binaries
    try {
      if (destroyIds.length) {
        const { default: cloudinary } = await import('../config/cloudinary.js');
        for (const id of destroyIds) {
          try {
            await cloudinary.uploader.destroy(id);
          } catch {
            /* best-effort */
          }
        }
      }
    } catch {
      /* best-effort */
    }

    // Purge user sessions across all devices
    try {
      const hexId = String(user._id);
      await mongoose.connection.collection('sessions').deleteMany({
        $or: [
          { session: { $regex: `"userId":"${hexId}"` } },
          { 'session.userId': { $in: [hexId, new mongoose.Types.ObjectId(hexId)] } },
        ],
      });
    } catch {
      /* best-effort */
    }

    // Force offline in realtime
    try {
      forceOfflineUser(user._id);
    } catch {
      /* best-effort */
    }

    if (req.session) {
      req.session.destroy(() => {});
    }
    res.clearCookie('connect.sid', { path: '/' });
    return res.json({ ok: true });
  } catch (err) {
    console.error('confirm-delete error:', err);
    return res.status(500).json({ error: 'Could not delete the account. Try again.' });
  }
});

// DELETE /account — permanently deletes the signed-in account. Removes the
// user document, EVERY message this user ever sent or received (both sides
// of each conversation, including their base64 payloads), every Cloudinary
// binary behind those messages, the profile photo, every session of this
// user on every device, and their live presence. Everything is scoped to
// this one userId — no other user's account, document or message is ever
// touched. Password accounts must prove ownership; Google accounts have
// no local password and only need the dialog's confirm checkbox.
router.delete('/account', requireAuth, async (req, res) => {
  const selfId = req.session?.userId ?? req.userId;
  try {
    const user = await User.findById(selfId);
    if (!user) {
      // Session pointing at an already-deleted account: idempotent ok.
      return res.json({ ok: true });
    }
    const hasPassword = Boolean(user.passwordHash && user.passwordHash.length > 0);
    if (hasPassword) {
      const ok = await bcrypt.compare(String(req.body?.password ?? ''), user.passwordHash);
      if (!ok) return res.status(403).json({ error: 'Password is incorrect.' });
    }

    // Collect every Cloudinary binary FIRST: after the two deletions
    // below the public_ids would be unrecoverable.
    const linked = await Message.find({
      $or: [{ sender: user._id }, { receiver: user._id }],
    })
      .select('filePublicId')
      .lean();
    const destroyIds = [
      ...new Set((linked || []).map((m) => m.filePublicId).filter(Boolean)),
    ];
    const avatarId = user.photoPublicId || publicIdFromUrl(user.photoUrl);
    if (avatarId) destroyIds.push(avatarId);

    // The two authoritative deletions. If either fails, stop and report —
    // nothing half-done is returned as success.
    await Message.deleteMany({ $or: [{ sender: user._id }, { receiver: user._id }] });
    await User.deleteOne({ _id: user._id });

    // Everything below is best-effort and individually isolated: a single
    // failure never affects the others, and the deletion itself stands.
    try {
      if (destroyIds.length) {
        const { default: cloudinary } = await import('../config/cloudinary.js');
        for (const id of destroyIds) {
          try {
            await cloudinary.uploader.destroy(id);
          } catch {
            /* single-asset cleanup best-effort */
          }
        }
      }
    } catch {
      /* cloudinary cleanup best-effort */
    }
    try {
      // connect-mongo stores each session as a serialized string
      // ("{\"cookie\":…,\"userId\":\"…\"}") — stringify is the default and
      // this store configures nothing else — so the userId match rides
      // the string; the subdocument-shape variants below are
      // belt-and-braces in case storage ever changes shape. Scoped to
      // THIS user's sessions only (all devices), never anyone else's.
      const hexId = String(user._id);
      await mongoose.connection.collection('sessions').deleteMany({
        $or: [
          { session: { $regex: `"userId":"${hexId}"` } },
          { 'session.userId': { $in: [hexId, new mongoose.Types.ObjectId(hexId)] } },
        ],
      });
    } catch {
      /* sessions remain checked per-request: requireAuth 401s regardless */
    }
    try {
      forceOfflineUser(user._id);
    } catch {
      /* presence teardown best-effort */
    }

    // Logout equivalent for the final cookie: the row is already gone
    // from the store, so a destroy error changes nothing observable and
    // the response stays ok. requireAuth 401s any surviving cookie.
    return req.session.destroy((err) => {
      if (err) console.error('account destroy error:', err);
      res.clearCookie('connect.sid', { path: '/' });
      return res.json({ ok: true });
    });
  } catch (err) {
    console.error('account delete error:', err?.message || err);
    return res.status(500).json({ error: 'Could not delete the account. Try again.' });
  }
});

// POST /password { currentPassword, newPassword } — change (or, for
// Google-only accounts, set) the signed-in account's password. Password
// accounts must re-prove the current one; Google-only accounts (no
// passwordHash yet — the active session is the ownership proof) set their
// first one, and email+password login simply starts working for them via
// the normal login route. The session performing the change stays alive;
// every OTHER session of this user is signed out.
router.post('/password', requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.session.userId);
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    const current = String(req.body?.currentPassword ?? '');
    const next = String(req.body?.newPassword ?? '');
    if (!next || next.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }
    const hasPassword = Boolean(user.passwordHash && user.passwordHash.length > 0);
    if (hasPassword) {
      const ok = await bcrypt.compare(current, user.passwordHash);
      if (!ok) return res.status(403).json({ error: 'Current password is incorrect.' });
      if (next === current) {
        return res
          .status(400)
          .json({ error: 'New password must be different from the current password.' });
      }
    }
    // Register's exact hash convention (cost 10). A stale emailed reset
    // link can never be used after an intentional change here.
    user.passwordHash = await bcrypt.hash(next, 10);
    user.resetTokenHash = '';
    user.resetExpires = undefined;
    await user.save();

    // The performing session stays; all of this user's OTHER session rows
    // (every device) are wiped. Same scoped belt-and-braces shape as the
    // account-deletion route, minus the current session's own row.
    try {
      const hexId = String(user._id);
      await mongoose.connection.collection('sessions').deleteMany({
        _id: { $ne: req.session.id },
        $or: [
          { session: { $regex: `"userId":"${hexId}"` } },
          { 'session.userId': { $in: [hexId, new mongoose.Types.ObjectId(hexId)] } },
        ],
      });
    } catch {
      /* best-effort teardown: the password change itself stands; a
         surviving row would merely keep that other device signed in */
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('password change error:', err);
    return res.status(500).json({ error: 'Could not change the password. Try again.' });
  }
});

export default router;
