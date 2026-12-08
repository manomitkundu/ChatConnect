import { io } from 'socket.io-client';

const listeners = new Map();

function on(event, cb) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(cb);
  return () => off(event, cb);
}

function off(event, cb) {
  if (!listeners.has(event)) return;
  if (cb) listeners.get(event).delete(cb);
  else listeners.get(event).clear();
}

function emitLocal(event, payload) {
  if (!listeners.has(event)) return;
  listeners.get(event).forEach((cb) => {
    try {
      cb(payload);
    } catch {
      // ignore listener errors
    }
  });
}

let real = null;
let userIdCache = null;

function bridgeReal(r) {
  try {
    // Mirror every event the server emits into the local pub/sub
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
      console.log('Socket connected:', r.id);
      if (userIdCache) {
        try {
          r.emit('identify', { userId: userIdCache });
        } catch {
          // ignore
        }
      }
    });
    r.on('connect_error', (err) => {
      console.warn('Socket connect error:', err?.message || err);
    });
  } catch {
    // ignore bridge errors
  }
}

function ensureReal() {
  if (real || typeof window === 'undefined') return real;
  try {
    real = io('/', {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 20000,
      withCredentials: true,
      // Send userId in handshake auth so server attaches the user immediately.
      auth: userIdCache ? { userId: userIdCache } : {},
    });
    bridgeReal(real);
    if (userIdCache) {
      try {
        real.emit('identify', { userId: userIdCache });
      } catch {
        // ignore
      }
    }
  } catch (err) {
    console.warn('Realtime socket init failed:', err);
  }
  return real;
}

// Sends event to the real WebSocket server
function emit(event, payload) {
  const r = ensureReal();
  if (r) {
    try {
      r.emit(event, payload);
    } catch {
      // ignore socket errors
    }
  }
}

// Returns the compat socket immediately and connects real socket
export function getSocket(userId) {
  if (userId) userIdCache = userId;
  ensureReal();
  return socket;
}

export function identify(userId) {
  userIdCache = userId;
  // If socket already exists, just emit identify. Otherwise ensureReal()
  // will create it; the auth option is set on creation, so the first
  // connect already carries the userId in the handshake.
  if (real) {
    try {
      // Update handshake auth for future reconnects
      real.auth = { userId };
      real.emit('identify', { userId });
    } catch {
      // ignore
    }
  } else {
    ensureReal();
  }
}

// Drop the cached identity and close the live socket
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
}

function connect() {
  ensureReal();
  return socket;
}

function disconnect() {
  listeners.clear();
  if (real) {
    try {
      real.disconnect();
    } catch {
      // ignore
    }
    real = null;
  }
}

function mockTyping(cb) {
  const t1 = setTimeout(() => {
    try {
      cb(true);
    } catch {
      // ignore callback errors
    }
  }, 650);
  const t2 = setTimeout(() => {
    try {
      cb(false);
    } catch {
      // ignore callback errors
    }
  }, 650 + 2600);
  return () => {
    clearTimeout(t1);
    clearTimeout(t2);
  };
}

// Compat: emits typing:start/stop when a real socket is connected,
// otherwise falls back to the 650/2600ms mock. Only for contacts with
// status === 'Active now' that are not blocked; otherwise returns null.
export function simulateTyping(contact, cb) {
  if (!contact || contact.status !== 'Active now' || contact.blocked) {
    return null;
  }
  if (typeof cb !== 'function') return null;
  const r = ensureReal();
  if (r && r.connected) {
    try {
      r.emit('typing:start', { to: contact.id });
    } catch {
      // ignore
    }
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      try {
        r.emit('typing:stop', { to: contact.id });
      } catch {
        // ignore
      }
    };
    const offTyping = on('typing', (p) => {
      if (p && (p.from === contact.id || p.userId === contact.id)) {
        try {
          cb(!!p.typing);
        } catch {
          // ignore
        }
      }
    });
    try {
      cb(true);
    } catch {
      // ignore
    }
    const t = setTimeout(() => {
      try {
        cb(false);
      } catch {
        // ignore
      }
      stop();
      offTyping();
    }, 2600);
    return () => {
      clearTimeout(t);
      stop();
      offTyping();
    };
  }
  return mockTyping(cb);
}

// Delegates to the real socket when connected, always mirrors locally.
export function emitMessage(message) {
  const r = ensureReal();
  if (r) {
    try {
      r.emit('message', message);
    } catch {
      // ignore
    }
  }
  emitLocal('message', message);
}

export function subscribe(cb) {
  return on('message', cb);
}

export const socket = {
  get connected() {
    return Boolean(real && real.connected);
  },
  on,
  off,
  emit,
  connect,
  disconnect,
  getSocket,
  identify,
  simulateTyping,
  emitMessage,
  subscribe,
};
export { on, off, emit, connect, disconnect };
export default socket;
