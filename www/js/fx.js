// Little bits of joy: synthesized sound effects (no audio files) and confetti.

let ctx = null;
let enabled = true;

export function setSoundEnabled(on) {
  enabled = !!on;
}

const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function audio() {
  if (!enabled) return null;
  try {
    ctx = ctx || new (globalThis.AudioContext || globalThis.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq, start, dur, { type = 'sine', gain = 0.18, slideTo = null } = {}) {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + start;
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(a.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

const NOTE = { C5: 523.25, D5: 587.33, E5: 659.25, G5: 783.99, A5: 880, C6: 1046.5, E6: 1318.5, G4: 392, C4: 261.63 };

export const sfx = {
  tap() {
    tone(660, 0, 0.07, { type: 'triangle', gain: 0.12 });
  },
  love() {
    tone(NOTE.C5, 0, 0.12, { type: 'triangle' });
    tone(NOTE.E5, 0.08, 0.12, { type: 'triangle' });
    tone(NOTE.G5, 0.16, 0.12, { type: 'triangle' });
    tone(NOTE.C6, 0.24, 0.25, { type: 'triangle' });
  },
  okay() {
    tone(NOTE.E5, 0, 0.12, { type: 'triangle' });
    tone(NOTE.G5, 0.1, 0.18, { type: 'triangle' });
  },
  nope() {
    tone(300, 0, 0.35, { type: 'sawtooth', gain: 0.08, slideTo: 120 });
  },
  school() {
    tone(NOTE.G5, 0, 0.1, { type: 'square', gain: 0.07 });
    tone(NOTE.C6, 0.09, 0.16, { type: 'square', gain: 0.07 });
  },
  pack() {
    tone(NOTE.C5, 0, 0.1, { type: 'square', gain: 0.07 });
    tone(NOTE.G4, 0.09, 0.16, { type: 'square', gain: 0.07 });
  },
  flip() {
    tone(400, 0, 0.18, { type: 'sine', gain: 0.12, slideTo: 1200 });
  },
  fanfare() {
    [NOTE.C5, NOTE.E5, NOTE.G5, NOTE.C6].forEach((f, i) => tone(f, i * 0.12, 0.2, { type: 'triangle', gain: 0.16 }));
    tone(NOTE.E6, 0.5, 0.5, { type: 'triangle', gain: 0.16 });
    tone(NOTE.C6, 0.5, 0.5, { type: 'triangle', gain: 0.1 });
  },
  oops() {
    tone(220, 0, 0.15, { type: 'square', gain: 0.06 });
    tone(196, 0.12, 0.2, { type: 'square', gain: 0.06 });
  },
};

const COLORS = ['#FF6B6B', '#FFB703', '#06D6A0', '#4CC9F0', '#9B5DE5', '#F15BB5', '#FB8500'];

export function confetti({ count = 140, duration = 2600 } = {}) {
  if (reducedMotion()) return;
  const canvas = document.getElementById('confetti');
  if (!canvas) return;
  const c = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const W = window.innerWidth;
  const H = window.innerHeight;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.display = 'block';
  c.scale(dpr, dpr);
  const parts = Array.from({ length: count }, () => ({
    x: W / 2 + (Math.random() - 0.5) * W * 0.3,
    y: H * 0.35,
    vx: (Math.random() - 0.5) * 14,
    vy: -Math.random() * 14 - 4,
    r: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3,
    w: 6 + Math.random() * 8,
    h: 4 + Math.random() * 6,
    color: COLORS[(Math.random() * COLORS.length) | 0],
  }));
  const start = performance.now();
  function frame(now) {
    const t = now - start;
    c.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.vy += 0.35;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      c.save();
      c.globalAlpha = Math.max(0, 1 - t / duration);
      c.translate(p.x, p.y);
      c.rotate(p.r);
      c.fillStyle = p.color;
      c.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      c.restore();
    }
    if (t < duration) requestAnimationFrame(frame);
    else {
      c.clearRect(0, 0, W, H);
      canvas.style.display = 'none';
    }
  }
  requestAnimationFrame(frame);
}
