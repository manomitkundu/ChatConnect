// Distinct send/receive notification sounds (WebAudio, no assets).
// Send: quick confident rising two-tone. Receive: soft descending chime.
// Both are subtle by design; callers must already honor the sound toggle.

let sharedCtx = null;

function getCtx() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!sharedCtx) sharedCtx = new Ctx();
    if (sharedCtx.state === 'suspended') {
      sharedCtx.resume().catch(() => {});
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

function tone(ctx, { freq, at, dur, gain = 0.08, type = 'sine' }) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
  g.gain.exponentialRampToValueAtTime(gain, ctx.currentTime + at + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + dur);
  osc.connect(g);
  g.connect(ctx.destination);
  osc.start(ctx.currentTime + at);
  osc.stop(ctx.currentTime + at + dur + 0.05);
}

export function playSend() {
  try {
    const ctx = getCtx();
    if (!ctx) return;
    tone(ctx, { freq: 660, at: 0, dur: 0.1 });
    tone(ctx, { freq: 880, at: 0.09, dur: 0.14 });
  } catch {
    /* audio unavailable */
  }
}

export function playReceive() {
  try {
    const ctx = getCtx();
    if (!ctx) return;
    tone(ctx, { freq: 880, at: 0, dur: 0.12, gain: 0.06 });
    tone(ctx, { freq: 659, at: 0.11, dur: 0.18, gain: 0.06 });
  } catch {
    /* audio unavailable */
  }
}
