// Loads Google Identity Services once and renders the official button.
// Returns false when VITE_GOOGLE_CLIENT_ID is missing so callers can show
// the "not configured" state instead of a broken button.
let loadPromise = null;

export function googleClientId() {
  return String(import.meta.env?.VITE_GOOGLE_CLIENT_ID || import.meta.env?.GOOGLE_CLIENT_ID || '').trim();
}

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

// Clears the cached load attempt so a retry can re-append the GIS script
// after a transient network/adblock failure.
export function resetGoogleLoader() {
  loadPromise = null;
}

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
