import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { googleAuth } from '../../services/authService.js';
import { googleClientId, loadGoogleIdentity, renderGoogleButton, resetGoogleLoader } from '../../utils/googleIdentity.js';

export default function GoogleAuthButton({ mode = 'login' }) {
  const mountRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const busyRef = useRef(false);
  const isRegister = mode === 'register';
  const actionLabel = isRegister ? 'Sign up with Google' : 'Sign in with Google';

  useEffect(() => {
    let cancelled = false;
    if (!googleClientId()) return undefined;
    const render = () => {
      if (cancelled || !mountRef.current) return false;
      return renderGoogleButton(mountRef.current, {
        text: isRegister ? 'signup_with' : 'signin_with',
        onCredential: async (credential) => {
          // One credential, one attempt: ignore double callbacks/double taps.
          if (busyRef.current) return;
          busyRef.current = true;
          try {
            const result = await googleAuth(credential);
            if (cancelled) return;
            // Server decides new vs returning (isNew); local username guess
            // is only the fallback so routing never jumps prematurely.
            // Returning users always go to chats — never to username setup,
            // or a new name would be written onto their old account.
            const isNew = result?.isNew === true || !result?.user?.username;
            window.location.hash = isNew ? '#/username' : '#/';
          } catch (err) {
            if (!cancelled) {
              toast.error(err?.message || 'Google sign-in failed. Try again.');
            }
          } finally {
            busyRef.current = false;
          }
        },
        onError: (err) => toast.error(err?.message || 'Google sign-in was cancelled.'),
      });
    };
    (async () => {
      const loaded = await loadGoogleIdentity();
      if (cancelled) return;
      if (!loaded) {
        setFailed(true);
        return;
      }
      const ok = render();
      if (!cancelled) {
        if (ok) setReady(true);
        else setFailed(true);
      }
    })();
    // GIS buttons are fixed-pixel: re-measure on resize so the width keeps
    // matching the full-width inputs.
    let timer = null;
    const onResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (!cancelled && mountRef.current) render();
      }, 250);
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelled = true;
      window.removeEventListener('resize', onResize);
      if (timer) clearTimeout(timer);
    };
  }, [mode, retryKey]);

  if (!googleClientId()) {
    return (
      <button type="button" className="google" disabled title="Add VITE_GOOGLE_CLIENT_ID to frontend/.env">
        <span>{actionLabel}</span>
      </button>
    );
  }

  return (
    <>
      {!ready && !failed && (
        <button type="button" className="google" disabled>
          <span>{actionLabel}</span>
        </button>
      )}
      <div ref={mountRef} className="google-slot" aria-label={actionLabel} />
      {failed && (
        <>
          <p role="alert" style={{ color: '#a34040', fontSize: 13, margin: '10px 0 0', textAlign: 'center' }}>
            Google sign-in failed to load. Check your connection and reload.
          </p>
          <button
            type="button"
            className="google"
            style={{ marginTop: 10 }}
            onClick={() => {
              resetGoogleLoader();
              setFailed(false);
              setReady(false);
              setRetryKey((k) => k + 1);
            }}
          >
            <span>Retry Google sign-in</span>
          </button>
        </>
      )}
    </>
  );
}
