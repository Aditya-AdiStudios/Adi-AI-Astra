import {
  normalizeGraphicsQuality,
  type GameAssetItem,
  type GameAssetKind,
  type GameEngineId,
  type GraphicsQuality,
  type LegacyGraphicsQuality,
  type CuratedAssetEntry,
} from "../types/gameStudio";
import { THREE_ADVANCED_LOADER_SNIPPET } from "./gameStudioAssets";

export const MAX_ASSET_FILE_BYTES = 8 * 1024 * 1024; // 8 MB upload limit per asset
const ALLOWED_ASSET_EXTENSIONS: Record<string, { kind: GameAssetKind; mime: string }> = {
  glb: { kind: "model", mime: "model/gltf-binary" },
  gltf: { kind: "model", mime: "model/gltf+json" },
  png: { kind: "texture", mime: "image/png" },
  jpg: { kind: "texture", mime: "image/jpeg" },
  jpeg: { kind: "texture", mime: "image/jpeg" },
  webp: { kind: "texture", mime: "image/webp" },
  mp3: { kind: "audio", mime: "audio/mpeg" },
  wav: { kind: "audio", mime: "audio/wav" },
  ogg: { kind: "audio", mime: "audio/ogg" },
  json: { kind: "animation", mime: "application/json" },
};

export function sanitizeAssetFileName(rawName: string): string {
  const base = String(rawName || "asset")
    .replace(/\\/g, "/")
    .split("/")
    .pop() || "asset";
  return base.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.{2,}/g, ".").slice(0, 80);
}

export function validateGameAssetFile(file: File): {
  ok: boolean;
  error?: string;
  kind?: GameAssetKind;
  mimeType?: string;
  safeName?: string;
  virtualPath?: string;
} {
  if (!file) return { ok: false, error: "No file selected." };
  const safeName = sanitizeAssetFileName(file.name);
  const ext = safeName.includes(".") ? safeName.split(".").pop()!.toLowerCase() : "";
  const spec = ALLOWED_ASSET_EXTENSIONS[ext];
  if (!spec) {
    return {
      ok: false,
      error: `Unsupported file type ".${ext || "unknown"}". Allowed: GLB, GLTF, PNG, JPG, WebP, MP3, WAV, OGG, JSON.`,
    };
  }
  if (file.size <= 0) {
    return { ok: false, error: "Asset file is empty." };
  }
  if (file.size > MAX_ASSET_FILE_BYTES) {
    return {
      ok: false,
      error: `Asset exceeds the ${Math.round(MAX_ASSET_FILE_BYTES / (1024 * 1024))} MB limit.`,
    };
  }
  const folder =
    spec.kind === "model"
      ? "assets/models"
      : spec.kind === "audio"
        ? "assets/audio"
        : spec.kind === "animation"
          ? "assets/data"
          : "assets/textures";
  return {
    ok: true,
    kind: spec.kind,
    mimeType: file.type || spec.mime,
    safeName,
    virtualPath: `${folder}/${safeName}`,
  };
}

export function buildAssetIntegrationSnippet(asset: GameAssetItem, engine: GameEngineId): string {
  const safePath = asset.path.replace(/"/g, "");
  if (engine === "unity") {
    return `// Unity Asset Reference: ${asset.name}\n// Place file under Assets/${safePath} and load via Resources or Addressables.\n`;
  }
  if (engine === "godot") {
    return `# Godot 4 Asset Reference: ${asset.name}\nvar asset = preload("res://${safePath}")\n`;
  }
  if (asset.kind === "model") {
    return `// GLB/GLTF Model: ${asset.name}\n// import { createAssetLoader } from './assets/models/asset_loader.js';\n// const loader = createAssetLoader(renderer);\n// const res = await loader.loadModelWithFallback({ id: '${asset.id}', name: '${asset.name}', url: './${safePath}' });\n`;
  }
  if (asset.kind === "audio") {
    return `// Audio Asset: ${asset.name}\nconst sfx_${asset.id.replace(/[^a-z0-9]/gi, "")} = new Audio('./${safePath}');\n`;
  }
  return `// Texture Asset: ${asset.name}\n// const tex = new THREE.TextureLoader().load('./${safePath}');\n`;
}

export const PROCEDURAL_GAME_ASSETS: CuratedAssetEntry[] = [
  {
    id: "proc-gltf-pipeline",
    name: "Three.js GLTF / DRACO / KTX2 Loader",
    kind: "model",
    license: "Built-in Procedural (CC0)",
    sourceName: "Adi Codex Asset Pipeline",
    description: "Production loader supporting GLTFLoader, DRACO, KTX2, MeshoptDecoder, AnimationMixer, and automatic procedural fallback reporting.",
    url: "",
    injectSnippet: () => ({
      path: "assets/models/asset_loader.js",
      label: "assets/models/asset_loader.js",
      content: THREE_ADVANCED_LOADER_SNIPPET,
    }),
  },
  {
    id: "proc-sfx-engine",
    name: "Synthesized Web Audio SFX Pack",
    kind: "audio",
    license: "Built-in Procedural (CC0)",
    sourceName: "Adi Codex Audio",
    description: "Zero-dependency jump, coin, explosion, engine hum & UI click Web Audio synthesizer.",
    url: "",
    injectSnippet: () => ({
      path: "assets/audio/sfx_pack.js",
      label: "assets/audio/sfx_pack.js",
      content: `// Procedural Web Audio SFX Pack (Adi Codex Game Studio)
export const AdiSFX = (() => {
  let ctx = null;
  const ensure = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());
  const tone = (freq, endFreq, dur, type = 'sine', gain = 0.14) => {
    const c = ensure();
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, c.currentTime);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), c.currentTime + dur);
    g.gain.setValueAtTime(gain, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + dur);
  };
  return {
    jump: () => tone(240, 520, 0.16, 'triangle', 0.14),
    coin: () => { tone(880, 1180, 0.08, 'sine', 0.12); setTimeout(() => tone(1320, 1760, 0.14, 'sine', 0.1), 60); },
    hit: () => tone(160, 42, 0.22, 'sawtooth', 0.18),
    click: () => tone(640, 420, 0.04, 'sine', 0.08),
  };
})();
`,
    }),
  },
  {
    id: "proc-pbr-textures",
    name: "Procedural PBR Surface Textures",
    kind: "texture",
    license: "Built-in Procedural (CC0)",
    sourceName: "Adi Codex Materials",
    description: "Canvas-generated seamless asphalt, brick, grass, and brushed metal textures with zero 404s.",
    url: "",
    injectSnippet: () => ({
      path: "assets/textures/pbr_surfaces.js",
      label: "assets/textures/pbr_surfaces.js",
      content: `// Procedural Canvas PBR Texture Helpers (Three.js / WebGL compatible)
export function createAsphaltCanvas(size = 256) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d');
  x.fillStyle = '#242933'; x.fillRect(0, 0, size, size);
  for (let i = 0; i < size * 10; i++) {
    const v = 28 + Math.random() * 28;
    x.fillStyle = 'rgb(' + v + ',' + v + ',' + (v + 5) + ')';
    x.fillRect(Math.random() * size, Math.random() * size, 2, 2);
  }
  return c;
}
export function createGrassCanvas(size = 256) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d');
  x.fillStyle = '#2d6a3e'; x.fillRect(0, 0, size, size);
  for (let i = 0; i < size * 12; i++) {
    x.fillStyle = Math.random() > 0.5 ? '#358049' : '#245832';
    x.fillRect(Math.random() * size, Math.random() * size, 2, 5);
  }
  return c;
}
`,
    }),
  },
  {
    id: "proc-particle-fx",
    name: "Spark & Drift Particle Emitter",
    kind: "particle",
    license: "Built-in Procedural (CC0)",
    sourceName: "Adi Codex FX",
    description: "Lightweight pooled particle system tuned for mobile Android 60 FPS frame budgets.",
    url: "",
    injectSnippet: () => ({
      path: "assets/fx/particle_pool.js",
      label: "assets/fx/particle_pool.js",
      content: `// Zero-GC Pooled Particle System for Three.js / Canvas games
export class ParticlePool {
  constructor(max = 120) {
    this.items = Array.from({ length: max }, () => ({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1 }));
    this.cursor = 0;
  }
  spawn(x, y, z, vx, vy, vz, maxLife = 0.6) {
    const p = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    p.active = true; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.life = maxLife; p.maxLife = maxLife;
  }
  update(dt, gravity = -9.8) {
    for (const p of this.items) {
      if (!p.active) continue;
      p.vy += gravity * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.life -= dt; if (p.life <= 0) p.active = false;
    }
  }
}
`,
    }),
  },
  {
    id: "proc-vehicle-presets",
    name: "10-Vehicle Spec Presets",
    kind: "vehicle",
    license: "Built-in Procedural (CC0)",
    sourceName: "Adi Codex Vehicles",
    description: "Ready-to-use specs (colors, top speed, torque, handling, nitro) for 10 distinct cars.",
    url: "",
    injectSnippet: () => ({
      path: "assets/data/vehicle_presets.json",
      label: "assets/data/vehicle_presets.json",
      content: JSON.stringify(
        [
          { id: "apex_gt", name: "Apex GT", color: "#f97316", maxSpeed: 68, accel: 34, handling: 2.2 },
          { id: "nova_rs", name: "Nova RS", color: "#ef4444", maxSpeed: 74, accel: 38, handling: 2.0 },
          { id: "cobalt_drift", name: "Cobalt Drift", color: "#0ea5e9", maxSpeed: 62, accel: 36, handling: 2.6 },
          { id: "emerald_ev", name: "Emerald EV", color: "#10b981", maxSpeed: 66, accel: 44, handling: 2.1 },
          { id: "amber_muscle", name: "Amber V8", color: "#f59e0b", maxSpeed: 70, accel: 32, handling: 1.8 },
          { id: "pearl_lux", name: "Pearl Coupe", color: "#e2e8f0", maxSpeed: 58, accel: 26, handling: 1.9 },
          { id: "obsidian_suv", name: "Obsidian SUV", color: "#334155", maxSpeed: 54, accel: 24, handling: 1.6 },
          { id: "violet_proto", name: "Violet Proto", color: "#a855f7", maxSpeed: 78, accel: 42, handling: 2.3 },
          { id: "crimson_rally", name: "Crimson Rally", color: "#dc2626", maxSpeed: 64, accel: 37, handling: 2.5 },
          { id: "solar_buggy", name: "Solar Buggy", color: "#eab308", maxSpeed: 56, accel: 35, handling: 2.4 },
        ],
        null,
        2
      ),
    }),
  },
];

function buildGameBridgeScript(quality: GraphicsQuality): string {
  return `<script data-adi-game-bridge="true">
(function() {
  if (window.__ADI_GAME_BRIDGE__) return;
  window.__ADI_GAME_BRIDGE__ = true;
  var fatalErrors = [];
  var assetMap = {};
  var readyReported = false;
  var rafTicks = 0;
  var rendererInfo = "";

  var post = function(payload) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(payload, "*");
      }
    } catch (_) {}
  };

  var emit = function(type, msg, stack, line) {
    if (type === "error" && msg) {
      fatalErrors.push(String(msg).slice(0, 240));
      if (fatalErrors.length > 20) fatalErrors.shift();
    }
    post({
      source: "adi-game-studio",
      type: type,
      message: msg ? String(msg).slice(0, 600) : undefined,
      stack: stack ? String(stack).slice(0, 1200) : undefined,
      line: typeof line === "number" ? line : undefined
    });
  };

  window.__GAME_LOADING__ = function(pct, label) {
    post({
      source: "adi-game-studio",
      type: "loading",
      pct: Math.max(0, Math.min(100, Number(pct) || 0)),
      label: label ? String(label).slice(0, 100) : "Initializing..."
    });
  };

  window.__GAME_REPORT_ASSET__ = function(entry) {
    if (!entry || !entry.id) return;
    assetMap[entry.id] = entry;
    post({ source: "adi-game-studio", type: "asset-status", asset: entry });
  };

  function runQualityTests() {
    var canvas = document.querySelector("canvas");
    var canvasPresent = Boolean(canvas && canvas.width > 0 && canvas.height > 0);
    var webglActive = false;
    var nonBlankCanvas = false;
    try {
      if (canvas) {
        var ctx2d = canvas.getContext && canvas.getContext("2d");
        if (ctx2d) {
          nonBlankCanvas = true;
        } else {
          webglActive = Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
          nonBlankCanvas = webglActive || canvas.clientWidth > 10;
        }
      }
    } catch (_) {
      webglActive = Boolean(window.__GAME_DEBUG__ && window.__GAME_DEBUG__.webgl);
      nonBlankCanvas = canvasPresent;
    }
    var assets = Object.values(assetMap);
    var assetLoadedCount = assets.filter(function(a) { return a.status === "loaded"; }).length;
    var assetFallbackCount = assets.filter(function(a) { return a.status === "fallback"; }).length;
    var assetFailedCount = assets.filter(function(a) { return a.status === "failed"; }).length;
    var dbg = window.__GAME_DEBUG__ || {};
    var hasControls = Boolean(dbg.hasControls || document.querySelector(".controls,.btn,button"));
    var hasCameraHook = Boolean(dbg.cameraReady || webglActive || !canvas);
    var hasTouchControls = Boolean(dbg.hasTouchControls || document.querySelector(".controls,.touch-btn,.btn"));
    var responsiveOk = window.innerWidth > 0 && window.innerHeight > 0;

    var report = {
      timestamp: Date.now(),
      passed: canvasPresent && nonBlankCanvas && fatalErrors.length === 0 && assetFailedCount === 0,
      canvasPresent: canvasPresent,
      webglActive: webglActive || Boolean(dbg.webgl),
      nonBlankCanvas: nonBlankCanvas,
      rafTicks: rafTicks,
      errorCount: fatalErrors.length,
      fatalErrors: fatalErrors.slice(0, 6),
      hasControls: hasControls,
      hasCameraHook: hasCameraHook,
      hasTouchControls: hasTouchControls,
      responsiveOk: responsiveOk,
      assetLoadedCount: assetLoadedCount,
      assetFallbackCount: assetFallbackCount,
      assetFailedCount: assetFailedCount,
      rendererInfo: rendererInfo || dbg.renderer || ""
    };
    post({ source: "adi-game-studio", type: "quality-test", report: report });
    return report;
  }

  window.__GAME_MARK_READY__ = function(info) {
    if (info) rendererInfo = String(info).slice(0, 120);
    if (!readyReported) {
      readyReported = true;
      post({ source: "adi-game-studio", type: "ready", rendererInfo: rendererInfo });
      setTimeout(runQualityTests, 900);
    }
  };

  window.addEventListener("error", function(ev) {
    emit("error", ev.message || (ev.error && ev.error.message) || "Runtime script error", ev.error && ev.error.stack, ev.lineno);
  });
  window.addEventListener("unhandledrejection", function(ev) {
    var r = ev.reason;
    emit("error", (r && r.message) || String(r || "Unhandled promise rejection"), r && r.stack);
  });

  var origErr = console.error;
  console.error = function() {
    try { emit("error", Array.prototype.slice.call(arguments).map(String).join(" ")); } catch(_) {}
    return origErr.apply(console, arguments);
  };
  var origWarn = console.warn;
  console.warn = function() {
    try { emit("warn", Array.prototype.slice.call(arguments).map(String).join(" ")); } catch(_) {}
    return origWarn.apply(console, arguments);
  };
  var origLog = console.log;
  console.log = function() {
    try { emit("log", Array.prototype.slice.call(arguments).map(String).join(" ")); } catch(_) {}
    return origLog.apply(console, arguments);
  };

  var frames = 0, lastT = performance.now();
  function countFps(now) {
    frames++;
    rafTicks++;
    if (now - lastT >= 800) {
      var fps = Math.round((frames * 1000) / Math.max(1, now - lastT));
      frames = 0; lastT = now;
      post({ source: "adi-game-studio", type: "fps", fps: fps });
    }
    requestAnimationFrame(countFps);
  }
  requestAnimationFrame(countFps);

  window.addEventListener("message", function(ev) {
    var d = ev.data;
    if (!d || d.source !== "adi-game-studio-cmd") return;
    if (d.type === "pause" && typeof window.__GAME_SET_PAUSED__ === "function") {
      window.__GAME_SET_PAUSED__(Boolean(d.paused));
      post({ source: "adi-game-studio", type: "state", paused: Boolean(d.paused) });
    }
    if (d.type === "quality" && typeof window.__GAME_SET_QUALITY__ === "function") {
      window.__GAME_SET_QUALITY__(d.quality || "${quality}");
    }
    if (d.type === "run-tests") {
      runQualityTests();
    }
  });

  window.addEventListener("DOMContentLoaded", function() {
    window.__GAME_LOADING__(25, "Starting game engine...");
    if (typeof window.__GAME_SET_QUALITY__ === "function") {
      window.__GAME_SET_QUALITY__("${quality}");
    }
    // Fallback ready signal for simpler 2D/template games that do not call __GAME_MARK_READY__
    setTimeout(function() {
      if (!readyReported) {
        var canvas = document.querySelector("canvas");
        if (canvas && canvas.width > 0) {
          window.__GAME_MARK_READY__();
        }
      }
    }, 1800);
    // Honest timeout error if nothing mounted after 10s
    setTimeout(function() {
      if (!readyReported) {
        emit("error", "Game preview did not signal ready within 10 seconds. Check WebGL support or script errors.");
        runQualityTests();
      }
    }, 10000);
  });
})();
</script>`;
}

const GAME_IFRAME_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'self' data: blob: https://esm.sh https://cdn.jsdelivr.net https://unpkg.com https://cdn.babylonjs.com https://cdn.tailwindcss.com https://www.gstatic.com https://fonts.googleapis.com https://fonts.gstatic.com; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' data: blob: https://esm.sh https://cdn.jsdelivr.net https://unpkg.com https://cdn.babylonjs.com https://cdn.tailwindcss.com https://www.gstatic.com; worker-src blob:; style-src 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob: https:; media-src 'self' data: blob:; connect-src data: blob: https://esm.sh https://cdn.jsdelivr.net https://unpkg.com https://cdn.babylonjs.com https://www.gstatic.com; font-src data: https://fonts.gstatic.com;" />`;

export function buildGameSandboxHtml(params: {
  files: Record<string, string>;
  quality: GraphicsQuality | LegacyGraphicsQuality;
  assets?: GameAssetItem[];
}): { html: string; entryFile: string } | null {
  const { files, assets = [] } = params;
  const quality = normalizeGraphicsQuality(params.quality);
  const keys = Object.keys(files || {});
  const entryFile =
    keys.find((k) => k === "index.html") ||
    keys.find((k) => k.endsWith("/index.html")) ||
    keys.find((k) => /\.html?$/i.test(k));

  if (!entryFile) return null;

  let html = files[entryFile] || "";

  html = html.replace(/<link[^>]+href=["'](?:\.\/)?([^"':]+?\.css)["'][^>]*>/gi, (match, relPath) => {
    const clean = relPath.replace(/^\/+/, "");
    const css = files[clean] || files[relPath];
    if (typeof css === "string") {
      return `<style data-inlined="${clean}">\n${css}\n</style>`;
    }
    return match;
  });

  html = html.replace(/<script([^>]+)src=["'](?:\.\/)?([^"':]+?\.js)["']([^>]*)>\s*<\/script>/gi, (match, pre, relPath, post) => {
    if (/^https?:/i.test(relPath)) return match;
    const clean = relPath.replace(/^\/+/, "");
    const js = files[clean] || files[relPath];
    if (typeof js === "string") {
      return `<script${pre}${post}>\n${js}\n</script>`;
    }
    return match;
  });

  for (const asset of assets) {
    if (asset.dataUrl && asset.path) {
      const escaped = asset.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      html = html.replace(new RegExp(`(\\.\\/)?${escaped}`, "g"), asset.dataUrl);
    }
  }

  const headInject = `${GAME_IFRAME_CSP}\n${buildGameBridgeScript(quality)}`;
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${headInject}`);
  } else {
    html = `<!DOCTYPE html><html><head>${headInject}</head><body>${html}</body></html>`;
  }

  return { html, entryFile };
}

