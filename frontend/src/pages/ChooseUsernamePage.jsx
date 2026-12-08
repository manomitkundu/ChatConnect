import React, { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import logoUrl from '../assets/chatconnect-logo.svg';
import { setUsername } from '../services/authService.js';

const TAKEN = new Set(['admin', 'chatconnect', 'ananya_sen', 'rahul_das']);
const LS_PROFILE = 'chatconnect-profile';
const LS_DONE = 'chatconnect-username-complete';

function sanitize(raw) {
  return (raw || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
}

export default function ChooseUsernamePage() {
  const [value, setValue] = useState('');
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);

  const name = sanitize(value);
  // Live availability against the database (debounced). The static TAKEN
  // set stays as an instant first filter; the server is the truth and the
  // submit-time 409 remains race-safe.
  const [remoteTaken, setRemoteTaken] = useState(false);
  // Guards out-of-order availability responses: only the latest query
  // may flip the taken flag, so a slow "taken" can never stick over a
  // fresh "available" (or vice versa).
  const checkRef = useRef(0);
  useEffect(() => {
    setRemoteTaken(false);
    if (!name || name.length < 3 || TAKEN.has(name)) return undefined;
    let cancelled = false;
    const myCheck = ++checkRef.current;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/users/check-username?username=${encodeURIComponent(name)}`);
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!cancelled && myCheck === checkRef.current && data && data.available === false) {
          setRemoteTaken(true);
        }
      } catch {
        /* offline: local checks + submit 409 still protect */
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [name]);

  const state = useMemo(() => {
    if (!name) {
      return { status: 'idle', message: 'Enter a username to continue.', valid: false };
    }
    if (name.length < 3) {
      return { status: 'error', message: 'Username must be at least 3 characters.', valid: false };
    }
    if (TAKEN.has(name) || remoteTaken) {
      return { status: 'error', message: `@${name} is already taken. Try another one.`, valid: false };
    }
    return { status: 'good', message: `@${name} is available.`, valid: true };
  }, [name, remoteTaken]);

  const handleChange = (e) => {
    setValue(sanitize(e.target.value).slice(0, 20));
    if (!touched) setTouched(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!state.valid || busy) return;
    const username = `@${name}`;
    setServerError('');
    setBusy(true);
    try {
      await setUsername(name);
    } catch (err) {
      const message = err?.message || 'Could not save username. Is the server running?';
      setServerError(message);
      toast.error(message);
      setBusy(false);
      return;
    }
    setBusy(false);
    toast.success('Username saved.');
    try {
      const raw = localStorage.getItem(LS_PROFILE);
      const prev = raw ? JSON.parse(raw) : {};
      localStorage.setItem(LS_PROFILE, JSON.stringify({ ...prev, username }));
      localStorage.setItem(LS_DONE, 'true');
    } catch {
      /* storage unavailable */
    }
    window.location.hash = '#/';
  };

  return (
    <div className="username-root">
      <style>{`
        .username-root { min-height: 100dvh; background: #F5F6FC; color: #1A1C35; font-family: Arial, Helvetica, sans-serif; }
        .username-root .top { height: 72px; min-height: 72px; display: flex; align-items: center; padding: 0 30px; background: #fff; border-bottom: 1px solid #e1e7ef; }
        .username-root .brand { display: flex; align-items: center; gap: 10px; font-size: 22px; font-weight: 700; color: #1A1C35; }
        .username-root .brand img { width: 31px; height: 31px; }
        .username-root .page { display: grid; place-items: center; padding: 40px 16px; min-height: calc(100dvh - 72px); }
        .username-root .card { width: 440px; max-width: 100%; background: #fff; border: 1px solid #e1e7ef; border-radius: 16px; box-shadow: 0 12px 32px rgba(18,38,63,0.16); padding: 32px 30px 30px; text-align: center; }
        .username-root .step { display: inline-block; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.2px; color: #7c8da2; background: #eef3f9; border-radius: 999px; padding: 6px 14px; margin: 0 0 16px; }
        .username-root .icon { width: 58px; height: 58px; min-width: 58px; min-height: 58px; border-radius: 50%; display: grid; place-items: center; margin: 0 auto 14px; background: linear-gradient(135deg, #5B5BD6 0%, #4949B8 100%); color: #fff; font-size: 28px; font-weight: 700; box-shadow: 0 6px 18px rgba(91, 91, 214, 0.32); }
        .username-root h1 { font-size: 24px; margin: 0; letter-spacing: -0.3px; }
        .username-root .subtitle { font-size: 14px; color: #7c8da2; margin: 8px 0 20px; line-height: 1.5; }
        .username-root form { text-align: left; }
        .username-root label { display: block; font-size: 14px; font-weight: 600; margin-bottom: 7px; }
        .username-root .input-wrap { display: flex; align-items: center; border: 1px solid #e1e7ef; border-radius: 9px; background: #fff; overflow: hidden; }
        .username-root .input-wrap:focus-within { border-color: #5B5BD6; box-shadow: 0 0 0 3px rgba(91, 91, 214, 0.15); }
        .username-root .input-wrap.good { border-color: #2f9e72; box-shadow: 0 0 0 3px rgba(47,158,114,.15); }
        .username-root .input-wrap.bad { border-color: #d64545; box-shadow: 0 0 0 3px rgba(214,69,69,.12); }
        .username-root .input-wrap .prefix { padding: 0 0 0 14px; color: #7c8da2; font-weight: 600; font-size: 14px; }
        .username-root .input-wrap input { flex: 1; min-width: 0; border: none; outline: none; padding: 13px 14px 13px 4px; font-size: 14px; color: #1A1C35; background: transparent; }
        .username-root .input-wrap input::placeholder { color: #93a3b5; }
        .username-root .feedback { font-size: 13px; margin: 8px 0 0; min-height: 18px; color: #7c8da2; }
        .username-root .feedback.error { color: #d64545; }
        .username-root .feedback.good { color: #2f9e72; }
        .username-root .rules { font-size: 12px; color: #8a98aa; margin: 8px 0 18px; line-height: 1.5; }
        .username-root .primary { width: 100%; border: none; border-radius: 9px; background: linear-gradient(100deg, #505BC7 0%, #355E9E 48%, #1A5F6F 100%); color: #fff; font-weight: 700; padding: 13px 18px; min-height: 46px; font-size: 14px; cursor: pointer; box-shadow: 0 8px 22px rgba(53, 94, 158, 0.32); transition: transform 0.18s ease, box-shadow 0.18s ease; }
        .username-root .primary:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 10px 26px rgba(53, 94, 158, 0.42); }
        .username-root .primary:active:not(:disabled) { transform: scale(0.98); }
        .username-root .primary:disabled { opacity: 0.55; cursor: not-allowed; transform: none; box-shadow: none; }
        body.dark .username-root, body.dark-mode .username-root { background: #F5F6FC; color: #1A1C35; }
        body.dark .username-root .top, body.dark-mode .username-root .top { background: #fff; border-bottom: 1px solid #e1e7ef; }
        body.dark .username-root .brand, body.dark-mode .username-root .brand { color: #1A1C35; }
        body.dark .username-root .card, body.dark-mode .username-root .card { background: #fff; border-color: #e1e7ef; color: #1A1C35; }
        body.dark .username-root h1, body.dark-mode .username-root h1 { color: #1A1C35; }
        body.dark .username-root .subtitle, body.dark-mode .username-root .subtitle { color: #7c8da2; }
        body.dark .username-root label, body.dark-mode .username-root label { color: #1A1C35; }
        body.dark .username-root .input-wrap, body.dark-mode .username-root .input-wrap { background: #fff; border-color: #e1e7ef; }
        body.dark .username-root .input-wrap .prefix, body.dark-mode .username-root .input-wrap .prefix { color: #7c8da2; }
        body.dark .username-root .input-wrap input, body.dark-mode .username-root .input-wrap input { color: #1A1C35; }
        body.dark .username-root .input-wrap input::placeholder, body.dark-mode .username-root .input-wrap input::placeholder { color: #93a3b5; }
        body.dark .username-root .feedback, body.dark-mode .username-root .feedback { color: #7c8da2; }
        body.dark .username-root .rules, body.dark-mode .username-root .rules { color: #8a98aa; }
      `}</style>

      <header className="top">
        <div className="brand">
          <img src={logoUrl} alt="ChatConnect logo" />
          <span>ChatConnect</span>
        </div>
      </header>

      <main className="page">
        <div className="card">
          <p className="step">One last step</p>
          <div className="icon" aria-hidden="true">@</div>
          <h1>Choose your username</h1>
          <p className="subtitle">This is how people will find you on ChatConnect.</p>

          <form onSubmit={handleSubmit}>
            <label htmlFor="username">Username</label>
            <div className={`input-wrap${state.status === 'error' ? ' bad' : state.status === 'good' ? ' good' : ''}`}>
              <span className="prefix" aria-hidden="true">@</span>
              <input
                id="username"
                type="text"
                value={name}
                onChange={handleChange}
                maxLength={20}
                placeholder="your_username"
                autoComplete="username"
                aria-describedby="username-feedback"
                aria-invalid={state.status === 'error'}
              />
            </div>
            <p
              id="username-feedback"
              className={`feedback${state.status === 'error' ? ' error' : state.status === 'good' ? ' good' : ''}`}
              role="status"
            >
              {state.status === 'good' ? `\u2713 ${state.message}` : state.message}
            </p>
            <p className="rules">Use 3-20 lowercase letters, numbers or _ only.</p>
            {serverError && (
              <p className="feedback error" role="alert">
                {serverError}
              </p>
            )}
            <button type="submit" className="primary" disabled={!state.valid || busy}>
              Continue to ChatConnect
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
