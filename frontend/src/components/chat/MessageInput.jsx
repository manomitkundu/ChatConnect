import { useRef, useState } from 'react';
import formatFileSize from '../../utils/formatFileSize.js';
import './MessageInput.css';

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const BLOCKED_EXT = ['exe', 'js', 'sh', 'bat', 'cmd', 'msi'];
const ACCEPT = 'image/*,.pdf,.doc,.docx,.txt,.zip,.ppt,.pptx,.xls,.xlsx';

function describeFile(file) {
  const name = file.name || 'file';
  const ext = (name.split('.').pop() || '').toLowerCase();
  const kind = file.type.startsWith('image/') ? 'image' : 'file';
  return { file, url: URL.createObjectURL(file), kind, name, size: file.size, ext };
}

export default function MessageInput({ onSend, disabled = false, onError, onTypingStart, onTypingStop }) {
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState([]);
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const typingTimerRef = useRef(null);
  const isTypingRef = useRef(false);

  const stopTyping = () => {
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    if (isTypingRef.current) {
      isTypingRef.current = false;
      if (typeof onTypingStop === 'function') {
        try {
          onTypingStop();
        } catch {
          /* ignore */
        }
      }
    }
  };

  const startTyping = () => {
    if (!isTypingRef.current) {
      isTypingRef.current = true;
      if (typeof onTypingStart === 'function') {
        try {
          onTypingStart();
        } catch {
          /* ignore */
        }
      }
    }
    // Refresh the 2.5s auto-stop timer on each keystroke
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      stopTyping();
    }, 2500);
  };

  const fail = (msg) => {
    if (onError) onError(msg);
  };

  // Downscale large photos in-browser so uploads finish fast. Docs and
  // small/GIF/SVG images pass through untouched. Returns the compressed
  // File, or the original when compression isn't applicable or fails.
  const compressImage = (file) =>
    new Promise((resolve) => {
      try {
        if (!file.type.startsWith('image/')) return resolve(file);
        if (file.type === 'image/gif' || file.type === 'image/svg+xml') return resolve(file);
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          try {
            const MAX_SIDE = 1600;
            const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
            if (scale >= 1 && file.size <= 2 * 1024 * 1024) {
              URL.revokeObjectURL(url);
              return resolve(file);
            }
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(url);
            canvas.toBlob(
              (blob) => {
                if (!blob || blob.size >= file.size) return resolve(file);
                const name = file.name.replace(/\.(png|bmp|tiff?)$/i, '.jpg');
                resolve(new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() }));
              },
              'image/jpeg',
              0.82,
            );
          } catch {
            URL.revokeObjectURL(url);
            resolve(file);
          }
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          resolve(file);
        };
        img.src = url;
      } catch {
        resolve(file);
      }
    });

  const pickFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || disabled) return;
    const next = [];
    for (const file of files) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (BLOCKED_EXT.includes(ext)) {
        fail(`"${file.name}" can't be shared.`);
        continue;
      }
      const ready = file.type.startsWith('image/') ? await compressImage(file) : file;
      if (ready.size > MAX_FILE_SIZE) {
        fail(`"${file.name}" is larger than 10 MB.`);
        continue;
      }
      next.push(describeFile(ready));
    }
    if (next.length) setAttachments((prev) => [...prev, ...next]);
  };

  const removeAttachment = (url) => {
    setAttachments((prev) => {
      const gone = prev.find((a) => a.url === url);
      if (gone) URL.revokeObjectURL(gone.url);
      return prev.filter((a) => a.url !== url);
    });
  };

  const submit = (e) => {
    e.preventDefault();
    const value = text.trim();
    if ((!value && !attachments.length) || disabled) return;
    stopTyping();
    onSend(
      value,
      attachments.map(({ file, url, kind, name, size }) => ({ file, url, kind, name, size })),
    );
    setText('');
    setAttachments([]);
    inputRef.current?.focus();
  };

  const handleChange = (e) => {
    const val = e.target.value;
    setText(val);
    if (disabled) return;
    if (!val.trim()) {
      stopTyping();
    } else {
      startTyping();
    }
  };

  const handleBlur = () => {
    stopTyping();
  };

  const canSend = Boolean(text.trim() || attachments.length) && !disabled;

  return (
    <div className="composer-wrap">
      {attachments.length > 0 && (
        <div className="attachment-preview" aria-label="Selected attachments">
          {attachments.map((a) => (
            <div key={a.url} className="attachment-chip">
              {a.kind === 'image' ? (
                <img src={a.url} alt={a.name} className="attachment-thumb" />
              ) : (
                <span className="attachment-file-icon" aria-hidden="true">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                </span>
              )}
              <span className="attachment-meta">
                <span className="attachment-name">{a.name}</span>
                <span className="attachment-size">{formatFileSize(a.size)}</span>
              </span>
              <button
                type="button"
                className="attachment-remove"
                onClick={() => removeAttachment(a.url)}
                aria-label={`Remove ${a.name}`}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      <form id="composer" className="composer" onSubmit={submit}>
        <button
          type="button"
          className="attach-btn"
          onClick={() => fileRef.current?.click()}
          disabled={disabled}
          aria-label="Attach a picture or document"
          title="Attach a picture or document"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21.4 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.65 5.65l-9.19 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
          </svg>
        </button>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept={ACCEPT}
          onChange={pickFiles}
          hidden
          aria-hidden="true"
          tabIndex={-1}
        />
        <input
          ref={inputRef}
          id="message-input"
          type="text"
          value={text}
          onChange={handleChange}
          onBlur={handleBlur}
          placeholder="Type a message…"
          maxLength={2000}
          autoComplete="off"
          disabled={disabled}
          aria-label="Type a message"
        />
        <button type="submit" className="primary" disabled={!canSend}>
          Send
        </button>
      </form>
    </div>
  );
}
