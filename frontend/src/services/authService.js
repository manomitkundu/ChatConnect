const API = '/api/auth';
const USERS_API = '/api/users';

const LS_PROFILE = 'chatconnect-profile';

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

function saveFallbackProfile(profile) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_PROFILE, JSON.stringify(profile || {}));
    }
  } catch {
    /* storage unavailable */
  }
}

function navigateHash(hash) {
  try {
    if (typeof window !== 'undefined' && window.location) {
      window.location.hash = hash;
    }
  } catch {
    /* navigation unavailable */
  }
}

export async function register(data) {
  const result = await req('/register', { method: 'POST', body: data || {} });
  const user = result && typeof result === 'object' && 'user' in result ? result.user : result;
  return { ok: true, user, data: result };
}

export async function login(email, password) {
  const result = await req('/login', { method: 'POST', body: { email, password } });
  const user = result && typeof result === 'object' && 'user' in result ? result.user : result;
  return { ok: true, user, data: result };
}

export async function googleAuth(credential) {
  // Real Google Identity Services credential JWT (verified server-side).
  // Throws when unconfigured (no GOOGLE_CLIENT_ID) or invalid.
  if (!credential || typeof credential !== 'string') {
    throw new Error('Google sign-in is not connected yet.');
  }
  // Find-or-create is idempotent (unique indexes make a double-create
  // impossible), so retries on transient faults — a waking/restarting
  // server, a dropped connection, a proxy 500 with no body — are safe.
  // Four attempts with graded spacing ride out a node --watch restart
  // window (backend file changes restart it and briefly drop requests);
  // the ~5 s span also covers a cold start + database connect.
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
}

export async function requestPasswordReset(email) {
  const result = await req('/forgot', { method: 'POST', body: { email } });
  return { ok: true, data: result };
}

export async function getCurrentUser() {
  try {
    const result = await req('/me', { method: 'GET' });
    if (!result) return null;
    const user = result && typeof result === 'object' && 'user' in result ? result.user : result;
    return user && typeof user === 'object' ? user : null;
  } catch {
    return null;
  }
}

export async function setUsername(username) {
  const clean = String(username ?? '').trim();
  const res = await fetch(`${USERS_API}/me`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: clean }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      (data && (data.message || data.error)) || `Request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  const user = data && typeof data === 'object' && 'user' in data ? data.user : data;
  return { ok: true, user, data };
}

export async function isUsernameComplete() {
  const user = await getCurrentUser();
  const raw = user?.username ?? user?.handle ?? '';
  return Boolean(String(raw).replace(/^@+/, '').trim());
}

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

// Requests a delete account link sent to email
export async function requestDeleteAccount(email) {
  return req('/request-delete', {
    method: 'POST',
    body: { email },
  });
}

// Confirms permanent deletion using token from email link
export async function confirmDeleteAccount(token) {
  return req('/confirm-delete', {
    method: 'POST',
    body: { token },
  });
}

// DELETE /api/auth/account — permanent account deletion (legacy password method).
// must send their password (403 otherwise via the req() taxonomy); Google
// accounts send nothing extra. Any non-ok answer throws with the server's
// message and nothing has been deleted.
export async function deleteAccount(password) {
  return req('/account', {
    method: 'DELETE',
    body: password == null ? {} : { password },
  });
}

// POST /api/auth/password — change (or, for Google-only accounts, set)
// the account password. Deliberately a single attempt, never auto-retried:
// a credential change must reflect its exact outcome (403 wrong current
// password, 400 rule violations) rather than ride out a restart window.
export async function changePassword({ currentPassword, newPassword }) {
  return req('/password', {
    method: 'POST',
    body: { currentPassword: currentPassword ?? '', newPassword },
  });
}

export default {
  register,
  login,
  logout,
  deleteAccount,
  changePassword,
  googleAuth,
  requestPasswordReset,
  getCurrentUser,
  setUsername,
  isUsernameComplete,
};
