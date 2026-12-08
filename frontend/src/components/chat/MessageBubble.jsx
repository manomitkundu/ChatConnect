import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ReadReceipt from './ReadReceipt.jsx';
import { formatTime } from '../../utils/formatTime.js';
import formatFileSize from '../../utils/formatFileSize.js';
import './MessageBubble.css';

export default function MessageBubble({ text, sent = false, time = '', status = 'sent', type, url, fileName, fileSize, pending = false, onView, messageId, mine = false, createdAt, editedAt, deletedForAll = false, canEdit = false, flipUp = false, onEdit, onDelete, message, isOwn }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [menuPos, setMenuPos] = useState(null);
  const menuRef = useRef(null);
  const bubbleRef = useRef(null);
  const triggerRef = useRef(null);
  const legacy = message !== undefined && text === undefined;
  const resolvedText = legacy ? (message.text ?? '') : (text ?? '');
  const resolvedSent = legacy
    ? (typeof isOwn === 'boolean' ? isOwn : message.from === 'me' || message.sender === 'own')
    : sent;
  let resolvedTime = legacy ? (message.time ?? message.timestamp ?? time) : time;
  if (typeof resolvedTime === 'number') {
    try {
      resolvedTime = formatTime(resolvedTime);
    } catch {
      resolvedTime = String(resolvedTime);
    }
  }
  const resolvedStatus = legacy ? (message.status ?? message.tick ?? status) : status;
  const resolvedType = legacy ? (message.type ?? type) : type;
  const resolvedUrl = legacy ? (message.url ?? url) : url;
  const resolvedFileName = legacy ? (message.fileName ?? fileName) : fileName;
  const resolvedFileSize = legacy ? (message.fileSize ?? fileSize) : fileSize;
  const resolvedPending = legacy ? (message.pending ?? pending) : pending;
  const resolvedDeleted = legacy ? (message.deletedForAll ?? deletedForAll) : deletedForAll;
  const resolvedEditedAt = legacy ? (message.editedAt ?? editedAt) : editedAt;
  const resolvedCreatedAt = legacy ? (message.createdAt ?? createdAt) : createdAt;
  const resolvedMine = legacy
    ? (typeof isOwn === 'boolean' ? isOwn : message.from === 'me' || message.sender === 'own')
    : (mine || resolvedSent);
  const resolvedId = legacy ? (message.id ?? message._id ?? messageId) : messageId;
  const editable =
    canEdit &&
    resolvedMine &&
    !resolvedDeleted &&
    !resolvedType &&
    (() => {
      try {
        if (!resolvedCreatedAt) return true;
        return Date.now() - new Date(resolvedCreatedAt).getTime() <= 5 * 60 * 1000;
      } catch {
        return true;
      }
    })();

  useEffect(() => {
    if (!menuOpen) {
      setMenuPos(null);
      return undefined;
    }
    // Side-aware portal menu: received bubbles open right, sent bubbles
    // open left, clamped into the viewport. Portals escape every clipping
    // ancestor (scroll list, images, sidebar) once and for all.
    const place = () => {
      try {
        const anchor = triggerRef.current?.getBoundingClientRect();
        if (!anchor) return;
        const rows = (editable ? 1 : 0) + 1 + (resolvedMine ? 1 : 0);
        const menuW = 176;
        const menuH = rows * 38 + 14;
        const margin = 8;
        let left = resolvedSent
          ? anchor.left - menuW - 8
          : anchor.right + 8;
        left = Math.max(margin, Math.min(left, window.innerWidth - menuW - margin));
        let top = anchor.top - 4;
        const maxTop = window.innerHeight - menuH - margin;
        if (top > maxTop) top = Math.max(margin, maxTop);
        setMenuPos({ top: Math.round(top), left: Math.round(left) });
      } catch {
        /* keep previous position */
      }
    };
    place();
    const onDocClick = (e) => {
      if (triggerRef.current?.contains(e.target)) return;
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [menuOpen, editable, resolvedMine, resolvedSent]);

  const startEdit = () => {
    setDraft(resolvedText);
    setEditing(true);
    setMenuOpen(false);
  };

  const saveEdit = () => {
    const value = draft.trim().slice(0, 2000);
    if (!value || value === resolvedText) {
      setEditing(false);
      return;
    }
    if (typeof onEdit === 'function') onEdit(resolvedId, value);
    setEditing(false);
  };

  const askDelete = (scope) => {
    setMenuOpen(false);
    if (typeof onDelete === 'function') onDelete(resolvedId, scope);
  };

  if (resolvedDeleted) {
    return (
      <div className={`${resolvedSent ? 'message sent' : 'message'} deleted`}>
        <p className="deleted-text">This message was deleted</p>
        <small>{resolvedTime}</small>
      </div>
    );
  }

  const openViewer = () => {
    if (typeof onView === 'function' && resolvedUrl) {
      onView({
        id: resolvedId,
        url: resolvedUrl,
        name: resolvedFileName,
        size: resolvedFileSize,
        kind: resolvedType,
      });
    }
  };

  return (
    <div
      ref={bubbleRef}
      className={`${resolvedSent ? 'message sent' : 'message'}${resolvedPending ? ' pending' : ''}`}
    >
      {(editable || typeof onDelete === 'function') && !editing && (
        <>
          <button
            ref={triggerRef}
            type="button"
            className={`bubble-trigger-outside${resolvedSent ? ' sent' : ''}`}
            aria-label="Message options"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
          >
            ⋯
          </button>
          {menuOpen &&
            createPortal(
              <span
                ref={menuRef}
                className="bubble-menu bubble-menu-portal"
                role="menu"
                style={menuPos ? { top: menuPos.top, left: menuPos.left } : { visibility: 'hidden' }}
              >
                {editable && (
                  <button type="button" role="menuitem" onClick={startEdit}>
                    Edit
                  </button>
                )}
                <button type="button" role="menuitem" onClick={() => askDelete('me')}>
                  Delete for me
                </button>
                {resolvedMine && (
                  <button type="button" role="menuitem" className="danger" onClick={() => askDelete('all')}>
                    Delete for everyone
                  </button>
                )}
              </span>,
              document.body,
            )}
        </>
      )}
      {resolvedType === 'image' && resolvedUrl && (
        <button type="button" className="bubble-media-btn" onClick={openViewer} aria-label={`View ${resolvedFileName || 'picture'}`}>
          <img src={resolvedUrl} alt={resolvedFileName || 'Shared picture'} className="bubble-image" loading="lazy" />
        </button>
      )}
      {resolvedType === 'file' && resolvedUrl && (
        <button type="button" className="bubble-media-btn bubble-file-btn" onClick={openViewer} aria-label={`View ${resolvedFileName || 'document'}`}>
          <span className="bubble-file" aria-hidden="true">
            <span className="bubble-file-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
            </span>
            <span className="bubble-file-meta">
              <span className="bubble-file-name">{resolvedFileName || 'Document'}</span>
              {resolvedFileSize != null && (
                <span className="bubble-file-size">{formatFileSize(resolvedFileSize)}</span>
              )}
            </span>
          </span>
        </button>
      )}
      {editing ? (
        <span className="bubble-edit">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={2000}
            rows={2}
            aria-label="Edit message"
            autoFocus
          />
          <span className="bubble-edit-actions">
            <button type="button" className="secondary" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="button" className="primary" onClick={saveEdit}>
              Save
            </button>
          </span>
        </span>
      ) : (
        resolvedText ? (
          <p>
            {resolvedText}
            {resolvedEditedAt && <span className="edited-mark"> (edited)</span>}
          </p>
        ) : null
      )}
      <small>
        {resolvedTime}
        {resolvedSent && (
          <>
            {'  '}
            <ReadReceipt status={resolvedStatus} />
          </>
        )}
      </small>
    </div>
  );
}
