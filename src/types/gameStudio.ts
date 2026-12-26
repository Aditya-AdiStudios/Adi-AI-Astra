export type GameEngineId =
  | "threejs"
  | "babylonjs"
  | "unity"
  | "godot"
  | "html5-canvas";

export type GraphicsQuality = "performance" | "balanced" | "high" | "ultra";
export type LegacyGraphicsQuality = "low" | "medium";

export const GRAPHICS_TIER_ORDER: GraphicsQuality[] = [
  "performance",
  "balanced",
  "high",
  "ultra",
];

export type GraphicsProfileId = "standard" | "adi_ultra_3d";

export function normalizeGraphicsQuality(
  raw?: string | null
): GraphicsQuality {
  switch (String(raw || "").toLowerCase().trim()) {
    case "performance":
    case "low":
      return "performance";
    case "balanced":
    case "medium":
      return "balanced";
    case "high":
      return "high";
    case "ultra":
      return "ultra";
    default:
      return "balanced";
  }
}

export interface GraphicsTierConfig {
  id: GraphicsQuality;
  label: string;
  description: string;
  maxPixelRatio: number;
  shadows: boolean;
  shadowMapSize: number;
  bloom: boolean;
  antialias: boolean;
  maxAnisotropy: number;
  drawDistance: number;
  chunkRadius: number;
  propDensity: number;
}

export function getGraphicsTierConfig(quality: string | null | undefined): GraphicsTierConfig {
  const tier = normalizeGraphicsQuality(quality);
  switch (tier) {
    case "performance":
      return {
        id: "performance",
        label: "Performance",
        description: "Lightweight shading, no shadows/bloom, best battery life on low-end Android.",
        maxPixelRatio: 1.0,
        shadows: false,
        shadowMapSize: 0,
        bloom: false,
        antialias: false,
        maxAnisotropy: 1,
        drawDistance: 170,
        chunkRadius: 1,
        propDensity: 0.45,
      };
    case "balanced":
      return {
        id: "balanced",
        label: "Balanced",
        description: "Crisp textures, soft directional shadows, steady frame rate on mobile & laptops.",
        maxPixelRatio: 1.5,
        shadows: true,
        shadowMapSize: 1024,
        bloom: false,
        antialias: true,
        maxAnisotropy: 4,
        drawDistance: 240,
        chunkRadius: 2,
        propDensity: 0.72,
      };
    case "high":
      return {
        id: "high",
        label: "High",
        description: "2K shadow maps, high anisotropy, dense city blocks & reflections.",
        maxPixelRatio: 2.0,
        shadows: true,
        shadowMapSize: 2048,
        bloom: false,
        antialias: true,
        maxAnisotropy: 8,
        drawDistance: 320,
        chunkRadius: 2,
        propDensity: 0.9,
      };
    case "ultra":
      return {
        id: "ultra",
        label: "Ultra",
        description: "Full ADI ULTRA 3D stack with IBL, optional bloom (hardware GPU), extended draw distance.",
        maxPixelRatio: 2.0,
        shadows: true,
        shadowMapSize: 2048,
        bloom: true,
        antialias: true,
        maxAnisotropy: 16,
        drawDistance: 420,
        chunkRadius: 3,
        propDensity: 1.0,
      };
  }
}

export interface DeviceCapabilityReport {
  isMobile: boolean;
  webgl2: boolean;
  isSoftwareGl: boolean;
  rendererName: string;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number;
  recommendedTier: GraphicsQuality;
  recommendedProfile: GraphicsProfileId;
}

export function detectDeviceCapabilities(): DeviceCapabilityReport {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      isMobile: false,
      webgl2: true,
      isSoftwareGl: false,
      rendererName: "Unknown",
      deviceMemoryGb: null,
      hardwareConcurrency: 4,
      recommendedTier: "balanced",
      recommendedProfile: "adi_ultra_3d",
    };
  }

  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
  const hardwareConcurrency = navigator.hardwareConcurrency || 4;
  const deviceMemoryGb =
    typeof (navigator as any).deviceMemory === "number" ? (navigator as any).deviceMemory : null;

  let webgl2 = false;
  let rendererName = "Unknown GPU";
  let isSoftwareGl = false;

  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (gl) {
      webgl2 = Boolean(window.WebGL2RenderingContext && gl instanceof WebGL2RenderingContext);
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      if (dbg) {
        rendererName = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || rendererName);
      } else {
        rendererName = String(gl.getParameter(gl.RENDERER) || rendererName);
      }
      isSoftwareGl = /swiftshader|llvmpipe|software|subzero/i.test(rendererName);
    }
  } catch {
    webgl2 = false;
  }

  let recommendedTier: GraphicsQuality = "balanced";
  if (isSoftwareGl || !webgl2 || (deviceMemoryGb !== null && deviceMemoryGb <= 2)) {
    recommendedTier = "performance";
  } else if (isMobile && (hardwareConcurrency <= 4 || (deviceMemoryGb !== null && deviceMemoryGb <= 4))) {
    recommendedTier = "balanced";
  } else if (isMobile) {
    recommendedTier = "balanced";
  } else if (hardwareConcurrency >= 8 && (deviceMemoryGb === null || deviceMemoryGb >= 8)) {
    recommendedTier = "high";
  }

  return {
    isMobile,
    webgl2,
    isSoftwareGl,
    rendererName,
    deviceMemoryGb,
    hardwareConcurrency,
    recommendedTier,
    recommendedProfile: isSoftwareGl ? "standard" : "adi_ultra_3d",
  };
}

export function inferGraphicsProfile(prompt: string, engine: GameEngineId): GraphicsProfileId {
  if (engine !== "threejs" && engine !== "babylonjs") return "standard";
  const p = prompt.toLowerCase();
  if (/\b(ultra|realistic|gta|open[- ]world|city|racing|next[- ]gen|pbr|adi ultra)\b/.test(p)) {
    return "adi_ultra_3d";
  }
  return "adi_ultra_3d";
}

export type GamePreviewOrientation = "landscape" | "portrait" | "desktop";

export type GameProjectCategory =
  | "my_games"
  | "recent"
  | "saved"
  | "templates"
  | "imported"
  | "exported";

export type GameAssetKind =
  | "model"
  | "texture"
  | "audio"
  | "animation"
  | "environment"
  | "vehicle"
  | "particle";

export type GameAssetStatus = "pending" | "loaded" | "fallback" | "failed";

export interface GameAssetManifestEntry {
  id: string;
  name: string;
  path: string;
  type: GameAssetKind;
  source: "procedural" | "uploaded" | "library";
  license: string;
  sizeBytes: number;
  status: GameAssetStatus;
  notes?: string;
}

export interface GameAssetItem {
  id: string;
  name: string;
  kind: GameAssetKind;
  path: string;
  mimeType: string;
  size: number;
  source: "uploaded" | "procedural" | "library";
  dataUrl?: string;
  externalUrl?: string;
  license?: string;
  description?: string;
  createdAt: number;
}

export interface GameExportRecord {
  id: string;
  format: "single_html" | "zip_project" | "unity_project" | "godot_project";
  filename: string;
  sizeBytes: number;
  createdAt: number;
}

export interface GameQualityTestReport {
  timestamp: number;
  passed: boolean;
  canvasPresent: boolean;
  webglActive: boolean;
  nonBlankCanvas: boolean;
  rafTicks: number;
  errorCount: number;
  fatalErrors: string[];
  hasControls: boolean;
  hasCameraHook: boolean;
  hasTouchControls: boolean;
  responsiveOk: boolean;
  assetLoadedCount: number;
  assetFallbackCount: number;
  assetFailedCount: number;
  rendererInfo?: string;
}

export interface GameStudioProjectMeta {
  isGame: boolean;
  engine: GameEngineId;
  genre: string;
  graphicsQuality: GraphicsQuality | LegacyGraphicsQuality;
  graphicsProfile?: GraphicsProfileId;
  targetDevice: "mobile" | "desktop" | "both";
  origin: "ai" | "template" | "imported";
  coverImage?: string;
  assets: GameAssetItem[];
  assetManifest?: GameAssetManifestEntry[];
  saved?: boolean;
  exports?: GameExportRecord[];
  lastPlayedAt?: number;
}

export interface GameEngineSpec {
  id: GameEngineId;
  name: string;
  shortName: string;
  tagline: string;
  languages: string[];
  browserPlayable: boolean;
  previewMode: "live_iframe" | "engine_project";
  exportFormats: Array<"single_html" | "zip_project" | "unity_project" | "godot_project">;
  bestFor: string;
  capabilities: string[];
  limitations: string[];
}

export const GAME_ENGINES: Record<GameEngineId, GameEngineSpec> = {
  threejs: {
    id: "threejs",
    name: "Three.js",
    shortName: "Three.js",
    tagline: "WebGL2 3D worlds, IBL lighting, articulated characters & PBR vehicles",
    languages: ["JavaScript", "TypeScript", "GLSL"],
    browserPlayable: true,
    previewMode: "live_iframe",
    exportFormats: ["single_html", "zip_project"],
    bestFor: "Open-world 3D, voxel builders, sports & third-person games",
    capabilities: [
      "WebGL2 with IBL RoomEnvironment & ACES tone mapping",
      "Chunk-based streaming & InstancedMesh optimization",
      "GLTFLoader / DRACO / KTX2 / Meshopt pipeline",
      "Mobile touch & keyboard controls",
      "Performance / Balanced / High / Ultra quality scaling",
    ],
    limitations: [
      "Android APK requires wrapping via Capacitor/TWA outside browser",
    ],
  },
  babylonjs: {
    id: "babylonjs",
    name: "Babylon.js",
    shortName: "Babylon.js",
    tagline: "Advanced browser 3D engine with PBR & physics support",
    languages: ["JavaScript", "TypeScript"],
    browserPlayable: true,
    previewMode: "live_iframe",
    exportFormats: ["single_html", "zip_project"],
    bestFor: "3D racing, action arenas, PBR showcases & simulations",
    capabilities: [
      "Live isolated WebGL preview",
      "PBR materials & hemispheric lighting",
      "Built-in collision & camera systems",
      "Shadows, fog & post-processing",
      "Mobile touch & gamepad-ready loops",
    ],
    limitations: [
      "Heavy physics plugins increase initial load on slow mobile networks",
    ],
  },
  unity: {
    id: "unity",
    name: "Unity",
    shortName: "Unity",
    tagline: "C# scripts, scenes, prefabs, URP config & project export",
    languages: ["C#", "HLSL"],
    browserPlayable: false,
    previewMode: "engine_project",
    exportFormats: ["unity_project"],
    bestFor: "Full-scale mobile/desktop 3D & AR games built in Unity Editor",
    capabilities: [
      "Unity-compatible folder & manifest generation",
      "C# player, vehicle & manager scripts",
      "Scene & prefab architecture docs",
      "WebGL & Android build instructions",
    ],
    limitations: [
      "Unity Editor / Cloud Build is required to compile & run scenes (cannot execute natively inside an HTML iframe).",
    ],
  },
  godot: {
    id: "godot",
    name: "Godot 4",
    shortName: "Godot 4",
    tagline: "GDScript/C# 2D & 3D scenes, physics & HTML5/Android export",
    languages: ["GDScript", "C#"],
    browserPlayable: false,
    previewMode: "engine_project",
    exportFormats: ["godot_project"],
    bestFor: "Indie 2D/3D adventures, platformers & lightweight Android exports",
    capabilities: [
      "Valid project.godot & Main.tscn scaffold",
      "CharacterBody3D/2D GDScript controllers",
      "Export presets for HTML5 & Android",
      "Modular scenes, signals & audio buses",
    ],
    limitations: [
      "Godot 4 runtime is required to execute or compile APK/HTML5 exports (cannot run GDScript natively in a plain HTML iframe).",
    ],
  },
  "html5-canvas": {
    id: "html5-canvas",
    name: "HTML5 2D",
    shortName: "2D Canvas",
    tagline: "Ultra-fast 60 FPS arcade, platformer & top-down 2D games",
    languages: ["JavaScript", "HTML5", "CSS"],
    browserPlayable: true,
    previewMode: "live_iframe",
    exportFormats: ["single_html", "zip_project"],
    bestFor: "2D platformers, endless runners, shooters & puzzle games",
    capabilities: [
      "Instant zero-dependency startup",
      "Consistent 60 FPS on low-end Android",
      "Coyote time, particles & synthesized audio",
      "Single-file HTML export ready to share",
    ],
    limitations: [
      "2D rendering only — use Three.js or Babylon.js for true 3D worlds",
    ],
  },
};

export const GAME_ENGINE_ORDER: GameEngineId[] = [
  "threejs",
  "babylonjs",
  "html5-canvas",
  "unity",
  "godot",
];

export interface GameTemplateSpec {
  id: string;
  title: string;
  genre: string;
  engine: GameEngineId;
  graphicsProfile?: GraphicsProfileId;
  description: string;
  coverImage?: string;
  accentFrom: string;
  accentTo: string;
  recommendedQuality: GraphicsQuality;
  controlsHint: string;
  createFiles: (projectName: string, quality: GraphicsQuality) => Record<string, string>;
  entryFile: string;
}

export interface CuratedAssetEntry {
  id: string;
  name: string;
  kind: GameAssetKind;
  license: string;
  sourceName: string;
  description: string;
  url: string;
  injectSnippet?: (engine: GameEngineId) => { path: string; content: string; label: string };
}

export const CURATED_OPEN_ASSET_LIBRARIES: Array<{
  name: string;
  kind: string;
  license: string;
  url: string;
  description: string;
}> = [
  {
    name: "Kenney Assets",
    kind: "Models, Textures & SFX",
    license: "CC0 (Public Domain)",
    url: "https://kenney.nl/assets",
    description: "Thousands of cohesive low-poly 3D cars, buildings, city kits, 2D sprites, and sound effects.",
  },
  {
    name: "Poly Pizza",
    kind: "GLB / GLTF 3D Models",
    license: "CC0 / CC-BY",
    url: "https://poly.pizza",
    description: "Free lightweight low-poly characters, vehicles, weapons, and props optimized for WebGL.",
  },
  {
    name: "Quaternius",
    kind: "Animated Characters & Kits",
    license: "CC0 (Public Domain)",
    url: "https://quaternius.com",
    description: "Rigged animated characters, cars, modular towns, and nature packs ready for Three.js, Unity, and Godot.",
  },
  {
    name: "AmbientCG",
    kind: "PBR Materials & Textures",
    license: "CC0 (Public Domain)",
    url: "https://ambientcg.com",
    description: "Seamless asphalt, grass, concrete, wood, and brick PBR albedo, normal, and roughness maps.",
  },
  {
    name: "Poly Haven",
    kind: "HDRIs, PBR Textures & 3D Models",
    license: "CC0 (Public Domain)",
    url: "https://polyhaven.com",
    description: "Studio-grade free HDRI environments, high-resolution PBR textures, and open-license 3D assets.",
  },
];

export interface GameRuntimeMessage {
  source: "adi-game-studio";
  type:
    | "ready"
    | "loading"
    | "asset-status"
    | "quality-test"
    | "fps"
    | "error"
    | "warn"
    | "log"
    | "state";
  message?: string;
  stack?: string;
  fps?: number;
  pct?: number;
  label?: string;
  paused?: boolean;
  line?: number;
  rendererInfo?: string;
  asset?: GameAssetManifestEntry;
  report?: GameQualityTestReport;
}

export function inferGameEngineFromPrompt(prompt: string): GameEngineId {
  const p = prompt.toLowerCase();
  if (/\bunity\b|c#/.test(p)) return "unity";
  if (/\bgodot\b|gdscript/.test(p)) return "godot";
  if (/\bbabylon(\.js)?\b/.test(p)) return "babylonjs";
  if (
    /\b2d\b|platformer|flappy|snake 2d|tetris|pong|breakout|arcade 2d|side[- ]?scroller|pixel art/.test(p) &&
    !/\b3d\b|open[- ]world|gta|minecraft|voxel|football 3d|soccer 3d/.test(p)
  ) {
    return "html5-canvas";
  }
  return "threejs";
}

export function inferGameGenreFromPrompt(prompt: string): string {
  const p = prompt.toLowerCase();
  if (/gta|open[- ]?world|city drivi|crime|sandbox city/.test(p)) return "3D Open World";
  if (/rac(e|ing)|drift|formula|car game|highway/.test(p)) return "3D Racing";
  if (/minecraft|voxel|block[- ]?build|craft/.test(p)) return "Voxel Sandbox";
  if (/football|soccer|stadium|fifa|goal/.test(p)) return "3D Sports";
  if (/platformer|jump|mario|side[- ]?scroll/.test(p)) return "2D Platformer";
  if (/shooter|fps|arena|battle/.test(p)) return "Action Shooter";
  if (/adventure|rpg|quest|mission|story/.test(p)) return "Action Adventure";
  if (/puzzle|match|maze|chess/.test(p)) return "Puzzle";
  return "Interactive Game";
}

export function isGameProject(project?: {
  framework?: string;
  name?: string;
  description?: string;
  gameStudio?: GameStudioProjectMeta;
  files?: Record<string, string>;
}): boolean {
  if (!project) return false;
  if (project.gameStudio?.isGame) return true;
  if (project.files) {
    const keys = Object.keys(project.files);
    if (
      keys.some(
        (k) =>
          k === "project.godot" ||
          k.endsWith(".gd") ||
          k.endsWith(".cs") ||
          k.endsWith(".tscn") ||
          k.startsWith("Assets/Scripts/")
      )
    ) {
      return true;
    }
  }
  const text = `${project.name || ""} ${project.description || ""}`.toLowerCase();
  return /\b(game|gta|racing|minecraft|voxel|football|soccer|platformer|arcade|babylon|unity|godot|shooter|rpg)\b/.test(
    text
  );
}
