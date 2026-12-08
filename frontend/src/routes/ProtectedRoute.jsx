import { useEffect, useState } from 'react';

export default function ProtectedRoute({ children, requireUsername = true }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState(null);

  useEffect(() => {
    let cancelled = false;

    async function check() {
      try {
        const res = await fetch('/api/auth/me', { credentials: 'include' });
        if (cancelled) return;
        if (!res.ok) {
          setUser(null);
          return;
        }
        const data = await res.json().catch(() => null);
        const resolved = data?.user ?? data;
        setUser(resolved && typeof resolved === 'object' ? resolved : null);
      } catch {
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    check();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      if (window.location.hash !== '#/login') {
        window.location.hash = '#/login';
      }
    } else if (requireUsername && !user.username) {
      if (window.location.hash !== '#/username') {
        window.location.hash = '#/username';
      }
    }
  }, [loading, user, requireUsername]);

  if (loading) return null;
  if (!user) return null;
  if (requireUsername && !user.username) return null;

  return children;
}
