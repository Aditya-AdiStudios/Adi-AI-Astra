import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  X,
  Gamepad2,
  Play,
  Pause,
  RotateCcw,
  Maximize2,
  Minimize2,
  Monitor,
  Smartphone,
  Tablet,
  Code2,
  Eye,
  LayoutGrid,
  Package,
  Download,
  Upload,
  Sparkles,
  Bookmark,
  Trash2,
  AlertCircle,
  Loader2,
  Square,
  Send,
  PanelRightClose,
  PanelRightOpen,
  Info,
  FolderArchive,
  Check,
  Save,
  ChevronRight,
  Cpu,
  ShieldCheck,
  CheckCircle2,
  RefreshCw,
  AlertTriangle,
} from "lucide-react";
import type {
  CodexFramework,
  CodexMessage,
  CodexModelName,
  CodexProject,
  CodexVersion,
  CodexAgentAction,
} from "../types/codex";
import {
  GAME_ENGINES,
  GAME_ENGINE_ORDER,
  GRAPHICS_TIER_ORDER,
  detectDeviceCapabilities,
  getGraphicsTierConfig,
  inferGameEngineFromPrompt,
  inferGameGenreFromPrompt,
  inferGraphicsProfile,
  isGameProject,
  normalizeGraphicsQuality,
  type GameAssetItem,
  type GameAssetManifestEntry,
  type GameEngineId,
  type GameExportRecord,
  type GamePreviewOrientation,
  type GameProjectCategory,
  type GameQualityTestReport,
  type GameRuntimeMessage,
  type GameTemplateSpec,
  type GraphicsProfileId,
  type GraphicsQuality,
} from "../types/gameStudio";
import { GAME_TEMPLATES } from "../services/gameStudioTemplates";
import { buildGameSandboxHtml } from "../services/gameStudioSandbox";
import { buildBaselineAssetManifest } from "../services/gameStudioAssets";
import { importGameProjectFile } from "../services/gameStudioExport";
import {
  extractProjectNameFromPrompt,
  runCodexAgent,
  type CodexWorkerInfo,
} from "../services/codexAgent";
import { GameCodeEditor } from "./gameStudio/GameCodeEditor";
import { GameAssetPanel } from "./gameStudio/GameAssetPanel";
import { GameExportModal } from "./gameStudio/GameExportModal";

interface GameStudioPanelProps {
  isOpen: boolean;
  onClose: () => void;
  projects: CodexProject[];
  initialProjectId?: string | null;
  initialPrompt?: string;
  onUpsertProject: (project: CodexProject) => void;
  onDeleteProject: (projectId: string) => void;
  onSaveProjectsNow: () => void;
  userId?: string;
  activeModel: CodexModelName;
  isDarkMode: boolean;
  onToast?: (text: string, tone?: "info" | "error" | "success") => void;
}

type StudioTab = "dashboard" | "preview" | "code" | "assets";

const QUICK_ITERATION_PROMPTS = [
  "Make the world bigger with more landmarks",
  "Add 10 different selectable vehicles",
  "Upgrade lighting, shadows & visual polish",
  "Add synthesized sound effects & hit feedback",
  "Improve mobile touch controls & responsiveness",
  "Add a mission / high-score progression system",
];

const GAME_STUDIO_STAGES = [
  "Analyzing request",
  "Planning architecture",
  "Selecting engine & assets",
  "Generating world & geometry",
  "Implementing physics & controls",
  "Applying materials & lighting",
  "Optimizing performance",
  "Checking errors & repairing",
  "Launching preview",
] as const;

function resolveStageIndex(
  status: string | null,
  workerInfo: CodexWorkerInfo | null
): number {
  if (typeof workerInfo?.stageIndex === "number" && workerInfo.stageIndex >= 0) {
    return Math.min(workerInfo.stageIndex, GAME_STUDIO_STAGES.length - 1);
  }
  const s = `${workerInfo?.stage || ""} ${status || ""}`.toLowerCase();
  if (/launch|ready|preview|finaliz/.test(s)) return 8;
  if (/repair|fix|verif|test|check/.test(s)) return 7;
  if (/optim|instan|perf/.test(s)) return 6;
  if (/material|light|pbr|shader|sky|bloom/.test(s)) return 5;
  if (/physic|control|car|vehicle|character|camera/.test(s)) return 4;
  if (/generat|world|geom|build|writ|creat/.test(s)) return 3;
  if (/engine|asset|manifest|select/.test(s)) return 2;
  if (/plan|arch/.test(s)) return 1;
  return 0;
}

function createGameProjectFromTemplate(
  template: GameTemplateSpec,
  ownerId: string | undefined,
  model: CodexModelName,
  quality?: GraphicsQuality,
  graphicsProfile?: GraphicsProfileId
): CodexProject {
  const effectiveQuality = normalizeGraphicsQuality(quality || template.recommendedQuality);
  const now = Date.now();
  const files = template.createFiles(template.title, effectiveQuality);
  const framework: CodexFramework =
    template.engine === "unity" || template.engine === "godot" ? "Auto" : "HTML";
  return {
    id: `game_${now}_${Math.random().toString(36).slice(2, 7)}`,
    ownerId,
    name: template.title,
    description: template.description,
    framework,
    detectedFramework: framework,
    files,
    activeFilePath: template.entryFile in files ? template.entryFile : Object.keys(files)[0] || "index.html",
    messages: [
      {
        id: `msg_${now}`,
        role: "assistant",
        content: `Loaded **${template.title}** (${GAME_ENGINES[template.engine].name} template). ${template.controlsHint}`,
        timestamp: now,
      },
    ],
    actions: [],
    versions: [
      {
        id: `ver_${now}`,
        timestamp: now,
        summary: `Initial template: ${template.title}`,
        files: { ...files },
      },
    ],
    secrets: {},
    createdAt: now,
    updatedAt: now,
    model,
    mode: "default",
    gameStudio: {
      isGame: true,
      engine: template.engine,
      genre: template.genre,
      graphicsQuality: effectiveQuality,
      graphicsProfile:
        graphicsProfile ||
        (template.engine === "threejs" || template.engine === "babylonjs"
          ? "adi_ultra_3d"
          : "standard"),
      targetDevice: "both",
      origin: "template",
      coverImage: template.coverImage,
      assets: [],
      assetManifest: buildBaselineAssetManifest(template.engine, template.genre),
      saved: false,
      exports: [],
      lastPlayedAt: now,
    },
  };
}

function resolveProjectEngine(project: CodexProject): GameEngineId {
  if (project.gameStudio?.engine) return project.gameStudio.engine;
  const keys = Object.keys(project.files || {});
  if (keys.some((k) => k === "project.godot" || k.endsWith(".gd") || k.endsWith(".tscn"))) {
    return "godot";
  }
  if (keys.some((k) => k.endsWith(".cs") || k.startsWith("Assets/"))) {
    return "unity";
  }
  const combined = Object.values(project.files || {}).join("\n");
  if (/babylonjs|new\s+BABYLON\./i.test(combined)) return "babylonjs";
  if (/three(\.min)?\.js|from\s+['"]three['"]|new\s+THREE\./i.test(combined)) return "threejs";
  return "html5-canvas";
}

function ensureGameMeta(project: CodexProject): CodexProject {
  if (project.gameStudio?.isGame) {
    const normalizedQuality = normalizeGraphicsQuality(project.gameStudio.graphicsQuality);
    if (normalizedQuality === project.gameStudio.graphicsQuality) return project;
    return {
      ...project,
      gameStudio: {
        ...project.gameStudio,
        graphicsQuality: normalizedQuality,
      },
    };
  }
  const engine = resolveProjectEngine(project);
  return {
    ...project,
    gameStudio: {
      isGame: true,
      engine,
      genre: inferGameGenreFromPrompt(`${project.name} ${project.description || ""}`),
      graphicsQuality: "balanced",
      graphicsProfile:
        engine === "threejs" || engine === "babylonjs" ? "adi_ultra_3d" : "standard",
      targetDevice: "both",
      origin: "ai",
      assets: [],
      saved: false,
      exports: [],
      lastPlayedAt: Date.now(),
    },
  };
}

function formatShortTime(ts?: number): string {
  if (!ts) return "—";
  const diff = Date.now() - ts;
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(ts).toLocaleDateString();
}

export const GameStudioPanel: React.FC<GameStudioPanelProps> = ({
  isOpen,
  onClose,
  projects,
  initialProjectId,
  initialPrompt,
  onUpsertProject,
  onDeleteProject,
  onSaveProjectsNow,
  userId,
  activeModel,
  isDarkMode,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<StudioTab>("dashboard");
  const [category, setCategory] = useState<GameProjectCategory>("templates");
  const [activeProjectId, setActiveProjectId] = useState<string | null>(initialProjectId || null);
  const [activeFile, setActiveFile] = useState<string>("index.html");

  const deviceCaps = useMemo(() => detectDeviceCapabilities(), []);
  const [promptDraft, setPromptDraft] = useState(initialPrompt || "");
  const [engineChoice, setEngineChoice] = useState<GameEngineId | "auto">("auto");
  const [qualityChoice, setQualityChoice] = useState<GraphicsQuality>(deviceCaps.recommendedTier);
  const [graphicsProfileChoice, setGraphicsProfileChoice] = useState<GraphicsProfileId>(
    deviceCaps.recommendedProfile
  );

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const [iframeKey, setIframeKey] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [orientation, setOrientation] = useState<GamePreviewOrientation>("desktop");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fps, setFps] = useState<number | null>(null);
  const [consoleEntries, setConsoleEntries] = useState<GameRuntimeMessage[]>([]);
  const [runtimeError, setRuntimeError] = useState<GameRuntimeMessage | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewLoadPct, setPreviewLoadPct] = useState(0);
  const [previewLoadLabel, setPreviewLoadLabel] = useState("Initializing WebGL renderer...");
  const [previewRendererInfo, setPreviewRendererInfo] = useState("");
  const [liveManifest, setLiveManifest] = useState<GameAssetManifestEntry[]>([]);
  const [qualityReport, setQualityReport] = useState<GameQualityTestReport | null>(null);

  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isAiDrawerOpen, setIsAiDrawerOpen] = useState(false);
  const [aiInput, setAiInput] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [agentStatus, setAgentStatus] = useState<string | null>(null);
  const [agentActions, setAgentActions] = useState<CodexAgentAction[]>([]);
  const [agentStreamText, setAgentStreamText] = useState("");
  const [agentError, setAgentError] = useState<string | null>(null);
  const [workerInfo, setWorkerInfo] = useState<CodexWorkerInfo | null>(null);
  const [failovers, setFailovers] = useState<Array<{ from: string; to: string; reason?: string }>>([]);
  const [genStartedAt, setGenStartedAt] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const projectsRef = useRef<CodexProject[]>(projects);
  projectsRef.current = projects;

  const notify = useCallback(
    (text: string, tone: "info" | "error" | "success" = "info") => {
      onToast?.(text, tone);
    },
    [onToast]
  );

  useEffect(() => {
    if (!isOpen) return;
    if (initialProjectId) {
      setActiveProjectId(initialProjectId);
      const found = projectsRef.current.find((p) => p.id === initialProjectId);
      if (found) {
        const eng = resolveProjectEngine(found);
        setActiveTab(GAME_ENGINES[eng].browserPlayable ? "preview" : "code");
        setActiveFile(found.activeFilePath || Object.keys(found.files || {})[0] || "index.html");
      }
    } else if (initialPrompt) {
      setPromptDraft(initialPrompt);
      setActiveTab("dashboard");
    } else {
      setActiveTab("dashboard");
    }
  }, [isOpen, initialProjectId, initialPrompt]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useEffect(() => {
    if (!isGenerating || !genStartedAt) return;
    setElapsedSec(Math.floor((Date.now() - genStartedAt) / 1000));
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - genStartedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isGenerating, genStartedAt]);

  useEffect(() => {
    if (!previewLoading) return;
    const guard = window.setTimeout(() => {
      setPreviewLoading(false);
    }, 12_000);
    return () => window.clearTimeout(guard);
  }, [previewLoading, iframeKey]);

  useEffect(() => {
    if (!isOpen) return;
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data as GameRuntimeMessage | undefined;
      if (!data || data.source !== "adi-game-studio") return;
      if (data.type === "fps" && typeof data.fps === "number") {
        setFps(data.fps);
        return;
      }
      if (data.type === "state" && typeof data.paused === "boolean") {
        setIsPaused(data.paused);
        return;
      }
      if (data.type === "loading") {
        setPreviewLoading(true);
        if (typeof data.pct === "number") {
          setPreviewLoadPct(Math.max(0, Math.min(100, Math.round(data.pct))));
        }
        if (data.label || data.message) {
          setPreviewLoadLabel(data.label || data.message || "Initializing...");
        }
        return;
      }
      if (data.type === "ready") {
        setRuntimeError(null);
        setPreviewLoading(false);
        setPreviewLoadPct(100);
        if (data.rendererInfo) setPreviewRendererInfo(data.rendererInfo);
        return;
      }
      if (data.type === "asset-status" && data.asset) {
        const incoming = data.asset;
        setLiveManifest((prev) => {
          const idx = prev.findIndex(
            (e) => e.id === incoming.id || (incoming.path && e.path === incoming.path)
          );
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = { ...copy[idx], ...incoming };
            return copy;
          }
          return [...prev, incoming];
        });
        return;
      }
      if (data.type === "quality-test" && data.report) {
        setQualityReport(data.report);
        return;
      }
      setConsoleEntries((prev) => [...prev.slice(-119), data]);
      if (data.type === "error") {
        setRuntimeError(data);
        setPreviewLoading(false);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [isOpen]);

  useEffect(() => {
    if (isAiDrawerOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [isAiDrawerOpen, agentStreamText, agentActions.length]);

  useEffect(() => {
    if (!isOpen && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, [isOpen]);

  const gameProjects = useMemo(
    () =>
      projects
        .filter((p) => isGameProject(p))
        .sort((a, b) => (b.gameStudio?.lastPlayedAt || b.updatedAt) - (a.gameStudio?.lastPlayedAt || a.updatedAt)),
    [projects]
  );

  const activeProject = useMemo(() => {
    if (!activeProjectId) return null;
    const raw = projects.find((p) => p.id === activeProjectId);
    return raw ? ensureGameMeta(raw) : null;
  }, [projects, activeProjectId]);

  const activeEngine: GameEngineId = useMemo(
    () => (activeProject ? resolveProjectEngine(activeProject) : "threejs"),
    [activeProject]
  );
  const activeEngineSpec = GAME_ENGINES[activeEngine];
  const activeQuality: GraphicsQuality = normalizeGraphicsQuality(
    activeProject?.gameStudio?.graphicsQuality
  );

  const sandboxResult = useMemo(() => {
    if (!activeProject || !activeEngineSpec.browserPlayable) return null;
    return buildGameSandboxHtml({
      files: activeProject.files || {},
      quality: activeQuality,
      assets: activeProject.gameStudio?.assets || [],
    });
  }, [activeProject, activeEngineSpec.browserPlayable, activeQuality]);

  const errorLines = useMemo(() => {
    const out: number[] = [];
    for (const entry of consoleEntries) {
      if (entry.type === "error" && typeof entry.line === "number" && entry.line > 0) {
        out.push(entry.line);
      }
    }
    return out;
  }, [consoleEntries]);

  const filteredGames = useMemo(() => {
    switch (category) {
      case "recent":
        return gameProjects.slice(0, 12);
      case "saved":
        return gameProjects.filter((p) => p.gameStudio?.saved);
      case "imported":
        return gameProjects.filter((p) => p.gameStudio?.origin === "imported");
      case "exported":
        return gameProjects.filter((p) => (p.gameStudio?.exports?.length || 0) > 0);
      case "my_games":
      default:
        return gameProjects;
    }
  }, [gameProjects, category]);

  const openProject = useCallback(
    (proj: CodexProject, preferredTab?: StudioTab) => {
      const normalized = ensureGameMeta(proj);
      const stamped: CodexProject = {
        ...normalized,
        updatedAt: normalized.updatedAt,
        gameStudio: {
          ...normalized.gameStudio!,
          lastPlayedAt: Date.now(),
        },
      };
      onUpsertProject(stamped);
      setActiveProjectId(stamped.id);
      const eng = resolveProjectEngine(stamped);
      const defaultFile =
        stamped.activeFilePath && stamped.files?.[stamped.activeFilePath]
          ? stamped.activeFilePath
          : Object.keys(stamped.files || {})[0] || "index.html";
      setActiveFile(defaultFile);
      setConsoleEntries([]);
      setRuntimeError(null);
      setFps(null);
      setIsPaused(false);
      setQualityReport(null);
      setPreviewRendererInfo("");
      setLiveManifest(stamped.gameStudio?.assetManifest || []);
      const playable = GAME_ENGINES[eng].browserPlayable;
      setPreviewLoading(playable);
      setPreviewLoadPct(12);
      setPreviewLoadLabel("Initializing game sandbox...");
      setIframeKey((k) => k + 1);
      setActiveTab(preferredTab || (playable ? "preview" : "code"));
    },
    [onUpsertProject]
  );

  const handleLaunchTemplate = useCallback(
    (template: GameTemplateSpec) => {
      const created = createGameProjectFromTemplate(
        template,
        userId,
        activeModel,
        qualityChoice,
        graphicsProfileChoice
      );
      onUpsertProject(created);
      onSaveProjectsNow();
      setActiveProjectId(created.id);
      setActiveFile(created.activeFilePath);
      setConsoleEntries([]);
      setRuntimeError(null);
      setFps(null);
      setIsPaused(false);
      setQualityReport(null);
      setPreviewRendererInfo("");
      setLiveManifest(created.gameStudio?.assetManifest || []);
      const playable = GAME_ENGINES[template.engine].browserPlayable;
      setPreviewLoading(playable);
      setPreviewLoadPct(15);
      setPreviewLoadLabel(`Loading ${template.title}...`);
      setIframeKey((k) => k + 1);
      setActiveTab(playable ? "preview" : "code");
      notify(`Created "${template.title}" from template.`, "success");
    },
    [
      userId,
      activeModel,
      qualityChoice,
      graphicsProfileChoice,
      onUpsertProject,
      onSaveProjectsNow,
      notify,
    ]
  );

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const imported = await importGameProjectFile(file);
      const now = Date.now();
      const firstFile =
        "index.html" in imported.files
          ? "index.html"
          : Object.keys(imported.files)[0] || "index.html";
      const proj: CodexProject = {
        id: `game_imp_${now}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: userId,
        name: imported.name,
        description: `Imported ${GAME_ENGINES[imported.engine].name} game project`,
        framework: imported.engine === "unity" || imported.engine === "godot" ? "Auto" : "HTML",
        files: imported.files,
        activeFilePath: firstFile,
        messages: [
          {
            id: `msg_${now}`,
            role: "assistant",
            content: `Imported **${imported.name}** (${Object.keys(imported.files).length} files · ${GAME_ENGINES[imported.engine].name}).`,
            timestamp: now,
          },
        ],
        actions: [],
        versions: [
          {
            id: `ver_${now}`,
            timestamp: now,
            summary: "Imported original archive",
            files: { ...imported.files },
          },
        ],
        secrets: {},
        createdAt: now,
        updatedAt: now,
        model: activeModel,
        gameStudio: {
          isGame: true,
          engine: imported.engine,
          genre: inferGameGenreFromPrompt(imported.name),
          graphicsQuality: normalizeGraphicsQuality("balanced"),
          graphicsProfile:
            imported.engine === "threejs" || imported.engine === "babylonjs"
              ? "adi_ultra_3d"
              : "standard",
          targetDevice: "both",
          origin: "imported",
          assets: [],
          assetManifest: buildBaselineAssetManifest(
            imported.engine,
            inferGameGenreFromPrompt(imported.name)
          ),
          saved: false,
          exports: [],
          lastPlayedAt: now,
        },
      };
      onUpsertProject(proj);
      onSaveProjectsNow();
      setCategory("imported");
      openProject(proj);
      notify(`Imported "${imported.name}".`, "success");
    } catch (err: any) {
      notify(err?.message || "Failed to import game archive.", "error");
    } finally {
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };

  const sendToPreview = useCallback((payload: Record<string, unknown>) => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { source: "adi-game-studio-cmd", ...payload },
        "*"
      );
    } catch {}
  }, []);

  const handleTogglePause = () => {
    const next = !isPaused;
    setIsPaused(next);
    sendToPreview({ type: "pause", paused: next });
  };

  const handleRestartPreview = () => {
    setIsPaused(false);
    setFps(null);
    setConsoleEntries([]);
    setRuntimeError(null);
    setQualityReport(null);
    setPreviewLoading(true);
    setPreviewLoadPct(12);
    setPreviewLoadLabel("Restarting game scene...");
    setIframeKey((k) => k + 1);
  };

  const handleQualityChange = (next: GraphicsQuality) => {
    const normalized = normalizeGraphicsQuality(next);
    setQualityChoice(normalized);
    if (!activeProject) return;
    onUpsertProject({
      ...activeProject,
      updatedAt: Date.now(),
      gameStudio: {
        ...activeProject.gameStudio!,
        graphicsQuality: normalized,
      },
    });
    sendToPreview({ type: "quality", quality: normalized });
  };

  const handleToggleFullscreen = async () => {
    const el = previewContainerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else {
        setIsFullscreen((v) => !v);
      }
    } catch {
      setIsFullscreen((v) => !v);
    }
  };

  const handleToggleSaveBookmark = (proj?: CodexProject) => {
    const target = proj ? ensureGameMeta(proj) : activeProject;
    if (!target) return;
    const nextSaved = !target.gameStudio?.saved;
    onUpsertProject({
      ...target,
      updatedAt: Date.now(),
      gameStudio: {
        ...target.gameStudio!,
        saved: nextSaved,
      },
    });
    onSaveProjectsNow();
    notify(nextSaved ? "Saved to bookmarks." : "Removed from saved games.", "info");
  };

  const runGameAi = useCallback(
    async (rawPrompt: string, baseProject?: CodexProject | null, forcedEngine?: GameEngineId | "auto") => {
      const cleaned = rawPrompt.trim();
      if (!cleaned || isGenerating) return;

      const isNewProject = !baseProject;
      const targetEngine: GameEngineId =
        forcedEngine && forcedEngine !== "auto"
          ? forcedEngine
          : baseProject
            ? resolveProjectEngine(baseProject)
            : inferGameEngineFromPrompt(cleaned);
      const engineSpec = GAME_ENGINES[targetEngine];
      const now = Date.now();
      const targetQuality: GraphicsQuality = normalizeGraphicsQuality(
        baseProject?.gameStudio?.graphicsQuality || qualityChoice
      );
      const targetGenre =
        baseProject?.gameStudio?.genre || inferGameGenreFromPrompt(cleaned);
      const targetProfile: GraphicsProfileId =
        baseProject?.gameStudio?.graphicsProfile ||
        (isNewProject ? graphicsProfileChoice : inferGraphicsProfile(cleaned, targetEngine));

      let workingProject: CodexProject;
      if (isNewProject) {
        const name = extractProjectNameFromPrompt(cleaned) || "Adi Studio Game";
        const framework: CodexFramework = engineSpec.browserPlayable ? "HTML" : "Auto";
        workingProject = {
          id: `game_${now}_${Math.random().toString(36).slice(2, 7)}`,
          ownerId: userId,
          name,
          description: cleaned.slice(0, 180),
          framework,
          detectedFramework: framework,
          files: {},
          activeFilePath: engineSpec.browserPlayable ? "index.html" : targetEngine === "godot" ? "project.godot" : "Assets/Scripts/PlayerController.cs",
          messages: [],
          actions: [],
          versions: [],
          secrets: {},
          createdAt: now,
          updatedAt: now,
          model: activeModel,
          mode: "default",
          gameStudio: {
            isGame: true,
            engine: targetEngine,
            genre: targetGenre,
            graphicsQuality: targetQuality,
            graphicsProfile: targetProfile,
            targetDevice: "both",
            origin: "ai",
            assets: [],
            assetManifest: buildBaselineAssetManifest(targetEngine, targetGenre),
            saved: false,
            exports: [],
            lastPlayedAt: now,
          },
        };
      } else {
        workingProject = ensureGameMeta(baseProject);
        if (Object.keys(workingProject.files || {}).length > 0) {
          const snapshot: CodexVersion = {
            id: `ver_${now}`,
            timestamp: now,
            summary: `Before: ${cleaned.slice(0, 48)}`,
            files: { ...workingProject.files },
          };
          workingProject = {
            ...workingProject,
            versions: [snapshot, ...(workingProject.versions || [])].slice(0, 20),
          };
        }
      }

      const userMsg: CodexMessage = {
        id: `msg_u_${now}`,
        role: "user",
        content: cleaned,
        timestamp: now,
      };
      workingProject = {
        ...workingProject,
        updatedAt: now,
        messages: [...(workingProject.messages || []), userMsg],
      };

      onUpsertProject(workingProject);
      setActiveProjectId(workingProject.id);
      setIsAiDrawerOpen(true);
      setIsGenerating(true);
      setAgentError(null);
      setAgentStatus("Analyzing request...");
      setAgentActions([]);
      setAgentStreamText("");
      setWorkerInfo(null);
      setFailovers([]);
      setGenStartedAt(Date.now());
      setElapsedSec(0);

      const controller = new AbortController();
      abortRef.current = controller;

      const gameDirective = [
        `[ADI CODEX GAME STUDIO]`,
        `Engine: ${engineSpec.name} (${targetEngine})`,
        `Graphics profile: ${targetProfile}`,
        `Graphics quality target: ${targetQuality}`,
        engineSpec.browserPlayable
          ? `Output a complete, immediately playable game starting at index.html with responsive keyboard AND mobile touch controls. For 3D games, use WebGL2 with RoomEnvironment IBL, ACESFilmicToneMapping, SRGBColorSpace, procedural PBR Canvas textures, InstancedMesh props, multi-part composite vehicles/characters (never bare primitive boxes), chunk-based streaming for open worlds, and zero-GC loops. Never invent fake external .glb URLs. Expose window.__GAME_SET_PAUSED__(bool), window.__GAME_SET_QUALITY__('performance'|'balanced'|'high'|'ultra'), and call window.__GAME_LOADING__(pct, label) / window.__GAME_MARK_READY__().`
          : `Output a valid, structured ${engineSpec.name} project scaffold with real ${engineSpec.languages.join("/")} scripts and build instructions. Do not fake an HTML iframe engine.`,
        `User request: ${cleaned}`,
      ].join("\n");

      const frameworkForAgent: CodexFramework = engineSpec.browserPlayable ? "HTML" : "Auto";

      try {
        const result = await runCodexAgent({
          prompt: gameDirective,
          project: workingProject,
          framework: frameworkForAgent,
          modelName: activeModel,
          mode: "default",
          ownerId: userId,
          useAsyncJob: true,
          isGameStudio: true,
          signal: controller.signal,
          callbacks: {
            onStatusChange: (status) => setAgentStatus(status),
            onWorkerInfo: (info) =>
              setWorkerInfo((prev) => ({ ...(prev || {}), ...info })),
            onFallback: (from, to, reason) =>
              setFailovers((prev) => [
                ...prev.filter((f) => !(f.from === from && f.to === to)),
                { from, to, reason },
              ]),
            onAction: (action) => {
              setAgentActions((prev) => {
                const idx = prev.findIndex((a) => a.id === action.id);
                if (idx >= 0) {
                  const copy = [...prev];
                  copy[idx] = action;
                  return copy;
                }
                return [...prev, action];
              });
            },
            onTextChunk: (_chunk, fullText) => {
              setAgentStreamText((prev) => fullText ?? prev + _chunk);
            },
            onUpdateFiles: (files, newActiveFile) => {
              workingProject = {
                ...workingProject,
                files,
                activeFilePath: newActiveFile || workingProject.activeFilePath,
                updatedAt: Date.now(),
              };
              onUpsertProject(workingProject);
              if (newActiveFile) setActiveFile(newActiveFile);
            },
            onError: (err) => setAgentError(err),
          },
        });

        const doneAt = Date.now();
        const finalFiles = Object.keys(result.files || {}).length > 0 ? result.files : workingProject.files;
        const assistantMsg: CodexMessage = {
          id: `msg_a_${doneAt}`,
          role: "assistant",
          content: result.summary || `Updated **${workingProject.name}**.`,
          timestamp: doneAt,
          durationText: result.durationText,
          modelUsed: result.modelUsed,
        };
        const finished: CodexProject = {
          ...workingProject,
          name: isNewProject && result.projectName ? result.projectName : workingProject.name,
          files: finalFiles,
          activeFilePath: result.activeFile || workingProject.activeFilePath || Object.keys(finalFiles)[0] || "index.html",
          messages: [...workingProject.messages, assistantMsg],
          actions: result.actions || workingProject.actions,
          updatedAt: doneAt,
          gameStudio: {
            ...workingProject.gameStudio!,
            assetManifest:
              workingProject.gameStudio?.assetManifest && workingProject.gameStudio.assetManifest.length > 0
                ? workingProject.gameStudio.assetManifest
                : buildBaselineAssetManifest(targetEngine, targetGenre),
            lastPlayedAt: doneAt,
          },
        };
        onUpsertProject(finished);
        onSaveProjectsNow();
        setActiveFile(finished.activeFilePath);
        setConsoleEntries([]);
        setRuntimeError(null);
        setQualityReport(null);
        setLiveManifest(finished.gameStudio?.assetManifest || []);
        setPreviewLoading(engineSpec.browserPlayable);
        setPreviewLoadPct(15);
        setPreviewLoadLabel("Booting updated game build...");
        setIframeKey((k) => k + 1);
        setActiveTab(engineSpec.browserPlayable ? "preview" : "code");
        notify(`Game ready: ${finished.name}`, "success");
      } catch (err: any) {
        if (err?.message === "Agent cancelled by user" || err?.name === "AbortError") {
          notify("Generation cancelled.", "info");
        } else {
          setAgentError(err?.message || "Failed to generate game.");
          notify(err?.message || "Game generation failed.", "error");
        }
      } finally {
        setIsGenerating(false);
        setAgentStatus(null);
        setAgentStreamText("");
        setGenStartedAt(null);
        abortRef.current = null;
      }
    },
    [
      isGenerating,
      qualityChoice,
      graphicsProfileChoice,
      userId,
      activeModel,
      onUpsertProject,
      onSaveProjectsNow,
      notify,
    ]
  );

  const handleDashboardGenerate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptDraft.trim()) return;
    const text = promptDraft.trim();
    setPromptDraft("");
    runGameAi(text, null, engineChoice);
  };

  const handleDrawerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiInput.trim() || isGenerating) return;
    const text = aiInput.trim();
    setAiInput("");
    runGameAi(text, activeProject, activeProject ? resolveProjectEngine(activeProject) : engineChoice);
  };

  const handleFixRuntimeError = () => {
    if (!activeProject || !runtimeError) return;
    const loc = runtimeError.line ? ` (line ${runtimeError.line})` : "";
    runGameAi(
      `Fix this runtime error in the game${loc}: ${runtimeError.message || "Unknown error"}${
        runtimeError.stack ? `\nStack trace:\n${runtimeError.stack.slice(0, 600)}` : ""
      }. Preserve all existing gameplay features.`,
      activeProject
    );
  };

  const handleAutoFixQualityReport = () => {
    if (!activeProject || !qualityReport) return;
    const issues: string[] = [];
    if (!qualityReport.canvasPresent) issues.push("No active <canvas> element found");
    if (!qualityReport.webglActive && (activeEngine === "threejs" || activeEngine === "babylonjs")) {
      issues.push("WebGL context is not active");
    }
    if (!qualityReport.nonBlankCanvas) issues.push("Rendered canvas appears blank/empty");
    if (qualityReport.rafTicks <= 0) issues.push("Animation loop is not ticking");
    if (qualityReport.errorCount > 0) {
      issues.push(`Runtime errors: ${qualityReport.fatalErrors.slice(0, 4).join(" | ")}`);
    }
    if (qualityReport.assetFailedCount > 0) {
      issues.push(`${qualityReport.assetFailedCount} asset(s) failed to load`);
    }
    runGameAi(
      `Auto-fix these automated game quality self-test failures while preserving all existing gameplay features:\n- ${
        issues.join("\n- ") || "General rendering or stability issue"
      }`,
      activeProject
    );
  };

  const handleEditorChange = (path: string, content: string) => {
    if (!activeProject) return;
    onUpsertProject({
      ...activeProject,
      files: { ...(activeProject.files || {}), [path]: content },
      updatedAt: Date.now(),
    });
  };

  const handleEditorCreateFile = (path: string) => {
    if (!activeProject) return;
    if (activeProject.files?.[path] !== undefined) {
      setActiveFile(path);
      return;
    }
    onUpsertProject({
      ...activeProject,
      files: { ...(activeProject.files || {}), [path]: "" },
      activeFilePath: path,
      updatedAt: Date.now(),
    });
    setActiveFile(path);
  };

  const handleEditorDeleteFile = (path: string) => {
    if (!activeProject) return;
    const nextFiles = { ...(activeProject.files || {}) };
    delete nextFiles[path];
    const nextActive = Object.keys(nextFiles)[0] || "";
    onUpsertProject({
      ...activeProject,
      files: nextFiles,
      activeFilePath: nextActive,
      updatedAt: Date.now(),
    });
    if (activeFile === path) setActiveFile(nextActive);
  };

  const handleRestoreVersion = (version: CodexVersion) => {
    if (!activeProject) return;
    const nextFiles = { ...(version.files || {}) };
    const nextActive = nextFiles[activeFile] !== undefined ? activeFile : Object.keys(nextFiles)[0] || "";
    onUpsertProject({
      ...activeProject,
      files: nextFiles,
      activeFilePath: nextActive,
      updatedAt: Date.now(),
    });
    setActiveFile(nextActive);
    setIframeKey((k) => k + 1);
    onSaveProjectsNow();
    notify(`Restored "${version.summary || "previous version"}".`, "success");
  };

  const handleAddAsset = (asset: GameAssetItem) => {
    if (!activeProject) return;
    onUpsertProject({
      ...activeProject,
      updatedAt: Date.now(),
      gameStudio: {
        ...activeProject.gameStudio!,
        assets: [asset, ...(activeProject.gameStudio?.assets || [])],
      },
    });
  };

  const handleRemoveAsset = (assetId: string) => {
    if (!activeProject) return;
    onUpsertProject({
      ...activeProject,
      updatedAt: Date.now(),
      gameStudio: {
        ...activeProject.gameStudio!,
        assets: (activeProject.gameStudio?.assets || []).filter((a) => a.id !== assetId),
      },
    });
  };

  const handleInjectAssetFile = (path: string, content: string, summary: string) => {
    if (!activeProject) return;
    onUpsertProject({
      ...activeProject,
      files: { ...(activeProject.files || {}), [path]: content },
      updatedAt: Date.now(),
      versions: [
        {
          id: `ver_${Date.now()}`,
          timestamp: Date.now(),
          summary,
          files: { ...(activeProject.files || {}) },
        },
        ...(activeProject.versions || []),
      ].slice(0, 20),
    });
  };

  const handleExportComplete = (record: GameExportRecord) => {
    if (!activeProject) return;
    onUpsertProject({
      ...activeProject,
      updatedAt: Date.now(),
      gameStudio: {
        ...activeProject.gameStudio!,
        exports: [record, ...(activeProject.gameStudio?.exports || [])].slice(0, 25),
      },
    });
    onSaveProjectsNow();
  };

  if (!isOpen) return null;

  const borderCls = isDarkMode ? "border-slate-800" : "border-slate-200";
  const bgCls = isDarkMode ? "bg-[#090d16] text-slate-100" : "bg-white text-slate-900";
  const panelCls = isDarkMode ? "bg-slate-900/70" : "bg-slate-50";
  const mutedCls = isDarkMode ? "text-slate-400" : "text-slate-600";

  const previewFrameClass =
    orientation === "portrait"
      ? "w-[360px] max-w-full h-[640px] max-h-full rounded-2xl shadow-2xl border border-slate-700/60"
      : orientation === "landscape"
        ? "w-[820px] max-w-full aspect-video max-h-full rounded-2xl shadow-2xl border border-slate-700/60"
        : "w-full h-full";

  return (
    <div className={`fixed inset-0 z-[70] flex flex-col ${bgCls} overflow-hidden`}>
      <header className={`flex items-center justify-between gap-2 px-3 sm:px-4 h-14 border-b ${borderCls} ${panelCls} shrink-0`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className={`p-1.5 rounded-lg border ${borderCls} hover:bg-slate-500/15 cursor-pointer shrink-0`}
            title="Back to Codex"
            aria-label="Back to Codex"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-purple-600 to-blue-600 text-white flex items-center justify-center shrink-0">
            <Gamepad2 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold leading-tight truncate">
              {activeProject ? activeProject.name : "Adi Codex Game Studio"}
            </div>
            <div className={`text-[11px] truncate ${mutedCls}`}>
              {activeProject
                ? `${activeEngineSpec.name} · ${activeProject.gameStudio?.genre || "Game"} · ${Object.keys(activeProject.files || {}).length} files`
                : `${gameProjects.length} games · ${GAME_TEMPLATES.length} templates`}
            </div>
          </div>
        </div>

        <nav className={`hidden md:flex items-center p-0.5 rounded-xl border ${borderCls} ${bgCls} shrink-0`}>
          {(
            [
              { id: "dashboard", label: "Dashboard", icon: LayoutGrid },
              { id: "preview", label: "Preview", icon: Eye, disabled: !activeProject },
              { id: "code", label: "Code", icon: Code2, disabled: !activeProject },
              { id: "assets", label: "Assets", icon: Package, disabled: !activeProject },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                disabled={"disabled" in tab && tab.disabled}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-35 disabled:cursor-not-allowed transition-colors ${
                  selected
                    ? "bg-gradient-to-r from-blue-600 to-purple-600 text-white"
                    : `${mutedCls} hover:bg-slate-500/10`
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5 shrink-0">
          {activeProject && (
            <>
              <button
                type="button"
                onClick={() => handleToggleSaveBookmark()}
                className={`p-2 rounded-lg border ${borderCls} cursor-pointer ${
                  activeProject.gameStudio?.saved ? "text-amber-500 border-amber-500/40" : mutedCls
                }`}
                title={activeProject.gameStudio?.saved ? "Saved" : "Save bookmark"}
              >
                <Bookmark className="w-4 h-4" fill={activeProject.gameStudio?.saved ? "currentColor" : "none"} />
              </button>
              <button
                type="button"
                onClick={() => setIsExportOpen(true)}
                className={`px-2.5 py-1.5 rounded-lg border ${borderCls} text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap hover:bg-slate-500/10`}
                title="Export game"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Export</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setIsAiDrawerOpen((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              isAiDrawerOpen
                ? "bg-purple-600 text-white"
                : "bg-gradient-to-r from-blue-600 to-purple-600 text-white"
            }`}
            title="AI Game Assistant"
          >
            {isAiDrawerOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">AI Copilot</span>
          </button>
        </div>
      </header>

      <div className={`md:hidden flex items-center justify-around border-b ${borderCls} ${panelCls} shrink-0 px-1 py-1`}>
        {(
          [
            { id: "dashboard", label: "Games", icon: LayoutGrid },
            { id: "preview", label: "Preview", icon: Eye, disabled: !activeProject },
            { id: "code", label: "Code", icon: Code2, disabled: !activeProject },
            { id: "assets", label: "Assets", icon: Package, disabled: !activeProject },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              disabled={"disabled" in tab && tab.disabled}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 disabled:opacity-35 whitespace-nowrap ${
                selected ? "bg-purple-600 text-white" : mutedCls
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {activeTab === "dashboard" && (
            <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6 space-y-8">
              <section className="max-w-4xl mx-auto space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                  <div>
                    <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
                      Build a playable game with Adi AI
                    </h1>
                    <p className={`text-sm mt-1 ${mutedCls}`}>
                      Describe your world, genre, mechanics, and engine. Generates runnable code directly inside Adi Codex.
                    </p>
                  </div>
                  <div className="shrink-0">
                    <input
                      ref={importInputRef}
                      type="file"
                      accept=".zip,.html,.htm"
                      onChange={handleImportFile}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => importInputRef.current?.click()}
                      className={`px-3 py-2 rounded-xl border ${borderCls} text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap hover:bg-slate-500/10`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Import .zip / .html</span>
                    </button>
                  </div>
                </div>

                <form
                  onSubmit={handleDashboardGenerate}
                  className={`rounded-2xl border ${borderCls} ${panelCls} p-4 space-y-3`}
                >
                  <textarea
                    value={promptDraft}
                    onChange={(e) => setPromptDraft(e.target.value)}
                    rows={3}
                    placeholder="e.g. Create a GTA-style 3D open-world city driving game with nitro drift, checkpoints, minimap, and mobile touch controls..."
                    className={`w-full bg-transparent text-sm outline-none resize-none leading-relaxed ${
                      isDarkMode ? "text-white placeholder:text-slate-500" : "text-slate-900 placeholder:text-slate-400"
                    }`}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-500/15">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className={`flex items-center gap-1.5 text-xs ${mutedCls}`}>
                        <Cpu className="w-3.5 h-3.5" />
                        <select
                          value={engineChoice}
                          onChange={(e) => setEngineChoice(e.target.value as GameEngineId | "auto")}
                          className={`rounded-lg border ${borderCls} ${bgCls} px-2.5 py-1.5 text-xs font-medium outline-none cursor-pointer`}
                        >
                          <option value="auto">Auto Engine</option>
                          {GAME_ENGINE_ORDER.map((engId) => (
                            <option key={engId} value={engId}>
                              {GAME_ENGINES[engId].name}
                              {!GAME_ENGINES[engId].browserPlayable ? " (Project Export)" : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                      <select
                        value={graphicsProfileChoice}
                        onChange={(e) => setGraphicsProfileChoice(e.target.value as GraphicsProfileId)}
                        className={`rounded-lg border ${borderCls} ${bgCls} px-2.5 py-1.5 text-xs font-medium outline-none cursor-pointer`}
                        aria-label="Graphics preset"
                      >
                        <option value="adi_ultra_3d">ADI ULTRA 3D Preset</option>
                        <option value="standard">Standard Preset</option>
                      </select>
                      <select
                        value={qualityChoice}
                        onChange={(e) => setQualityChoice(normalizeGraphicsQuality(e.target.value))}
                        className={`rounded-lg border ${borderCls} ${bgCls} px-2.5 py-1.5 text-xs font-medium outline-none cursor-pointer`}
                        aria-label="Graphics quality"
                      >
                        {GRAPHICS_TIER_ORDER.map((tier) => {
                          const cfg = getGraphicsTierConfig(tier);
                          return (
                            <option key={tier} value={tier}>
                              {cfg.label}
                              {tier === deviceCaps.recommendedTier ? " (Recommended)" : ""}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    <button
                      type="submit"
                      disabled={!promptDraft.trim() || isGenerating}
                      className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      {isGenerating ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{isGenerating ? "Generating..." : "Generate Game"}</span>
                    </button>
                  </div>
                  <div className={`text-[11px] flex flex-wrap items-center gap-x-2 gap-y-0.5 ${mutedCls}`}>
                    <span>
                      Detected: {deviceCaps.isMobile ? "Mobile" : "Desktop"} ·{" "}
                      {deviceCaps.webgl2 ? "WebGL2" : "WebGL1"}
                      {deviceCaps.isSoftwareGl ? " (Software GPU · bloom disabled)" : ""}
                    </span>
                    <span>· Recommended tier: {getGraphicsTierConfig(deviceCaps.recommendedTier).label}</span>
                  </div>
                </form>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                  <span className={mutedCls}>Try:</span>
                  {[
                    "GTA-style 3D open-world city",
                    "3D car racing circuit",
                    "Minecraft-inspired voxel builder",
                    "3D night stadium football",
                    "2D neon platformer",
                  ].map((idea) => (
                    <button
                      key={idea}
                      type="button"
                      onClick={() => setPromptDraft(`Create a playable ${idea} with polished graphics, sound effects, score HUD, and mobile touch controls.`)}
                      className="text-blue-500 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      {idea}
                    </button>
                  ))}
                </div>
              </section>

              <section className="max-w-6xl mx-auto space-y-5">
                <div className={`flex items-center gap-1 border-b ${borderCls} overflow-x-auto`}>
                  {(
                    [
                      { id: "templates", label: `Templates (${GAME_TEMPLATES.length})` },
                      { id: "my_games", label: `My Games (${gameProjects.length})` },
                      { id: "recent", label: "Recent" },
                      { id: "saved", label: "Saved" },
                      { id: "imported", label: "Imported" },
                      { id: "exported", label: "Exported" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCategory(item.id)}
                      className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 -mb-px cursor-pointer whitespace-nowrap transition-colors ${
                        category === item.id
                          ? "border-purple-500 text-purple-500"
                          : `border-transparent ${mutedCls} hover:opacity-100`
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {category === "templates" ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {GAME_TEMPLATES.map((tpl) => {
                      const eng = GAME_ENGINES[tpl.engine];
                      return (
                        <article
                          key={tpl.id}
                          className={`group rounded-2xl border ${borderCls} ${panelCls} overflow-hidden flex flex-col`}
                        >
                          <div className="relative aspect-[16/10] w-full overflow-hidden">
                            {tpl.coverImage ? (
                              <img
                                src={tpl.coverImage}
                                alt={tpl.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                              />
                            ) : (
                              <div
                                className="w-full h-full flex flex-col items-center justify-center p-4 text-white"
                                style={{
                                  background: `linear-gradient(135deg, ${tpl.accentFrom}, ${tpl.accentTo})`,
                                }}
                              >
                                <Gamepad2 className="w-10 h-10 opacity-90 mb-2" />
                                <span className="text-xs font-semibold opacity-90">{eng.name}</span>
                              </div>
                            )}
                          </div>
                          <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                            <div className="space-y-1">
                              <h3 className="text-sm font-bold">{tpl.title}</h3>
                              <div className={`text-[11px] ${mutedCls}`}>
                                {eng.name} · {tpl.genre} · {eng.browserPlayable ? "Live Preview" : "Project Export"}
                              </div>
                              <p className={`text-xs leading-relaxed ${mutedCls}`}>{tpl.description}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleLaunchTemplate(tpl)}
                              className="w-full py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer hover:opacity-90"
                            >
                              {eng.browserPlayable ? <Play className="w-3.5 h-3.5" /> : <Code2 className="w-3.5 h-3.5" />}
                              <span>{eng.browserPlayable ? "Launch Template" : "Open Scaffold"}</span>
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ) : filteredGames.length === 0 ? (
                  <div className={`py-14 text-center space-y-2 border border-dashed ${borderCls} rounded-2xl`}>
                    <Gamepad2 className={`w-8 h-8 mx-auto opacity-40 ${mutedCls}`} />
                    <p className="text-sm font-semibold">No games in this section yet</p>
                    <p className={`text-xs ${mutedCls}`}>
                      Generate a game with the prompt above, import a .zip/.html archive, or launch a template.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {filteredGames.map((proj) => {
                      const eng = GAME_ENGINES[resolveProjectEngine(proj)];
                      const exportCount = proj.gameStudio?.exports?.length || 0;
                      const isConfirming = pendingDeleteId === proj.id;
                      return (
                        <article
                          key={proj.id}
                          className={`rounded-2xl border ${borderCls} ${panelCls} overflow-hidden flex flex-col`}
                        >
                          <div className="relative h-32 w-full overflow-hidden bg-slate-800">
                            {proj.gameStudio?.coverImage ? (
                              <img
                                src={proj.gameStudio.coverImage}
                                alt={proj.name}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full bg-gradient-to-br from-slate-800 via-indigo-950 to-purple-950 flex items-center justify-center">
                                <Gamepad2 className="w-9 h-9 text-purple-300/80" />
                              </div>
                            )}
                          </div>
                          <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                            <div className="space-y-1">
                              <div className="flex items-start justify-between gap-2">
                                <h3 className="text-sm font-bold leading-snug truncate">{proj.name}</h3>
                                <button
                                  type="button"
                                  onClick={() => handleToggleSaveBookmark(proj)}
                                  className={`p-1 cursor-pointer shrink-0 ${
                                    proj.gameStudio?.saved ? "text-amber-500" : mutedCls
                                  }`}
                                  title="Toggle bookmark"
                                >
                                  <Bookmark
                                    className="w-3.5 h-3.5"
                                    fill={proj.gameStudio?.saved ? "currentColor" : "none"}
                                  />
                                </button>
                              </div>
                              <div className={`text-[11px] tabular-nums ${mutedCls}`}>
                                {eng.shortName} · {proj.gameStudio?.genre || "Game"} · {formatShortTime(proj.gameStudio?.lastPlayedAt || proj.updatedAt)}
                              </div>
                              <div className={`text-[11px] tabular-nums ${mutedCls}`}>
                                {Object.keys(proj.files || {}).length} files
                                {exportCount > 0 ? ` · ${exportCount} exported` : ""}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 pt-2 border-t border-slate-500/15">
                              <button
                                type="button"
                                onClick={() => openProject(proj)}
                                className="flex-1 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-purple-600 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                              >
                                {eng.browserPlayable ? <Play className="w-3 h-3" /> : <Code2 className="w-3 h-3" />}
                                <span>{eng.browserPlayable ? "Play" : "Open"}</span>
                              </button>
                              {isConfirming ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onDeleteProject(proj.id);
                                      if (activeProjectId === proj.id) setActiveProjectId(null);
                                      setPendingDeleteId(null);
                                      notify(`Deleted "${proj.name}".`, "info");
                                    }}
                                    className="px-2 py-1.5 rounded-lg bg-red-600 text-white text-[11px] font-semibold cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPendingDeleteId(null)}
                                    className={`px-1.5 py-1.5 text-[11px] ${mutedCls} cursor-pointer`}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteId(proj.id)}
                                  className={`p-1.5 rounded-lg border ${borderCls} ${mutedCls} hover:text-red-500 cursor-pointer`}
                                  title="Delete game"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {activeTab === "preview" && activeProject && (
            <div ref={previewContainerRef} className={`flex-1 flex flex-col min-h-0 ${bgCls}`}>
              <div className={`flex items-center justify-between gap-2 px-3 py-2 border-b ${borderCls} ${panelCls} shrink-0 overflow-x-auto`}>
                <div className="flex items-center gap-1.5 shrink-0">
                  {activeEngineSpec.browserPlayable && (
                    <>
                      <button
                        type="button"
                        onClick={handleTogglePause}
                        className={`px-2.5 py-1.5 rounded-lg border ${borderCls} text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap`}
                      >
                        {isPaused ? <Play className="w-3.5 h-3.5 text-emerald-500" /> : <Pause className="w-3.5 h-3.5" />}
                        <span>{isPaused ? "Resume" : "Pause"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleRestartPreview}
                        className={`p-1.5 rounded-lg border ${borderCls} ${mutedCls} hover:opacity-100 cursor-pointer`}
                        title="Restart game"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSaveProjectsNow();
                          notify("Project saved.", "success");
                        }}
                        className={`p-1.5 rounded-lg border ${borderCls} ${mutedCls} hover:opacity-100 cursor-pointer`}
                        title="Save now"
                      >
                        <Save className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  <span className={`text-[11px] font-mono tabular-nums px-1.5 ${mutedCls} whitespace-nowrap`}>
                    {activeEngineSpec.browserPlayable && fps !== null ? `${fps} FPS` : activeEngineSpec.shortName}
                  </span>
                </div>

                {activeEngineSpec.browserPlayable && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => sendToPreview({ type: "run-tests" })}
                      className={`px-2 py-1 rounded-lg border ${borderCls} text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap hover:bg-slate-500/10`}
                      title="Run quality self-tests"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                      <span className="hidden sm:inline">Test</span>
                    </button>
                    <select
                      value={activeQuality}
                      onChange={(e) => handleQualityChange(normalizeGraphicsQuality(e.target.value))}
                      className={`rounded-lg border ${borderCls} ${bgCls} px-2 py-1 text-[11px] font-medium outline-none cursor-pointer`}
                      aria-label="Preview graphics quality"
                    >
                      {GRAPHICS_TIER_ORDER.map((tier) => (
                        <option key={tier} value={tier}>
                          {getGraphicsTierConfig(tier).label}
                        </option>
                      ))}
                    </select>
                    <div className={`hidden sm:flex items-center p-0.5 rounded-lg border ${borderCls}`}>
                      {(
                        [
                          { id: "desktop", icon: Monitor, title: "Desktop full frame" },
                          { id: "landscape", icon: Tablet, title: "Landscape 16:9" },
                          { id: "portrait", icon: Smartphone, title: "Portrait mobile" },
                        ] as const
                      ).map((opt) => {
                        const Icon = opt.icon;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setOrientation(opt.id)}
                            title={opt.title}
                            className={`p-1 rounded-md cursor-pointer ${
                              orientation === opt.id ? "bg-purple-600 text-white" : mutedCls
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleFullscreen}
                      className={`p-1.5 rounded-lg border ${borderCls} ${mutedCls} hover:opacity-100 cursor-pointer`}
                      title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                    >
                      {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                )}
              </div>

              {runtimeError && activeEngineSpec.browserPlayable && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-red-500/30 bg-red-500/10 text-red-500 text-xs shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span className="truncate font-mono">
                      {runtimeError.line ? `[Line ${runtimeError.line}] ` : ""}
                      {runtimeError.message || "Runtime error detected"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveTab("code")}
                      className="text-[11px] font-semibold underline cursor-pointer"
                    >
                      Inspect Code
                    </button>
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={handleFixRuntimeError}
                      className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>Fix with Adi AI</span>
                    </button>
                    <button type="button" onClick={() => setRuntimeError(null)} className="cursor-pointer">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {qualityReport && activeEngineSpec.browserPlayable && (
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b text-[11px] shrink-0 ${
                    qualityReport.passed
                      ? `border-emerald-500/25 bg-emerald-500/10 ${isDarkMode ? "text-emerald-300" : "text-emerald-800"}`
                      : `border-amber-500/30 bg-amber-500/10 ${isDarkMode ? "text-amber-300" : "text-amber-900"}`
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
                    <span className="font-semibold flex items-center gap-1">
                      {qualityReport.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      )}
                      {qualityReport.passed ? "Quality Check Passed" : "Quality Check Needs Fixes"}
                    </span>
                    <span>Canvas: {qualityReport.canvasPresent ? "OK" : "Missing"}</span>
                    <span>WebGL: {qualityReport.webglActive ? "OK" : "Off"}</span>
                    <span>Errors: {qualityReport.errorCount}</span>
                    <span>
                      Assets: {qualityReport.assetLoadedCount} ok
                      {qualityReport.assetFallbackCount > 0 ? ` / ${qualityReport.assetFallbackCount} fallback` : ""}
                      {qualityReport.assetFailedCount > 0 ? ` / ${qualityReport.assetFailedCount} fail` : ""}
                    </span>
                    <span>Touch: {qualityReport.hasTouchControls ? "Ready" : "Desktop only"}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!qualityReport.passed && (
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={handleAutoFixQualityReport}
                        className="px-2 py-0.5 rounded bg-amber-600 text-white font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Auto-Fix with Adi AI</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => sendToPreview({ type: "run-tests" })}
                      className="p-0.5 hover:opacity-80 cursor-pointer"
                      title="Re-run quality tests"
                    >
                      <RefreshCw className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setQualityReport(null)}
                      className="p-0.5 hover:opacity-80 cursor-pointer"
                      title="Dismiss report"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              )}

              {activeEngineSpec.browserPlayable ? (
                sandboxResult ? (
                  <div className="flex-1 min-h-0 flex items-center justify-center bg-[#060910] p-0 sm:p-2 overflow-hidden relative">
                    <iframe
                      key={`${activeProject.id}_${iframeKey}`}
                      ref={iframeRef}
                      title={`${activeProject.name} Preview`}
                      srcDoc={sandboxResult.html}
                      sandbox="allow-scripts allow-forms allow-pointer-lock"
                      referrerPolicy="no-referrer"
                      allow="fullscreen; pointer-lock"
                      className={`border-0 bg-black ${previewFrameClass}`}
                    />
                    {previewLoading && (
                      <div className="absolute inset-0 bg-[#070b14] flex flex-col items-center justify-center gap-3 px-6 text-center z-10">
                        <Loader2 className="w-7 h-7 animate-spin text-blue-400" />
                        <div className="space-y-1 max-w-xs w-full">
                          <div className="text-xs font-semibold text-slate-100">
                            {previewLoadLabel}
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-blue-500 to-purple-500 transition-all duration-200"
                              style={{ width: `${Math.max(8, previewLoadPct)}%` }}
                            />
                          </div>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            {previewLoadPct}% · {getGraphicsTierConfig(activeQuality).label} tier
                            {previewRendererInfo ? ` · ${previewRendererInfo.slice(0, 42)}` : ""}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className={`flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3 ${mutedCls}`}>
                    <AlertCircle className="w-8 h-8 opacity-60" />
                    <p className="text-sm font-semibold">No HTML entry file found</p>
                    <p className="text-xs max-w-sm">
                      Add an <code className="font-mono">index.html</code> file in the Code tab or ask AI Copilot to generate the playable scene.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab("code")}
                      className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      Open Code Editor
                    </button>
                  </div>
                )
              ) : (
                <div className="flex-1 overflow-y-auto p-6 max-w-3xl mx-auto w-full space-y-6">
                  <div className={`p-5 rounded-2xl border ${borderCls} ${panelCls} space-y-3`}>
                    <div className="flex items-start gap-3">
                      <FolderArchive className="w-6 h-6 text-purple-500 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <h2 className="text-base font-bold">{activeEngineSpec.name} Project Package</h2>
                        <p className={`text-xs leading-relaxed ${mutedCls}`}>
                          {activeEngineSpec.limitations[0]}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setActiveTab("code")}
                        className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Code2 className="w-3.5 h-3.5" />
                        <span>Inspect Scripts &amp; Scenes</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsExportOpen(true)}
                        className={`px-4 py-2 rounded-xl border ${borderCls} text-xs font-semibold flex items-center gap-1.5 cursor-pointer hover:bg-slate-500/10`}
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Export {activeEngineSpec.name} ZIP</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className={`p-4 rounded-xl border ${borderCls} ${panelCls} space-y-2`}>
                      <h3 className="text-xs font-bold">Included Capabilities</h3>
                      <ul className={`text-xs space-y-1.5 ${mutedCls}`}>
                        {activeEngineSpec.capabilities.map((cap) => (
                          <li key={cap} className="flex items-start gap-2">
                            <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                            <span>{cap}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className={`p-4 rounded-xl border ${borderCls} ${panelCls} space-y-2`}>
                      <h3 className="text-xs font-bold">
                        Project Files ({Object.keys(activeProject.files || {}).length})
                      </h3>
                      <div className="max-h-48 overflow-y-auto space-y-1">
                        {Object.keys(activeProject.files || {})
                          .sort()
                          .map((fp) => (
                            <button
                              key={fp}
                              type="button"
                              onClick={() => {
                                setActiveFile(fp);
                                setActiveTab("code");
                              }}
                              className={`w-full flex items-center justify-between text-left px-2 py-1 rounded hover:bg-slate-500/10 text-[11px] font-mono ${mutedCls} cursor-pointer`}
                            >
                              <span className="truncate">{fp}</span>
                              <ChevronRight className="w-3 h-3 shrink-0" />
                            </button>
                          ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === "code" && activeProject && (
            <GameCodeEditor
              project={activeProject}
              activeFile={activeFile}
              onSelectFile={setActiveFile}
              onChangeFileContent={handleEditorChange}
              onCreateFile={handleEditorCreateFile}
              onDeleteFile={handleEditorDeleteFile}
              onRestoreVersion={handleRestoreVersion}
              onSaveProject={() => {
                onSaveProjectsNow();
                notify("Game code saved.", "success");
              }}
              onAiModify={(instruction) => runGameAi(instruction, activeProject)}
              consoleEntries={consoleEntries}
              onClearConsole={() => {
                setConsoleEntries([]);
                setRuntimeError(null);
              }}
              errorLines={errorLines}
              isDarkMode={isDarkMode}
              isGenerating={isGenerating}
            />
          )}

          {activeTab === "assets" && activeProject && (
            <GameAssetPanel
              engine={activeEngine}
              assets={activeProject.gameStudio?.assets || []}
              manifest={
                liveManifest.length > 0
                  ? liveManifest
                  : activeProject.gameStudio?.assetManifest || []
              }
              onAddAsset={handleAddAsset}
              onRemoveAsset={handleRemoveAsset}
              onInjectFile={handleInjectAssetFile}
              isDarkMode={isDarkMode}
            />
          )}
        </main>

        {isAiDrawerOpen && (
          <aside className={`w-full sm:w-80 lg:w-96 border-l ${borderCls} ${panelCls} flex flex-col shrink-0 absolute sm:static inset-0 z-20`}>
            <div className={`flex items-center justify-between px-4 py-3 border-b ${borderCls} shrink-0`}>
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-purple-500" />
                <span className="text-xs font-bold">Game Studio AI Copilot</span>
              </div>
              <button
                type="button"
                onClick={() => setIsAiDrawerOpen(false)}
                className={`p-1 rounded hover:bg-slate-500/15 ${mutedCls} cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
              {(!activeProject || (activeProject.messages || []).length === 0) && !isGenerating && (
                <div className={`p-3 rounded-xl border ${borderCls} ${bgCls} space-y-2`}>
                  <div className="flex items-center gap-1.5 font-semibold">
                    <Info className="w-3.5 h-3.5 text-blue-500" />
                    <span>Conversational Game Editing</span>
                  </div>
                  <p className={`leading-relaxed ${mutedCls}`}>
                    Describe a new game or iterate on the current one. Adi AI automatically snapshots a version before applying edits so you can roll back anytime.
                  </p>
                </div>
              )}

              {(activeProject?.messages || []).slice(-20).map((msg) => (
                <div
                  key={msg.id}
                  className={`p-3 rounded-xl leading-relaxed ${
                    msg.role === "user"
                      ? "bg-gradient-to-r from-blue-600 to-purple-600 text-white ml-6"
                      : `border ${borderCls} ${bgCls} mr-4`
                  }`}
                >
                  <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                </div>
              ))}

              {isGenerating && (() => {
                const activeStageIdx = resolveStageIndex(agentStatus, workerInfo);
                const computedPct =
                  typeof workerInfo?.progressPct === "number"
                    ? Math.max(5, Math.min(99, Math.round(workerInfo.progressPct)))
                    : Math.round(((activeStageIdx + 1) / GAME_STUDIO_STAGES.length) * 100);
                return (
                  <div className={`p-3 rounded-xl border ${borderCls} ${bgCls} space-y-2.5`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 font-semibold text-purple-500 min-w-0">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span className="truncate">{agentStatus || "Building game..."}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => abortRef.current?.abort()}
                        className="text-[11px] font-semibold text-red-500 flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        <span>Cancel</span>
                      </button>
                    </div>

                    <div className="space-y-1">
                      <div className="h-1.5 w-full rounded-full bg-slate-500/20 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-blue-500 to-purple-500 transition-all duration-300"
                          style={{ width: `${computedPct}%` }}
                        />
                      </div>
                      <div className={`flex items-center justify-between text-[10px] tabular-nums ${mutedCls}`}>
                        <span>
                          Stage {activeStageIdx + 1}/{GAME_STUDIO_STAGES.length} · {computedPct}%
                        </span>
                        <span>{elapsedSec}s elapsed</span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      {GAME_STUDIO_STAGES.map((label, idx) => {
                        const isDone = idx < activeStageIdx;
                        const isCurrent = idx === activeStageIdx;
                        return (
                          <div
                            key={label}
                            className={`flex items-center gap-1.5 text-[11px] ${
                              isCurrent
                                ? "font-semibold text-purple-500"
                                : isDone
                                  ? mutedCls
                                  : "opacity-45"
                            }`}
                          >
                            {isDone ? (
                              <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                            ) : isCurrent ? (
                              <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                            ) : (
                              <span className="w-3 h-3 rounded-full border border-current opacity-50 shrink-0" />
                            )}
                            <span className="truncate">{label}</span>
                          </div>
                        );
                      })}
                    </div>

                    {workerInfo?.workerMode && (
                      <div className={`text-[10px] pt-1 border-t border-slate-500/15 ${mutedCls}`}>
                        Worker:{" "}
                        {workerInfo.workerMode === "remote_worker"
                          ? "Remote Node worker"
                          : workerInfo.workerMode === "embedded_node"
                            ? "Background Node worker"
                            : "Serverless (60s limit)"}
                        {workerInfo.workerHealthy === false ? " · Unhealthy" : ""}
                      </div>
                    )}

                    {workerInfo?.warning && (
                      <div className="p-2 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-500 text-[10px] leading-relaxed">
                        {workerInfo.warning}
                      </div>
                    )}

                    {failovers.length > 0 && (
                      <div className="space-y-1">
                        {failovers.map((f, i) => (
                          <div
                            key={`${f.from}_${f.to}_${i}`}
                            className="p-2 rounded-lg border border-blue-500/25 bg-blue-500/10 text-[10px] text-blue-400"
                          >
                            Model failover: {f.from} → {f.to}
                            {f.reason ? ` (${f.reason})` : ""}
                          </div>
                        ))}
                      </div>
                    )}

                    {agentActions.slice(-4).map((act) => (
                      <div key={act.id} className={`text-[11px] font-mono truncate ${mutedCls}`}>
                        · {act.label} {act.affectedFile || ""}
                      </div>
                    ))}
                    {agentStreamText && (
                      <div className={`text-[11px] leading-relaxed max-h-24 overflow-y-auto ${mutedCls}`}>
                        {agentStreamText.slice(-380)}
                      </div>
                    )}
                  </div>
                );
              })()}

              {agentError && (
                <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-red-500 text-[11px] flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{agentError}</span>
                </div>
              )}

              <div ref={chatEndRef} />
            </div>

            <div className={`px-3 py-2 border-t ${borderCls} flex flex-wrap gap-1.5 shrink-0`}>
              {QUICK_ITERATION_PROMPTS.slice(0, 3).map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={isGenerating}
                  onClick={() => setAiInput(q)}
                  className={`text-[11px] px-2 py-1 rounded-lg border ${borderCls} ${mutedCls} hover:opacity-100 cursor-pointer truncate max-w-full`}
                >
                  {q}
                </button>
              ))}
            </div>

            <form
              onSubmit={handleDrawerSubmit}
              className={`flex items-center gap-2 p-3 border-t ${borderCls} shrink-0`}
            >
              <input
                type="text"
                value={aiInput}
                onChange={(e) => setAiInput(e.target.value)}
                placeholder={activeProject ? "Modify this game..." : "Describe a new game..."}
                className={`flex-1 min-w-0 px-3 py-2 rounded-xl border ${borderCls} ${bgCls} text-xs outline-none`}
              />
              <button
                type="submit"
                disabled={!aiInput.trim() || isGenerating}
                className="p-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 disabled:opacity-40 text-white cursor-pointer shrink-0"
                aria-label="Send instruction"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </aside>
        )}
      </div>

      {activeProject && (
        <GameExportModal
          isOpen={isExportOpen}
          onClose={() => setIsExportOpen(false)}
          project={activeProject}
          onExportComplete={handleExportComplete}
          isDarkMode={isDarkMode}
        />
      )}
    </div>
  );
};
