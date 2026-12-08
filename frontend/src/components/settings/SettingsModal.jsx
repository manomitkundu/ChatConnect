import React, { useEffect, useState } from 'react';
import ThemeToggle from './ThemeToggle.jsx';
import NotificationToggle from './NotificationToggle.jsx';
import { initialsFor } from '../../utils/initials.js';
import PersonAvatar from '../common/PersonAvatar.jsx';
import './SettingsModal.css';

function loadBool(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function saveBool(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

export default function SettingsModal({
  open,
  onClose,
  dark,
  sound,
  receipt,
  online,
  onToggleDark = () => {},
  onToggleSound = () => {},
  onToggleReceipt = () => {},
  onToggleOnline = () => {},
  onOpenBlocked = () => {},
  onChangePassword = () => {},
  passwordSet = true,
  blockedCount = 0,
  profileName,
  profilePhoto,
}) {
  const [receiptLocal, setReceiptLocal] = useState(() =>
    loadBool('receipt-setting', receipt ?? true),
  );
  const [onlineLocal, setOnlineLocal] = useState(() =>
    loadBool('online-setting', online ?? true),
  );
  const receiptChecked = receipt ?? receiptLocal;
  const onlineChecked = online ?? onlineLocal;

  useEffect(() => {
    saveBool('dark-setting', !!dark);
    document.body.classList.toggle('dark', !!dark);
    document.body.classList.toggle('dark-mode', !!dark);
  }, [dark]);

  useEffect(() => {
    saveBool('sound-setting', !!sound);
  }, [sound]);

  useEffect(() => {
    saveBool('receipt-setting', !!receiptChecked);
  }, [receiptChecked]);

  useEffect(() => {
    saveBool('online-setting', !!onlineChecked);
  }, [onlineChecked]);

  const handleReceipt = (e) => {
    if (receipt === undefined) setReceiptLocal(e.target.checked);
    onToggleReceipt(e);
  };

  const handleOnline = (e) => {
    if (online === undefined) setOnlineLocal(e.target.checked);
    onToggleOnline(e);
  };

  if (!open) return null;
  return (
    <div className="dialog-overlay" onClick={onClose}>
      <div
        className="dialog settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-head">
          <h2>Settings</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            &times;
          </button>
        </div>

        <div className="settings-profile">
          <div className="avatar own" aria-hidden="true">
            <PersonAvatar src={profilePhoto} name={profileName} fallback={initialsFor(profileName)} alt="" />
          </div>
          <div className="settings-profile-copy">
            <strong>{profileName || 'Jiya'}</strong>
            <small>Member since 2026</small>
          </div>
        </div>

        <NotificationToggle
          id="sound-setting"
          label="Notification sound"
          desc="Play a sound when a new message arrives"
          checked={!!sound}
          onChange={onToggleSound}
        />

        <NotificationToggle
          id="receipt-setting"
          label="Read receipts"
          desc="Let contacts know when you have read their messages"
          checked={!!receiptChecked}
          onChange={handleReceipt}
        />

        <NotificationToggle
          id="online-setting"
          label="Online status"
          desc="Show contacts when you are active"
          checked={!!onlineChecked}
          onChange={handleOnline}
        />

        <div className="setting-row">
          <div className="setting-copy">
            <strong>Dark mode</strong>
            <small>Use a darker colour theme</small>
          </div>
          <ThemeToggle checked={!!dark} onChange={onToggleDark} />
        </div>

        <div className="setting-row">
          <div className="setting-copy">
            <strong>Blocked contacts{blockedCount ? ` (${blockedCount})` : ''}</strong>
            <small>View or unblock contacts</small>
          </div>
          <button type="button" className="secondary" onClick={onOpenBlocked}>
            View list
          </button>
        </div>

        <div className="setting-row">
          <div className="setting-copy">
            <strong>{passwordSet ? 'Change password' : 'Set password'}</strong>
            <small>
              {passwordSet
                ? 'Update your login password'
                : 'Add a password to log in with email too'}
            </small>
          </div>
          <button type="button" className="secondary" onClick={onChangePassword}>
            {passwordSet ? 'Change' : 'Set'}
          </button>
        </div>

        <div className="settings-actions">
          <button type="button" className="primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
