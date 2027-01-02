import type { ManagedSecretKey } from "../services/userSecretsStore.js";

export type MusicProviderId =
  | "free-ai-music"
  | "musicapi-ai"
  | "ace-step-1.5-xl"
  | "pollinations"
  | "flux3-audio";

export type MusicJobStatus =
  | "queued"
  | "processing"
  | "completed"
  | "failed"
  | "cancelled";

export type MusicIntegrationMode = "api" | "website_only" | "unavailable";

export interface MusicModelInfo {
  id: string;
  name: string;
  description: string;
  maxDurationSec?: number;
  supportsVocalGender?: boolean;
  supportsCustomLyrics?: boolean;
  supportsInstrumental?: boolean;
  isDefault?: boolean;
}

export interface MusicProviderCapabilities {
  textToSong: boolean;
  customLyrics: boolean;
  instrumental: boolean;
  vocalGender: boolean;
  durationControl: boolean;
  styleTags: boolean;
  asyncPolling: boolean;
  cancellation: boolean;
  usageApi: boolean;
  maxDurationSec?: number;
  supportedFormats: Array<"mp3" | "wav" | "ogg" | "flac">;
  indianLanguageQuality: "native" | "experimental" | "instrumental_only";
}

export interface MusicProviderUsage {
  available: boolean;
  remainingCredits?: number;
  extraCredits?: number;
  creditUnit?: string;
  note?: string;
  checkedAt: string;
}

export interface MusicProviderConfigResult {
  configured: boolean;
  valid: boolean;
  source: "user" | "env" | "none";
  integrationMode: MusicIntegrationMode;
  message: string;
  baseUrl?: string;
}

export interface MusicGenerationRequest {
  mode: "text" | "lyrics";
  prompt: string;
  title?: string;
  lyrics?: string;
  instrumental?: boolean;
  vocalGender?: "m" | "f" | "auto";
  language?: string;
  genre?: string;
  mood?: string;
  durationSec?: number;
  modelId?: string;
  tags?: string;
  idempotencyKey?: string;
}

export interface NormalizedMusicTrack {
  id?: string;
  title?: string;
  audioUrl: string;
  duration?: number;
  audioFormat: "mp3" | "wav" | "ogg" | "flac";
  coverUrl?: string;
}

export interface NormalizedMusicResult {
  providerId: MusicProviderId;
  providerName: string;
  modelId: string;
  status: MusicJobStatus;
  providerTaskId: string;
  title?: string;
  lyrics?: string;
  audioUrl?: string;
  tracks?: NormalizedMusicTrack[];
  duration?: number;
  audioFormat?: "mp3" | "wav" | "ogg" | "flac";
  error?: string;
  errorCode?: string;
  providerMeta?: Record<string, any>;
  createdAt: string;
}

export interface MusicProviderPublicStatus {
  id: MusicProviderId;
  name: string;
  shortDescription: string;
  available: boolean;
  configured: boolean;
  source: "user" | "env" | "none";
  integrationMode: MusicIntegrationMode;
  apiKeyRequired: boolean;
  statusLabel: string;
  message: string;
  officialUrl?: string;
  repoUrl?: string;
  freeLimits?: string;
  models: MusicModelInfo[];
  capabilities: MusicProviderCapabilities;
  usage?: MusicProviderUsage | null;
}

export interface MusicProviderContext {
  userId: string;
  fetchImpl?: typeof fetch;
  resolveSecret: (
    userId: string,
    key: ManagedSecretKey
  ) => Promise<{ value: string | null; source: "user" | "env" | "none" }>;
}

export interface MusicProviderAdapter {
  id: MusicProviderId;
  name: string;
  shortDescription: string;
  apiKeyRequired: boolean;
  officialUrl?: string;
  repoUrl?: string;
  freeLimits?: string;
  capabilities: MusicProviderCapabilities;
  validateConfiguration(ctx: MusicProviderContext): Promise<MusicProviderConfigResult>;
  testConnection(
    ctx: MusicProviderContext
  ): Promise<{ ok: boolean; message: string; usage?: MusicProviderUsage | null }>;
  getAvailableModels(): MusicModelInfo[];
  generateMusic(
    req: MusicGenerationRequest,
    ctx: MusicProviderContext
  ): Promise<NormalizedMusicResult>;
  getTaskStatus(
    providerTaskId: string,
    ctx: MusicProviderContext,
    meta?: Partial<NormalizedMusicResult>
  ): Promise<NormalizedMusicResult>;
  cancelTask?(providerTaskId: string, ctx: MusicProviderContext): Promise<void>;
  getUsage(ctx: MusicProviderContext): Promise<MusicProviderUsage>;
}

export class MusicProviderError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(
    message: string,
    options?: { statusCode?: number; code?: string; retryable?: boolean }
  ) {
    super(message);
    this.name = "MusicProviderError";
    this.statusCode = options?.statusCode ?? 500;
    this.code = options?.code ?? "MUSIC_PROVIDER_ERROR";
    this.retryable = Boolean(options?.retryable);
  }
}

export function buildMusicStyleTags(req: {
  genre?: string;
  mood?: string;
  language?: string;
  tags?: string;
  prompt?: string;
}): string {
  const parts: string[] = [];
  if (req.genre?.trim()) parts.push(req.genre.trim());
  if (req.mood?.trim()) parts.push(req.mood.trim());
  if (req.language?.trim() && req.language !== "Auto Detect" && req.language !== "English") {
    parts.push(`${req.language.trim()} vocals`);
  }
  if (req.tags?.trim()) parts.push(req.tags.trim());
  if (parts.length === 0 && req.prompt?.trim()) {
    parts.push(req.prompt.trim().slice(0, 120));
  }
  return parts.join(", ").slice(0, 220);
}

export function detectAudioFormatFromUrlOrMime(
  url: string,
  mime?: string
): "mp3" | "wav" | "ogg" | "flac" {
  const m = String(mime || "").toLowerCase();
  const u = String(url || "").toLowerCase();

  if (m.includes("flac") || u.includes("data:audio/flac") || /\.flac(\?|$|#)/.test(u)) {
    return "flac";
  }
  if (m.includes("wav") || u.includes("data:audio/wav") || /\.wav(\?|$|#)/.test(u)) {
    return "wav";
  }
  if (m.includes("ogg") || u.includes("data:audio/ogg") || /\.ogg(\?|$|#)/.test(u)) {
    return "ogg";
  }
  return "mp3";
}
