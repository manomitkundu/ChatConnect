// Session-wide cache of fetched attachment bytes, keyed by remote URL.
// Opening the same file twice reuses bytes instead of re-fetching, so a
// flaky second request can never break preview or download. Object URLs
// minted from these blobs stay short-lived per viewer open.
const blobs = new Map();
const pendings = new Map();

const RETRY_DELAYS = [0, 2000, 5000];

const sleep = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

// Freshly uploaded files can 401/404 for seconds on some storage edges
// (CDN propagation), then succeed. Retry those silently with backoff;
// fail fast on auth/gone states that retries cannot fix.
function retryable(status) {
  return (
    status == null || status === 401 || status === 404 || status === 408 || status === 429 || status >= 500
  );
}

export async function fetchMediaBlob(url, { onRetry } = {}) {
  if (blobs.has(url)) return blobs.get(url);
  if (pendings.has(url)) return pendings.get(url);
  const task = (async () => {
    let lastErr = null;
    for (let attempt = 0; attempt < RETRY_DELAYS.length; attempt += 1) {
      if (attempt > 0) {
        try {
          if (typeof onRetry === 'function') onRetry(attempt);
        } catch {
          /* ignore */
        }
        await sleep(RETRY_DELAYS[attempt]);
      }
      try {
        // Same-origin backend file endpoint needs the session cookie;
        // cross-origin delivery URLs simply ignore credentials.
        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok) {
          const err = new Error(`Server responded ${res.status}`);
          err.status = res.status;
          if (!retryable(res.status)) throw err;
          lastErr = err;
          continue;
        }
        const blob = await res.blob();
        blobs.set(url, blob);
        return blob;
      } catch (err) {
        if (err && err.status != null && !retryable(err.status)) throw err;
        lastErr = err;
      }
    }
    throw lastErr || new Error('Download failed');
  })();
  pendings.set(url, task);
  try {
    return await task;
  } finally {
    pendings.delete(url);
  }
}

export function clearMediaCache() {
  blobs.clear();
  pendings.clear();
}
