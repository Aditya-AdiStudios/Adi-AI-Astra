/**
 * Live Call audio cues — calm, luminous harmonic style tuned for instant,
 * silky-smooth, clearly audible playback on both mobile and desktop speakers.
 *
 * Root-cause fixes for latency, choppiness & low volume:
 * 1. Pre-rendered cached stereo AudioBuffers: previously each play allocated a new
 *    ConvolverNode + 0.9s noise impulse + BiquadFilter + DynamicsCompressor on the fly,
 *    causing main-thread/audio-thread jank and startup delay. Baking the gentle hall
 *    shimmer, harmonic bloom, raised-cosine envelopes, and soft tanh loudness limiter
 *    directly into cached AudioBuffers makes every chime start at 0ms with zero clicks.
 * 2. Persistent unlocked shared AudioContext: never closed on call hangup, so the
 *    end chime plays immediately without stalling 2–3s during WebRTC/mic teardown.
 * 3. Higher clean loudness: peak-normalized to ~0.88 through a gentle tanh soft-limiter
 *    so chimes are clear and pleasant even on quiet phone speakers without clipping.
 */

let sharedAudioCtx: AudioContext | null = null;
const bufferCache = new WeakMap<AudioContext, Map<SoundKind, AudioBuffer>>();

type SoundKind = "start" | "end" | "toggleOn" | "toggleOff";

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

function getSharedAudioContext(): AudioContext | null {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
    try {
      sharedAudioCtx = new Ctor({ latencyHint: "interactive" });
    } catch {
      try {
        sharedAudioCtx = new Ctor();
      } catch {
        return null;
      }
    }
  }
  return sharedAudioCtx;
}

interface ChimeNoteSpec {
  freq: number;
  offset: number;
  duration: number;
  gain: number;
  shimmer?: boolean;
  glideToFreq?: number;
}

const SOUND_SPECS: Record<SoundKind, { notes: ChimeNoteSpec[]; tailSec: number; targetPeak: number }> = {
  // Luminous rising major chord bloom (E4 -> B4 -> E5 -> G#5)
  start: {
    notes: [
      { freq: 329.63, offset: 0.0, duration: 0.42, gain: 0.46, shimmer: true },
      { freq: 493.88, offset: 0.048, duration: 0.48, gain: 0.42, shimmer: true },
      { freq: 659.25, offset: 0.096, duration: 0.54, gain: 0.44, shimmer: true },
      { freq: 830.61, offset: 0.144, duration: 0.62, gain: 0.34, shimmer: true },
    ],
    tailSec: 0.24,
    targetPeak: 0.88,
  },
  // Smooth descending settle (G#5 -> E5 -> B4 -> E4)
  end: {
    notes: [
      { freq: 830.61, offset: 0.0, duration: 0.24, gain: 0.36, shimmer: false },
      { freq: 659.25, offset: 0.052, duration: 0.3, gain: 0.42, shimmer: true },
      { freq: 493.88, offset: 0.104, duration: 0.38, gain: 0.44, shimmer: true },
      { freq: 329.63, offset: 0.16, duration: 0.46, gain: 0.38, shimmer: false },
    ],
    tailSec: 0.22,
    targetPeak: 0.88,
  },
  // Crisp upward toggle chime (C5 -> E5)
  toggleOn: {
    notes: [
      { freq: 523.25, offset: 0.0, duration: 0.12, gain: 0.42, shimmer: false },
      { freq: 659.25, offset: 0.042, duration: 0.18, gain: 0.44, shimmer: true },
    ],
    tailSec: 0.1,
    targetPeak: 0.72,
  },
  // Soft downward toggle chime (C5 -> G4)
  toggleOff: {
    notes: [
      { freq: 523.25, offset: 0.0, duration: 0.12, gain: 0.4, shimmer: false },
      { freq: 392.0, offset: 0.042, duration: 0.18, gain: 0.38, shimmer: false },
    ],
    tailSec: 0.1,
    targetPeak: 0.68,
  },
};

/**
 * Synthesizes a smooth stereo AudioBuffer once with cosine-rounded attack/decay,
 * gentle harmonic shimmer, subtle algorithmic stereo echo tail, and soft tanh limiting.
 */
function buildChimeBuffer(ctx: AudioContext, kind: SoundKind): AudioBuffer {
  const spec = SOUND_SPECS[kind];
  const sr = ctx.sampleRate;
  const maxEnd = spec.notes.reduce((m, n) => Math.max(m, n.offset + n.duration), 0);
  const totalSec = maxEnd + spec.tailSec;
  const length = Math.ceil(totalSec * sr);

  const buffer = ctx.createBuffer(2, length, sr);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  const twoPi = Math.PI * 2;

  for (const note of spec.notes) {
    const startIdx = Math.floor(note.offset * sr);
    const durSamples = Math.max(1, Math.floor(note.duration * sr));
    const attackSamples = Math.max(1, Math.floor(0.012 * sr)); // 12ms raised-cosine attack (zero click)
    const pan = note.freq >= 600 ? 0.14 : -0.1; // subtle airy stereo spread
    const lGain = Math.cos(((pan + 1) * Math.PI) / 4);
    const rGain = Math.sin(((pan + 1) * Math.PI) / 4);

    let phase = 0;
    let phase2 = 0;
    let phaseSub = 0;

    for (let i = 0; i < durSamples; i++) {
      const idx = startIdx + i;
      if (idx >= length) break;

      const t = i / durSamples;
      // Smooth raised-cosine attack, velvety exponential-cosine release
      let env: number;
      if (i < attackSamples) {
        env = 0.5 * (1 - Math.cos((Math.PI * i) / attackSamples));
      } else {
        const rel = (i - attackSamples) / Math.max(1, durSamples - attackSamples);
        env = Math.pow(1 - rel, 2.05) * (0.5 + 0.5 * Math.cos(Math.PI * rel * 0.25));
      }

      const freq = note.glideToFreq
        ? note.freq + (note.glideToFreq - note.freq) * t
        : note.freq;

      phase += (twoPi * freq) / sr;
      let sample = Math.sin(phase);

      // Gentle fundamental body warmth (soft 2nd harmonic low enough to avoid harshness)
      phaseSub += (twoPi * freq * 0.5) / sr;
      sample += Math.sin(phaseSub) * 0.12;

      // Airy glass shimmer overtone
      if (note.shimmer) {
        phase2 += (twoPi * freq * 2.003) / sr;
        sample += Math.sin(phase2) * 0.16 * (1 - t * 0.4);
      }

      const val = sample * env * note.gain;
      left[idx] += val * lGain;
      right[idx] += val * rGain;
    }
  }

  // Subtle built-in stereo comb-free reflection tail (2 gentle taps, no heavy convolver)
  const tap1 = Math.floor(0.068 * sr);
  const tap2 = Math.floor(0.132 * sr);
  for (let i = tap1; i < length; i++) {
    left[i] += right[i - tap1] * 0.18;
    right[i] += left[i - tap1] * 0.16;
  }
  for (let i = tap2; i < length; i++) {
    left[i] += left[i - tap2] * 0.08;
    right[i] += right[i - tap2] * 0.09;
  }

  // Soft-saturation drive + exact peak normalization + 4ms tail fade-out for zero pops
  const drive = 1.65;
  let peak = 0;
  for (let i = 0; i < length; i++) {
    const l = Math.tanh(left[i] * drive);
    const r = Math.tanh(right[i] * drive);
    left[i] = l;
    right[i] = r;
    const abs = Math.max(Math.abs(l), Math.abs(r));
    if (abs > peak) peak = abs;
  }

  const norm = peak > 0.0001 ? spec.targetPeak / peak : 1;
  const fadeOutSamples = Math.min(length, Math.floor(0.015 * sr));
  for (let i = 0; i < length; i++) {
    let f = norm;
    if (i >= length - fadeOutSamples) {
      f *= (length - i) / fadeOutSamples;
    }
    left[i] *= f;
    right[i] *= f;
  }

  return buffer;
}

function getCachedBuffer(ctx: AudioContext, kind: SoundKind): AudioBuffer | null {
  try {
    let map = bufferCache.get(ctx);
    if (!map) {
      map = new Map<SoundKind, AudioBuffer>();
      bufferCache.set(ctx, map);
    }
    let buf = map.get(kind);
    if (!buf) {
      buf = buildChimeBuffer(ctx, kind);
      map.set(kind, buf);
    }
    return buf;
  } catch {
    return null;
  }
}

function playBufferedSound(kind: SoundKind): void {
  const ctx = getSharedAudioContext();
  if (!ctx) return;

  const buf = getCachedBuffer(ctx, kind);
  if (!buf) return;

  const trigger = () => {
    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Never let a UI chime throw into call lifecycle
    }
  };

  if (ctx.state === "running") {
    trigger();
    return;
  }

  // Context was suspended (rare after unlockCallAudio); resume and fire immediately
  ctx
    .resume()
    .then(() => {
      if (ctx.state === "running") trigger();
    })
    .catch(() => {});
}

const CALL_SOUNDS_STORAGE_KEY = "adi_live_call_sounds_enabled";

/**
 * Returns whether Live Call connect/disconnect/toggle chimes are enabled (defaults to true).
 */
export function isLiveCallSoundsEnabled(): boolean {
  try {
    if (typeof window === "undefined") return true;
    const raw = localStorage.getItem(CALL_SOUNDS_STORAGE_KEY);
    if (raw === "false" || raw === "0") return false;
    return true;
  } catch {
    return true;
  }
}

/**
 * Persists the user's Live Call chime preference.
 */
export function setLiveCallSoundsEnabled(enabled: boolean): void {
  try {
    if (typeof window !== "undefined") {
      localStorage.setItem(CALL_SOUNDS_STORAGE_KEY, enabled ? "true" : "false");
    }
  } catch {}
}

/**
 * Call immediately inside a user gesture handler to unlock audio AND pre-render
 * all chime buffers into RAM so start/end sounds play instantaneously with zero jank.
 */
export function unlockCallAudio(): void {
  const ctx = getSharedAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  // Pre-build all buffers upfront while inside the tap gesture
  try {
    getCachedBuffer(ctx, "start");
    getCachedBuffer(ctx, "end");
    getCachedBuffer(ctx, "toggleOn");
    getCachedBuffer(ctx, "toggleOff");
  } catch {}
}

/**
 * Subtle crisp chime for mute/unmute or hold/resume toggles.
 */
export function playCallStateBeep(
  active: boolean,
  _preferredCtx?: AudioContext | null
): void {
  if (!isLiveCallSoundsEnabled()) return;
  playBufferedSound(active ? "toggleOn" : "toggleOff");
}

/**
 * Instant, loud, silky rising major chord bloom when Live Call connects.
 */
export function playCallStartSound(_preferredCtx?: AudioContext | null): void {
  if (!isLiveCallSoundsEnabled()) return;
  playBufferedSound("start");
}

/**
 * Instant, loud, silky descending settle when Live Call ends.
 * Always plays on the persistent shared context so call teardown never stalls it.
 */
export function playCallEndSound(): void {
  if (!isLiveCallSoundsEnabled()) return;
  playBufferedSound("end");
}
