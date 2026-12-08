import './config/dns.js';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// Load backend/.env relative to this file, not the shell's cwd, so starting
// the server from the repo root (or an editor task) still picks up config.
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '..', '.env') });
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import http from 'node:http';
import { Server } from 'socket.io';

import connectDB from './config/db.js';
import User from './models/User.js';
import sessionMiddleware from './config/session.js';
import authRoutes from './routes/auth.js';
import usersRoutes from './routes/users.js';
import messagesRoutes from './routes/messages.js';
import uploadRoutes from './routes/upload.js';
import { registerChatHandlers } from './socket/chat.js';

const PORT = Number(process.env.PORT) || 5000;
const CLIENT_URL = process.env.FRONTEND_URL || process.env.CLIENT_URL || 'http://localhost:5173';

const app = express();

// Trust Vercel's reverse proxy so req.secure is true for HTTPS and secure session cookies work
app.set('trust proxy', 1);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      const allowed = [
        CLIENT_URL?.replace(/\/+$/, ''),
        process.env.FRONTEND_URL?.replace(/\/+$/, ''),
        process.env.CLIENT_URL?.replace(/\/+$/, ''),
        'http://localhost:5173',
        'http://localhost:3000',
      ].filter(Boolean);
      if (allowed.includes(origin) || origin.endsWith('.vercel.app')) {
        return callback(null, true);
      }
      callback(null, true);
    },
    credentials: true,
  })
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Ensure DB connection is active for serverless invocations
app.use(async (_req, _res, next) => {
  try {
    await connectDB();
    next();
  } catch (err) {
    next(err);
  }
});

// Attach MongoDB-backed session store
app.use(sessionMiddleware);

app.use('/api/auth', authRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/upload', uploadRoutes);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, version: '1.2.0', time: new Date().toISOString() });
});

// Cross-device serving: if frontend/dist was built, THIS backend also serves
// the built app, so a second laptop or phone simply opens this URL and gets
// byte-identical behavior — same origin, same cookies, same sockets, same
// presence. Realtime stays in this one process (chat.js fanout is
// process-local by design); the API keeps working as before, and the Vite
// dev proxy is untouched. Without a dist folder the block is inert.
const DIST_DIR = path.join(here, '..', '..', 'frontend', 'dist');
const FRONTEND_INDEX = path.join(DIST_DIR, 'index.html');
if (fs.existsSync(FRONTEND_INDEX)) {
  console.log(`Serving built frontend from ${DIST_DIR}`);
  // Hashed assets only (index:false → the shell itself is served below).
  app.use(express.static(DIST_DIR, { index: false }));
  // SPA fallback: any non-API, non-socket GET gets the app shell. The app
  // is hash-routed, so this covers / and any deep link; index.html must
  // always be revalidated so a rebuild is picked up on reload.
  app.use((req, res, next) => {
    if (
      (req.method === 'GET' || req.method === 'HEAD') &&
      !req.path.startsWith('/api') &&
      !req.path.startsWith('/socket.io')
    ) {
      res.set('Cache-Control', 'no-store');
      res.sendFile(FRONTEND_INDEX);
      return;
    }
    next();
  });
}

// Last resort: any error escaping the routes becomes JSON (never an HTML
// error page), so the client can show the real message instead of a
// generic "server error". Must stay after all routes.
app.use((err, _req, res, _next) => {
  console.error('unhandled error:', err?.message || err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Server error. Try again.' });
});

const httpServer = http.createServer(app);

export const io = new Server(httpServer, {
  cors: {
    origin: (origin, callback) => {
      callback(null, true);
    },
    credentials: true,
  },
  transports: ['websocket', 'polling'],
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

// Connect to Atlas DB first, then start HTTP and WebSocket listeners
const startServer = async () => {
  // Fail fast on an invalid env so a bad backend/.env can never surface
  // later as mysterious mid-chat 500s.
  const missing = [];
  if (!process.env.MONGO_URI && !process.env.MONGODB_URI) missing.push('MONGO_URI');
  if (!process.env.SESSION_SECRET) missing.push('SESSION_SECRET');
  if (missing.length) {
    console.error(
      `Missing required env: ${missing.join(', ')}. Check backend/.env and restart the server.`,
    );
    process.exit(1);
  }
  const warnings = [];
  if (!process.env.GOOGLE_CLIENT_ID && !process.env.VITE_GOOGLE_CLIENT_ID) warnings.push('GOOGLE_CLIENT_ID (Google sign-in disabled)');
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    warnings.push('CLOUDINARY_* (attachments/profile photos disabled)');
  }
  if (warnings.length) {
    console.warn(`Optional env missing: ${warnings.join('; ')}.`);
  }
  try {
    await connectDB();
    // One-time hygiene: older records stored googleId:'' (the old schema
    // default) and two such records collide on the sparse unique index,
    // breaking later password signups. The empty value carries no meaning,
    // so remove it; new records no longer get the default at all.
    try {
      await User.updateMany({ googleId: '' }, { $unset: { googleId: '' } });
    } catch {
      /* best-effort cleanup of historical data */
    }
    try {
      const { verifyMailer } = await import('./config/mailer.js');
      const mail = await verifyMailer();
      if (!mail.configured) {
        const missing = mail.missing && mail.missing.length ? ` (missing: ${mail.missing.join(', ')})` : '';
        console.log(`Email gateway not configured${missing}`);
      } else if (!mail.ok) {
        console.error('Email gateway configuration failed:', mail.error);
      } else {
        console.log('Email gateway configured');
      }
    } catch (err) {
      console.error('Email gateway check failed:', err?.message || err);
    }
    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log(`Server listening on :${PORT}`);
    });
  } catch (err) {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  }
};

startServer();

export { app, sessionMiddleware, httpServer };
export default httpServer;
