import { apiFetch } from "../config/api";
import { auth } from "./firebase";

export type MusicProviderId =
  | "free-ai-music"
  | "musicapi-ai"
  | "ace-step-1.5-xl"
  | "pollinations"
  | "flux3-audio";

export type MusicJobStatus = "queued" | "processing" | "completed" | "failed" | "cancelled";

export interface SecretStatusView {
  key: string;
  label: string;
  description: string;
  category: "gemini" | "media" | "cloudflare" | "supabase" | "music";
  placeholder: string;
  isSecret: boolean;
  isUrl: boolean;
  configured: boolean;
  source: "user" | "env" | "none";
  maskedHint: string | null;
  updatedAt?: string;
}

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

export interface MusicProviderPublicStatus {
  id: MusicProviderId;
  name: string;
  shortDescription: string;
  available: boolean;
  configured: boolean;
  source: "user" | "env" | "none";
  integrationMode: "api" | "website_only" | "unavailable";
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

export interface MusicTrack {
  id?: string;
  title?: string;
  audioUrl: string;
  duration?: number;
  audioFormat: "mp3" | "wav" | "ogg" | "flac";
  coverUrl?: string;
}

export interface MusicJob {
  id: string;
  userId: string;
  providerId: MusicProviderId;
  providerName: string;
  modelId: string;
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
  tracks?: MusicTrack[];
  duration?: number;
  audioFormat?: "mp3" | "wav" | "ogg" | "flac";
  error?: string;
  errorCode?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MusicLibraryTrack {
  id: string;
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

const MUSIC_PREF_KEY = "adi_preferred_music_provider";

export function getPreferredMusicProvider(): "auto" | MusicProviderId {
  try {
    const val = localStorage.getItem(MUSIC_PREF_KEY);
    if (
      val === "free-ai-music" ||
      val === "musicapi-ai" ||
      val === "ace-step-1.5-xl" ||
      val === "pollinations" ||
      val === "flux3-audio"
    ) {
      return val;
    }
  } catch {}
  return "auto";
}

export function setPreferredMusicProvider(providerId: "auto" | MusicProviderId): void {
  try {
    localStorage.setItem(MUSIC_PREF_KEY, providerId);
  } catch {}
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error("Please sign in to manage encrypted keys and generate music.");
  }
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

export async function fetchSecretsStatus(): Promise<SecretStatusView[]> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/settings/secrets", { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || "Failed to load environment keys.");
  }
  return data.secrets || [];
}

export async function saveSecretValue(key: string, value: string): Promise<SecretStatusView> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/settings/secrets", {
    method: "PUT",
    headers,
    body: JSON.stringify({ key, value }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || "Failed to save key.");
  }
  return data.secret;
}

export async function deleteSecretValue(key: string): Promise<SecretStatusView[]> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/settings/secrets/${encodeURIComponent(key)}`, {
    method: "DELETE",
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || "Failed to delete key.");
  }
  return data.secrets || [];
}

export async function fetchMusicProviders(includeUsage = false): Promise<MusicProviderPublicStatus[]> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/music/providers${includeUsage ? "?usage=true" : ""}`, { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || "Failed to load music providers.");
  }
  return data.providers || [];
}

export async function testMusicProvider(
  providerId: MusicProviderId
): Promise<{ ok: boolean; message: string; usage?: MusicProviderUsage | null }> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/music/providers/${encodeURIComponent(providerId)}/test`, {
    method: "POST",
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !("ok" in data)) {
    throw new Error(data.error || data.message || "Connection test failed.");
  }
  return { ok: Boolean(data.ok), message: String(data.message || ""), usage: data.usage || null };
}

export async function generateSongLyrics(params: {
  prompt: string;
  language: string;
  genre?: string;
  mood?: string;
  title?: string;
}): Promise<string> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/music/lyrics", {
    method: "POST",
    headers,
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || "Failed to generate lyrics.");
  }
  return String(data.lyrics || "");
}

export async function startMusicGeneration(params: {
  providerId: "auto" | MusicProviderId;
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
}): Promise<{ job: MusicJob; deduplicated: boolean }> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/music/generate", {
    method: "POST",
    headers,
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || "Music generation failed.");
  }
  return { job: data.job, deduplicated: Boolean(data.deduplicated) };
}

export async function pollMusicJob(jobId: string): Promise<MusicJob> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/music/jobs/${encodeURIComponent(jobId)}`, { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || "Failed to refresh job status.");
  }
  return data.job;
}

export async function cancelMusicJobRequest(jobId: string): Promise<MusicJob> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/music/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: "POST",
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || "Failed to cancel job.");
  }
  return data.job;
}

export async function downloadMusicJobAudio(
  jobId: string,
  trackIndex = 0,
  fallbackName = "adi-track.mp3"
): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(
    `/api/music/jobs/${encodeURIComponent(jobId)}/download?track=${trackIndex}`,
    { headers }
  );
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Failed to download track.");
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function fetchMusicLibrary(): Promise<MusicLibraryTrack[]> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/music/library", { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || "Failed to load music library.");
  }
  return data.tracks || [];
}

export async function saveMusicLibraryTrack(
  payload: Omit<MusicLibraryTrack, "id" | "createdAt" | "providerName">
): Promise<MusicLibraryTrack> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/music/library", {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || "Failed to save track.");
  }
  return data.track;
}

export async function deleteMusicLibraryTrackRequest(trackId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/music/library/${encodeURIComponent(trackId)}`, {
    method: "DELETE",
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || "Failed to delete track.");
  }
}
