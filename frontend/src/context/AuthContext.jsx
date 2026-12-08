import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import * as authService from '../services/authService.js';

export const AuthContext = createContext(null);

const LS_PROFILE = 'chatconnect-profile';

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

function navigateHash(hash) {
  try {
    if (typeof window !== 'undefined' && window.location) {
      window.location.hash = hash;
    }
  } catch {
    /* navigation unavailable */
  }
}

function normalizeUser(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  // Keep Dashboard merge compatible: user shape stays { name, username, bio, photo, ...rest }
  // so {...ME_INIT, ...stored} keeps working.
  const next = { ...raw };
  return next;
}

function extractUser(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const candidate = payload.user ?? payload.profile ?? payload.data ?? payload;
  return normalizeUser(candidate);
}

async function fetchMeFromServer() {
  const res = await fetch('/api/auth/me', { credentials: 'include' });
  if (!res.ok) {
    const err = new Error(`GET /api/auth/me failed: ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json().catch(() => null);
  return extractUser(data);
}

export function AuthProvider({ children }) {
  // Fail closed: no user until the server confirms a session. The
  // localStorage copy is only a fast-paint read cache and never grants access.
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [serverUnreachable, setServerUnreachable] = useState(false);

  const refreshUser = useCallback(async () => {
    try {
      const next = await fetchMeFromServer();
      setServerUnreachable(false);
      if (next) {
        setUser(next);
        cacheProfile(next);
        return next;
      }
      setUser(null);
      cacheProfile(null);
      return null;
    } catch (err) {
      // Any failure (401/403 or network/server down) means no verified user.
      setUser(null);
      const status = err && typeof err.status === 'number' ? err.status : null;
      if (status === 401 || status === 403) {
        cacheProfile(null);
        setServerUnreachable(false);
      } else {
        setServerUnreachable(true);
      }
      return null;
    }
  }, []);

  // On mount, server is source of truth.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const next = await fetchMeFromServer();
        if (cancelled) return;
        if (next) {
          setUser(next);
          cacheProfile(next);
        } else {
          setUser(null);
          cacheProfile(null);
        }
        setServerUnreachable(false);
      } catch (err) {
        if (cancelled) return;
        setUser(null);
        const status = err && typeof err.status === 'number' ? err.status : null;
        if (status === 401 || status === 403) {
          cacheProfile(null);
          setServerUnreachable(false);
        } else {
          setServerUnreachable(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(
    async (...args) => {
      if (typeof authService.login === 'function') {
        await authService.login(...args);
      }
      const next = await refreshUser();
      if (!next) {
        throw new Error('Login failed. Is the server running?');
      }
      navigateHash('#/');
      return next;
    },
    [refreshUser],
  );

  const register = useCallback(
    async (data) => {
      if (typeof authService.register === 'function') {
        await authService.register(data);
      }
      const next = await refreshUser();
      if (!next) {
        throw new Error('Registration failed. Is the server running?');
      }
      // Username is chosen on the username page; the server assigns a
      // placeholder until then.
      navigateHash('#/username');
      return next;
    },
    [refreshUser],
  );

  const logout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    } catch {
      /* server logout best-effort; still clear local session */
    }
    try {
      if (typeof authService.logout === 'function') {
        await authService.logout();
      }
    } catch {
      /* ignore service-level logout errors */
    }
    setUser(null);
    cacheProfile(null);
    // Same target the dashboard LogoutDialog navigates to (#/login) — keep compatible.
    navigateHash('#/login');
  }, []);

  const updateProfile = useCallback(
    (patch) => {
      const next = { ...(user || {}), ...(patch || {}) };
      setUser(next);
      // Read-cache only: update cache so a reload still paints fast,
      // but server remains source of truth on next mount/refresh.
      cacheProfile(next);
      return next;
    },
    [user],
  );

  // `profile` alias kept for callers expecting login/profile/register/logout/updateProfile.
  const profile = user;

  const value = {
    user,
    profile,
    setUser,
    login,
    register,
    logout,
    updateProfile,
    refresh: refreshUser,
    refreshUser,
    fetchProfile: refreshUser,
    getProfile: refreshUser,
    loading,
    isLoading: loading,
    serverUnreachable,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}

export default AuthProvider;
