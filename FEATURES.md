# 💬 ChatConnect — Features, Services & How Everything Works

This document is the complete feature & architecture reference for ChatConnect: **every feature**, **every service**, **how each real-time mechanism works**, and **the database in full detail** — all sourced from this exact codebase (file references included).

> 📘 Looking for setup instructions (installation, accounts, credentials, `.env` files, run steps)? See **[README.md](./README.md)** — that is the step-by-step setup & run guide. This document explains *how the finished app works*.

---

## 0. High-level architecture

```
                       Browser (React 18 app, Vite dev server, http://localhost:5173)
                         │
      ┌──────────────────┼──────────────────────────────┐
      │ REST             │ Realtime                     │ Popups/scripts
      │ fetch('/api/…')  │ socket.io-client('/socket.io')│ Google Identity Services
      ▼                  ▼                              ▼
      ▐ Vite dev proxy (frontend/vite.config.js: /api and /socket.io → http://localhost:5000)
                                        │
                                        ▼
              Node.js server (Express + Socket.IO on the SAME HTTP server, :5000)
                ├── routes/auth.js      ──► users, sessions, password resets
                ├── routes/users.js     ──► profile, contacts, block, presence, search
                ├── routes/messages.js  ──► chat threads, attachments, file proxy
                ├── routes/upload.js    ──► profile photo (upload / remove)
                ├── socket/chat.js      ──► realtime hub (rooms, relays, presence)
                │   └── socket/bus.js   ──► cross-instance fanout bus (§5.5): ephemeral events, 300 ms poller
                │
                ├── MongoDB Atlas (Mongoose)          → collections: users, messages, sessions
                │                                     → realtime-only (no model): events (fanout bus, TTL 120 s) · presence (§4.4–4.5)
                ├── Cloudinary                        → attachments + profile photos
                ├── Gmail SMTP (nodemailer)           → password-reset emails
                └── google-auth-library               → verifies Google ID tokens
```

| Layer | Technology |
|---|---|
| Server | Node.js (ES Modules), Express, Socket.IO |
| Database | MongoDB Atlas via Mongoose; sessions via `express-session` + `connect-mongo` |
| Storage | Cloudinary (images via CDN; non-image binaries stored as base64 *inside* the message document) |
| Auth | Cookie sessions (`connect.sid`, 7 days), bcryptjs password hashing, Google Identity Services + `google-auth-library` |
| Email | nodemailer over Gmail SMTP (app password) |
| Frontend | React 18 (Vite), `socket.io-client`, `react-hot-toast`, custom CSS (no framework) |
| Cross-device | One shared backend also serves the built frontend (`frontend/dist`) — second devices open the backend URL directly (§13.4). **Mode A** — each laptop runs its own full copy (same folder, same Atlas DB) — is also fully live since the fanout bus (§5.5/§13.5), measured 0.13–0.53 s cross-instance |

**Code — the boot wiring, verbatim from `backend/src/index.js`:**

```js
// backend/src/index.js — middleware chain → routers → health → JSON catch-all
app.use(
  cors({
    origin: CLIENT_URL,
    credentials: true,
  })
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Attach MongoDB-backed session store
app.use(sessionMiddleware);

app.use('/api/auth', authRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/upload', uploadRoutes);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// Last resort: any error escaping the routes becomes JSON (never an HTML
// error page), so the client can show the real message instead of a
// generic "server error". Must stay after all routes.
app.use((err, _req, res, _next) => {
  console.error('unhandled error:', err?.message || err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Server error. Try again.' });
});

const httpServer = http.createServer(app);
```

```js
// backend/src/index.js — Socket.IO on the SAME http.Server + session handshake
export const io = new Server(httpServer, {
  cors: {
    origin: CLIENT_URL,
    credentials: true,
  },
});

io.use((socket, next) => {
  try {
    const res = socket.request?.res ?? {};
    sessionMiddleware(socket.request, res, (err) => {
      if (!err) {
        socket.handshake.session = socket.request.session;
      }
      next(err);
    });
  } catch {
    next();
  }
});

registerChatHandlers(io);
```

---

## 1. Master feature list

**A. Authentication & identity**
1. Email + password registration (username optional at signup — a unique placeholder is derived, the real one is chosen afterwards) — §6.1
2. Dedicated **username selection page** for new users, with live availability checking — §6.2
3. Email + password login with MongoDB-backed sessions — §6.3, §6.5
4. **Google Sign-In**: official popup button → server-verified ID token → find-or-create account, with the "email already registered" guard — §6.4
5. Logout (server session destroy + local state cleanup) — §6.6
6. **Forgot password** → reset link via Gmail SMTP (`sha256`-hashed 1-hour token, enumeration-safe), printed to the console when SMTP is not configured — §6.7
7. Protected routing: session-confirmed only, cached profile is a fast-paint cache that never grants access — §6.5

**B. Profile & privacy**
8. Edit **name** (≤80), **@username** (3–30 chars `a-z0-9_`, uniqueness + race-safe 409), **bio** (≤120) — §6.8
9. **Profile photo** upload (images only, ≤1 MB, old copy destroyed on replace) and **removal** (falls back to initials everywhere; survives re-login) — §6.9
10. **Live profile broadcast** (`user:updated`) — name/username/bio/photo/presence reach every message peer instantly, with double-direction blocked-peer exclusion — §6.8
11. Privacy toggles: **Show online** · **Show last seen** · **Read receipts** (per-user, `PUT /me`-persisted) — §6.10, §6.12
12. Toggle **Show online OFF** → you disappear from everyone's presence while remaining messageable — §5.2, §6.10
13. **Notification sound** on/off (WebAudio-generated chimes, no audio files) — §2.8, §6.21
14. **Dark mode** with persistence — §6.21

**C. Messaging**
15. 1:1 **text messages** (≤2000 chars) with optimistic send, in-flight lock and server reconcile — §6.11
16. **Live receiving** (`message:new` relay) with receive sound — §6.11
17. **Delivery ✓ / read ✓✓ receipts** — relay events + REST persistence, honoring the *reader's* receipts opt-out — §6.12
18. **Typing indicators** — §6.13
19. **Unread badges** (server-computed, respects deleted-for-me) — §6.14
20. **Edit** own text message (within 5 minutes, live relay, `editedAt`) — §6.15
21. **Delete for everyone** (sender-only; soft-delete placeholder; Cloudinary copy destroyed; relayed) — §6.16
22. **Delete for me** (per-message, hides only for the requester) — §6.16
23. **Remove chat** — whole thread flagged deleted-for-me, row hidden per-user, resurfaces on their next message — §6.17
24. **Remove contact** — contact entry removed + thread cleared + row hidden; their copy untouched — §6.17
25. **Chat list** = message peers from `GET /contacts`, newest-activity sorted, blocked fish-stripped, and peers with *no visible* messages omitted server-side — §6.14
26. Search typing reveals hidden chats; stranger's first message upserts the person live (message-request flow) — §6.14, §6.11
27. Thread history per conversation persisted and reloaded on open — §6.14

**D. Attachments & media**
28. Multi-file send (≤5 files, ≤10 MB each; images/PDF/ZIP/docs; `.exe/.js/.sh/.bat` are rejected) — **parallel** Cloudinary uploads, order preserved — §6.18
29. Images served from Cloudinary CDN; **non-image binaries stored as base64 inside the message document** (Cloudinary raw-delivery deny workaround) — §2.4, §4
30. **File proxy** `GET /api/messages/file/:id` — session-protected, serves correct MIME + inline disposition so previews/iframes work — §6.18
31. Full-size **media viewer** (lightbox) — §6.18

**E. Contacts & presence**
32. **Directory search** (name + @username regex, case-insensitive, excludes self, ≤20 hits) — §6.20
33. **Add contact** explicitly (`contacts[]` on the User document) / **Remove contact** — §6.19
34. **Presence**: global online/offline broadcasts, per-user rooms, multi-tab safe, 25 s heartbeats, ghost sweeper (45 s stale / 30 s sweep), `lastSeenAt` stamped into the database — §5.2, §6.10
35. `/api/users/presence` snapshot polled every 25 s so presence can never go stale until refresh — §5.2, §6.10
36. Deterministic avatar colors/initials (seeded from id + name) — §6.21

**F. Blocking**
37. **Block / Unblock** (server-enforced `blockedIds`, both directions instantly notified) — §6.19
38. Blocked peer: cannot message you (403), sees no photo/presence of yours (server strips fields everywhere) — §6.19
39. **Blocked contacts manager**: Settings → Blocked contacts (with count) → one-click **Unblock** — §6.19, §6.21

**G. Real-time plumbing**
40. Socket.IO **per-user rooms** (`user:{id}`) with session-shared handshake identity + `identify` fallback + re-identify on reconnect — §5.1
41. **Split model**: REST persists, sockets *relay* room-scoped (typing, receipts, edit/delete, profile, block/unblock) — §5.3
42. Server stamps every relayed payload with the true sender id (`fromId()`), ignoring client-sent ids — §5.3
43. Client-side **bridge pub-sub module**: lazy socket.io-client load, 17 mirrored event names, invisible-death guard — §5.4

**H. System & UX**
44. Toast notifications for saves/removals/errors/ticks — §6.21
45. Error taxonomy in `authService.req()`: offline ("Cannot reach the server…"), waking-up 503, body-less 500 treated as transport (backend unreachable — in dev the proxy answers 500 with an empty body), HTTP-status passthrough — §6.21
46. Health endpoint `GET /api/health` → `{"ok":true,"time":"…"}` — §9
47. Startup validation: missing required env → exit; missing optional env → warning lines — §9
48. One-time boot hygiene removes legacy `googleId:''` markers — §4

---

## 2. Services used

### 2.1 MongoDB Atlas (database)
- **Configured in** `backend/src/config/db.js` — `Mongoose.connect(MONGO_URI)`, logs `MongoDB Atlas connected`; called before the HTTP listener starts (`index.js`), and the server exits if `MONGO_URI`/`SESSION_SECRET` are missing.
- **What lives there** — `users`, `messages`, `sessions` created automatically on first use, plus the two realtime collections `events` (§4.4) and `presence` (§4.5) that the backend creates on the shared connection if absent (§4 covers every field; the two realtime ones have **no Mongoose model** — transport-only, disposable).
- **Where used from** — every route (`User`/`Message` models), the session store (below), the socket hub (presence snapshots, last-seen stamps) and the fanout bus (`socket/bus.js` — ephemeral `events`, fresh `presence` reads).

**Files:** `backend/src/config/db.js`, `backend/src/index.js`
**Code:**

```js
// backend/src/config/db.js — full file
import mongoose from 'mongoose';

const connectDB = async () => {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGO_URI / MONGODB_URI is not defined in environment variables');
  }
  await mongoose.connect(uri);
  console.log('MongoDB Atlas connected');
};

export default connectDB;
```

```js
// backend/src/index.js — startServer(): fail-fast env, then DB connect, then listen
const missing = [];
if (!process.env.MONGO_URI && !process.env.MONGODB_URI) missing.push('MONGO_URI');
if (!process.env.SESSION_SECRET) missing.push('SESSION_SECRET');
if (missing.length) {
  console.error(
    `Missing required env: ${missing.join(', ')}. Check backend/.env and restart the server.`,
  );
  process.exit(1);
}
```

### 2.2 Express + Socket.IO (one server)
- **Wired in `backend/src/index.js`**: `cors` (origin = `CLIENT_URL`, `credentials: true`) → `express.json()` / `urlencoded` → session middleware → `/api/auth`, `/api/users`, `/api/messages`, `/api/upload` routers → `GET /api/health` → **built-frontend serving** when `frontend/dist` exists (hashed static assets + no-store SPA fallback — never `/api`, never `/socket.io`, §13) → a last-resort error handler that always answers **JSON** (never an HTML error page).
- **Socket.IO** attaches to the *same* `http.Server` with identical CORS. A handshake middleware runs the session middleware *over the socket request* so `socket.handshake.session.userId` is available natively (§5.1).
- **Env**: `PORT` (default 5000), `CLIENT_URL` (default `http://localhost:5173`).

**Files:** `backend/src/config/session.js`, `backend/src/index.js`
**Code:**

```js
// backend/src/config/session.js — full file (this middleware IS the sessions collection)
import 'dotenv/config';
import session from 'express-session';
import MongoStore from 'connect-mongo';

const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'dev-chatconnect-secret-key-12345',
  resave: false,
  saveUninitialized: false,
  store: MongoStore.create({
    mongoUrl: process.env.MONGO_URI || process.env.MONGODB_URI,
    collectionName: 'sessions',
  }),
  cookie: {
    httpOnly: true,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  },
});

export default sessionMiddleware;
```

The Socket.IO handshake reusing this exact middleware (so sockets self-identify from the session — §5.1) is quoted **verbatim in §0 above**; the JSON catch-all handler is also quoted there.

### 2.3 Vite dev server & proxy (frontend)
- **`frontend/vite.config.js`** proxies `/api` and `/socket.io` to `http://localhost:5000`, port `5173`. That is why the browser can call same-origin `/api/...` with cookies, and why a backend that is down briefly answers as proxy errors — the first-login 500 explanation in README §13.

**Files:** `frontend/vite.config.js`
**Code:**

```js
// frontend/vite.config.js — full file
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:5000',
      '/socket.io': 'http://localhost:5000'
    }
  },
  build: {
    outDir: 'dist'
  }
});
```

### 2.4 Cloudinary (file & photo storage)
- **Configured in** `backend/src/config/cloudinary.js` from `CLOUDINARY_CLOUD_NAME`/`API_KEY`/`API_SECRET`.
- **Uploads stream from memory** (`multer.memoryStorage()` → `cloudinary.uploader.upload_stream`) — no temp files on disk.
- **Folders & ids** — attachments: folder `chatconnect`, `public_id` = `${Date.now()}_${fileIndex}_${filename.ext}` (the trailing extension inside the id is deliberate: delivery then serves the right MIME; the index disambiguates parallel uploads that share one `Date.now()`, with `overwrite:false`). Profile photos: folder `avatars`.
- **Deletes**: replacing/removing a profile photo and delete-for-everyone call `cloudinary.uploader.destroy(public_id)` best-effort (`photoPublicId` is stored on the user/message; a fallback parses it from the URL).
- **Notable constraint (documented in the Message schema):** this Cloudinary account denies delivery of `raw` resources, so **non-image files are stored as base64 in the message document** (`fileData`); images keep their CDN URL. MongoDB's 16 MB document cap comfortably holds a 10 MB file (~13.4 MB encoded).
- **PDF/ZIP**: the console setting **"Allow delivery of PDF and ZIP files"** (README §5) is required for attachment delivery of those types.

**Files:** `backend/src/config/cloudinary.js`, `backend/src/routes/messages.js`, `backend/src/models/Message.js`
**Code:**

```js
// backend/src/config/cloudinary.js — full file
import { v2 as cloudinary } from 'cloudinary';

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export default cloudinary;
```

```js
// backend/src/routes/messages.js — POST / (parallel attachment uploads + the deliberate public_id)
// Upload all files concurrently: the sequential loop made a multi-file
// send wait for (files × round-trip) before the peer got anything.
// Ordering is untouched — results are zipped back to the original index
// and every document below is still created in files[] order.
const uploads = await Promise.all(
  files.map((f, i) => {
    // All binaries live on Cloudinary (MongoDB stores metadata only):
    // the public_id keeps the original extension so delivery serves the
    // right MIME instead of octet-stream + forced download. The index is
    // part of the id because parallel starts share one Date.now(), and
    // overwrite:false requires a unique public_id per upload.
    const safeBase = String(f.originalname || 'file')
      .split(/[\\/]/)
      .pop()
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .slice(-80);
    const dotted = safeBase.includes('.') ? safeBase : `${safeBase}.bin`;
    return uploadBuffer(f.buffer, {
      resource_type: 'auto',
      folder: 'chatconnect',
      public_id: `${Date.now()}_${i}_${dotted}`,
      unique_filename: false,
      overwrite: false,
    }).then((uploaded) => ({ f, uploaded }));
  }),
);
```

```js
// backend/src/models/Message.js — the fileData field, with its own rationale
// Non-image files live here as base64: this Cloudinary account denies
// `raw` delivery (401 deny/ACL), so raw URLs could never be served.
// Images keep Cloudinary CDN URLs; base64 stays under the 16MB doc cap
// because uploads are capped at 10MB (~13.4MB encoded).
fileData: { type: String, default: '' },
```

### 2.5 Google Identity Services (frontend side)
- **`frontend/src/utils/googleIdentity.js`** loads `https://accounts.google.com/gsi/client` once from `VITE_GOOGLE_CLIENT_ID`, renders the official button (pixel-measured, `auto_select: false` so the account chooser always shows), and hands the returned **credential JWT** to the callback.
- If the client ID is missing, the button renders the polite "not configured" state — email+password is unaffected.

**Files:** `frontend/src/utils/googleIdentity.js`, `frontend/src/components/auth/GoogleAuthButton.jsx` (caller)
**Code:**

```js
// frontend/src/utils/googleIdentity.js — one-time GIS script load
export function loadGoogleIdentity() {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.google?.accounts?.id) return Promise.resolve(true);
  if (loadPromise) return loadPromise;
  loadPromise = new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(window.google?.accounts?.id));
    script.onerror = () => {
      loadPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });
  return loadPromise;
}
```

```js
// frontend/src/utils/googleIdentity.js — official button render (pixel-measured)
export function renderGoogleButton(element, { onCredential, onError, text } = {}) {
  const clientId = googleClientId();
  if (!clientId) return false;
  const id = window.google?.accounts?.id;
  if (!element || !id) return false;
  try {
    id.initialize({
      client_id: clientId,
      // No auto-select: the account chooser always appears explicitly.
      auto_select: false,
      callback: (response) => {
        if (response?.credential) onCredential?.(response.credential);
        else onError?.(new Error('Google sign-in was cancelled.'));
      },
    });
    // GIS only accepts pixels: measure the slot so the button matches the
    // full-width inputs (name/email/password) at any panel size.
    const width = Math.max(200, Math.min(500, Math.floor(element.clientWidth || 320)));
    element.replaceChildren();
    id.renderButton(element, {
      type: 'standard',
      theme: 'outline',
      size: 'large',
      text: text || 'signin_with',
      width,
    });
    return true;
  } catch {
    return false;
  }
}
```

### 2.6 google-auth-library (server side)
- **`routes/auth.js` — `POST /api/auth/google`**: constructs `OAuth2Client(clientId)` and calls `verifyIdToken({ idToken, audience })`.
  - The very first verification on a fresh server fetches Google's public signing keys over HTTPS and can transiently fail → the code **retries once after 700 ms**.
  - Error mapping: expired token → 401 "expired"; network/DNS/key-fetch faults → **honest 503 "waking up"** (the client auto-retries); audience/client mismatch → 401 "misconfigured".
- Requires `GOOGLE_CLIENT_ID` in `backend/.env` (501 with a clear message otherwise); also answers 503 while MongoDB is not yet connected.

**Files:** `backend/src/routes/auth.js` — `POST /google` (the 3. step below)
**Code:**

```js
// backend/src/routes/auth.js — verifyIdToken with the one 700 ms retry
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
```

### 2.7 Gmail SMTP via nodemailer (email sending)
- **`backend/src/config/mailer.js`**: lazy transporter — host defaults to `smtp.gmail.com:587`, `SMTP_SECURE` optional, `SMTP_PASS` spaces stripped automatically, sender defaults to `SMTP_USER` (or `SMTP_FROM`).
- **Verified at boot** (`verifyMailer()`): logs `Mailer: SMTP ready` / `SMTP not configured… will log to console`.
- 👉 Exactly one user-visible email: the password-reset mail (§6.7).

**Files:** `backend/src/config/mailer.js`
**Code:**

```js
// backend/src/config/mailer.js — lazy transporter (Gmail defaults, spaces stripped)
export function getMailer() {
  if (!smtpConfigured()) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT) || 587,
      secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
      auth: {
        user: process.env.SMTP_USER,
        pass: String(process.env.SMTP_PASS || '').replace(/\s+/g, ''),
      },
    });
  }
  return transporter;
}
```

```js
// backend/src/config/mailer.js — boot-time verification (called from index.js)
export async function verifyMailer() {
  const mailer = getMailer();
  if (!mailer) return { configured: false, missing: missingSmtpKeys() };
  try {
    await mailer.verify();
    return { configured: true, ok: true };
  } catch (err) {
    return { configured: true, ok: false, error: err?.message || String(err) };
  }
}
```

```js
// backend/src/config/mailer.js — the one user-visible email (password reset)
export async function sendPasswordResetEmail(to, resetUrl) {
  const mailer = getMailer();
  if (!mailer) return { sent: false, reason: 'unconfigured' };
  const from = process.env.SMTP_FROM || process.env.SMTP_USER;
  await mailer.sendMail({
    from,
    to,
    subject: 'Reset your ChatConnect password',
    text: `Reset your ChatConnect password (valid 1 hour): ${resetUrl}\n\nIf you did not request this, ignore this email.`,
    html: `<p>Reset your ChatConnect password (valid 1 hour):</p><p><a href="${resetUrl}">${resetUrl}</a></p><p>If you did not request this, ignore this email.</p>`,
  });
  return { sent: true };
}
```

### 2.8 WebAudio notification sounds (no audio assets)
- **`frontend/src/utils/sound.js`**: a shared `AudioContext` plays two synthesized tones — **send** = quick rising two-tone, **receive** = soft descending chime. Callers must honor the sound toggle (`chatconnect-sound`).

**Files:** `frontend/src/utils/sound.js`
**Code:**

```js
// frontend/src/utils/sound.js — the two synthesized tones (one AudioContext, no assets)
function tone(ctx, { freq, at, dur, gain = 0.08, type = 'sine' }) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
  g.gain.exponentialRampToValueAtTime(gain, ctx.currentTime + at + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + dur);
  osc.connect(g);
  g.connect(ctx.destination);
  osc.start(ctx.currentTime + at);
  osc.stop(ctx.currentTime + at + dur + 0.05);
}

export function playSend() {
  try {
    const ctx = getCtx();
    if (!ctx) return;
    tone(ctx, { freq: 660, at: 0, dur: 0.1 });
    tone(ctx, { freq: 880, at: 0.09, dur: 0.14 });
  } catch {
    /* audio unavailable */
  }
}

export function playReceive() {
  try {
    const ctx = getCtx();
    if (!ctx) return;
    tone(ctx, { freq: 880, at: 0, dur: 0.12, gain: 0.06 });
    tone(ctx, { freq: 659, at: 0.11, dur: 0.18, gain: 0.06 });
  } catch {
    /* audio unavailable */
  }
}
```

### 2.9 react-hot-toast (UI feedback)
- Toasts for saves ("Profile saved", "Username updated"), removals ("Contact removed"), failures ("Unblock saved on this device only. Is the server running?" and friends).

**Files:** `frontend/src/App.jsx` (toast surface), `frontend/src/components/settings/*` (dialog toasts)
**Code:**

```js
// frontend/src/App.jsx — the two shared toast surfaces every flow goes through
const showToast = (text) => {
  toast.success(text);
};

const showError = (text) => {
  toast.error(text);
};
```

```js
// frontend/src/App.jsx — sample usage: honest failure copy on a dead backend
showError('Message could not be sent. Is the server running?');
```

### 2.10 Browser localStorage (client persistence)
See the key catalog in §6.21 — identity fast-paint, dark/sound/side-panel, and **per-user** blocked & hidden-chats lists.

**Files:** `frontend/src/context/AuthContext.jsx` (the profile cache owner)
**Code:**

```js
// frontend/src/context/AuthContext.jsx — read/write the fast-paint cache
function loadCachedProfile() {
  try {
    const raw = localStorage.getItem(LS_PROFILE);
    if (raw === null) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    return null;
  } catch {
    return null;
  }
}

function cacheProfile(value) {
  try {
    if (value === null || value === undefined) {
      localStorage.removeItem(LS_PROFILE);
    } else {
      localStorage.setItem(LS_PROFILE, JSON.stringify(value));
    }
  } catch {
    /* storage unavailable */
  }
}
```

```js
// frontend/src/context/AuthContext.jsx — the fail-closed contract in one comment
export function AuthProvider({ children }) {
  // Fail closed: no user until the server confirms a session. The
  // localStorage copy is only a fast-paint read cache and never grants access.
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [serverUnreachable, setServerUnreachable] = useState(false);
```

---

## 3. File & folder map

### Backend (`backend/src/`)
| File | Purpose |
|---|---|
| `index.js` | Boot: env load, CORS/JSON/session middleware, routers, health, error catch-all, `http.Server` + Socket.IO with session handshake, DB connect, start, startup logging |
| `config/db.js` | `Mongoose.connect(MONGO_URI)` + "MongoDB Atlas connected" |
| `config/session.js` | `express-session` with `MongoStore` (collection **`sessions`**); cookie: `httpOnly`, `sameSite: lax`, 7-day maxAge, `secure` in production |
| `config/mailer.js` | nodemailer transporter, boot-time verify, password-reset email sender |
| `config/cloudinary.js` | Cloudinary SDK config from env |
| `middleware/requireAuth.js` | Session → `req.userId`; 401 JSON otherwise (with a self-diagnosing log for `/messages/file/` access) |
| `models/User.js` | The `users` collection schema (§4) |
| `models/Message.js` | The `messages` collection schema (§4) |
| `routes/auth.js` | register / login / google / logout / me / forgot / reset / `DELETE /account` (self-service deletion, §6.22) |
| `routes/users.js` | check-username (public) / PUT me / search / presence / contacts (GET, POST, DELETE) / block / unblock / GET :id — plus `broadcastProfileUpdate()` used across routes |
| `routes/messages.js` | thread GET / send POST / read / delete / edit / thread clear / file proxy |
| `routes/upload.js` | profile-photo POST + DELETE |
| `socket/chat.js` | Realtime hub: rooms, per-process presence map + sweeper, the Atlas `presence` row layer (`markVisible`/`markGone`/`markAllGone`/`freshPresenceIds`), `emitToUser`, all relay handlers — every fan-out also publishes to the bus (§5.5) |
| `socket/bus.js` | Cross-instance fanout bus (§5.5): publishes one ephemeral `events` doc per fan-out (server-assigned `_id`), 300 ms poller replays the OTHER instances' events to local sockets; fail-open, TTL 120 s, no new dependencies |

### Frontend (`frontend/src/`)
| File | Purpose |
|---|---|
| `main.jsx` | React root; loads `styles/global.css` |
| `App.jsx` | The dashboard: all chat/presence state (`people`, `history`, `unread`, `onlineIds`, `lastSeen`, `typingId`, `blocked`, `hiddenChats`, …), all live socket handlers, dialog orchestration, hash routing of pages |
| `routes/ProtectedRoute.jsx` | Session gate — no session → `#/login`; session but no username → `#/username` |
| `context/AuthContext.jsx` | **Fail-closed** session check via `GET /api/auth/me`; caches the fetched profile in LS strictly for fast paint |
| `context/ThemeContext.jsx` | Dark-mode + notification-sound toggles with `dark-setting` / `sound-setting` persistence and `body` class management |
| `context/ChatContext.jsx`, `services/messageService.js`, `data/mockContacts.js` | 🗄️ **Legacy pre-backend scaffolding** (seeded with mock contacts). `ChatProvider` still wraps the app and `useChat()` exists, but it has **no consumers** and touches no real state — kept in place, not part of the live data path |
| `services/authService.js` | `req()` error taxonomy + register/login/logout/`deleteAccount`/`changePassword`/googleAuth (4-attempt retry, ~5 s graded)/forgot/reset/me/`setUsername` |
| `socket/socket.js` | The realtime **bridge**: local pub-sub + lazy socket.io-client connect + event mirroring (§5.4) |
| `pages/*` | Loading / Login / Register / ChooseUsername / ForgotPassword / ResetPassword |
| `components/auth/*` | AuthForm (shared fields), GoogleAuthButton, PasswordInput |
| `components/chat/*` | ChatHeader, ChatWindow, MessageList, MessageBubble, MessageInput, TypingIndicator, ReadReceipt, MediaViewer |
| `components/settings/*` | SettingsModal (toggle + lists hub), ThemeToggle, NotificationToggle, BlockedContacts (+Unblock), BlockContactDialog, RemoveContactDialog, RemoveChatDialog, LogoutDialog, DeleteAccountDialog (§6.22), ChangePasswordDialog (§6.23) |
| `components/common/*` | PersonAvatar (initials/photo/presence dot), BrandLogo |
| `utils/*` | sound, initials, formatTime, formatFileSize, googleIdentity, mediaCache |
| `styles/*` | variables / global / common / dark-mode CSS |

---

## 4. The database in full — every collection and every field

Mongoose creates the schema-ed collections automatically; there are **five**: `users`, `messages`, `sessions` — plus the two realtime collections `events` (§4.4) and `presence` (§4.5), created by the running backend directly on the shared connection (`mongoose.connection.collection(...)`). Both are deliberately **not modeled**: transport-only and disposable by design.

### 4.1 `users` collection — `backend/src/models/User.js`

| Field | Type / constraints | Default | Who writes it | Who reads it (features) |
|---|---|---|---|---|
| `name` | String, required, trimmed, **≤80** | — | register, Google create, `PUT /me` | every surface (rows, headers, cards, broadcasts) |
| `username` | String, required, **unique index**, lowercase, trimmed, regex `^[a-z0-9_]{3,30}$` | — | registration placeholder derivation, `choose-username` page (`PUT /me`), profile editing | @handle display, search, checks, broadcast payload |
| `email` | String, required, **unique index**, lowercase, trimmed | — | register, Google create, `PUT /me` (optional change) | login lookup, Google email guard, reset |
| `passwordHash` | String | `''` | bcryptjs (cost 10) at register/reset | `POST /login` compare; **never serialized** (`toSafeUser`) |
| `googleId` | String, **sparse unique index** | unset (never `''`) | Google find-or-create | Google login lookup |
| `bio` | String, **≤120** | `''` | `PUT /me` | profile cards, broadcasts |
| `photoUrl` | String | `''` | profile-photo POST, Google (`payload.picture`), DELETE → `''` | avatars everywhere, broadcast payload |
| `photoPublicId` | String | `''` | profile-photo POST | photo *replace/remove* → Cloudinary `destroy()` |
| `resetTokenHash` | String | `''` | forgot (sha256 of the token) | reset lookup; cleared after use; never serialized |
| `resetExpires` | Date (or unset) | — | forgot (`now + 1h`) | reset expiry check |
| `lastSeenAt` | Date | — | socket sweeper/disconnect, `self-hide`, logout | "Active hh:mm" labels (only if `showLastSeen`) |
| `showOnline` | Boolean | `true` | `PUT /me` privacy toggle | shapes `online` in every response + socket visibility |
| `showLastSeen` | Boolean | `true` | `PUT /me` | shapes `lastSeenAt` exposure |
| `readReceipts` | Boolean | `true` | `PUT /me` | the **reader's** gate for read-marking (skips `POST /read` when off) |
| `blockedIds` | Array of ObjectId | `[]` | block / unblock | blocking enforcement + stripping + broadcast exclusion (§6.19) |
| `contacts` | Array of ObjectId | `[]` | add/remove contact (+ one-time migration of message peers) | "people I explicitly added" (strangers land in message requests) |
| `createdAt` / `updatedAt` | Date (timestamps) | auto | Mongoose | ordering, diagnostics |

Startup hygiene (`index.js`): `User.updateMany({ googleId: '' }, { $unset: { googleId: '' } })` — legacy empty markers would collide on the sparse unique index.

**Files:** `backend/src/models/User.js` (the schema above, verbatim)
**Code:**

```js
// backend/src/models/User.js — the whole userSchema
const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    username: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[a-z0-9_]{3,30}$/, 'Invalid username'],
    },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // Optional: Google sign-in users have no local password.
    passwordHash: { type: String, required: false, default: '' },
    // Sparse means "skip documents missing the field" — an explicit '' would
    // still be indexed and collide between password accounts. So this default
    // is deliberately undefined: password users leave the field unset,
    // leaving only real Google IDs in the unique index.
    googleId: { type: String, default: undefined, index: { unique: true, sparse: true } },
    bio: { type: String, default: '', maxlength: 120 },
    photoUrl: { type: String, default: '' },
    photoPublicId: { type: String, default: '' },
    resetTokenHash: { type: String, default: '' },
    resetExpires: { type: Date },
    lastSeenAt: { type: Date },
    showOnline: { type: Boolean, default: true },
    showLastSeen: { type: Boolean, default: true },
    readReceipts: { type: Boolean, default: true },
    // Users I blocked: they see no photo/presence of mine and get a
    // "blocked" state instead. Never exposed directly — only applied
    // server-side when shaping another user's view of me.
    blockedIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    // Users I explicitly added as contacts. Strangers (not in here) land
    // in message requests instead of straight into my chats.
    contacts: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  },
  { timestamps: true }
);

const User = mongoose.models.User || mongoose.model('User', userSchema);

export default User;
```

### 4.2 `messages` collection — `backend/src/models/Message.js`

A **document per message** (no thread list): the thread is derived from both participants.

| Field | Type / constraints | Default | Who writes it | Who reads it (features) |
|---|---|---|---|---|
| `sender`, `receiver` | ObjectId refs, required | — | POST / (both directions stored) | thread queries, direction |
| `text` | String, **≤2000** | `''` | POST / (if text), edit | bubbles, previews |
| `fileUrl` | String | `''` | attachment POST; `''` after delete-for-all | image rendering, file proxy fetch |
| `fileName` / `fileType` / `fileSize` | String / String / Number | `''` / `''` / `0` | attachment POST | download names, MIME choice, formatting |
| `filePublicId` | String | `''` | attachment POST | Cloudinary cleanup on delete-for-all |
| `fileData` | String — **base64 of non-image binaries** | `''` | attachment POST | full file access when a raw CDN URL can't exist (account denies `raw`); kept ≤16 MB doc cap |
| `read` | Boolean | `false` | `POST /read`, thread GET (marks incoming), auto-read when chat open | tick flips ✓ / ✓✓ |
| `deletedFor` | Array of ObjectId | `[]` | delete-for-me, thread clear (Remove chat/contact) | per-viewer hiding in thread GET, previews, unread counts, **visibility rule** |
| `deletedForAll` | Boolean | `false` | delete-for-everyone | placeholder rendering for both sides, file proxy 410, edit rejection |
| `editedAt` | Date | unset | edit | "(edited)" markers |
| `createdAt` / `updatedAt` | timestamps | auto | Mongoose | ordering, sorting |

**Index:** `{ sender: 1, receiver: 1, createdAt: 1 }` — direction-aware thread fetches and last-message lookups.

**Note:** `GET /api/messages/:userId` selects `-fileData`, so base64 binaries never travel in list/thread responses; they are only served through the file proxy (§6.18).

**Files:** `backend/src/models/Message.js` (the schema above, verbatim)
**Code:**

```js
// backend/src/models/Message.js — the whole messageSchema (doc per message, no thread list)
const messageSchema = new mongoose.Schema(
  {
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    receiver: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, default: '', maxlength: 2000 },
    fileUrl: { type: String, default: '' },
    fileName: { type: String, default: '' },
    fileType: { type: String, default: '' },
    fileSize: { type: Number, default: 0 },
    filePublicId: { type: String, default: '' },
    // Non-image files live here as base64: this Cloudinary account denies
    // `raw` delivery (401 deny/ACL), so raw URLs could never be served.
    // Images keep Cloudinary CDN URLs; base64 stays under the 16MB doc cap
    // because uploads are capped at 10MB (~13.4MB encoded).
    fileData: { type: String, default: '' },
    read: { type: Boolean, default: false },
    deletedFor: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    deletedForAll: { type: Boolean, default: false },
    editedAt: { type: Date },
  },
  { timestamps: true }
);

messageSchema.index({ sender: 1, receiver: 1, createdAt: 1 });

const Message = mongoose.models.Message || mongoose.model('Message', messageSchema);

export default Message;
```

### 4.3 `sessions` collection — `express-session` + `connect-mongo`
- `_id` = the (signed) value of cookie `connect.sid`; `session` object holds `{ cookie: {...}, userId: <ObjectId string> }`; `expires` = 7 days from creation.
- **Login/register/Google** set `req.session.userId`; **logout** destroys the session row and clears the cookie; login sessions therefore survive server restarts.
- **Socket.IO shares it**: `index.js` runs the session middleware over each socket handshake, so real-time can self-identify without the client passing ids (§5.1). Every REST route reads `req.session.userId` via `getSelfId()` / `requireAuth`.

**Files:** the defining code is quoted **verbatim in §2.2 above** — the same `sessionMiddleware` block *is* the `sessions` collection definition (`MongoStore` → `collectionName: 'sessions'`).

### 4.4 `events` collection — `backend/src/socket/bus.js` (ephemeral fanout bus)

The cross-instance fanout bus's queue (§5.5). Created by the bus module on its first ready tick via `mongoose.connection.collection('events')` — **no Mongoose model, disposable by design**. One document per cross-instance fan-out; a TTL index deletes each one ~2 minutes after `ts`.

| Field | Type | Written by | Meaning |
|---|---|---|---|
| `type` | `'emit'` · `'broadcast'` · `'presence:drop'` · `'user:killed'` | `publishRelay` / `publishBroadcast` / `publishPresenceDrop` / `publishUserKilled` | what the receiving instances must do (§5.5) |
| `event` / `rooms` / `payload` | String / `user:{id}` array / any | relay publishers | the exact event replayed into the named local rooms |
| `userId` / `socketId` | String | presence-drop / killed publishers | purge instructions — `socketId` may be `'*'` ("the whole slot") |
| `nodeId` | crypto UUID, one per process boot | every publish | receivers skip their OWN documents — the origin instance already emitted locally (exactly-once, no doubles) |
| `ts` | Date | every publish | TTL index `{ ts: 1, expireAfterSeconds: 120 }` (best-effort create, retried on the next tick) |
| `_id` | ObjectId assigned **by the shared mongod** | — | the publish sends a raw `insert` command **without `_id`**: the Node driver would otherwise generate ObjectIds client-side (per-process machine part), so same-second cross-process inserts could invert `_id` order and be skipped forever by the `_id > cursor` poll read. Server-assigned ⇒ `_id` order equals true insertion order across all writer processes |

### 4.5 `presence` collection — `backend/src/socket/chat.js` (global presence union)

Makes presence **cross-instance**: the per-process RAM maps (`onlineUsers`, §5.1) remain the *socket* truth, while this collection is the *global* truth any endpoint can read. Created by chat.js on the first presence write (both indexes created best-effort).

| Field | Type / constraints | Written by | Meaning |
|---|---|---|---|
| `userId` | String | `markVisible` (upsert) · `markGone` / `markAllGone` (delete) | the account |
| `nodeId` | String (UUID from `bus.js`) | `markVisible` | **which instance** holds the live slot — one row per instance-side slot, so the same person's several devices on several instances merge into one online union without flicker |
| `visible` | Boolean (`true` only) | `markVisible` | "this instance holds ≥1 online slot right now" |
| `seenAt` | Date | `markVisible` | freshness judge (reads require ≤ **45 s** old) *and* the TTL key (`{ seenAt: 1, expireAfterSeconds: 120 }`), so rows from a crashed instance die on their own |

Rules: attach stamps **immediately**; the ~25 s client pings re-stamp with a **≥20 s throttle** (`PRESENCE_STAMP_THROTTLE_MS`); detach / sweep / self-hide delete this instance's row; account deletion deletes every row for the id (`markAllGone`). A globally online user = ANY instance holding a `visible` row ≤ **45 s** old (`PRESENCE_FRESH_MS`). Indexes: unique `{ userId: 1, nodeId: 1 }` + TTL `{ seenAt: 1 }`. `freshPresenceIds()` is the single read (never throws) — used by `/presence`, `/search`, `/contacts`, `GET /:id` and `broadcastProfileUpdate` (§6.10).

### 4.6 Sample shapes
```json
// users
{ "_id": "…", "name": "Manomit", "username": "manomit", "email": "…@gmail.com",
  "passwordHash": "$2a$10$…", "googleId": null, "bio": "Hey there! I am using ChatConnect.",
  "photoUrl": "https://res.cloudinary.com/…/avatars/…", "photoPublicId": "avatars/…",
  "blockedIds": [], "contacts": [], "showOnline": true, "showLastSeen": true,
  "readReceipts": true, "lastSeenAt": "2026-10-31T09:12:00.000Z",
  "createdAt": "…", "updatedAt": "…" }

// messages  (a text message with a deleted-for-me event on one side)
{ "_id": "…", "sender": "…", "receiver": "…", "text": "Hi!", "read": true,
  "deletedFor": ["…viewerId…"], "deletedForAll": false, "editedAt": null,
  "createdAt": "…", "updatedAt": "…" }

// messages  (an attachment message; raw PDF → base64 in fileData)
{ "_id": "…", "sender": "…", "receiver": "…", "text": "",
  "fileUrl": "https://res.cloudinary.com/…/chatconnect/…", "fileName": "notes.pdf",
  "fileType": "application/pdf", "fileSize": 204800, "filePublicId": "chatconnect/…",
  "fileData": "JVBERi0xLjQK…", "read": false, "deletedFor": [], "deletedForAll": false }

// sessions
{ "_id": "s%3A…", "session": { "cookie": { "originalMaxAge": 604800000, "httpOnly": true, "path": "/" }, "userId": "…" }, "expires": "…" }

// events  (one per cross-instance fan-out; TTL-deleted ~120 s; no model)
{ "type": "emit", "event": "message:new", "rooms": ["user:…"], "payload": { "message": { "…": "…" }, "from": "…", "contactId": "…" },
  "nodeId": "582a6323-…", "ts": "2026-11-05T…", "_id": "…bson ObjectId assigned by the shared mongod…" }

// presence  (one row per instance-side slot; stale rows TTL out ~120 s)
{ "_id": "…", "userId": "…", "nodeId": "582a6323-…", "visible": true, "seenAt": "2026-11-05T…" }
```

**Field ↔ feature traceability (the short version):** `deletedFor` powers 22/23/25/19 · `deletedForAll` powers 21/30 · `read` powers 17/19 · `blockedIds` powers 37–39 · `contacts` powers 33 · the photo pair powers 9 · the reset pair powers 6 · privacy booleans power 11–13 · `lastSeenAt` powers the "Active …" label (34–35).

---

## 5. Real-time architecture

### 5.1 Connection, identity and rooms (`backend/src/socket/chat.js`)
- One Socket.IO server per app; every user joins **personal room `user:{id}`** — the unit of all fan-out.
- `onlineUsers` is a `Map<userId, Set<socketId>>` (multi-tab/multi-window safe: a user is online while *any* socket is attached).
- **Identity resolution order** for a new socket:
  1. the shared session (`socket.handshake.session.userId`) — reads the session *without* any client-sent id;
  2. `socket.handshake.auth.userId`;
  3. an explicit client `identify {userId}` (emitted after login, and **re-emitted automatically on every reconnect** by the bridge's `connect` handler).
- On attach, visibility is honored: `visibilityOf(userId)` reads `showOnline`; when the user chose to be invisible, the socket still **joins the room (stays messageable) but is not registered as online**.
- `attachUser` broadcasts `user:online {userId}` only when the first socket for that person connects (locally, and to every other backend instance); `detachSocket` (disconnect) broadcasts `user:offline {userId, lastSeenAt}` when the *last* socket leaves and stamps `lastSeenAt` into the DB. Both flips — and every relay (§5.3) — are **also** published to the cross-instance fanout bus (§5.5), and the attaching instance stamps its Atlas `presence` row (§4.5).

**Files:** `backend/src/socket/chat.js` (all helpers below), `backend/src/socket/bus.js` (cross-instance transport, §5.5), `backend/src/index.js` (quoted in §0 — the handshake that fills `socket.handshake.session`)
**Code:**

```js
// backend/src/socket/chat.js — the presence map + emitToUser used by REST routes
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
```

```js
// backend/src/socket/chat.js — session-derived identity (no client-supplied ids)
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
```

```js
// backend/src/socket/chat.js — attachUser: room join + first-socket-only online broadcast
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
```

```js
// backend/src/socket/chat.js — showOnline read fresh from the DB on every attach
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
```

```js
// backend/src/socket/chat.js — fromId(): the socket's own binding, never the client's word
const fromId = () =>
  socket.data?.userId != null
    ? String(socket.data.userId)
    : (authUserId ?? sessionUserId ?? null);
```

### 5.2 Presence lifecycle (online / offline / last seen)
- **Heartbeats:** each client emits `ping` (~25 s cadence); every message touches `lastPingAt`, and the ping also re-stamps the instance's Atlas `presence` row (§4.5) — throttled to ≥20 s between DB writes.
- **Ghost sweeper** (every 30 s): any online user whose sockets are all empty or whose last ping is **>45 s** old is removed and a `user:offline` broadcast + DB stamp happen even if no clean disconnect ever arrived (killed tabs, dead NAT).
- **Cross-instance truth (added 2026-11-05):** what REST routes report as `online` is `freshPresenceIds()` — a fresh read of the Atlas `presence` union (§4.5), i.e. *any* live instance holding the user. The sweep above, detach and self-hide also delete this instance's row and mirror the flip to the other instances via the bus; an instance still holding a live slot re-affirms `user:online` everywhere (§5.5).
- **Self-hide (`Show online OFF`):** the client emits the socket event `user:offline` — the server removes *its own socket's* id from the online set using the socket's own identity (**client payloads never choose who gets hidden**); toggle-ON re-attaches via a fresh `identify`.
- **Poll fallback:** `GET /api/users/presence` returns `{ id, online, lastSeenAt, blockedByThem }` for all message peers (blocked peers always `online:false/null`); the client polls every 25 s **and** on window focus, so one missed socket event can never leave presence stale until refresh.

**Files:** `backend/src/socket/chat.js` (sweeper + self-hide + the Atlas `presence` row layer), `backend/src/socket/bus.js` (cross-instance mirror, §5.5), `frontend/src/App.jsx` (heartbeat/poll/focus)
**Code:**

```js
// backend/src/socket/chat.js — the ghost sweeper: every 30 s, stale > 45 s
const lastPingAt = new Map();
const PRESENCE_STALE_MS = 45000;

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
```

```js
// backend/src/socket/chat.js — self-hide: identity from the socket itself,
// payload ids ignored (no client can hide anyone else)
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
```

```js
// frontend/src/App.jsx — heartbeat + 25 s snapshot poll + focus heal (one effect)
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
    window.removeEventListener('focus', onFocus);
  };
}, []);
```

### 5.3 The relay rule (REST persists, sockets relay)
Every *mutating* chat action goes through REST first (durable truth in MongoDB), then the client emits a relay event whose payload the server **re-stamps with the actual sender (`fromId()`)** before forwarding to the target user's room:

| Client emits (→ server) | Server forwards (to `user:{to}`) | Forwarded payload |
|---|---|---|
| `identify {userId}` | — (room join) | replies `identified {userId}` |
| `typing:start {to}` | `typing:start` | `{ from }` |
| `typing:stop {to}` | `typing:stop` | `{ from }` |
| `message:new {message, to}` | `message:new` | `{ message, from, contactId }` |
| `message:delivered {to}` | `message:delivered` | `{ by, from }` |
| `message:read {from}` | `message:read` | `{ by, from }` |
| `message:edited {to, id, text, editedAt}` | `message:edited` | `{ id, text, editedAt, from }` |
| `message:deleted {to, id, scope}` | `message:deleted` | `{ id, scope: 'me'\|'all', from }` |

**Server-initiated events** (no client trigger): `user:online {userId}` · `user:offline {userId, lastSeenAt}` · `user:updated {userId, name, username, bio, photoUrl, showOnline, showLastSeen, online, lastSeenAt}` (profile broadcast, §6.8) · `user:blocked {by}` · `user:unblocked {by}` (§6.19).

**Files:** `backend/src/socket/chat.js` (relay handlers), `frontend/src/App.jsx` (the client emit after POST success)
**Code:**

```js
// backend/src/socket/chat.js — message:new is relay-only: persistence already
// happened via POST /api/messages; here the payload is re-stamped with the
// true sender via fromId() and dropped into the recipient's room.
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
```

```js
// frontend/src/App.jsx — the send path emits the relay AFTER the 201 confirm;
// relaying the optimistic copy would send blob: URLs dead in any other browser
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
```

### 5.4 The client bridge (`frontend/src/socket/socket.js`)
- A **compatibility pub-sub**: `on/off/emit/getSocket/identify/connect/disconnect` over a local listener map, so App.jsx code never changes shape regardless of the network layer.
- The real `socket.io-client` is **lazily imported** (`@vite-ignore`); when it connects, `bridgeReal()` re-plays **17 mirrored event names** into the local bus — the exact list matters because a missing name silently kills that live feature:
  `message:new, message, message:delivered, message:read, message:edited, message:deleted, typing:start, typing:stop, typing, user:online, user:offline, user:updated, user:blocked, user:unblocked, presence, online, identified` (the shorter lowercase names are legacy aliases).
- `emit()` fans out locally **and** forwards to the real socket (so the relay events above reach the server).
- The `connect` handler re-identifies with the cached `userId` — after any server restart or reconnect, rooms and presence are restored without a user reload.
- **Invisible-death guard:** if `socket.io-client` ever fails to load, a console warning explains that live updates cannot arrive (emits stay in-memory).

**Files:** `frontend/src/socket/socket.js`
**Code:**

```js
// frontend/src/socket/socket.js — the bridge: mirror list + reconnect re-identify
function bridgeReal(r) {
  try {
    // Mirror every event the server emits (see backend/src/socket/chat.js)
    // into the local pub/sub using the SAME names App subscribes to.
    // Missing entries here silently kill that live feature, so keep this
    // list in sync with the server handlers.
    const mirrored = [
      'message:new',
      'message',
      'message:delivered',
      'message:read',
      'message:edited',
      'message:deleted',
      'typing:start',
      'typing:stop',
      'typing',
      'user:online',
      'user:offline',
      'user:updated',
      'user:blocked',
      'user:unblocked',
      'presence',
      'online',
      'identified',
    ];
    for (const event of mirrored) {
      r.on(event, (payload) => emitLocal(event, payload));
    }
    r.on('connect', () => {
      if (userIdCache) {
        try {
          r.emit('identify', { userId: userIdCache });
        } catch {
          // ignore
        }
      }
    });
  } catch {
    // ignore bridge errors
  }
}
```

```js
// frontend/src/socket/socket.js — the lazy singleton load of socket.io-client
function ensureReal() {
  if (real || realPromise || typeof window === 'undefined') return realPromise;
  try {
    realPromise = import(/* @vite-ignore */ 'socket.io-client')
      .then((mod) => {
        const io = mod.io || mod.default;
        if (typeof io !== 'function') return null;
        real = io('/', { path: '/socket.io' });
        bridgeReal(real);
        if (userIdCache) {
          try {
            real.emit('identify', { userId: userIdCache });
          } catch {
            // ignore
          }
        }
        return real;
      })
```

### 5.5 The cross-instance fanout bus — `backend/src/socket/bus.js` (added 2026-11-05)

ChatConnect backends can now run as **several independent processes against the same Atlas database** (Mode A in §13: each laptop runs its own full copy of this project) and stay realtime-consistent with **zero frontend changes and zero new dependencies**. The rule is **hybrid delivery**: the instance that received the action still emits locally at the call site (instant, unchanged), AND writes one transport document to the ephemeral `events` collection (§4.4); every OTHER instance's 300 ms poller reads it, skips documents stamped with its own `nodeId`, and replays the event to its local sockets. Deliveries are **exactly-once per instance**. The module is pure transport — `chat.js` hands it the local fan-out via `startBus(busDeliver)` at register time.

- **Fanout sites covered** — all seven relay handlers (typing ×2, `message:new`/`delivered`/`read`/`edited`/`deleted`), `emitToUser` (block/unblock notifications, `user:updated`), attach/detach presence flips, the ghost sweeper, self-hide, and account deletion (`user:killed` ⇒ every other instance purges its maps and force-closes that user's sockets). `publish()` is fire-and-forget and **fails open**: a dead bus costs only the cross-instance echo (local delivery already happened at the call site); publish errors surface once, throttled.
- **Global ordering** — inserts go out as a raw `insert` command **without `_id`**, so the shared mongod assigns the ObjectId (one server clock + counter): `_id` order equals insertion order across all writer processes and the `_id > cursor` poll read loses nothing. Driver-side ObjectId generation would have broken exactly this on same-second cross-process inserts. On boot the cursor starts at the newest existing `_id`, so pre-boot leftovers are never replayed.
- **Presence re-affirm** — the same account can be attached on two instances (two laptops, §13.5). When one side drops its last slot it broadcasts `user:offline`, but every instance still holding a live slot **re-affirms** `user:online` (locally and via the bus), so no peer stays flipped red by the other node's echo. REST reads take the other road: the shared `presence` rows via `freshPresenceIds()` (§4.5) — that is what `/presence`, `/search`, `/contacts`, `GET /:id` and `broadcastProfileUpdate` use now.
- **Measured (two live instances, :5000 + :5001, same DB):** `message:new` crossed in 133–336 ms, typing 68–315 ms, `user:online` 212–500 ms; drop → offline echo +245 ms, re-affirm +0 ms; a 20-message same-second cross-process burst **exactly-once, zero doubles, ≤526 ms**; both instances print `Realtime bus: poller ready (300 ms)`; zero error lines in both server logs.

**Files:** `backend/src/socket/bus.js` (transport), `backend/src/socket/chat.js` (publish call sites + presence rows)
**Code:**

```js
// backend/src/socket/bus.js — publish(): one ephemeral doc per cross-instance fan-out
function publish(type, body) {
  try {
    if (mongoose.connection.readyState !== 1) return; // still booting: nothing to fan out yet
    // IMPORTANT: the Node driver assigns ObjectIds CLIENT-side when _id is
    // absent — each backend process would stamp its own random machine
    // part, so same-second cross-process inserts could invert _id order
    // and be skipped forever by the `_id > cursor` read. Sending the
    // insert as a raw command WITHOUT _id makes the SHARED mongod assign
    // the ObjectId on a single server clock + counter, keeping the
    // `_id > cursor` read globally ordered and lossless everywhere.
    mongoose.connection.db
      .command({
        insert: EVENTS,
        documents: [{ ...body, type, nodeId: busNodeId, ts: new Date() }],
      })
      .then(() => {
        publishWasHealthy = true;
      })
      .catch(throttledPublishError);
  } catch (err) {
    throttledPublishError();
  }
}
```

```js
// backend/src/socket/chat.js — busDeliver: the local replay of OTHER instances' events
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
```

```js
// backend/src/socket/chat.js — freshPresenceIds: the global presence read all 5 REST sites use
export async function freshPresenceIds(userIds) {
  const set = new Set();
  try {
    const ids = [...new Set((userIds || []).map((v) => String(v)).filter(Boolean))];
    if (!ids.length || mongoose.connection.readyState !== 1) return set;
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
    /* degenerate to an empty set */
  }
  return set;
}
```

---

## 6. Feature deep-dives — how each one works

### 6.1 Registration — `POST /api/auth/register`
Flow: **name** (≤80) → **email** (normal lowercased, regex) → **username** (optional!) → **password ≥8**.
- If no username was provided, a **unique placeholder** is derived: the email's local-part filtered to `a-z0-9_` (≤20 chars) or `user`, then `_1`, `_2`… suffixes until free — registration can succeed even before the real username is chosen.
- Duplicate check `{$or: [{email}, {username}]}` → **409** with `field: 'email'|'username'`; a lost race surfaces via the Mongo **11000** duplicate-key code mapped the same way.
- `passwordHash = bcrypt.hash(password, 10)`; `User.create(...)`; **`req.session.userId` set immediately — registration logs the user in**; responds `{ user }` with `passwordHash`/`resetTokenHash` stripped (`toSafeUser`).

**Files:** `backend/src/routes/auth.js` — `POST /register`, `frontend/src/components/auth/AuthForm.jsx` (the form that calls it — see §12.2)
**Code:**

```js
// backend/src/routes/auth.js — username OPTIONAL: unique placeholder derivation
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
```

```js
// backend/src/routes/auth.js — duplicate check, auto-login, race-safe 11000 mapping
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
```

```js
// backend/src/routes/auth.js — the lost-race mapping (same shape as above)
if (err?.code === 11000) {
  const field = err?.keyValue && 'email' in err.keyValue ? 'email' : 'username';
  return res.status(409).json({
    error: field === 'email' ? 'Email is already in use' : 'Username is already taken',
    field,
  });
}
```

### 6.2 Username selection page
- Client sanitizes input to `a-z0-9_` (≤20 here); a static `TAKEN` set gives an instant first answer; then a **300 ms-debounced** server check with an out-of-order guard (only the latest query may set `remoteTaken`).
- Server `GET /api/users/check-username?username=…` is **public** (there is no user data to leak — boolean only) and **excludes the caller's own row** when a session exists, so a new account's own derived placeholder reads as available.
- Submit → `authService.setUsername()` → **`PUT /api/users/me {username}`** (the race-safe truth; see §6.8) → success marks the local `chatconnect-username-complete` and moves to the dashboard; a taken-on-submit 409 is surfaced inline.

**Files:** `backend/src/routes/users.js` (public check), `frontend/src/pages/ChooseUsernamePage.jsx` (debounce guard), `frontend/src/services/authService.js` (`setUsername`), `frontend/src/context/AuthContext.jsx` (post-register routing, §6.1)
**Code:**

```js
// backend/src/routes/users.js — the public availability route (must stay above requireAuth)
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
```

```js
// frontend/src/pages/ChooseUsernamePage.jsx — 300 ms debounce + out-of-order guard
const [remoteTaken, setRemoteTaken] = useState(false);
// Guards out-of-order availability responses: only the latest query
// may flip the taken flag, so a slow "taken" can never stick over a
// fresh "available" (or vice versa).
const checkRef = useRef(0);
useEffect(() => {
  setRemoteTaken(false);
  if (!name || name.length < 3 || TAKEN.has(name)) return undefined;
  let cancelled = false;
  const myCheck = ++checkRef.current;
  const timer = setTimeout(async () => {
    try {
      const res = await fetch(`/api/users/check-username?username=${encodeURIComponent(name)}`);
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!cancelled && myCheck === checkRef.current && data && data.available === false) {
        setRemoteTaken(true);
      }
    } catch {
      /* offline: local checks + submit 409 still protect */
    }
  }, 300);
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}, [name]);
```

### 6.3 Login — `POST /api/auth/login`
- Find by normalized email → 401 `Invalid credentials` (no user-existence hints).
- **If the account was created via Google** (`!passwordHash`) → 401 "This account uses Google sign-in" (method separation, no silent linking).
- `bcrypt.compare` → session `userId` set → `{ user }` (safe shape). Client caches the profile for the fast-paint LS cache and the dashboard loads.

**Files:** `backend/src/routes/auth.js` — `POST /login`
**Code:**

```js
// backend/src/routes/auth.js — the login core: method separation + generic 401s
const user = await User.findOne({ email });
if (!user) return res.status(401).json({ error: 'Invalid credentials' });
if (!user.passwordHash) {
  return res.status(401).json({ error: 'This account uses Google sign-in' });
}

const ok = await bcrypt.compare(password, user.passwordHash);
if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

req.session.userId = user._id;
return res.json({ user: toSafeUser(user) });
```

### 6.4 Google Sign-In — the whole chain
1. **Button:** `googleIdentity.js` renders the official GIS button (loaded script, measured pixels, `auto_select:false`).
2. **Client:** the popup returns a **credential JWT** → `authService.googleAuth()` → `POST /api/auth/google {credential}` with **4 attempts** (retrying 5xx/network faults after 800 ms, then 1600 ms, then 2600 ms — rides out a server restart window; find-or-create is idempotent so no double account is possible).
3. **Server:** unconfigured → **501**; MongoDB not ready → **503 "waking up"**; `verifyIdToken` with **one 700 ms retry** (Google signing-key fetch hiccups); audience/client mismatch → 401 "misconfigured"; expired → 401.
4. **Find-or-create:** by `googleId` → hit → login. Miss → **email lookup: if the email already has an account → 409 "This email is already registered. Log in with your password instead."** (never silently opens/links) → else **create** (name from payload ≤80, passwordHash `''`, `googleId`, `photoUrl` from the Google picture, placeholder username exactly like §6.1), `isNew: true` → GIS returns to the username page.
5. Session is set (same session, same cookie as password login).

**Files:** `frontend/src/services/authService.js` (client attempts), `frontend/src/utils/googleIdentity.js` (§2.5), `backend/src/routes/auth.js` — `POST /google` (verify = §2.6)
**Code:**

```js
// frontend/src/services/authService.js — 4 client attempts riding out a restart
let lastErr = null;
for (let attempt = 0; attempt < 4; attempt += 1) {
  try {
    const result = await req('/google', { method: 'POST', body: { credential } });
    const user = result && typeof result === 'object' && 'user' in result ? result.user : result;
    return { ok: true, user, isNew: result?.isNew === true, data: result };
  } catch (err) {
    lastErr = err;
    const retryable =
      err?.network === true ||
      err?.status === 500 ||
      err?.status === 502 ||
      err?.status === 503 ||
      err?.status === 504;
    if (!retryable || attempt === 3) throw err;
    await new Promise((r) => setTimeout(r, attempt === 0 ? 800 : attempt === 1 ? 1600 : 2600));
  }
}
throw lastErr;
```

```js
// backend/src/routes/auth.js — find-or-create with the email-collision guard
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
```

### 6.5 Sessions, `/api/auth/me` and protected routing
- `requireAuth`: no `session.userId` → 401 JSON (with a special diagnostic line for file-proxy URLs); otherwise `req.userId`.
- `GET /api/auth/me` (protected) returns the fresh user document minus secrets — **this is the source of truth** on every load.
- The response additionally carries **`hasPassword`** (`Boolean(passwordHash)`): one truth for both password gates — change/set from Settings (§6.23) and the delete-account proof (§6.22) — so a Google account that has set a password is gated correctly.
- `ProtectedRoute`: fetches `/api/auth/me`; no user → redirect `#/login`; user but **empty `username`** → redirect `#/username` (first-login exclusivity — Google's `isNew` flows here too).
- `AuthContext` is **fail-closed**: the LS `chatconnect-profile` copy may *paint* the cached identity but never grants access; it is removed on logout.

**Files:** `backend/src/middleware/requireAuth.js`, `backend/src/routes/auth.js` — `GET /me`, `frontend/src/routes/ProtectedRoute.jsx`
**Code:**

```js
// backend/src/middleware/requireAuth.js — full file
export const requireAuth = (req, res, next) => {
  if (!req.session?.userId) {
    // Self-diagnosing log for the file viewer: distinguishes "no session"
    // from anything else without logging PII or secrets.
    if (String(req.originalUrl || '').includes('/messages/file/')) {
      const hasCookie = Boolean(req.headers?.cookie);
      console.warn(
        `[auth] file access denied (no session). hasCookie=${hasCookie} url=${req.originalUrl.split('?')[0]}`,
      );
    }
    return res.status(401).json({ error: 'Unauthorized' });
  }
  req.userId = req.session.userId;
  return next();
};
```

```js
// backend/src/routes/auth.js — /me: fresh truth with secrets destructure-stripped
router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).lean();
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    const { passwordHash: _pw, resetTokenHash: _rt, ...safe } = user;
    return res.json({ user: safe });
  } catch (err) {
    console.error('me error:', err);
    return res.status(500).json({ error: 'Failed to load user' });
  }
});
```

```js
// frontend/src/routes/ProtectedRoute.jsx — the two redirects (no session / no username)
if (!user) {
  if (window.location.hash !== '#/login') {
    window.location.hash = '#/login';
  }
} else if (requireUsername && !user.username) {
  if (window.location.hash !== '#/username') {
    window.location.hash = '#/username';
  }
}
```

Frontend gate render: `{ if (loading) return null; if (!user) return null; if (requireUsername && !user.username) return null; return children; }` — same file.

### 6.6 Logout — `POST /api/auth/logout`
- Stamps `lastSeenAt` into the DB (so peers get a sensible "Active …" label), **`req.session.destroy()`**, `clearCookie('connect.sid')`; the client calls it best-effort (even offline), clears the LS profile cache, and redirects to `#/login`.

**Files:** `backend/src/routes/auth.js` — `POST /logout`, `frontend/src/services/authService.js` (`logout`)
**Code:**

```js
// backend/src/routes/auth.js — server-side session destruction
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
```

```js
// frontend/src/services/authService.js — best-effort client logout
export async function logout() {
  try {
    await req('/logout', { method: 'POST', body: {} });
  } catch {
    /* best-effort: still clear local state below */
  }
  try {
    localStorage.removeItem('chatconnect-profile');
  } catch {
    /* storage unavailable */
  }
  return { ok: true };
}
```

### 6.7 Forgot password & reset
- `POST /api/auth/forgot {email}`: token = `crypto.randomBytes(32).hex`, stored as a **sha256 hash** with `resetExpires = now + 1 h`; a reset URL `${FRONTEND_URL}/#/reset?token=…` is emailed via Gmail SMTP; **when SMTP is unconfigured the plain token is logged to the console** (`[auth] password reset token for …`) — a dev fallback keeping the flow testable; response is **always `{ok:true}`** to prevent account enumeration.
- The reset page posts `POST /api/auth/reset {token, newPassword}`: hash lookup + expiry window; new `bcrypt.hash` stored; token fields cleared. Passwords ≥8 chars.

**Files:** `backend/src/routes/auth.js` — `POST /forgot` + `POST /reset`, `backend/src/config/mailer.js` (`sendPasswordResetEmail` — quoted in §2.7 above)
**Code:**

```js
// backend/src/routes/auth.js — forgot: sha256 token, 1 h window, console fallback
if (user) {
  const token = crypto.randomBytes(32).toString('hex');
  user.resetTokenHash = hashResetToken(token);
  user.resetExpires = new Date(Date.now() + 60 * 60 * 1000);
  await user.save();
  const base = String(process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
  const resetUrl = `${base}/#/reset?token=${token}`;
  try {
    const { sendPasswordResetEmail } = await import('../config/mailer.js');
    const result = await sendPasswordResetEmail(email, resetUrl);
    if (!result.sent) {
      // SMTP not configured: dev fallback so the flow stays testable.
      console.log(`[auth] password reset token for ${email}: ${token}`);
    }
  } catch (mailErr) {
    console.error('reset email error:', mailErr?.message || mailErr);
  }
}
// Always return ok to avoid account enumeration.
return res.json({ ok: true });
```

```js
// backend/src/routes/auth.js — reset: consume hash+expiry, clear the token fields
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
```

### 6.8 Profile editing & the live `user:updated` broadcast
**`PUT /api/users/me`** accepts independent fields — `username` (normalize `@`-strip + lowercase + regex; `409 taken` — `$ne self` + duplicate-key map), `name` (required non-empty ≤80), `bio` (≤120), `email` (optional change with its own uniqueness), and the privacy booleans `showOnline` / `showLastSeen` / `readReceipts`; the fresh document is returned.
**Broadcast trigger:** whenever `name/username bio/privacy` was touched, `broadcastProfileUpdate(selfId)` runs:
1. fetch the author **fresh** (the select includes `username` — required so the payload can carry it),
2. collect peer ids from **all** message pairs (the chat graph),
3. **exclude peers in `author.blockedIds`** (I blocked them) **and peers who block the author** (they blocked me) — a two-direction leak-guard matching fetch-side stripping,
4. for every remaining peer emit to room `user:{peer}`:
   `user:updated { userId, name, username, bio, photoUrl, showOnline, showLastSeen, online, lastSeenAt }` — where `online`/`lastSeenAt` are already shaped by the author's own privacy flags.
**Client reception (App.jsx)** maps the event into the people list: name + recomputed initials + **seed color re-derivation** (`colorFor(id+name)`, matching any fresh load), `handle` = `'@'+username` (the one field every username surface reads), photo (a `null` clears back to initials), bio, presence fields per the author's flags. Row, chat header and profile card are all people-derived, so everything flips at once — no refresh.

**Files:** `backend/src/routes/users.js` (`broadcastProfileUpdate` — also invoked by `routes/upload.js`), `backend/src/routes/users.js` — `PUT /me` (the trigger), `frontend/src/App.jsx` (the `user:updated` handler)
**Code:**

```js
// backend/src/routes/users.js — peer collection with the two-direction block exclusion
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
```

```js
// backend/src/routes/users.js — the payload (privacy-shaped at the source) + per-peer emit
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
```

```js
// backend/src/routes/users.js — PUT /me: the trigger condition (profile or privacy touched)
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
```

```js
// frontend/src/App.jsx — reception: profile facts ride the same event, pill-by-pill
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
```

### 6.9 Profile photo — add / change / remove
- **`POST /api/upload/profile-photo`** (multer: **image mimes only, 1 file ≤1 MB**, memory): streams to Cloudinary folder `avatars`; **the previous copy is destroyed** (`photoPublicId`, with a URL-parse fallback); user fields saved; **`broadcastProfileUpdate`** pushes the new picture to peers instantly ("pollers converge anyway" as the fallback).
- **`DELETE /api/upload/profile-photo`**: destroys the stored copy (a Google-seeded picture without a public id is simply cleared), blanks `photoUrl`/`photoPublicId`, broadcasts — every surface shows initials again, **and the removal survives re-login** because photo seeding *only happens at account creation*.
- Errors are specific: `Image must be <= 1MB`, `Only image files allowed`, and a dedicated "Cloud storage is misconfigured…" 500 when Cloudinary env is missing.

**Files:** `backend/src/routes/upload.js` (multer config at the top of the file is quoted in §2.4's sibling — `image mimes only, 1 file`), plus the whole POST/DELETE handlers below
**Code:**

```js
// backend/src/routes/upload.js — POST /profile-photo: upload, destroy old, broadcast
router.post('/profile-photo', upload.single('photo'), async (req, res) => {
  try {
    const selfId = getSelfId(req);
    if (!req.file) return res.status(400).json({ error: 'photo required' });

    const user = await User.findById(selfId);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const uploaded = await uploadBuffer(req.file.buffer, { folder: 'avatars' });

    const oldPublicId = user.photoPublicId ?? publicIdFromUrl(user.photoUrl);
    if (oldPublicId) {
      try {
        await cloudinary.uploader.destroy(oldPublicId);
      } catch {
        /* ignore cleanup errors */
      }
    }

    user.photoUrl = uploaded.secure_url;
    user.photoPublicId = uploaded.public_id;
    await user.save();

    // Push the new picture to every message peer live on the shared
    // user:updated broadcast; viewers blocked in either direction are
    // excluded inside the helper, matching the fetch-side stripping.
    try {
      await broadcastProfileUpdate(selfId);
    } catch {
      /* best-effort: pollers converge anyway */
    }

    return res.json({ url: uploaded.secure_url, photoUrl: uploaded.secure_url });
```

```js
// backend/src/routes/upload.js — DELETE /profile-photo: initials everywhere, survives re-login
router.delete('/profile-photo', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    const user = await User.findById(selfId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!user.photoUrl) return res.json({ ok: true });
    const oldPublicId = user.photoPublicId ?? publicIdFromUrl(user.photoUrl);
    if (oldPublicId) {
      try {
        await cloudinary.uploader.destroy(oldPublicId);
      } catch {
        /* ignore cleanup errors */
      }
    }
    user.photoUrl = '';
    user.photoPublicId = '';
    await user.save();

    // Broadcast so every peer's picture slot flips to initials live.
    // Viewers blocked in either direction are excluded inside the helper.
    try {
      await broadcastProfileUpdate(selfId);
    } catch {
      /* best-effort: pollers converge anyway */
    }
    return res.json({ ok: true });
```

The `publicIdFromUrl(url)` fallback (parses a public id from a stored URL when `photoPublicId` is lost — Google-seeded pictures) lives at the top of this same file.

### 6.10 Presence & "Active …"
- Online = any live backend instance holds ≥1 attached socket for the user (client heartbeats, §5.2): endpoints read the Atlas `presence` union (§4.5) via `freshPresenceIds()` — global across all instances running this copy (§5.5), never a per-process RAM guess; otherwise `lastSeenAt` (stamped by sweeper/disconnect/self-hide/logout) renders as `Active hh:mm AM`.
- Two privacy gates, applied **server-side in every response shape**: `showOnline:false` → user never appears in the online set for others (and their socket self-hides per §5.2); `showLastSeen:false` → `lastSeenAt` is null in all payloads. A peer who blocked the viewer gets both nulled as well plus `blockedByThem` (§6.19).

**Files:** `backend/src/routes/users.js` — `GET /presence` (one of the four strip-aware shapes; search/contacts/`GET /:id` strip identically), `frontend/src/App.jsx` (the OFF-toggle self-hide)
**Code:**

```js
// backend/src/routes/users.js — GET /presence: privacy + block stripping applied server-side
router.get('/presence', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    if (!selfId) return res.status(401).json({ error: 'Unauthorized' });
    const pairs = await Message.find({
      $or: [{ sender: selfId }, { receiver: selfId }],
    })
      .select('sender receiver')
      .lean();
    const peerIds = [...new Set(
      (pairs || []).map((m) => {
        const s = String(m.sender);
        const r = String(m.receiver);
        return s === String(selfId) ? r : s;
      }).filter(Boolean),
    )];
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
```

```js
// frontend/src/App.jsx — Show online OFF: instant local disappearance + the self-hide emit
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
```

### 6.11 Chatting — sending and receiving text
**Send (A):**
1. Composer submit → `sendMessage()` with an **in-flight lock** (no double POSTs on Enter+click); a hidden chat is **unhidden locally immediately** (writing re-surfaces it, same as receiving).
2. Optimistic append + `playSend()`.
3. `POST /api/messages` (`multipart`: `receiverId`, `text`, optional `files`) → blocked by receiver? → **403 "You cannot message this user."** (checked from `receiver.blockedIds`); nothing to send → 400.
4. Server `Message.create({sender, receiver, text, read:false})`, responds `201` with the created docs; the client **reconciles** the optimistic copy against server ids/shapes.
5. The client emits `message:new {message, to}` → server relays `{ message, from, contactId: fromId }` into `user:{receiverId}` (relay-only; persistence already happened).

**Receive (B):** handler appends into B's thread state; a **stranger's first message** (id unknown) is **upserted live** via `refreshPerson(cid)` so the row exists without any refresh; typing indicator cleared; `playReceive()`; if the chat is closed → **unread badge+1 and a `message:delivered` ack** back to A (single check flips to grey double) — with receipts enabled; if the chat is **open** → instant `POST /api/messages/read` + `message:read` (§6.12).

**Files:** `backend/src/routes/messages.js` — `POST /` (validation + create), `frontend/src/App.jsx` — `sendMessage()` (+ the receive handler `handleIncoming`)
**Code:**

```js
// backend/src/routes/messages.js — POST /: receiver-blocked 403 + nothing-to-send 400
// Blocked by the receiver: refuse persistence so nothing is delivered.
// (Live relay never renders for them either — the blocker's client
// drops blocked senders, and the peer UI hides the composer.)
try {
  const receiver = await User.findById(receiverId).select('blockedIds').lean();
  if (
    receiver &&
    Array.isArray(receiver.blockedIds) &&
    receiver.blockedIds.map(String).includes(String(selfId))
  ) {
    return res.status(403).json({ error: 'You cannot message this user.' });
  }
} catch {
  /* fail open: the send below still validates everything else */
}
if (!text && files.length === 0) {
  return res.status(400).json({ error: 'text or files required' });
}
```

```js
// backend/src/routes/messages.js — POST /: the text document (read:false at birth)
if (text) {
  const doc = await Message.create({
    sender: selfId,
    receiver: receiverId,
    text,
    read: false,
  });
  created.push(doc);
}
```

```js
// frontend/src/App.jsx — sendMessage(): in-flight lock + unhide + optimistic append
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
```

```js
// frontend/src/App.jsx — sendMessage(): real multipart POST (blocked → surface 403)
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
```

```js
// frontend/src/App.jsx — handleIncoming (receive side): echo guard + stranger upsert + unhide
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
setTypingId((t) => (t === cid ? null : t));
if (soundRef.current) playReceive();
// A hidden chat that receives a message re-appears: surface
// the row before the badge lands so both appear together.
setHiddenChats((prev) =>
  prev.includes(String(cid)) ? prev.filter((x) => x !== String(cid)) : prev,
);
```

```js
// frontend/src/App.jsx — handleIncoming: closed chat → badge + delivered ack; open chat → instant read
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
```

### 6.12 Receipts — delivery ✓ and read ✓✓
- **Delivered:** receiver's client (chat closed, receipts allowed) emits `message:delivered {to}` → server relays `{by, from}` → sender marks those messages delivered.
- **Read:** receiver (chat open, receipts allowed) marks unread messages: `POST /api/messages/read {from}` → `updateMany({sender: pid, receiver: me, read: false}, {read:true})` — **gated by the *reader's* `readReceipts` setting: opted-out readers never mark, so senders never see ticks flip for them** — then emits `message:read {from}` → relay → sender's ticks flip.
- Opening a thread also persists the read flip server-side (`GET /api/messages/:userId` marks the peer's unread messages read before returning).

**Files:** `backend/src/routes/messages.js` — `POST /read` (server gate + `updateMany`), `frontend/src/App.jsx` (open-chat read marking on history load)
**Code:**

```js
// backend/src/routes/messages.js — POST /read: the READER's gate decides everything
router.post('/read', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    const peerId = req.body?.from ?? req.body?.senderId ?? req.body?.userId;
    if (!peerId) return res.status(400).json({ error: 'from required' });
    const me = await User.findById(selfId).select('readReceipts').lean();
    if (me && me.readReceipts === false) {
      return res.json({ ok: true, skipped: true });
    }
    await Message.updateMany(
      { sender: peerId, receiver: selfId, read: false },
      { $set: { read: true } },
    );
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Failed to mark read' });
  }
});
```

```js
// frontend/src/App.jsx — refreshActiveChat: server flags are authoritative, then notify live
setHistory((h) => ({ ...h, [id]: mapped }));
// Fresh server read flags are authoritative: badge clears only now.
setUnread((u) => ({ ...u, [id]: 0 }));
// Server marks peer messages read on history fetch; tell the peer
// so their ticks flip single -> double in realtime. Skipped when I
// disabled read receipts (my reads stay invisible).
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
  emitSocket('message:read', { from: id });
}
```

### 6.13 Typing indicators
- Composer input emits `typing:start {to}` / debounced `typing:stop {to}` → relayed `{from}` → receiver shows "typing…" only for the *currently open chat*, with **dedicated start/stop timers** (cleaned up with the dashboard) so a stuck indicator can never linger.

**Files:** `backend/src/socket/chat.js` (both relay handlers), `frontend/src/App.jsx` (reception with the 8 s failsafe)
**Code:**

```js
// backend/src/socket/chat.js — typing relays: re-stamped with fromId() like every relay
socket.on('typing:start', (payload = {}) => {
  const to = normalizeUserId(payload?.to);
  if (!to) return;
  const from = fromId();
  io.to(`user:${to}`).emit('typing:start', { from });
  publishRelay(`user:${to}`, 'typing:start', { from });
});

socket.on('typing:stop', (payload = {}) => {
  const to = normalizeUserId(payload?.to);
  if (!to) return;
  const from = fromId();
  io.to(`user:${to}`).emit('typing:stop', { from });
  publishRelay(`user:${to}`, 'typing:stop', { from });
});
```

```js
// frontend/src/App.jsx — reception: only for the current peer, clear + failsafe
offTStart = s.on('typing:start', (p) => {
  try {
    const cid = p && (p.contactId ?? p.fromId ?? p.senderId ?? p.userId ?? p.from);
    const id = cid && typeof cid === 'object' ? cid.id ?? cid._id : cid;
    if (id && !blockedRef.current.includes(id)) {
      setTypingId(id);
      // Failsafe: a lost typing:stop must never leave a stuck dot.
      if (typingTimer.current) clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(() => {
        setTypingId((t) => (t === id ? null : t));
      }, 8000);
    }
  } catch {
    /* ignore */
  }
});
offTStop = s.on('typing:stop', (p) => {
  try {
    const cid = p && (p.contactId ?? p.fromId ?? p.senderId ?? p.userId ?? p.from);
    const id = cid && typeof cid === 'object' ? cid.id ?? cid._id : cid;
    if (id) setTypingId((t) => (t === id ? null : t));
    else setTypingId(null);
  } catch {
    /* ignore */
  }
});
```

### 6.14 Unread counts & how the chat list is built — `GET /api/users/contacts`
The chat list is **message-graph-driven** (not `contacts[]`-driven):
1. peer ids = every distinct participant in my messages;
2. per peer: **last visible message** = latest thread message with `deletedFor ≠ me` (preview + `deletedForAll` preserved), and an **unread count** = their `read:false` messages with `deletedFor ≠ me`;
3. **visibility rule:** a peer whose *entire* visible thread is gone (they removed/cleared the chat, or every message is deleted-for-me) is **omitted — even when the endpoint returns for a fresh login on a different device/browser profile**; their next visible message resurfaces them naturally;
4. each row is **stripped by direction**: if the peer blocks me → `photoUrl:null, online:false, lastSeenAt:null, blockedByThem:true`;
5. sorted by last visible activity.
**Client construction:** each row becomes a `mapUser` person (id, name, `handle` `'@'+username`, deterministic `color` from id+name, initials); the preview seeds a one-message local history; unread maps row-by-row; `hiddenChats` filters rows out of the visible list **but typing a search still reveals hidden chats** (deliberate re-discovery path).

**Files:** `backend/src/routes/users.js` — `GET /contacts` (the whole construction, block by block below), `frontend/src/App.jsx` (`mapUser` — quoted in §6.21)
**Code:**

```js
// backend/src/routes/users.js — step 1: peer ids from my entire message graph
const pairs = await Message.find({
  $or: [{ sender: selfId }, { receiver: selfId }],
})
  .select('sender receiver text fileName fileUrl createdAt read')
  .lean();

const peerIds = [...new Set(
  (pairs || []).map((m) => {
    const s = String(m.sender);
    const r = String(m.receiver);
    return s === String(selfId) ? r : s;
  }).filter(Boolean),
)];

if (peerIds.length === 0) return res.json([]);
```

```js
// backend/src/routes/users.js — step 2: per-peer last VISIBLE message (deletedFor ≠ me)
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
```

```js
// backend/src/routes/users.js — step 3: THE visibility rule (removed chats never
// resurrect as empty rows on any fresh login / incognito / other device)
// A peer whose entire visible thread is gone — chat removed or every
// message cleared for me — must not resurrect as an empty row on the
// next load, wherever it happens (re-login, incognito, another device).
// The chat list is message-driven: their next visible message repeats
// them naturally, matching the remove-chat contract.
const visiblePeerIds = peerIds.filter((_pid, i) => Boolean(lastMsgs[i]));
if (visiblePeerIds.length === 0) return res.json([]);
```

```js
// backend/src/routes/users.js — step 4: unread counts over visible peers only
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
```

```js
// backend/src/routes/users.js — step 5: direction-aware row shaping + activity sort
// (presence: onlineSet = await freshPresenceIds(visiblePeerIds) — global union read, §4.5/§5.5)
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
```

### 6.15 Edit — `PUT /api/messages/:id {text}`
Only the **sender**, only for a **non-deleted-for-all** message, **text-only** (attachment messages are immutable), **within 5 minutes** of `createdAt`, text ≤2000. Sets `text` + `editedAt`. Client-side: apply locally, then relay `message:edited` → the peer's bubble updates live with the "(edited)" marker.

**Files:** `backend/src/routes/messages.js` — `PUT /:id` (server side), `frontend/src/App.jsx` (local apply + relay emit at the edit handler, ~line 1275: `emitSocket('message:edited', { to: activeIdRef.current, id, text: value, editedAt })`)
**Code:**

```js
// backend/src/routes/messages.js — every edit guard in order
router.put('/:id', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    const msg = await Message.findById(req.params.id);
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    if (String(msg.sender) !== String(selfId)) {
      return res.status(403).json({ error: 'Only the sender can edit' });
    }
    if (msg.deletedForAll) return res.status(400).json({ error: 'Message was deleted' });
    if (msg.fileUrl) return res.status(400).json({ error: 'Only text messages can be edited' });
    const ageMs = Date.now() - new Date(msg.createdAt).getTime();
    if (ageMs > 5 * 60 * 1000) {
      return res.status(400).json({ error: 'Messages can only be edited within 5 minutes' });
    }
    const text = String(req.body?.text ?? '').trim();
    if (!text) return res.status(400).json({ error: 'Text is required' });
    if (text.length > 2000) return res.status(400).json({ error: 'Text is too long' });
    msg.text = text.slice(0, 2000);
    msg.editedAt = new Date();
    await msg.save();
    return res.json({ ok: true, message: msg });
  } catch {
    return res.status(500).json({ error: 'Failed to edit message' });
  }
});
```

### 6.16 Delete — `DELETE /api/messages/:id {scope}`
- **`scope:'me'`** (sender or receiver): `deletedFor += me` — hides for that viewer only; the other side keeps everything.
- **`scope:'all'`** (sender only): `deletedForAll = true`, the Cloudinary copy is **destroyed** (best-effort), `fileUrl` cleared — both sides render the placeholder ("message deleted"); the file proxy answers **410** for it; editing it is rejected.
- Persistence is REST; the client then relays `message:deleted {id, scope, from}` so the peer's list updates live.

**Files:** `backend/src/routes/messages.js` — `DELETE /:id`, `frontend/src/App.jsx` (relay emit for `scope:'all'`)
**Code:**

```js
// backend/src/routes/messages.js — DELETE /:id: both scope branches
router.delete('/:id', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    const scope = req.body?.scope === 'all' ? 'all' : 'me';
    const msg = await Message.findById(req.params.id);
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    const isSender = String(msg.sender) === String(selfId);
    const isReceiver = String(msg.receiver) === String(selfId);
    if (!isSender && !isReceiver) return res.status(403).json({ error: 'Not allowed' });
    if (scope === 'all') {
      if (!isSender) return res.status(403).json({ error: 'Only the sender can delete for everyone' });
      msg.deletedForAll = true;
      if (msg.filePublicId) {
        try {
          const { default: cloudinary } = await import('../config/cloudinary.js');
          const cloud = cloudinary.default ?? cloudinary;
          await cloud.uploader.destroy(msg.filePublicId);
        } catch {
          /* file cleanup best-effort */
        }
      }
      msg.fileUrl = '';
      await msg.save();
      return res.json({ ok: true, scope: 'all' });
    }
    await Message.updateOne(
      { _id: msg._id },
      { $addToSet: { deletedFor: selfId } },
    );
    return res.json({ ok: true, scope: 'me' });
  } catch {
    return res.status(500).json({ error: 'Failed to delete message' });
  }
});
```

```js
// frontend/src/App.jsx — peer-side reception is scope:'all' only (per-viewer 'me'
// deletions need no relay; they hide only locally)
offDeleted = s.on('message:deleted', (p) => {
  try {
    const id = normalizeId(p && (p.id ?? p.messageId));
    if (!id || p?.scope !== 'all') return;
    applyRemoteDelete(id, 'all');
  } catch {
    /* ignore */
  }
});
```

### 6.17 Remove chat vs Remove contact (and the resurfacing contract)
- **Remove chat** (profile-card button → RemoveChatDialog): server `DELETE /api/messages/thread/:peerId` → *every* shared-thread message (both directions) gets `deletedFor: me` — my copy gone, theirs untouched — plus the row is hidden locally in `hiddenChats` right away.
- **Remove contact** (RemoveContactDialog): everything above **plus** `DELETE /api/users/contacts/:id` (pulls from `contacts[]`) and immediate local cleanup (person, history, unread, open chat/profile closed).
- **Resurface:** the peer's next visible message makes `lastMsgs[i] ≠ null` again → the row returns from the server (§6.14 rule 3), and the client also **un-hides on receiving (`message:new`) or on sending** — the dialog copy describes exactly this ("a new message from them brings the chat back").

**Files:** `backend/src/routes/messages.js` — `DELETE /thread/:peerId`, `frontend/src/App.jsx` (both confirm handlers), `frontend/src/components/settings/RemoveChatDialog.jsx` + `RemoveContactDialog.jsx` (the confirm dialogs that invoke them)
**Code:**

```js
// backend/src/routes/messages.js — the thread clear: whole shared thread deletedFor me
router.delete('/thread/:peerId', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    const peerId = String(req.params.peerId ?? '');
    if (!mongoose.Types.ObjectId.isValid(peerId)) {
      return res.status(404).json({ error: 'Conversation not found' });
    }
    await Message.updateMany(
      {
        $or: [
          { sender: selfId, receiver: peerId },
          { sender: peerId, receiver: selfId },
        ],
      },
      { $addToSet: { deletedFor: selfId } },
    );
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Could not remove conversation' });
  }
});
```

```js
// frontend/src/App.jsx — Remove contact: local cleanup + hide-on-disk + both DELETEs
const confirmRemoveContact = () => {
  const person = confirmRemove;
  if (!person) return;
  const id = person.id;
  const name = person.name;
  dropLocalThread(id);
  // Removed contacts must also stay hidden across reloads: the local
  // drop would otherwise resurrect the row on the next contacts load.
  // A new message from them still re-surfaces the chat.
  setHiddenChats((prevHidden) =>
    prevHidden.includes(String(id)) ? prevHidden : [...prevHidden, String(id)],
  );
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
```

```js
// frontend/src/App.jsx — Remove chat (keep contact): server-confirmed clear only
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
    setHiddenChats((prevHidden) => {
      const key = String(id);
      return prevHidden.includes(key) ? prevHidden : [...prevHidden, key];
    });
    if (String(activeIdRef.current) === String(id)) setActiveId(null);
    if (String(profileIdRef.current) === String(id)) setProfileId(null);
    showToast('Chat removed');
  })();
};
```

### 6.18 Attachments — the full pipeline
1. **Pick & send:** composer collects ≤5 files → the same `POST /api/messages` multipart (`multer`: 10 MB each, 5 files; **`.exe/.js/.sh/.bat` rejected** with a type-specific 400).
2. **Validation order:** receiver-blocked check → text-or-files → ext filter → then create.
3. **Upload:** a text message (if any) creates one doc, then **all files upload to Cloudinary in parallel** (`Promise.all` of `upload_stream`s; the index in the `public_id` keeps parallel events unique) and every doc is created **in `files[]` order** — attachments never shuffle.
4. **Document:** `fileUrl` (CDN secure URL), `fileName`, `fileType` (MIME), `fileSize`, `filePublicId`; **raw non-images additionally carry base64 in `fileData`** for delivery (§2.4).
5. **Receiving peer:** `message:new` relay delivers the message objects; the bubble shows the attachment preview.
6. **Full-size view:** the browser goes through **`GET /api/messages/file/:id`** — session-protected (`403` for strangers), `410` if deleted-for-all, then the backend **proxies the file**: fetches the Cloudinary URL, answers with the best MIME (`fileType` → upstream header → extension table → `application/octet-stream`) and **`Content-Disposition: inline`** + clean filename — that is why PDFs/images preview in-browser instead of forced octet-stream downloads.
7. **Deleting for everyone** destroys the Cloudinary copy and empties `fileUrl` (§6.16).

**Files:** `backend/src/routes/messages.js` (all four blocks), `frontend/src/components/chat/MediaViewer.jsx` (full-size view — detailed in §12.2)
**Code:**

```js
// backend/src/routes/messages.js — multer limits (top of file)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
});

const BLOCKED_EXTS = new Set(['.exe', '.js', '.sh', '.bat']);
```

```js
// backend/src/routes/messages.js — the extension blocklist check (per file)
for (const f of files) {
  const ext = path.extname(f.originalname || '').toLowerCase();
  if (BLOCKED_EXTS.has(ext)) {
    return res.status(400).json({ error: `File type ${ext} not allowed` });
  }
}
```

```js
// backend/src/routes/messages.js — parallel uploads, order preserved, docs in files[] order
// (the Promise.all block is quoted in full in §2.4 above)
const uploads = await Promise.all(
  files.map((f, i) => { … uploadBuffer(f.buffer, {…}) … }),
);
for (const { f, uploaded } of uploads) {
  const doc = await Message.create({
    sender: selfId,
    receiver: receiverId,
    text: '',
    fileUrl: uploaded.secure_url,
    fileName: f.originalname,
    fileType: f.mimetype,
    fileSize: f.size,
    filePublicId: uploaded.public_id,
    read: false,
  });
  created.push(doc);
}
```

```js
// backend/src/routes/messages.js — GET /file/:id: session check, 410, upstream fetch,
// best-MIME + inline disposition
router.get('/file/:id', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'File not found' });
    }
    const msg = await Message.findById(req.params.id).lean();
    if (!msg) return res.status(404).json({ error: 'File not found' });
    const isSender = String(msg.sender) === String(selfId);
    const isReceiver = String(msg.receiver) === String(selfId);
    if (!isSender && !isReceiver) return res.status(403).json({ error: 'Not allowed' });
    if (msg.deletedForAll) return res.status(410).json({ error: 'File was deleted' });
    if (!msg.fileUrl) return res.status(404).json({ error: 'No file attached' });
    const upstream = await fetch(msg.fileUrl);
    if (!upstream.ok) {
      return res.status(502).json({ error: 'Could not fetch file' });
    }
    const ext = String(msg.fileName || '').split('.').pop()?.toLowerCase() || '';
    const byExt =
      ext === 'pdf'
        ? 'application/pdf'
        : ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif'].includes(ext)
          ? `image/${ext === 'jpg' ? 'jpeg' : ext === 'svg' ? 'svg+xml' : ext}`
          : null;
    const contentType =
      msg.fileType || upstream.headers.get('content-type') || byExt || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${String(msg.fileName || 'file').replace(/["\r\n]/g, '')}"`);
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Length', buf.length);
    return res.send(buf);
  } catch {
    return res.status(500).json({ error: 'Failed to load file' });
  }
});
```

### 6.19 Blocking — end to end
- **`POST /api/users/block {userId}`:** self-block rejected → `User.updateOne($addToSet: blockedIds)`, then **`emitToUser(target, 'user:blocked', {by})`** — the blocked peer's UI flips instantly (tokens, stripped fields arrive at their next fetch: `photoUrl:null, online:false, lastSeenAt:null, blockedByThem:true` in **search, contacts, presence, thread GET and `GET /:id`**).
- **Messages:** the server **refuses persistence** (`POST /api/messages` → 403) when the receiver has the sender blocked; the sender's own client drops blocked senders' relays; the blocked peer's composer is hidden. On the blocker's side, blocked-person rows/profiles show a neutral "blocked" state instead of private data.
- **Profile broadcasts skip blocked pairs in both directions** (§6.8 step 3) — a blocked peer must never learn anything new about me live, exactly like a fresh fetch.
- **`POST /api/users/unblock {userId}`:** `$pull` + `user:unblocked {by}` → restoring is instantly visible to both.
- **Manager:** Settings → **Blocked contacts** (count shown) renders one row per blocked person with a one-click **Unblock** (with a visible toast when the network is down: "Unblock saved on this device only. Is the server running?").
- The client mirrors the block list locally per user (`chatconnect-blocked:{meId}`) even pushes it to the server once (migration), so UI state and server truth stay consistent across reloads.

**Files:** `backend/src/routes/users.js` (block/unblock + the strip shaping below), `frontend/src/App.jsx` (`confirmBlockContact` / `unblock` post to these routes; the live flips `user:blocked` / `user:unblocked` land in the `onBlockFlip` / `onUnblockFlip` handlers, which refresh the person instantly — App.jsx lines 936–959)
**Code:**

```js
// backend/src/routes/users.js — POST /block: persist + live notify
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
```

```js
// backend/src/routes/users.js — POST /unblock: reverse + restore-live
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
```

```js
// backend/src/routes/users.js — the helper + one strip shape (search; identical in all shapes)
// (presence: onlineSet = await freshPresenceIds((users || []).map((u) => u._id)) — global union read, §4.5/§5.5)
// If any listed user blocked the viewer, strip what the viewer may see:
// no photo, no presence, and a flag so the client can render the red
// "blocked" state. Applied server-side — never trust the client to hide.
function isBlockedBy(viewerId, u) {
  if (!viewerId || !u || !Array.isArray(u.blockedIds)) return false;
  return u.blockedIds.map(String).includes(String(viewerId));
}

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
```

```js
// backend/src/routes/messages.js — POST /: the blocked sender is refused persistence
try {
  const receiver = await User.findById(receiverId).select('blockedIds').lean();
  if (
    receiver &&
    Array.isArray(receiver.blockedIds) &&
    receiver.blockedIds.map(String).includes(String(selfId))
  ) {
    return res.status(403).json({ error: 'You cannot message this user.' });
  }
} catch {
  /* fail open: the send below still validates everything else */
}
```

### 6.20 Contacts — add, remove, directory
- **Directory search** `GET /api/users/search?q=` — case-insensitive regex on `name` **and** `username` (regex-escaped input), self excluded, ≤20 results, same privacy stripping; `"Add"` calls **`POST /api/users/contacts {userId}`** (`$addToSet contacts`, self-add 400, missing user 404); **remove** = `DELETE /api/users/contacts/:id` (`$pull`).
- Concept: `contacts[]` is the **explicit social graph**; the **chat list** is the **message graph** (§6.14). Strangers land in message requests: their first message still upserts the person live, but explicit adding keeps them permanently findable in the directory connect flow. `GET /api/users/:id` returns a single profile with identical stripping (route declared *after* all named sibling routes so `block`/`unblock`/`contacts` never fall into it).

**Files:** `backend/src/routes/users.js` (all three blocks below)
**Code:**

```js
// backend/src/routes/users.js — GET /search: escaped regex on name+username, self excluded
router.get('/search', async (req, res) => {
  try {
    const q = String(req.query.q ?? '').trim();
    if (!q) return res.json([]);
    const selfId = getSelfId(req);
    const rx = new RegExp(escapeRegExp(q), 'i');
    const filter = {
      $or: [{ name: { $regex: rx } }, { username: { $regex: rx } }],
    };
    if (selfId) filter._id = { $ne: selfId };
    const users = await User.find(filter)
      .limit(20)
      .select('_id name username bio photoUrl showOnline showLastSeen lastSeenAt blockedIds')
      .lean();
```
*(row shaping continues into the `isBlockedBy` mapping quoted in §6.19)*

```js
// backend/src/routes/users.js — POST /contacts: explicit add with self/missing guards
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
```

```js
// backend/src/routes/users.js — DELETE /contacts/:id: pull exactly one entry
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
```

Also in this file: `GET /:id` (the single-profile shape, declared **last** with the comment "Must stay after all named routes so 'block' etc. never match here") — its row object is identical to the search shape quoted in §6.19.

### 6.21 Client-side state, storage and settings surfaces
- **`localStorage` key catalog:**
  | Key | Owner | Content |
  |---|---|---|
  | `chatconnect-profile` | AuthContext | fast-paint cached profile (removed at logout; fail-closed) |
  | `chatconnect-dark` | App dark state | dark mode |
  | `chatconnect-sound` | App sound state | notification sound |
  | `chatconnect-side-collapsed` | Dashboard | collapsed left panel |
  | `chatconnect-blocked:{meId}` | Dashboard | per-user blocked list mirror |
  | `chatconnect-hidden-chats:{meId}` | Dashboard | per-user removed-chat rows (instant hide) |
  | `chatconnect-username-complete` | username page | local gate helper |
  | `dark-setting` / `sound-setting` | ThemeContext | the settings-modal toggler source |
- **Settings modal** (`SettingsModal.jsx`): theme toggle, **notification sound**, **read receipts**, the **Blocked contacts** entry (count in the label) opening the manager, and the **Change/Set password** row (label follows `hasPassword`) opening the password dialog (§6.23); **LogoutDialog** confirms session end, and **DeleteAccountDialog** (§6.22) confirms permanent account deletion; BlockContactDialog and the two Remove dialogs confirm their destructive flows, all styled against the app's danger/secondary palettes (dark mode included).
- **PersonAvatar** renders initials with the deterministic color, or the photo (`object-fit: cover` inside a pinned-grid circle) plus the presence dot for rows.
- **Toast/error surfaces** come from `react-hot-toast` + the shared `req()` taxonomy of `authService.js` (`Cannot reach the server…`, `Server is waking up. Try again in a moment.`, body-less 500 = transport (backend unreachable — the proxy's empty-body 500, never this app's own error), HTTP-status passthrough).
- The **window-focus heal** re-syncs presence and re-fetches the active thread/person, converging any state a missed event could leave — while the push path is designed to make that unnecessary (live-first, heal as safety net).

**Files:** `frontend/src/App.jsx` (state constants + person construction), `frontend/src/context/ThemeContext.jsx` (settings-modal keys)
**Code:**

```js
// frontend/src/App.jsx — the LS key constants (note: per-user keys suffix `:{meId}`)
const LS_BLOCKED = 'chatconnect-blocked';
const LS_DARK = 'chatconnect-dark';
const LS_SOUND = 'chatconnect-sound';
const LS_PROFILE = 'chatconnect-profile';
const LS_HIDDEN = 'chatconnect-hidden-chats';
```

```js
// frontend/src/App.jsx — the safe JSON helpers behind every key above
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
```

```js
// frontend/src/App.jsx — deterministic avatar color (seeded from id + name)
const PALETTE = ['#DDEEEB', '#e6e9f5', '#dceee9', '#f3e8db', '#e3dff3', '#d9edf2', '#f0e2d2'];

function colorFor(seed) {
  const s = String(seed ?? '');
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
```

```js
// frontend/src/App.jsx — mapUser: every server row / relay payload becomes this person shape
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
```

Supporting utils called here: `initialsFor` (`frontend/src/utils/initials.js`), `playSend`/`playReceive` (`frontend/src/utils/sound.js`, quoted in §2.8), the socket wrapper `emitSocket` (`App.jsx`, quoted in §12.2). The **ThemeContext** stores its own `dark-setting` / `sound-setting` keys — `frontend/src/context/ThemeContext.jsx`, quoted in §12.2.

---

### 6.22 Account deletion (self-service) — `DELETE /api/auth/account`

Any signed-in user can **permanently delete their own account** from the dashboard: profile menu → **`⚠ Delete account`** (placed between *Settings* and *Log out*, with its own `.menu .delete` palette rules for light and dark, no divider of its own) → the **`DeleteAccountDialog`** confirmation (id-scoped `#delete-account-dialog` CSS in `components/settings/`, mirroring `LogoutDialog`'s values). Every open resets to a fresh slate — password cleared, checkbox unticked, busy flag and inline error reset.

- **Two gates, enforced at both ends.** Every account must tick *"I understand everything will be removed permanently."* **Password accounts additionally type their password**, which the **server** bcrypt-compares `(403 'Password is incorrect.')` — a wrong answer deletes nothing. **Google-only accounts without a password** confirm with the checkbox alone. The gate reads `needsPassword = me.hasPassword` (§6.23), not `!me.googleId`: a Google account that **set a password in Settings** has a `passwordHash` and must re-prove it, exactly like a registered account. The `/me` identity map in `App.jsx` carries `googleId` **and** `hasPassword`.

```js
// backend/src/routes/auth.js — DELETE /account: requireAuth + ownership gate (idempotent, password check)
router.delete('/account', requireAuth, async (req, res) => {
  const selfId = req.session?.userId ?? req.userId;
  try {
    const user = await User.findById(selfId);
    if (!user) {
      // Session pointing at an already-deleted account: idempotent ok.
      return res.json({ ok: true });
    }
    if (user.passwordHash) {
      const ok = await bcrypt.compare(String(req.body?.password ?? ''), user.passwordHash);
      if (!ok) return res.status(403).json({ error: 'Password is incorrect.' });
    }
```

- **Definitive ordering.** (1) collect every Cloudinary public_id **first** — message attachments (`filePublicId`, §4.2) plus the profile photo (`photoPublicId`, falling back to `publicIdFromUrl`, now exported from `upload.js` for reuse); after the deletions those ids are unrecoverable. (2) delete every message this user sent or received. (3) delete the user document — the two authoritative steps; if either throws, the route answers `500 'Could not delete the account. Try again.'` and presents nothing as done. (4) everything after is **best-effort and individually isolated**: one step failing never blocks the others, and the deletion itself stands.

```js
// backend/src/routes/auth.js — asset collection BEFORE the two authoritative deletions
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
```

- **What peers see:** their visible rows collapse without any new socket event — §6.14's visibility rule only surfaces peers *with visible messages*, and both directions are gone, so the chat list row vanishes on their next load/focus heal. That is deliberate: no invented event, nothing routed at anyone else. `refreshPerson` answers `null` for a 404, so a deleted profile can never build a ghost row.

- **What every other device of this user sees:** all of **this user's** session rows are wiped, so their other windows/devices `401` on the next authed fetch. The wipe rides connect-mongo's default `stringify: true` storage (each row is a `session: "<JSON string>"`, §4.3), matched on the serialized `"userId":"<hex24>"` plus subdocument-shape variants as belt-and-braces — scoped to this one id only.

```js
// backend/src/routes/auth.js — best-effort step 1: destroy every linked Cloudinary asset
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
```

```js
// backend/src/routes/auth.js — best-effort step 2: wipe ALL of this user's session rows (every device)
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
```

```js
// backend/src/routes/auth.js — best-effort steps 3+4: live presence, then the answering cookie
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
```

- **Live presence** uses the exported `forceOfflineUser(userId)` helper in `chat.js`: the presence maps are purged **first** (so the force-close below emits no duplicate), every socket in `user:{id}` is force-disconnected (a stale client can never linger as online), the **existing** `user:offline {userId, lastSeenAt}` broadcast (§5.2) fires once, every `presence` row for the account drops (`markAllGone`) and the same teardown is **published to the bus** (`user:killed`) so backends on other machines drop the account instantly too — no new client event type.

```js
// backend/src/socket/chat.js — forceOfflineUser (server-authoritative teardown, from REST routes)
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
```

- **Two one-line-class guards prevent ghosts after deletion.** A socket `identify` for a missing user must not broadcast a `user:online`, and a message to a deleted account must not resurrect a doomed chat row (which would also re-surface on the sender's side via the resurfacing contract, §6.17):

```js
// backend/src/socket/chat.js — visibilityOf: a missing user attaches invisibly (no user:online)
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
```

```js
// backend/src/routes/messages.js — POST /: persistence refused for deleted/unknown receivers
    try {
      const receiver = await User.findById(receiverId).select('blockedIds').lean();
      if (!receiver) {
        // Deleted or unknown account: refuse persistence so no doc can
        // reference them (which would resurrect a doomed chat row).
        return res.status(404).json({ error: 'User not found' });
      }
```

- **This device, in order:** `deleteAccount(password)` (rides the shared `req()` error taxonomy, so a server message surfaces verbatim in the dialog) → LS wipes — per-user `chatconnect-blocked:{meId}` + `chatconnect-hidden-chats:{meId}` (only once `meId` is known), and the account-level `chatconnect-username-complete` (a write-only helper, cleared for hygiene so it cannot leak into the next registration on this browser) → `clearIdentity()` → the shared **`AuthContext.logout()`** pipeline (profile-cache removal + `setUser(null)` + `#/login`) → the `Account deleted` toast.

```js
// frontend/src/services/authService.js — deleteAccount (Google accounts send no password)
export async function deleteAccount(password) {
  return req('/account', {
    method: 'DELETE',
    body: password == null ? {} : { password },
  });
}
```

```js
// frontend/src/socket/socket.js — clearIdentity: realPromise resets too, so the next login rebuilds the socket
export function clearIdentity() {
  userIdCache = null;
  if (real) {
    try {
      real.disconnect();
    } catch {
      // ignore
    }
    real = null;
  }
  realPromise = null;
}
```

```js
// frontend/src/App.jsx — deleteMyAccount (final step = the shared logout pipeline)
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
```

```js
// frontend/src/components/settings/DeleteAccountDialog.jsx — submit gate (checkbox → password → busy lock)
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!checked) {
      setError('Tick the confirmation box first.');
      return;
    }
    if (needsPassword && !password) {
      setError('Enter your password to confirm.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onConfirm(password);
      // Success never returns here: the dashboard is gone (route change
      // to #/login), so any further local cleanup is intentionally absent.
    } catch (err) {
      setError(err?.message || 'Could not delete the account. Is the server running?');
      setBusy(false);
    }
  };
```

- **Scope guarantees (every query in the route is id-scoped):** only this user's document, only messages with this user as sender or receiver, only this user's assets, only this user's session rows. **Never touched:** other users' documents — including the dangling `contacts[]` entries left on peers, which are inert (the visibility rule hides the row; messaging the deleted id now 404s). Device-global keys (`chatconnect-dark`, `chatconnect-sound`, `chatconnect-side-collapsed`) stay, since they belong to the browser, not the account. Re-registering the same email or username afterwards works — the unique indexes were freed together with the document.

**Files:** `backend/src/routes/auth.js` (the route), `backend/src/socket/chat.js` (`forceOfflineUser` + `visibilityOf` guard), `backend/src/routes/messages.js` (deleted-receiver 404), `backend/src/routes/upload.js` (`publicIdFromUrl` exported), `frontend/src/components/settings/DeleteAccountDialog.jsx` + `.css`, `frontend/src/App.jsx` (menu item, `deleteMyAccount`, dialog render), `frontend/src/services/authService.js` (`deleteAccount`), `frontend/src/socket/socket.js` (`clearIdentity`), `frontend/src/App.css` (`.menu .delete`, light + dark).

### 6.23 Change / set password (self-service) — `POST /api/auth/password`

Every signed-in user can change their password from **Settings → Change password** — and it is a real credential change: logging in again afterwards works with the **new** password and the **old** one stops working. The settings row is labelled **Set password** for Google-only accounts (no `passwordHash` yet): the active session is the ownership proof, they set a first password without a current-password field, and email+password login simply starts working through the normal `POST /api/auth/login` route (which only checks `passwordHash` presence, §6.3). One route, two modes, gated server-side.

- **One truth drives both dialogs.** `GET /api/auth/me` carries `hasPassword` (§6.5); the identity map in `App.jsx` maps it as `raw.hasPassword !== false` (old cached profiles read true). `SettingsModal` labels the row from `passwordSet = me.hasPassword === true`; `ChangePasswordDialog` receives `needsCurrent` (the current-password field is shown only in change mode); the delete dialog reads `me.hasPassword` too (§6.22).

```js
// backend/src/routes/auth.js — POST /password: requireAuth + two modes + validation
router.post('/password', requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.session.userId);
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    const current = String(req.body?.currentPassword ?? '');
    const next = String(req.body?.newPassword ?? '');
    if (!next || next.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }
    if (user.passwordHash) {
      const ok = await bcrypt.compare(current, user.passwordHash);
      if (!ok) return res.status(403).json({ error: 'Current password is incorrect.' });
      if (next === current) {
        return res
          .status(400)
          .json({ error: 'New password must be different from the current password.' });
      }
    }
```

- **Hash + teardown.** Register's exact convention (bcrypt cost 10); `resetTokenHash`/`resetExpires` are wiped so a stale emailed reset link can never replay against the new hash. The performing session **stays**; every OTHER session row of this user is wiped — the deletion-era scoped filter plus `_id: { $ne: req.session.id }` excludes the current row exactly (connect-mongo's default `_id` is the raw sid). The teardown is best-effort inside its own catch: the change stands and `{ ok: true }` is answered either way.

```js
// backend/src/routes/auth.js — hash + best-effort sign-out of OTHER sessions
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
```

- **Client: deliberately single attempt.** Unlike `googleAuth`, `changePassword` never auto-retries — a credential change must reflect its exact outcome (`403` wrong current password, `400` rule violations), not silently double-submit inside a restart window.

```js
// frontend/src/services/authService.js — changePassword: single attempt, taxonomy errors inline
export async function changePassword({ currentPassword, newPassword }) {
  return req('/password', {
    method: 'POST',
    body: { currentPassword: currentPassword ?? '', newPassword },
  });
}
```

```js
// frontend/src/App.jsx — handleChangePassword: close dialog → cache flag → toast
  const handleChangePassword = async (currentPassword, newPassword) => {
    await changePassword({ currentPassword, newPassword });
    setShowChangePassword(false);
    setMe((m) => ({ ...m, hasPassword: true }));
    showToast('Password updated');
  };
```

- **Dialog UX.** Fresh slate on every open, busy lock (`'Updating…'`) against double-submit, every client rule mirrored before the request; server messages (`403` wrong current password, `400` rules, the transport taxonomy) all render **inline** — success never returns to the form (the parent closes it and toasts).

```js
// frontend/src/components/settings/ChangePasswordDialog.jsx — submit gate (current → length → match → busy lock)
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (needsCurrent && !current) {
      setError('Enter your current password first.');
      return;
    }
    if (!next || next.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (next !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onConfirm(current, next);
      // Success never returns here: the parent closes the dialog.
    } catch (err) {
      setError(err?.message || 'Could not change the password. Is the server running?');
      setBusy(false);
    }
  };
```

```js
// frontend/src/components/settings/SettingsModal.jsx — the Change/Set password row
        <div className="setting-row">
          <div className="setting-copy">
            <strong>{passwordSet ? 'Change password' : 'Set password'}</strong>
            <small>
              {passwordSet
                ? 'Update your login password'
                : 'Add a password to log in with email too'}
            </small>
          </div>
          <button type="button" className="secondary" onClick={onChangePassword}>
            {passwordSet ? 'Change' : 'Set'}
          </button>
        </div>
```

**Files:** `backend/src/routes/auth.js` (`POST /password` + the `/me` flag), `frontend/src/services/authService.js` (`changePassword`), `frontend/src/components/settings/ChangePasswordDialog.jsx` + `.css` (id-scoped `#change-password-dialog` — only hint/error copy; the dialog shell reuses App.css globals incl. dark variants), `frontend/src/components/settings/SettingsModal.jsx` (row + `onChangePassword`/`passwordSet` props), `frontend/src/App.jsx` (state, identity map, handler, dialog render).

---

## 7. Security & enforcement model (summary)
- **Passwords** are bcrypt-hashed (cost 10); hashes and reset tokens never leave the server (`toSafeUser` + destructure-stripping).
- **Sessions** are HttpOnly, SameSite=Lax, 7-day, MongoDB-persisted; auth checks are **fail-closed**; the LS profile cache can never masquerade as a session.
- **Google** tokens are audience-verified server-side; email collisions **never auto-merge** accounts; placeholder usernames are derived server-side to avoid collisions.
- **Block enforcement is server-side and two-directional**: send persistence is refused (403), fetches strip photo/presence, and socket relays are filtered (broadcast exclusion) — the client never has to be trusted to hide anything.
- **Socket events are identity-stamped**: the server uses its own socket-binding for `from`/`self-hide` identity; client-supplied ids only ever *name the random target*, never the actor.
- **Enumeration & probing protection**: generic `Invalid credentials`; forgot always answers `ok`; reset tokens are only stored hashed; `check-username` leaks booleans only.
- **Input guards**: regex-escaping for search, ObjectId-shaped ids validated before DB/dangerous ops, explicit ext blocklist, per-route 400/403/404/409/410/501/503 semantics; the top-level error handler always answers JSON.
- **Files**: session-protected proxy (no anonymous Cloudinary exposure), 410 on delete-for-all, blocked extensions, size caps — and every destructive Cloudinary delete is best-effort wrapped.

## 8. Limits & timings (exact values)
| Constant | Value | Where |
|---|---|---|
| Name | ≤ 80 chars | `register` (auth.js) · `PUT /me` (users.js) |
| Username | 3–30 chars `a-z0-9_`, unique | `models/User.js` (schema match) · checks in `auth.js` + `users.js` |
| Bio | ≤ 120 chars | `models/User.js` (maxlength) · `users.js` `PUT /me` |
| Message text | ≤ 2000 chars | `models/Message.js` (maxlength) · `messages.js` POST/PUT |
| **Edit window** | **5 minutes** | `messages.js` — `PUT /:id` |
| Attachments | ≤ 5 files / message | `messages.js` — multer `files: 5` |
| Attachment size | ≤ 10 MB each | `messages.js` — multer `fileSize` |
| Profile photo | ≤ 1 MB, images only | `upload.js` — multer config |
| Blocked extensions | `.exe .js .sh .bat` | `messages.js` — `BLOCKED_EXTS` |
| Reset token validity | 1 hour | `auth.js` — `/forgot` (`resetExpires`) |
| Reset token | 32-byte random, stored sha256 | `auth.js` — `hashResetToken` |
| Password rules | ≥ 8 chars · bcrypt cost 10 · change wipes stale reset links and signs out OTHER sessions (current stays) | `auth.js` — `/register` + `/password` |
| Session cookie | 7 days, HttpOnly, SameSite Lax | `config/session.js` (cookie block) |
| Client heartbeat / poll | ~25 s (socket ping, presence poll) | `App.jsx` — syncPresence effect |
| Realtime bus poller | 300 ms per tick, batch ≤ 500 events | `socket/bus.js` — `pollTick` |
| `events` collection TTL | 120 s after `ts` | `socket/bus.js` — `EVENT_TTL_SECONDS` |
| `presence` row TTL · freshness · re-stamp throttle | 120 s · judged fresh ≤ 45 s (`PRESENCE_FRESH_MS`) · ≥ 20 s between DB stamps | `socket/chat.js` — `ensurePresenceIndexes` / `markVisible` |
| Ghost sweep interval | 30 s (stale threshold 45 s) | `socket/chat.js` — `startPresenceSweeper` |
| Search results | ≤ 20 | `users.js` — `/search` `.limit(20)` |
| Username availability debounce | 300 ms + static TAKEN set | `ChooseUsernamePage.jsx` — availability effect |
| Google verify retries | server 1× @700 ms; client 4 attempts @800/1600/2600 ms | `auth.js` `/google` · `authService.js` `googleAuth` |
| Document cap headroom | 10 MB file ≈ 13.4 MB base64 < 16 MB BSON | `models/Message.js` (`fileData` comment) |

## 9. Operational notes
- **`GET /api/health`** → `{"ok":true,"time":"…"}` — the quick liveness probe used during development.
- **Startup order matters** — backend first, then frontend (the proxy answers with errors while :5000 is down).
- **Any change under `backend/src` is inert until the server restarts** (`node --watch` auto-restarts; a fresh start also prints the missing/warnings env report and "MongoDB Atlas connected").
- **Healthy startup lines:** `MongoDB Atlas connected` · `Realtime bus: poller ready (300 ms)` · `Mailer: SMTP ready` (or the not-configured fallback) · `Server listening on :5000`; missing required env prints `Missing required env: …` and exits; optional gaps print `Optional env missing: …`.
- **Two-user testing:** separate browser profiles (normal + Incognito) on `http://localhost:5173`; two tabs of one profile are the same logged-in person (README §12).
- **Cross-device (two laptops / phone):** the backend serves `frontend/dist` (§13.4) — build once, then the other devices open `http://<LAN-IP>:5000`. Same process ⇒ identical realtime (presence, receipts, typing, relays) to the single-laptop two-tab test. **Mode A (added 2026-11-05):** a second laptop may also run its own full copy (`PORT=5001`, same folder, same Atlas DB) — each instance boots its own fanout-bus poller and all copies stay live: messages/typing/presence cross in ≈0.13–0.5 s (§5.5, §13.5). Start the copies **one at a time** (a health check between each) so two boots never fight over a port.
- Collections appear automatically on first use; a truly fresh start drops `users`/`messages`/`sessions` in Atlas while both servers are stopped.

## 10. Appendix A — REST endpoint reference (29)
**Public (no session):**
| Endpoint | Purpose |
|---|---|
| `POST /api/auth/register` | create account (auto-login) — `backend/src/routes/auth.js` |
| `POST /api/auth/login` | email+password login — `backend/src/routes/auth.js` |
| `POST /api/auth/google` | verify GIS credential → find-or-create — `backend/src/routes/auth.js` |
| `POST /api/auth/logout` | destroy session + clear cookie — `backend/src/routes/auth.js` |
| `POST /api/auth/forgot` | reset token via email/console — `backend/src/routes/auth.js` |
| `POST /api/auth/reset` | consume token, set new password — `backend/src/routes/auth.js` |
| `GET /api/users/check-username` | availability boolean — `backend/src/routes/users.js` |

**Session-protected (all of the rest):**
| Endpoint | Purpose |
|---|---|
| `GET /api/auth/me` | current user (fresh truth) — `backend/src/routes/auth.js` |
| `DELETE /api/auth/account` | permanent self-service deletion: user doc + every message (both directions) + Cloudinary assets + all of this user's sessions on every device + live presence (§6.22) — `backend/src/routes/auth.js` |
| `POST /api/auth/password` | change (password accounts re-prove current) or set (Google-only) the account password; ≥8 chars, bcrypt cost 10, stale reset links invalidated, OTHER sessions signed out — current one stays (§6.23) — `backend/src/routes/auth.js` |
| `PUT /api/users/me` | name/username/bio/email + privacy toggles (broadcasts changes) — `backend/src/routes/users.js` |
| `GET /api/users/search?q=` | directory search (strip-aware) — `backend/src/routes/users.js` |
| `GET /api/users/presence` | presence snapshot for message peers — `backend/src/routes/users.js` |
| `GET /api/users/contacts` | the chat list (last message, unread, visibility rule) — `backend/src/routes/users.js` |
| `POST /api/users/contacts` | add contact — `backend/src/routes/users.js` |
| `DELETE /api/users/contacts/:id` | remove contact — `backend/src/routes/users.js` |
| `POST /api/users/block` | block (+ live notify) — `backend/src/routes/users.js` |
| `POST /api/users/unblock` | unblock (+ live notify) — `backend/src/routes/users.js` |
| `GET /api/users/:id` | single profile (strip-aware) — `backend/src/routes/users.js` |
| `GET /api/messages/:userId` | thread history (marks incoming read, hides my deletions) — `backend/src/routes/messages.js` |
| `POST /api/messages` | text + up to 5 attachments (blocked → 403) — `backend/src/routes/messages.js` |
| `POST /api/messages/read` | mark peer messages read (reader's receipts gate) — `backend/src/routes/messages.js` |
| `PUT /api/messages/:id` | edit my text (≤5 min) — `backend/src/routes/messages.js` |
| `DELETE /api/messages/:id` | delete for me / for everyone — `backend/src/routes/messages.js` |
| `DELETE /api/messages/thread/:peerId` | remove-chat thread clear (`deletedFor: me`) — `backend/src/routes/messages.js` |
| `GET /api/messages/file/:id` | session-checked file proxy (inline MIME) — `backend/src/routes/messages.js` |
| `POST /api/upload/profile-photo` | photo upload ≤1 MB (destroys old, broadcasts) — `backend/src/routes/upload.js` |
| `DELETE /api/upload/profile-photo` | remove photo (broadcasts) — `backend/src/routes/upload.js` |
| `GET /api/health` | liveness probe — `backend/src/index.js` |

## 11. Appendix B — socket event inventory
**Client → server:** `identify {userId}` · `ping` (heartbeat) · `typing:start/stop {to}` · `message:new {message, to}` · `message:delivered {to}` · `message:read {from}` · `message:edited {to, id, text, editedAt}` · `message:deleted {to, id, scope}` · `user:offline` (self-hide; identity from the socket itself)

**Server → client:** `user:online {userId}` · `user:offline {userId, lastSeenAt}` · `identified {userId}` · `typing:start/stop {from}` · `message:new {message, from, contactId}` · `message:delivered {by, from}` · `message:read {by, from}` · `message:edited {id, text, editedAt, from}` · `message:deleted {id, scope, from}` · `user:updated {userId, name, username, bio, photoUrl, showOnline, showLastSeen, online, lastSeenAt}` · `user:blocked {by}` · `user:unblocked {by}`

*(The client bridge additionally mirrors the legacy alias names `message`, `typing`, `presence`, `online` for compatibility.)*

**Where each event is emitted from (files):** every relay handler above lives in `backend/src/socket/chat.js` — except `user:updated`, `user:blocked` and `user:unblocked`, which are **emitted from REST routes** via the shared `emitToUser()` helper (quoted in §5.1): `routes/users.js` emits all three directly (`user:updated` from `broadcastProfileUpdate(selfId)`, `user:blocked`/`user:unblocked` from the block/unblock handlers), and the photo endpoints in `routes/upload.js` trigger `user:updated` too by calling that same `broadcastProfileUpdate()` — `upload.js` itself imports no socket code anywhere. Client-side, every send-side emit goes through `emitSocket()` in `frontend/src/App.jsx` and the bridge in `frontend/src/socket/socket.js`. The event set itself is unchanged by the bus work: every one of these fan-outs is *also* published to the cross-instance bus (§5.5), so the same names reach browsers on all backend instances.

---

## 12. What is not present — audited against the code (2026-10-31)

### 12.1 Features ChatConnect does not have (each verified by grep/code inspection)

| Absent feature | Evidence |
|---|---|
| Group chats | no group model/route/field anywhere in `backend/src` (grep `replyTo\|reaction\|forward\|group\|Group` → 0 hits) |
| Reactions / emoji responses | same grep = 0; the `Message` schema (`§4.2`) has no reaction field |
| Reply / quote-to-message | same grep = 0 — no `replyTo` field or handler |
| Message forwarding | same grep = 0 — no forward route/handler |
| In-thread message search | `GET /api/messages/:userId` is a plain `find` + `sort` quoted in `§6.14`-adjacent code — no search text param |
| Voice / video calls, voice notes | no `getUserMedia\|mediaDevices\|RTCPeer\|MediaRecorder` anywhere in `frontend/src` |
| Browser / push notifications, service workers | no `new Notification\|requestPermission\|serviceWorker\|pushManager\|firebase` in `frontend/src`; feedback = in-app toasts (`§2.9`) + WebAudio sounds (`§2.8`) |
| Thread pagination / infinite scroll | the thread GET has no skip/limit/cursor — the full conversation is returned every open |
| Drafts | grep `draft` → only a cleanup comment in `App.jsx` ("chats, drafts and blocked list before loading the new identity"); no draft state exists |
| Archived / pinned / muted chats | grep `archive\|pinned\|mute` → only the `.muted` CSS class name; no state or UI |
| Offline send queue | a failed send shows `Message could not be sent. Is the server running?` and breaks — nothing is queued/sent later |
| E2E encryption | no encrypt/cipher/aes library in `backend/package.json` or code |
| 2FA / OTP login | no such route or field; login is password-check-only (quoted in `§6.3`) |
| Rate limiting / helmet / CSRF tokens | absent from both packages and code |
| ~~Redis adapter / multi-instance scaling~~ | was true at the 2026-10-31 audit — **superseded 2026-11-05**: the Atlas-backed fanout bus (`socket/bus.js`, §5.5) makes several independent backends live-consistent **without any Socket.IO adapter** (Socket.IO is still single-process per instance, `new Server(httpServer, …)` in `§0`) |
| i18n / translations | all UI strings are hardcoded English; no `i18n\|intl` usage in `frontend/src` |
| Upload progress bars / client-side image compression | sends use plain `fetch` + FormData (quoted in `§6.11`); no XHR progress, no canvas resizer |
| Tests / CI | no `test` script in either `package.json`, no `.github/` workflows |

### 12.2 In the code but not detailed elsewhere in this document

| Item | File | What it does |
|---|---|---|
| `PasswordInput` show/hide eye | `frontend/src/components/auth/PasswordInput.jsx` | per-field visibility toggle with aria labels; toggles `type` attribute |
| `AuthForm` shared 3-mode form | `frontend/src/components/auth/AuthForm.jsx` | one component drives register/login/forgot: name+email+password+confirm validation (≥8, match), busy lock, inline error/info hints, submit toasts |
| `BrandLogo` / `BrandMark` | `frontend/src/components/common/BrandLogo.jsx`, `App.jsx` | logo + wordmark used by pages; `BrandMark` is the dashboard's dark-aware inline img |
| `LoadingPage` splash | `frontend/src/pages/LoadingPage.jsx` | animated intro (blobs, ring, rotating status lines) with a **5.6 s timer auto-routing to `#/register`**; honors `prefers-reduced-motion` |
| `useHashRoute` | `frontend/src/App.jsx` (bottom) | single source of routing truth: reads `location.hash`, subscribes to `hashchange`, defaults `#/loading` |
| `getSocketSafe` / `emitSocket` | `frontend/src/App.jsx` | never-throw wrappers around socket access/emit so a dead socket can never crash a handler |
| Post-login identity chain | `frontend/src/App.jsx` (me-load effect) | after `/me` resolves: dynamic-import the socket module, `identify(id)`, load per-user LS (`chatconnect-blocked:{id}`), and **one-time push** of legacy local blocks to the server |
| `initialsFor` | `frontend/src/utils/initials.js` | first+last word initials (`'?'` fallback) |
| `formatTime` / `formatMessageTime` | `frontend/src/utils/` | locale `hh:mm` bubble times |
| `formatFileSize` | `frontend/src/utils/` | B → KB → MB labels |
| `mediaCache` | `frontend/src/utils/mediaCache.js` | session-wide blob cache keyed by URL; **retry ladder `0/2 s/5 s`** for CDN-propagation blips (retryable: 401/404/408/429/5xx); sibling `clearMediaCache()` wipes on identity switch |
| `MediaViewer` viewer behavior | `frontend/src/components/chat/MediaViewer.jsx` | Esc-to-close; **PDF via blob iframe, text files inline (≤50 k chars)**; on 401 re-checks the session and redirects `#/login` on a dead one; downloads reuse the cache and revoke object URLs; final fallback opens the URL in a new tab |
| `TypingIndicator` / `ReadReceipt` | `frontend/src/components/chat/*.jsx` | dots status row; tick renderer normalizes the legacy `'Active now'` status to `delivered` (grey), `read` = blue |
| `simulateTyping` + legacy exports | `frontend/src/socket/socket.js` | in-memory mock (650/2600 ms) when the real socket is absent; legacy `emitMessage`/`subscribe` facade kept for compatibility |
| `resetGoogleLoader` | `frontend/src/utils/googleIdentity.js` | clears the cached GIS script attempt so a retry can re-append after an adblock/network failure |
| `authService.req()` error taxonomy | `frontend/src/services/authService.js` | network-failure message, 502/503/504 "waking up" copy, body-less 500 copy (= transport: backend unreachable, in dev the proxy answering), status passthrough, and a non-JSON `err.detail` diagnostic for proxy errors (code below) |
| `serverUnreachable` | `frontend/src/context/AuthContext.jsx` | distinguishes "server down" (503-style, session may be alive) from 401/403 (session really gone) |
| `isUsernameComplete()` | `frontend/src/services/authService.js` | fetches `/me` and requires a non-empty username (helper gate) |
| `publicIdFromUrl` | `backend/src/routes/upload.js` | URL-parse fallback that recovers a Cloudinary public id when `photoPublicId` was never stored (Google-seeded photos) |
| npm scripts | `backend/package.json`, `frontend/package.json` | server: `dev` = `node --watch src/index.js`, `start` = `node src/index.js`; client: `dev`/`build`/`preview` (Vite) — no test scripts anywhere |
| `.env.example` | — | none exists in the repo; all env vars are documented in `README.md` |
| CSS inventory | `frontend/src` | `App.css` + per-page + per-component CSS files + shared `styles/*` (variables/global/common/dark-mode); no CSS framework |

**Code for the two snippets promised above:**

```js
// frontend/src/services/authService.js — the req() error taxonomy in full
async function req(path, opts = {}) {
  const { body, headers, ...rest } = opts;
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(headers || {}) },
      ...rest,
      ...(body !== undefined
        ? { body: typeof body === 'string' ? body : JSON.stringify(body) }
        : {}),
    });
  } catch {
    const err = new Error('Cannot reach the server. Is the backend running on port 5000?');
    err.network = true;
    throw err;
  }
  let rawText = '';
  let data = null;
  try {
    rawText = await res.text();
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const serverMessage = data && (data.message || data.error);
    const message =
      serverMessage ||
      (res.status === 502 || res.status === 503 || res.status === 504
        ? 'Server is waking up. Try again in a moment.'
        : res.status === 500
          // This app's own 500s always carry a JSON error message, so an
          // empty body means the response never reached the backend: in
          // dev it is the Vite proxy answering while the server is
          // down/restarting. Worded like a dead connection, not a
          // server-side failure, because that is what it is.
          ? data === null
            ? 'Cannot reach the server. Is the backend running on port 5000?'
            : 'Server error (500). Please try again.'
          : `Request failed (${res.status})`);
    const err = new Error(message);
    err.status = res.status;
    err.data = data;
    if (!data && rawText) {
      // Non-JSON failure (usually the dev proxy answering while the
      // backend is down): keep the snippet for diagnosis, toast unchanged.
      err.detail = String(rawText).slice(0, 120);
      try {
        console.error(`API ${path} failed (${res.status}):`, err.detail);
      } catch {
        /* ignore */
      }
    }
    throw err;
  }
  return data;
}
```

```js
// frontend/src/App.jsx — the never-throw socket wrappers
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
```

---

## 13. Cross-device readiness audit & runbook (2026-11-05)

Mandate: signing in from **a second laptop (or phone) against the same Atlas database must behave exactly like the two-user test on one laptop** (normal tab + Incognito tab). Audit conclusion: ChatConnect is fully cross-device in **both supported topologies** — (a) all devices share **one backend process**, parity by construction, and the backend serves that shared app itself (§13.3); (b) since 2026-11-05, **each device runs its own full copy** of the project against the same Atlas DB and the copies stay realtime-consistent through the Atlas-backed fanout bus (§5.5, §13.5).

### 13.1 Audit — who owns the state of each surface

| Surface | State lives in | Cross-device verdict |
|---|---|---|
| Sessions, login, register, me, logout, forgot/reset, username choice, password change | Atlas (`sessions` + `users`, unique indexes) | ✅ server state is shared by construction; the cookie stays per-browser, so each device logs itself in — exactly the Incognito analogy. Password change's other-device sign-out rides the shared store (§6.23) |
| Google sign-in | GIS credential + server `verifyIdToken` | ✅ the client ID is baked into the build; one build serves all devices |
| Messages REST — send, history, unread, read-marking, edit, delete, thread clear, file proxy | Atlas `messages` + Cloudinary | ✅ |
| Live relay of the above — `message:new` ping, delivered/read ticks, `message:deleted`/`edited`, typing | **One Node process**: client→server relays in `socket/chat.js` fan out via `io.to('user:{id}')`; the REST layer never emits (`messages.js` has no socket import) | ✅ when the devices hit the *same* process (§13.3) — and ✅ across independent instances since the fanout bus (§13.5; measured 0.13–0.53 s) |
| Block/unblock (+ `user:blocked` notify) and the `user:updated` profile/photo broadcast | DB + `emitToUser` (`cachedIo` local fan-out **+ bus publish**, §5.5) | ✅ every instance |
| Presence — online/offline, ghost sweep (45 s stale / 30 s), `/presence` snapshot (`freshPresenceIds()` reads the global Atlas `presence` union, §4.5), `lastSeenAt` stamps | per-instance Maps (socket truth) **+** the shared `presence` rows (global truth) | ✅ every instance — one global union, no per-laptop blind spots |
| Account deletion | DB + Cloudinary + this user's session rows **in the shared store** + `forceOfflineUser` (in-memory purge **+ `user:killed` on the bus**) | ✅ another device just 401s on its next request (`requireAuth` rechecks the store) and its sockets are force-closed on every instance |
| Attachments, viewers, media cache | Cloudinary + per-browser object-URL cache | ✅ the cache is per-device by design |
| Theme / sound / dark / privacy toggles | browser `localStorage` | ✅ per-device state — the same way Incognito differs from the normal tab today |
| Health, mailer, env validation, one-time boot hygiene | server process | ✅ |

### 13.2 The one architectural constraint — realtime was process-local… and how both modes resolve it

- `onlineUsers` / `lastPingAt` are **Maps in RAM**; room join and every fan-out use that one process's `io` (`attachUser`/`detachSocket`, the relay handlers, `emitToUser`) — nothing else ever shared sockets. Two independently launched backends on one DB therefore used to be realtime-deaf to each other (persistence, sessions and history always worked).
- **Resolution, level 1 — one shared backend (§13.3/§13.4 Mode B):** parity *by construction* — two browsers attached to the same process is literally the existing two-tab/Incognito test, with zero new infrastructure and no polling lags.
- **Resolution, level 2 — several own backends on one DB (§13.5, Mode A):** the Atlas fanout bus (§5.5) — every fan-out is ALSO one ephemeral event, and each instance's 300 ms poller replays the other instances' events; presence reads go through the shared `presence` rows so no instance has a blind spot. Verified live on two instances (`:5000`/`:5001`, same DB): 12/12 checks passed, messages crossing in 133–336 ms, exactly-once delivery under a same-second 20-message burst (≤526 ms), `presence` rows fresh on both nodes, zero error lines in both server logs.

### 13.3 What was built for it (this audit)

- `backend/src/index.js` now **serves the built frontend** when `frontend/dist` exists: `express.static(dist, { index: false })` for the hashed assets, plus a SPA-fallback middleware answering every non-`/api`, non-`/socket.io` `GET/HEAD` with `index.html` under `Cache-Control: no-store` (the shell revalidates on each reload so a rebuild is picked up; hashed assets keep normal caching). The block sits **after** all API routes and health and **before** the JSON error handler, and is **inert without a dist folder** — the single-laptop development workflow is untouched, and `vite.config.js` plus the entire frontend source remain unchanged (zero frontend changes).
- Consequences: same origin for cookies and Socket.IO on every device, CORS untouched; `SameSite=Lax` cookies work because serving from the backend is same-origin — keep `NODE_ENV` unset in local demos (`secure: true` engages only in production and would reject `http://` cookies).

### 13.4 Runbook — demoing on a second laptop or a phone

1. **Laptop A (host):** `npm run build` in `frontend/` — **and rebuild after any frontend change** — then `npm run dev` in `backend/`; the log must show `Serving built frontend from …/frontend/dist`. A's own `npm run dev` on 5173 stays available for development.
2. **Allow the port:** Windows Firewall → allow inbound TCP 5000 for Node (one-time; or `netsh advfirewall firewall add rule name="ChatConnect 5000" dir=in action=allow protocol=TCP localport=5000` in an admin shell).
3. **Find the LAN IP:** `ipconfig` → *IPv4 Address* (e.g. `192.168.1.x`).
4. **Laptop B / phone browser:** open `http://<A-IP>:5000` → register or log in with the second user → everything is live: incoming message pings, typing dots, delivered/read ticks, edits/deletes, block notices, photo changes, presence. Laptop B needs **no Node and no copy of the repo**.
5. Per-device effects stay per-device (logout, theme, drafts); only account-wide effects cross devices by design — deletion (§6.22) and the password change's sign-out of OTHER devices (§6.23).

**Mode A — each laptop runs its own full copy (added 2026-11-05; also works across different networks):**
1. Copy the whole project folder to laptop B (or clone it). Keep the **same `backend/.env`** — `MONGO_URI` pointing at the shared Atlas DB — and give B its own port, e.g. set `PORT=5001`.
2. `npm install` in `backend/` on both copies; if B's browsers should be served by B itself, run `npm run build` in `frontend/` there too. Then start the backends **one at a time** — bring up B only after A logged `Server listening on …` (a health check between each) so two boots never fight over a port.
3. Both instances must print the full healthy boot sequence — including **`Realtime bus: poller ready (300 ms)`**, which is the bus poller claiming its cursor. A missing bus line on either instance means that copy is pre-bus or failed to reach the DB.
4. Log in as the *second* user on B (anything at `http://localhost:5001` on B's own browser, or as a *second browser on A*). From then on messages, typing, receipts, edits/deletes, block notices, profile/photo broadcasts and presence cross between the instances in ≈0.13–0.5 s (exact numbers in §13.5); `/presence` agrees on every instance because it reads the shared `presence` union (§4.5).
5. Both copies keep their own `sessions` rows in the same Atlas DB — logging in on B does not disturb A's session (cookies are per-browser).

### 13.5 Built (2026-11-05) — the Atlas-backed fanout bus: several independent backends stay live

The audit originally ended here with a "deliberately not built" sketch; the bus build since makes it real — **backend-only, no new dependencies, no frontend changes** (`socket/bus.js` + publishes/presence layer in `socket/chat.js` + global presence reads in `routes/users.js`):

- **Transport:** every fan-out writes one document to the ephemeral `events` collection (§4.4, TTL 120 s). Each instance's **300 ms poller** reads `_id > cursor`, skips documents stamped with its own `nodeId`, and replays locally — exactly-once per instance, hybrid delivery (the origin always emits at the call site first). Fail-open: publishing never throws and costs at most the cross-instance echo.
- **The BSON-ordering trap (found in live testing):** the Node driver generates ObjectIds **client-side** when `_id` is absent — each process stamps its own random machine part, so two instances inserting in the same wall-clock second could invert `_id` order and permanently skip events. The publish therefore sends a raw `insert` command **without `_id`**, letting the **shared mongod** assign it (one server clock + counter ⇒ globally monotonic `_id`s). Verified in a 20-message same-second cross-process burst: 10/10 + 10/10 delivered exactly once, zero doubles, ≤526 ms.
- **Presence:** the `presence` collection (§4.5 — one row per `userId+nodeId`, unique index, TTL 120 s, freshness ≤45 s, re-stamp throttle ≥20 s) is the global union all REST reads use (`freshPresenceIds`); dropping a slot triggers `presence:drop` on the bus and any other instance still holding the account **re-affirms** `user:online` (measured: offline echo +245 ms, re-affirm +0 ms). Ghost sweep and `lastSeenAt` semantics are untouched.
- **Cross-instance teardown:** account deletion fans out `user:killed`; every instance purges its maps and force-closes that user's sockets (§6.22).
- **Differences from the original sketch:** Atlas change streams were rejected in favor of the simple `_id > cursor` poll on the same shared connection (no extra stream/reconnect machinery); heartbeat-into-`users.lastSeenAt` was replaced by dedicated `presence` rows precisely so `lastSeenAt` semantics never change.
- **Still not built (optional):** cross-network "a friend opens only the host's URL" needs a public tunnel (e.g. `ngrok`/`cloudflared` in front of the host). Mode A above already covers cross-network fully — both copies reach Atlas independently.

---

*Everything above was written against this exact codebase — every event name, limit, status code and default was read from the project's own files (`backend/src/**`, `frontend/src/**`), so it stays true to the running app.*
