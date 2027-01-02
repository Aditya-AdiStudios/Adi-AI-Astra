/**
 * Live Call audio cues — designed in the calm, luminous harmonic style
 * of Gemini Live / Google AI Studio Live.
 *
 * Root cause fix for missing start chime:
 * Previously, oscillators were scheduled immediately against a suspended AudioContext
 * right after `getUserMedia` / `navigator.audioSession.type = "play-and-record"`.
 * `scheduleOnRunningContext()` awaits `ctx.resume()` (and falls back to the persistent
 * shared context) before scheduling so both start and end chimes always play reliably.
 */

let sharedAudioCtx: AudioContext | null = null;
const reverbCache = new WeakMap<AudioContext, ConvolverNode>();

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
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

/**
 * Generates a short, silky procedural stereo hall impulse for warm Gemini-like tails.
 */
function getWarmReverb(ctx: AudioContext): ConvolverNode | null {
  const cached = reverbCache.get(ctx);
  if (cached) return cached;

  try {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * 0.9);
    const impulse = ctx.createBuffer(2, length, sampleRate);

    for (let ch = 0; ch < 2; ch += 1) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i += 1) {
        const t = i / length;
        // Smooth exponential decay with soft onset (no harsh slap)
        const env = Math.pow(1 - t, 2.8) * Math.min(1, i / (sampleRate * 0.014));
        data[i] = (Math.random() * 2 - 1) * env * 0.5;
      }
    }

    const convolver = ctx.createConvolver();
    convolver.buffer = impulse;
    reverbCache.set(ctx, convolver);
    return convolver;
  } catch {
    return null;
  }
}

interface ChimeNote {
  freq: number;
  offset: number;
  duration: number;
  gain: number;
  shimmer?: boolean;
}

function renderWarmChime(ctx: AudioContext, notes: ChimeNote[], masterPeak = 0.24): void {
  const now = ctx.currentTime + 0.015;

  // Gentle master chain: lowpass air softener -> transparent limiter -> destination
  const master = ctx.createGain();
  master.gain.setValueAtTime(masterPeak, now);

  const airFilter = ctx.createBiquadFilter();
  airFilter.type = "lowpass";
  airFilter.frequency.setValueAtTime(4200, now);
  airFilter.Q.setValueAtTime(0.6, now);

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-14, now);
  compressor.knee.setValueAtTime(18, now);
  compressor.ratio.setValueAtTime(3.2, now);
  compressor.attack.setValueAtTime(0.004, now);
  compressor.release.setValueAtTime(0.18, now);

  master.connect(airFilter);
  airFilter.connect(compressor);
  compressor.connect(ctx.destination);

  const reverb = getWarmReverb(ctx);
  let wetGain: GainNode | null = null;
  if (reverb) {
    wetGain = ctx.createGain();
    wetGain.gain.setValueAtTime(0.28, now);
    wetGain.connect(reverb);
    reverb.connect(airFilter);
  }

  for (const n of notes) {
    const start = now + n.offset;
    const stop = start + n.duration + 0.08;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(n.gain, start + 0.022);
    env.gain.exponentialRampToValueAtTime(n.gain * 0.45, start + n.duration * 0.42);
    env.gain.exponentialRampToValueAtTime(0.0001, start + n.duration);

    env.connect(master);
    if (wetGain) env.connect(wetGain);

    // Pure sine fundamental
    const fund = ctx.createOscillator();
    fund.type = "sine";
    fund.frequency.setValueAtTime(n.freq, start);
    fund.connect(env);
    fund.start(start);
    fund.stop(stop);

    // Soft octave + slight detune shimmer for glass-like warmth
    if (n.shimmer) {
      const overtone = ctx.createOscillator();
      const overtoneGain = ctx.createGain();
      overtone.type = "sine";
      overtone.frequency.setValueAtTime(n.freq * 2, start);
      overtone.detune.setValueAtTime(4, start);
      overtoneGain.gain.setValueAtTime(0.14, start);

      overtone.connect(overtoneGain);
      overtoneGain.connect(env);
      overtone.start(start);
      overtone.stop(stop);
    }
  }
}

function scheduleOnRunningContext(
  preferredCtx: AudioContext | null | undefined,
  draw: (ctx: AudioContext) => void
): void {
  const ctx =
    preferredCtx && preferredCtx.state !== "closed"
      ? preferredCtx
      : getSharedAudioContext();
  if (!ctx) return;

  const fire = () => {
    try {
      draw(ctx);
    } catch {
      // Never let a UI chime throw into call lifecycle
    }
  };

  if (ctx.state === "running") {
    fire();
    return;
  }

  ctx
    .resume()
    .then(() => {
      if (ctx.state === "running") {
        fire();
      } else {
        const fallback = getSharedAudioContext();
        if (fallback && fallback !== ctx) {
          fallback.resume().then(() => {
            if (fallback.state === "running") {
              try {
                draw(fallback);
              } catch {}
            }
          }).catch(() => {});
        }
      }
    })
    .catch(() => {
      const fallback = getSharedAudioContext();
      if (fallback && fallback !== ctx) {
        fallback.resume().then(() => {
          if (fallback.state === "running") {
            try {
              draw(fallback);
            } catch {}
          }
        }).catch(() => {});
      }
    });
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
 * Call immediately inside a user gesture handler to unlock audio on iOS/Android/Safari.
 */
export function unlockCallAudio(): void {
  const ctx = getSharedAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
}

/**
 * Subtle soft chime for mute/unmute or hold/resume toggles.
 */
export function playCallStateBeep(
  active: boolean,
  preferredCtx?: AudioContext | null
): void {
  if (!isLiveCallSoundsEnabled()) return;
  scheduleOnRunningContext(preferredCtx, (ctx) => {
    renderWarmChime(
      ctx,
      active
        ? [
            { freq: 523.25, offset: 0.0, duration: 0.14, gain: 0.18, shimmer: false },
            { freq: 659.25, offset: 0.055, duration: 0.2, gain: 0.2, shimmer: true },
          ]
        : [
            { freq: 523.25, offset: 0.0, duration: 0.16, gain: 0.18, shimmer: false },
            { freq: 392.0, offset: 0.055, duration: 0.2, gain: 0.16, shimmer: false },
          ],
      0.22
    );
  });
}

/**
 * Luminous rising major chord bloom (E4 -> B4 -> E5 -> G#5) when Live Call connects.
 */
export function playCallStartSound(preferredCtx?: AudioContext | null): void {
  if (!isLiveCallSoundsEnabled()) return;
  scheduleOnRunningContext(preferredCtx, (ctx) => {
    renderWarmChime(
      ctx,
      [
        { freq: 329.63, offset: 0.0, duration: 0.56, gain: 0.34, shimmer: true }, // E4
        { freq: 493.88, offset: 0.06, duration: 0.62, gain: 0.28, shimmer: true }, // B4
        { freq: 659.25, offset: 0.12, duration: 0.68, gain: 0.32, shimmer: true }, // E5
        { freq: 830.61, offset: 0.18, duration: 0.78, gain: 0.22, shimmer: true }, // G#5
      ],
      0.34
    );
  });
}

/**
 * Calm descending settle (G#5 -> E5 -> B4 -> G4) when Live Call ends.
 * Always plays on the persistent shared context because the call output context closes on hangup.
 */
export function playCallEndSound(): void {
  if (!isLiveCallSoundsEnabled()) return;
  scheduleOnRunningContext(getSharedAudioContext(), (ctx) => {
    renderWarmChime(
      ctx,
      [
        { freq: 830.61, offset: 0.0, duration: 0.32, gain: 0.22, shimmer: false }, // G#5
        { freq: 659.25, offset: 0.07, duration: 0.4, gain: 0.26, shimmer: true }, // E5
        { freq: 493.88, offset: 0.14, duration: 0.48, gain: 0.28, shimmer: true }, // B4
        { freq: 392.0, offset: 0.22, duration: 0.64, gain: 0.22, shimmer: false }, // G4
      ],
      0.3
    );
  });
}
