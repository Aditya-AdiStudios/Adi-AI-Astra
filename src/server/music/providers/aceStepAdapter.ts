import { assertSafePublicUrl, safeFetch } from "../../security/ssrfGuard.js";
import {
  buildMusicStyleTags,
  detectAudioFormatFromUrlOrMime,
  MusicProviderError,
  type MusicGenerationRequest,
  type MusicModelInfo,
  type MusicProviderAdapter,
  type MusicProviderConfigResult,
  type MusicProviderContext,
  type MusicProviderUsage,
  type NormalizedMusicResult,
  type NormalizedMusicTrack,
} from "../types.js";

const ACE_STEP_MODELS: MusicModelInfo[] = [
  {
    id: "ace-step-1.5-xl",
    name: "ACE-Step 1.5 XL",
    description: "Open-source MIT music model (AceStep.io v2 cloud or self-hosted FastAPI).",
    maxDurationSec: 120,
    supportsCustomLyrics: true,
    supportsInstrumental: true,
    isDefault: true,
  },
];

function isAceStepCloudHost(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return host === "acestep.io" || host.endsWith(".acestep.io");
  } catch {
    return false;
  }
}

function normalizeAudioUrl(raw: string, baseUrl: string): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.startsWith("http://") || s.startsWith("https://") || s.startsWith("data:audio/")) {
    return s;
  }
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return s.startsWith("/") ? `${cleanBase}${s}` : `${cleanBase}/${s}`;
}

async function doRequest(
  ctx: MusicProviderContext,
  url: string,
  init: RequestInit
): Promise<Response> {
  if (ctx.fetchImpl) {
    await assertSafePublicUrl(url);
    return ctx.fetchImpl(url, init);
  }
  return safeFetch(url, init);
}

/**
 * Official ACE-Step 1.5 XL adapter.
 * - Unconfigured: honestly returns `website_only` with official links (never fakes connected).
 * - Configured with `acestep.io`: uses AceStep.io v2 API (`/api/v2/generate-audio`, `/api/v2/task-status/{id}`).
 * - Configured with public self-hosted FastAPI URL: uses `/release_task`, `/query_result`, `/v1/audio?path=...`.
 * All outbound URLs are SSRF-guarded.
 */
export const aceStepAdapter: MusicProviderAdapter = {
  id: "ace-step-1.5-xl",
  name: "ACE-Step 1.5 XL",
  shortDescription: "Free open-source MIT music model · self-hosted FastAPI or AceStep.io API.",
  apiKeyRequired: false,
  officialUrl: "https://acestep.io",
  repoUrl: "https://github.com/ACE-Music/ACE-Step-1.5",
  freeLimits: "MIT open-source (free to self-host) · AceStep.io website tier: 10 free credits/day, up to 120s.",
  capabilities: {
    textToSong: true,
    customLyrics: true,
    instrumental: true,
    vocalGender: false,
    durationControl: true,
    styleTags: true,
    asyncPolling: true,
    cancellation: false,
    usageApi: false,
    maxDurationSec: 120,
    supportedFormats: ["wav", "mp3"],
    indianLanguageQuality: "experimental",
  },

  async validateConfiguration(ctx: MusicProviderContext): Promise<MusicProviderConfigResult> {
    const baseResolved = await ctx.resolveSecret(ctx.userId, "ACE_STEP_API_BASE_URL");
    const keyResolved = await ctx.resolveSecret(ctx.userId, "ACE_STEP_API_KEY");
    const rawBase = (baseResolved?.value || "").trim().replace(/\/+$/, "");

    if (!rawBase) {
      return {
        configured: false,
        valid: false,
        source: "none",
        integrationMode: "website_only",
        message: "Website generation available; direct API integration unavailable. Add ACE_STEP_API_BASE_URL in Environment to connect.",
      };
    }

    try {
      await assertSafePublicUrl(rawBase);
    } catch (err: any) {
      return {
        configured: true,
        valid: false,
        source: baseResolved.source,
        integrationMode: "api",
        message: err?.message || "ACE_STEP_API_BASE_URL failed SSRF safety validation.",
        baseUrl: rawBase,
      };
    }

    if (isAceStepCloudHost(rawBase) && !keyResolved?.value) {
      return {
        configured: true,
        valid: false,
        source: baseResolved.source,
        integrationMode: "api",
        message: "AceStep.io cloud API requires ACE_STEP_API_KEY in General → Environment.",
        baseUrl: rawBase,
      };
    }

    return {
      configured: true,
      valid: true,
      source: baseResolved.source,
      integrationMode: "api",
      message: isAceStepCloudHost(rawBase)
        ? "Connected mode: AceStep.io cloud API."
        : "Connected mode: Public self-hosted ACE-Step FastAPI.",
      baseUrl: rawBase,
    };
  },

  async testConnection(ctx: MusicProviderContext) {
    const cfg = await this.validateConfiguration(ctx);
    if (!cfg.configured || cfg.integrationMode === "website_only") {
      return {
        ok: false,
        message: "Website generation available; direct API integration unavailable.",
        usage: null,
      };
    }
    if (!cfg.valid || !cfg.baseUrl) {
      return { ok: false, message: cfg.message, usage: null };
    }
    const keyResolved = await ctx.resolveSecret(ctx.userId, "ACE_STEP_API_KEY");
    const headers: Record<string, string> = { Accept: "application/json" };
    if (keyResolved.value) {
      headers.Authorization = `Bearer ${keyResolved.value}`;
    }
    try {
      const probePath = isAceStepCloudHost(cfg.baseUrl) ? "/api/v2/health" : "/health";
      const res = await doRequest(ctx, `${cfg.baseUrl}${probePath}`, { method: "GET", headers });
      if (!res.ok) {
        return {
          ok: false,
          message: `ACE-Step endpoint responded with HTTP ${res.status}.`,
          usage: null,
        };
      }
      return {
        ok: true,
        message: `Connected to ${isAceStepCloudHost(cfg.baseUrl) ? "AceStep.io API" : "self-hosted ACE-Step API"}.`,
        usage: null,
      };
    } catch (err: any) {
      return {
        ok: false,
        message: err?.message || "Could not reach ACE-Step endpoint.",
        usage: null,
      };
    }
  },

  getAvailableModels(): MusicModelInfo[] {
    return ACE_STEP_MODELS;
  },

  async generateMusic(
    req: MusicGenerationRequest,
    ctx: MusicProviderContext
  ): Promise<NormalizedMusicResult> {
    const cfg = await this.validateConfiguration(ctx);
    if (!cfg.valid || !cfg.baseUrl) {
      throw new MusicProviderError(cfg.message, {
        statusCode: cfg.integrationMode === "website_only" ? 501 : 400,
        code: cfg.integrationMode === "website_only" ? "WEBSITE_ONLY" : "NOT_CONFIGURED",
      });
    }

    const keyResolved = await ctx.resolveSecret(ctx.userId, "ACE_STEP_API_KEY");
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (keyResolved.value) {
      headers.Authorization = `Bearer ${keyResolved.value}`;
    }

    const isCloud = isAceStepCloudHost(cfg.baseUrl);
    const styleTags = buildMusicStyleTags(req);
    const lyrics = req.mode === "lyrics" && req.lyrics?.trim() ? req.lyrics.trim() : "";
    const duration = Math.max(10, Math.min(120, Number(req.durationSec) || 60));

    const endpoint = isCloud ? `${cfg.baseUrl}/api/v2/generate-audio` : `${cfg.baseUrl}/release_task`;
    const body = isCloud
      ? {
          prompt: [req.prompt.trim(), styleTags].filter(Boolean).join(", "),
          lyrics: req.instrumental ? "" : lyrics,
          instrumental: Boolean(req.instrumental),
          duration,
          title: req.title?.trim() || undefined,
        }
      : {
          prompt: [req.prompt.trim(), styleTags].filter(Boolean).join(", "),
          lyrics: req.instrumental ? "[Instrumental]" : lyrics,
          audio_duration: duration,
          thinking: true,
        };

    const res = await doRequest(ctx, endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new MusicProviderError(`ACE-Step request failed (${res.status}): ${text.slice(0, 200)}`, {
        statusCode: res.status >= 500 ? 502 : res.status,
        code: res.status === 401 || res.status === 403 ? "INVALID_API_KEY" : "UPSTREAM_ERROR",
        retryable: res.status >= 500,
      });
    }

    const json: any = await res.json();
    const taskId = String(json?.task_id || json?.data?.task_id || json?.id || "").trim();
    if (!taskId) {
      throw new MusicProviderError("ACE-Step API did not return a task ID.", {
        statusCode: 502,
        code: "INVALID_RESPONSE",
      });
    }

    return {
      providerId: "ace-step-1.5-xl",
      providerName: "ACE-Step 1.5 XL",
      modelId: "ace-step-1.5-xl",
      status: "processing",
      providerTaskId: taskId,
      title: req.title?.trim() || undefined,
      lyrics: lyrics || undefined,
      duration,
      audioFormat: isCloud ? "mp3" : "wav",
      providerMeta: { baseUrl: cfg.baseUrl, isCloud },
      createdAt: new Date().toISOString(),
    };
  },

  async getTaskStatus(
    providerTaskId: string,
    ctx: MusicProviderContext,
    meta?: Partial<NormalizedMusicResult>
  ): Promise<NormalizedMusicResult> {
    const cfg = await this.validateConfiguration(ctx);
    const baseUrl = String(meta?.providerMeta?.baseUrl || cfg.baseUrl || "").replace(/\/+$/, "");
    if (!baseUrl) {
      throw new MusicProviderError("ACE_STEP_API_BASE_URL is not configured.", {
        statusCode: 400,
        code: "NOT_CONFIGURED",
      });
    }
    await assertSafePublicUrl(baseUrl);

    const isCloud =
      typeof meta?.providerMeta?.isCloud === "boolean"
        ? meta.providerMeta.isCloud
        : isAceStepCloudHost(baseUrl);
    const keyResolved = await ctx.resolveSecret(ctx.userId, "ACE_STEP_API_KEY");
    const headers: Record<string, string> = { Accept: "application/json" };
    if (keyResolved.value) {
      headers.Authorization = `Bearer ${keyResolved.value}`;
    }

    const base: NormalizedMusicResult = {
      providerId: "ace-step-1.5-xl",
      providerName: "ACE-Step 1.5 XL",
      modelId: "ace-step-1.5-xl",
      status: "processing",
      providerTaskId,
      title: meta?.title,
      lyrics: meta?.lyrics,
      duration: meta?.duration,
      audioFormat: meta?.audioFormat || (isCloud ? "mp3" : "wav"),
      providerMeta: { baseUrl, isCloud },
      createdAt: meta?.createdAt || new Date().toISOString(),
    };

    if (isCloud) {
      const res = await doRequest(
        ctx,
        `${baseUrl}/api/v2/task-status/${encodeURIComponent(providerTaskId)}`,
        { method: "GET", headers }
      );
      if (!res.ok) {
        throw new MusicProviderError(`ACE-Step status failed (${res.status}).`, {
          statusCode: res.status >= 500 ? 502 : res.status,
          code: "UPSTREAM_ERROR",
        });
      }
      const json: any = await res.json();
      const status = String(json?.status || json?.data?.status || "processing").toLowerCase();
      if (status === "failed" || status === "error") {
        return {
          ...base,
          status: "failed",
          error: String(json?.error || json?.message || "ACE-Step generation failed."),
        };
      }
      const rawUrl = json?.audio_url || json?.data?.audio_url;
      if (status === "completed" || status === "succeeded" || rawUrl) {
        const audioUrl = normalizeAudioUrl(String(rawUrl || ""), baseUrl);
        const audioFormat = detectAudioFormatFromUrlOrMime(audioUrl);
        const tracks: NormalizedMusicTrack[] = audioUrl
          ? [{ title: base.title, audioUrl, duration: Number(json?.duration) || base.duration, audioFormat }]
          : [];
        return {
          ...base,
          status: "completed",
          audioUrl,
          audioFormat,
          duration: Number(json?.duration) || base.duration,
          tracks,
        };
      }
      return { ...base, status: status === "queued" || status === "pending" ? "queued" : "processing" };
    }

    // Self-hosted FastAPI `/query_result`
    const res = await doRequest(ctx, `${baseUrl}/query_result`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ task_id_list: [providerTaskId] }),
    });
    if (!res.ok) {
      throw new MusicProviderError(`ACE-Step query_result failed (${res.status}).`, {
        statusCode: res.status >= 500 ? 502 : res.status,
        code: "UPSTREAM_ERROR",
      });
    }
    const json: any = await res.json();
    const row = Array.isArray(json?.data) ? json.data[0] : json?.data || json;
    const statusNum = Number(row?.status ?? 0);
    if (statusNum === 2) {
      return {
        ...base,
        status: "failed",
        error: String(row?.error || row?.message || "ACE-Step self-hosted task failed."),
      };
    }
    if (statusNum === 1) {
      let parsed: any = row?.result;
      if (typeof parsed === "string") {
        try {
          parsed = JSON.parse(parsed);
        } catch {
          parsed = [{ file: parsed }];
        }
      }
      const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
      const tracks: NormalizedMusicTrack[] = list
        .map((item: any) => {
          const raw = item?.file || item?.audio_url || item?.url || "";
          const audioUrl = normalizeAudioUrl(String(raw), baseUrl);
          if (!audioUrl) return null;
          return {
            title: base.title,
            audioUrl,
            duration: Number(item?.duration) || base.duration,
            audioFormat: detectAudioFormatFromUrlOrMime(audioUrl),
          };
        })
        .filter(Boolean) as NormalizedMusicTrack[];

      return {
        ...base,
        status: tracks.length > 0 ? "completed" : "failed",
        audioUrl: tracks[0]?.audioUrl,
        audioFormat: tracks[0]?.audioFormat || "wav",
        tracks,
        error: tracks.length > 0 ? undefined : "ACE-Step finished without an audio URL.",
      };
    }

    return { ...base, status: "processing" };
  },

  async getUsage(): Promise<MusicProviderUsage> {
    return {
      available: false,
      note: "ACE-Step does not expose a standardized credit-balance endpoint.",
      checkedAt: new Date().toISOString(),
    };
  },
};
