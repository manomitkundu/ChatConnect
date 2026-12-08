import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import formatFileSize from '../../utils/formatFileSize.js';
import { fetchMediaBlob } from '../../utils/mediaCache.js';
import { getCurrentUser } from '../../services/authService.js';
import './MediaViewer.css';

const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;

// Resolve what to fetch: backend proxy only for real server ids. Pending
// client ids ("m...") or missing ids preview the remote/blob URL directly
// instead of 404-retrying against the backend.
function resolveTarget(media) {
  if (!media) return null;
  if (media.id && OBJECT_ID_RE.test(String(media.id))) {
    return `/api/messages/file/${encodeURIComponent(media.id)}`;
  }
  return media.url || null;
}

// A backend 401 means one of two things: transient blip (session alive on
// recheck → single retry) or dead session (→ login redirect, no retry loop).
async function sessionAlive() {
  try {
    return (await getCurrentUser()) != null;
  } catch {
    return false;
  }
}

export default function MediaViewer({ media, onClose }) {
  const [downloading, setDownloading] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [textPreview, setTextPreview] = useState(null);
  const [pdfBlobUrl, setPdfBlobUrl] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [previewAttempt, setPreviewAttempt] = useState(0);
  useEffect(() => {
    if (!media) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [media, onClose]);

  useEffect(() => {
    setTextPreview(null);
    setPdfBlobUrl(null);
    setPreviewError('');
    // Prefer the backend file endpoint (same-origin, authenticated, correct
    // MIME) over raw Cloudinary links; direct URL is only the fallback for
    // unsent optimistic messages that have no id yet.
    const target = resolveTarget(media);
    const nm = media?.name || '';
    const kd = media?.kind || '';
    const textLike =
      kd === 'text' || /^(text\/)/i.test(kd) || /\.(txt|md|csv|json|log)$/i.test(nm);
    const pdfLike = /\.pdf$/i.test(nm);
    if (!media || !target || (!textLike && !pdfLike)) return undefined;
    let cancelled = false;
    // Bytes come from the session cache: reopening never re-fetches, so a
    // transient failure on open #2 can't break a file that worked on open #1.
    (async () => {
      try {
        const blob = await fetchMediaBlob(target);
        if (cancelled) return;
        if (textLike) {
          const text = await blob.text();
          if (!cancelled) setTextPreview(text.slice(0, 50000));
        } else {
          const objectUrl = URL.createObjectURL(
            new Blob([blob], { type: 'application/pdf' }),
          );
          if (!cancelled) setPdfBlobUrl(objectUrl);
        }
      } catch (err) {
        if (cancelled) return;
        // A backend 401 is either a transient blip (session revalidates →
        // show the error with Retry) or a dead session (→ login, no loop).
        if (err?.status === 401 && target.startsWith('/api/')) {
          const alive = await sessionAlive();
          if (cancelled) return;
          if (!alive) {
            setPreviewError('Session expired — please log in again.');
            window.location.hash = '#/login';
            return;
          }
        }
        setPreviewError(err?.message || 'Could not load preview.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [media, previewAttempt]);

  useEffect(
    () => () => {
      if (pdfBlobUrl) {
        try {
          URL.revokeObjectURL(pdfBlobUrl);
        } catch {
          /* ignore */
        }
      }
    },
    [pdfBlobUrl],
  );

  if (!media) return null;
  const { url, name, size, kind } = media;
  const fileName = name || 'attachment';
  const isImage = kind === 'image' || /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(fileName);
  const isPdf = /\.pdf$/i.test(fileName);
  const isText =
    kind === 'text' || /^(text\/)/i.test(kind || '') || /\.(txt|md|csv|json|log)$/i.test(fileName);

  // Downloads from the same session cache as preview: bytes fetched once
  // per URL, so reopening can never regress a working download.
  const handleDownload = async (e) => {
    e.preventDefault();
    if (downloading) return;
    setDownloading(true);
    setPreparing(false);
    try {
      const source = resolveTarget(media) || url;
      const blob = await fetchMediaBlob(source, {
        onRetry: () => setPreparing(true),
      });
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
    } catch (err) {
      // Dead session → login instead of opening a tab onto a JSON error.
      if (err?.status === 401) {
        const alive = await sessionAlive().catch(() => false);
        if (!alive) {
          toast.error('Session expired — please log in again.');
          window.location.hash = '#/login';
          return;
        }
      }
      // CORS-blocked or offline: fall back to opening the file.
      toast.error(`Direct download failed (${err?.message || 'network error'}). Opened in a new tab instead.`);
      window.open(url, '_blank', 'noopener');
    } finally {
      setDownloading(false);
      setPreparing(false);
    }
  };

  return (
    <div className="media-overlay" onClick={onClose} role="presentation">
      <div
        className="media-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`View ${name || 'attachment'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="media-head">
          <span className="media-title" title={name || 'Attachment'}>
            {name || 'Attachment'}
          </span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close viewer" autoFocus>
            &#10005;
          </button>
        </div>
        <div className="media-body">
          {isImage ? (
            <img src={url} alt={name || 'Shared picture'} className="media-image" />
          ) : isPdf ? (
            pdfBlobUrl ? (
              <iframe src={pdfBlobUrl} title={name || 'Document preview'} className="media-frame" />
            ) : (
              <div className="media-doc">
                <span className="media-doc-icon" aria-hidden="true">
                  <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                </span>
                <span className="media-doc-name">{name || 'Document'}</span>
                {size != null && <span className="media-doc-size">{formatFileSize(size)}</span>}
                {previewError && (
                  <>
                    <span className="media-doc-error" role="alert">
                      Preview failed ({previewError})
                    </span>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setPreviewAttempt((n) => n + 1)}
                    >
                      Retry
                    </button>
                  </>
                )}
              </div>
            )
          ) : isText && textPreview != null ? (
            <pre className="media-text">{textPreview}</pre>
          ) : (
            <div className="media-doc">
              <span className="media-doc-icon" aria-hidden="true">
                <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                </svg>
              </span>
              <span className="media-doc-name">{name || 'Document'}</span>
              {size != null && <span className="media-doc-size">{formatFileSize(size)}</span>}
              {previewError && (
                <>
                  <span className="media-doc-error" role="alert">
                    Preview failed ({previewError})
                  </span>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setPreviewAttempt((n) => n + 1)}
                  >
                    Retry
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        <div className="media-actions">
          <button type="button" className="media-download" onClick={handleDownload} disabled={downloading}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            {downloading ? (preparing ? 'Preparing…' : 'Downloading…') : 'Download'}
          </button>
        </div>
      </div>
    </div>
  );
}
