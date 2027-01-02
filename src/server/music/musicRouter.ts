import crypto from "node:crypto";
import { kvDelete, kvGet, kvListByPrefix, kvSet } from "../storage/persistentStore.js";
import { resolveEffectiveSecret } from "../services/userSecretsStore.js";
import { freeAiMusicAdapter } from "./providers/freeAiMusicAdapter.js";
import { musicApiAdapter } from "./providers/musicApiAdapter.js";
import { aceStepAdapter } from "./providers/aceStepAdapter.js";
import {
  flux3AudioAdapter,
  pollinationsMusicAdapter,
} from "./providers/existingMusicAdapters.js";
import {
  MusicProviderError,
  type MusicGenerationRequest,
  type MusicJobStatus,
  type MusicProviderAdapter,
  type MusicProviderContext,
  type MusicProviderId,
  type MusicProviderPublicStatus,
  type NormalizedMusicTrack,
} from "./types.js";

export type { MusicProviderContext } from "./types.js";

const JOBS_NS = "music_jobs_v1";
const LIBRARY_NS = "music_library_v1";

const AUTO_PRIORITY_ORDER: MusicProviderId[] = [
  "free-ai-music",
  "musicapi-ai",
  "ace-step-1.5-xl",
  "pollinations",
  "flux3-audio",
];

const ADAPTERS: Record<MusicProviderId, MusicProviderAdapter> = {
  "free-ai-music": freeAiMusicAdapter,
  "musicapi-ai": musicApiAdapter,
  "ace-step-1.5-xl": aceStepAdapter,
  pollinations: pollinationsMusicAdapter,
  "flux3-audio": flux3AudioAdapter,
};

export interface StoredMusicJob {
  id: string;
  userId: string;
  providerId: MusicProviderId;
  providerName: string;
  modelId: string;
  providerTaskId: string;
  status: MusicJobStatus;
  mode: "text" | "lyrics";
  prompt: string;
  title?: string;
  lyrics?: string;
  language?: string;
  genre?: string;
  mood?: string;
  instrumental?: boolean;
  audioUrl?: string;
  tracks?: NormalizedMusicTrack[];
  duration?: number;
  audioFormat?: "mp3" | "wav" | "ogg" | "flac";
  error?: string;
  errorCode?: string;
  providerMeta?: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

export interface StoredMusicLibraryTrack {
  id: string;
  userId: string;
  jobId?: string;
  providerId: MusicProviderId;
  providerName: string;
  modelId: string;
  title: string;
  prompt?: string;
  lyrics?: string;
  language?: string;
  genre?: string;
  mood?: string;
  instrumental: boolean;
  audioUrl: string;
  audioFormat: "mp3" | "wav" | "ogg" | "flac";
  duration?: number;
  coverUrl?: string;
  createdAt: string;
}

const recentIdempotencyMap = new Map<string, { jobId: string; expiresAt: number }>();

export function buildDefaultMusicContext(
  userId: string,
  fetchImpl?: typeof fetch
): MusicProviderContext {
  return {
    userId,
    fetchImpl,
    resolveSecret: async (uid, key) => resolveEffectiveSecret(uid, key),
  };
}

export function getMusicAdapter(id: string): MusicProviderAdapter | null {
  return (ADAPTERS as Record<string, MusicProviderAdapter>)[id] || null;
}

export function listAllMusicAdapters(): MusicProviderAdapter[] {
  return AUTO_PRIORITY_ORDER.map((id) => ADAPTERS[id]);
}

export async function getAllMusicProviderStatuses(
  ctx: MusicProviderContext,
  options?: { includeUsage?: boolean }
): Promise<MusicProviderPublicStatus[]> {
  const results: MusicProviderPublicStatus[] = [];
  for (const adapter of listAllMusicAdapters()) {
    const cfg = await adapter.validateConfiguration(ctx);
    const available = cfg.integrationMode === "api" && cfg.configured && cfg.valid;
    let usage = null;
    if (options?.includeUsage && available && adapter.capabilities.usageApi) {
      usage = await adapter.getUsage(ctx);
    }

    let statusLabel = "Not configured";
    if (cfg.integrationMode === "website_only") {
      statusLabel = "Website only";
    } else if (cfg.integrationMode === "unavailable") {
      statusLabel = "API docs not verified";
    } else if (available) {
      statusLabel = "Ready";
    } else if (cfg.configured && !cfg.valid) {
      statusLabel = "Invalid config";
    }

    results.push({
      id: adapter.id,
      name: adapter.name,
      shortDescription: adapter.shortDescription,
      available,
      configured: cfg.configured,
      source: cfg.source,
      integrationMode: cfg.integrationMode,
      apiKeyRequired: adapter.apiKeyRequired,
      statusLabel,
      message: cfg.message,
      officialUrl: adapter.officialUrl,
      repoUrl: adapter.repoUrl,
      freeLimits: adapter.freeLimits,
      models: adapter.getAvailableModels(),
      capabilities: adapter.capabilities,
      usage,
    });
  }
  return results;
}

async function persistNewJob(
  userId: string,
  req: MusicGenerationRequest,
  result: Awaited<ReturnType<MusicProviderAdapter["generateMusic"]>>
): Promise<StoredMusicJob> {
  const now = new Date().toISOString();
  const job: StoredMusicJob = {
    id: `mjob_${crypto.randomBytes(8).toString("hex")}`,
    userId,
    providerId: result.providerId,
    providerName: result.providerName,
    modelId: result.modelId,
    providerTaskId: result.providerTaskId,
    status: result.status,
    mode: req.mode,
    prompt: req.prompt,
    title: result.title || req.title,
    lyrics: result.lyrics || req.lyrics,
    language: req.language,
    genre: req.genre,
    mood: req.mood,
    instrumental: Boolean(req.instrumental),
    audioUrl: result.audioUrl,
    tracks: result.tracks,
    duration: result.duration,
    audioFormat: result.audioFormat || "mp3",
    error: result.error,
    errorCode: result.errorCode,
    providerMeta: result.providerMeta,
    createdAt: result.createdAt || now,
    updatedAt: now,
  };

  await kvSet(JOBS_NS, `${userId}:${job.id}`, job);
  const safeIdemp = req.idempotencyKey?.trim();
  if (safeIdemp) {
    recentIdempotencyMap.set(`${userId}:${safeIdemp}`, {
      jobId: job.id,
      expiresAt: Date.now() + 2 * 60_000,
    });
  }
  return job;
}

export async function routeAndGenerateMusic(
  req: MusicGenerationRequest & { providerId?: "auto" | MusicProviderId },
  ctx: MusicProviderContext
): Promise<{ job: StoredMusicJob; deduplicated?: boolean }> {
  const safeIdemp = req.idempotencyKey?.trim();
  if (safeIdemp) {
    const mapKey = `${ctx.userId}:${safeIdemp}`;
    const existing = recentIdempotencyMap.get(mapKey);
    if (existing && existing.expiresAt > Date.now()) {
      const stored = await kvGet<StoredMusicJob>(JOBS_NS, `${ctx.userId}:${existing.jobId}`);
      if (stored) {
        return { job: stored, deduplicated: true };
      }
    }
  }

  const requested = req.providerId || "auto";
  if (requested !== "auto") {
    const adapter = getMusicAdapter(requested);
    if (!adapter) {
      throw new MusicProviderError(`Unknown music provider: ${requested}`, {
        statusCode: 400,
        code: "UNKNOWN_PROVIDER",
      });
    }
    const cfg = await adapter.validateConfiguration(ctx);
    if (cfg.integrationMode !== "api" || !cfg.configured || !cfg.valid) {
      throw new MusicProviderError(cfg.message, {
        statusCode: cfg.integrationMode === "api" ? 400 : 501,
        code:
          cfg.integrationMode === "unavailable"
            ? "API_UNVERIFIED"
            : cfg.integrationMode === "website_only"
            ? "WEBSITE_ONLY"
            : "NOT_CONFIGURED",
      });
    }
    const result = await adapter.generateMusic(req, ctx);
    const job = await persistNewJob(ctx.userId, req, result);
    return { job };
  }

  // Auto Select: skip unavailable / website_only / low-credit providers; never switch mid-task after submission
  const errors: string[] = [];
  for (const id of AUTO_PRIORITY_ORDER) {
    const adapter = ADAPTERS[id];
    const cfg = await adapter.validateConfiguration(ctx);
    if (cfg.integrationMode !== "api" || !cfg.configured || !cfg.valid) {
      continue;
    }

    if (id === "musicapi-ai") {
      const usage = await adapter.getUsage(ctx);
      if (usage.available && typeof usage.remainingCredits === "number" && usage.remainingCredits < 20) {
        errors.push(`MusicAPI.ai skipped: only ${usage.remainingCredits} credits left (<20 required).`);
        continue;
      }
    }

    try {
      const result = await adapter.generateMusic(req, ctx);
      const job = await persistNewJob(ctx.userId, req, result);
      return { job };
    } catch (err: any) {
      errors.push(`${adapter.name}: ${err?.message || "failed"}`);
      // Only fall through if failure happened at submission time (no paid task accepted)
      continue;
    }
  }

  throw new MusicProviderError(
    errors.length > 0
      ? `No configured music provider succeeded. ${errors.join(" | ")}`
      : "No music API provider is configured yet. Add MUSICAPI_AI_API_KEY, ACE_STEP_API_BASE_URL, or POLLINATIONS_API_KEY in Settings → General → Environment.",
    { statusCode: errors.length > 0 ? 502 : 400, code: "NO_PROVIDER_AVAILABLE" }
  );
}

export async function getAndRefreshMusicJob(
  userId: string,
  jobId: string,
  ctx: MusicProviderContext
): Promise<StoredMusicJob | null> {
  const job = await kvGet<StoredMusicJob>(JOBS_NS, `${userId}:${jobId}`);
  if (!job || job.userId !== userId) return null;

  if (job.status === "completed" || job.status === "failed" || job.status === "cancelled") {
    return job;
  }

  const adapter = getMusicAdapter(job.providerId);
  if (!adapter || !adapter.capabilities.asyncPolling) {
    return job;
  }

  const updated = await adapter.getTaskStatus(job.providerTaskId, ctx, {
    modelId: job.modelId,
    title: job.title,
    lyrics: job.lyrics,
    duration: job.duration,
    audioFormat: job.audioFormat,
    createdAt: job.createdAt,
    providerMeta: job.providerMeta,
  });

  const nextJob: StoredMusicJob = {
    ...job,
    status: updated.status,
    title: updated.title || job.title,
    lyrics: updated.lyrics || job.lyrics,
    audioUrl: updated.audioUrl || job.audioUrl,
    tracks: updated.tracks || job.tracks,
    duration: updated.duration ?? job.duration,
    audioFormat: updated.audioFormat || job.audioFormat,
    error: updated.error,
    errorCode: updated.errorCode,
    updatedAt: new Date().toISOString(),
  };
  await kvSet(JOBS_NS, `${userId}:${jobId}`, nextJob);
  return nextJob;
}

export async function cancelMusicJob(
  userId: string,
  jobId: string,
  ctx: MusicProviderContext
): Promise<StoredMusicJob | null> {
  const job = await kvGet<StoredMusicJob>(JOBS_NS, `${userId}:${jobId}`);
  if (!job || job.userId !== userId) return null;
  if (job.status === "completed" || job.status === "failed" || job.status === "cancelled") {
    return job;
  }
  const adapter = getMusicAdapter(job.providerId);
  if (adapter?.cancelTask) {
    await adapter.cancelTask(job.providerTaskId, ctx).catch(() => {});
  }
  const nextJob: StoredMusicJob = {
    ...job,
    status: "cancelled",
    error: "Cancelled by user.",
    updatedAt: new Date().toISOString(),
  };
  await kvSet(JOBS_NS, `${userId}:${jobId}`, nextJob);
  return nextJob;
}

export async function saveTrackToLibrary(
  userId: string,
  track: Omit<StoredMusicLibraryTrack, "id" | "userId" | "createdAt" | "providerName">
): Promise<StoredMusicLibraryTrack> {
  const adapter = getMusicAdapter(track.providerId);
  const item: StoredMusicLibraryTrack = {
    ...track,
    id: `mtrack_${crypto.randomBytes(8).toString("hex")}`,
    userId,
    providerName: adapter?.name || track.providerId,
    createdAt: new Date().toISOString(),
  };
  await kvSet(LIBRARY_NS, `${userId}:${item.id}`, item);
  return item;
}

export async function listUserLibraryTracks(userId: string): Promise<StoredMusicLibraryTrack[]> {
  const items = await kvListByPrefix<StoredMusicLibraryTrack>(LIBRARY_NS, `${userId}:`);
  return items
    .map((x) => x.value)
    .filter((t) => t && t.userId === userId)
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
}

export async function deleteUserLibraryTrack(userId: string, trackId: string): Promise<boolean> {
  const existing = await kvGet<StoredMusicLibraryTrack>(LIBRARY_NS, `${userId}:${trackId}`);
  if (!existing || existing.userId !== userId) return false;
  await kvDelete(LIBRARY_NS, `${userId}:${trackId}`);
  return true;
}
