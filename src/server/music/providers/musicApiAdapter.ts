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

const MUSICAPI_BASE = "https://api.musicapi.ai/api/v1";

const SONIC_MODELS: MusicModelInfo[] = [
  {
    id: "sonic-v4-5",
    name: "Sonic v4.5",
    description: "Balanced vocal clarity, custom lyrics, and vocal gender support.",
    supportsVocalGender: true,
    supportsCustomLyrics: true,
    supportsInstrumental: true,
    isDefault: true,
  },
  {
    id: "sonic-v5",
    name: "Sonic v5",
    description: "Enhanced arrangement richness and vocal expression.",
    supportsVocalGender: true,
    supportsCustomLyrics: true,
    supportsInstrumental: true,
  },
  {
    id: "sonic-v5-5",
    name: "Sonic v5.5",
    description: "Latest Sonic tier with improved mixing and style adherence.",
    supportsVocalGender: true,
    supportsCustomLyrics: true,
    supportsInstrumental: true,
  },
  {
    id: "sonic-v4",
    name: "Sonic v4",
    description: "Fast generation (vocal gender selector not supported).",
    supportsVocalGender: false,
    supportsCustomLyrics: true,
    supportsInstrumental: true,
  },
  {
    id: "sonic-v3-5",
    name: "Sonic v3.5",
    description: "Legacy Sonic model for broad style coverage.",
    supportsVocalGender: false,
    supportsCustomLyrics: true,
    supportsInstrumental: true,
  },
];

function supportsVocalGender(modelId: string): boolean {
  return modelId === "sonic-v4-5" || modelId === "sonic-v5" || modelId === "sonic-v5-5";
}

function mapHttpError(status: number, bodyText: string): MusicProviderError {
  const snippet = bodyText.slice(0, 220);
  if (status === 401 || status === 403) {
    return new MusicProviderError("MusicAPI.ai rejected your API key. Check MUSICAPI_AI_API_KEY in Environment.", {
      statusCode: 401,
      code: "INVALID_API_KEY",
      retryable: false,
    });
  }
  if (status === 402) {
    return new MusicProviderError("Insufficient MusicAPI.ai credits (20 credits required per generation).", {
      statusCode: 402,
      code: "QUOTA_EXHAUSTED",
      retryable: false,
    });
  }
  if (status === 429) {
    return new MusicProviderError("MusicAPI.ai rate limit reached. Please retry shortly.", {
      statusCode: 429,
      code: "RATE_LIMITED",
      retryable: true,
    });
  }
  return new MusicProviderError(`MusicAPI.ai request failed (${status}): ${snippet || "Unknown error"}`, {
    statusCode: status >= 500 ? 502 : status,
    code: "UPSTREAM_ERROR",
    retryable: status >= 500,
  });
}

async function fetchCredits(
  apiKey: string,
  fetchFn: typeof fetch
): Promise<MusicProviderUsage> {
  const res = await fetchFn(`${MUSICAPI_BASE}/get-credits`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw mapHttpError(res.status, text);
  }
  const json: any = await res.json();
  const data = json?.data ?? json ?? {};
  const credits = Number(data.credits ?? 0);
  const extraCredits = Number(data.extra_credits ?? 0);
  const total = (Number.isFinite(credits) ? credits : 0) + (Number.isFinite(extraCredits) ? extraCredits : 0);

  return {
    available: true,
    remainingCredits: total,
    extraCredits: Number.isFinite(extraCredits) ? extraCredits : 0,
    creditUnit: "credits",
    note: "20 credits per create (2 tracks) · 15 per extend · failed tasks refunded.",
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Official MusicAPI.ai Sonic REST API adapter.
 * Verified endpoints:
 * - POST https://api.musicapi.ai/api/v1/sonic/create
 * - GET  https://api.musicapi.ai/api/v1/sonic/task/{task_id}
 * - GET  https://api.musicapi.ai/api/v1/get-credits
 */
export const musicApiAdapter: MusicProviderAdapter = {
  id: "musicapi-ai",
  name: "MusicAPI.ai",
  shortDescription: "Official Sonic v3.5–v5.5 API with custom lyrics, vocals & credit check.",
  apiKeyRequired: true,
  officialUrl: "https://musicapi.ai",
  freeLimits: "~30 trial credits on signup · 20 credits/create (returns 2 tracks) · failed tasks refunded.",
  capabilities: {
    textToSong: true,
    customLyrics: true,
    instrumental: true,
    vocalGender: true,
    durationControl: false,
    styleTags: true,
    asyncPolling: true,
    cancellation: false,
    usageApi: true,
    supportedFormats: ["mp3"],
    indianLanguageQuality: "experimental",
  },

  async validateConfiguration(ctx: MusicProviderContext): Promise<MusicProviderConfigResult> {
    const resolved = await ctx.resolveSecret(ctx.userId, "MUSICAPI_AI_API_KEY");
    if (!resolved.value) {
      return {
        configured: false,
        valid: false,
        source: "none",
        integrationMode: "api",
        message: "Add MUSICAPI_AI_API_KEY in General → Environment to enable MusicAPI.ai.",
      };
    }
    return {
      configured: true,
      valid: true,
      source: resolved.source,
      integrationMode: "api",
      message: "MusicAPI.ai API key configured.",
      baseUrl: MUSICAPI_BASE,
    };
  },

  async testConnection(ctx: MusicProviderContext) {
    const resolved = await ctx.resolveSecret(ctx.userId, "MUSICAPI_AI_API_KEY");
    if (!resolved.value) {
      return {
        ok: false,
        message: "Missing MUSICAPI_AI_API_KEY. Add it in General → Environment.",
        usage: null,
      };
    }
    const fetchFn = ctx.fetchImpl || fetch;
    try {
      const usage = await fetchCredits(resolved.value, fetchFn);
      return {
        ok: true,
        message: `Connected · ${usage.remainingCredits ?? 0} credits remaining.`,
        usage,
      };
    } catch (err: any) {
      return {
        ok: false,
        message: err?.message || "MusicAPI.ai connection failed.",
        usage: null,
      };
    }
  },

  getAvailableModels(): MusicModelInfo[] {
    return SONIC_MODELS;
  },

  async generateMusic(
    req: MusicGenerationRequest,
    ctx: MusicProviderContext
  ): Promise<NormalizedMusicResult> {
    const resolved = await ctx.resolveSecret(ctx.userId, "MUSICAPI_AI_API_KEY");
    if (!resolved.value) {
      throw new MusicProviderError(
        "MusicAPI.ai is not configured. Add MUSICAPI_AI_API_KEY in Settings → General → Environment.",
        { statusCode: 400, code: "NOT_CONFIGURED" }
      );
    }

    const modelId = req.modelId && SONIC_MODELS.some((m) => m.id === req.modelId)
      ? req.modelId
      : "sonic-v4-5";
    const isCustom = req.mode === "lyrics" && Boolean(req.lyrics?.trim());
    const styleTags = buildMusicStyleTags(req);
    const body: Record<string, any> = {
      custom_mode: isCustom,
      mv: modelId,
      make_instrumental: Boolean(req.instrumental),
    };

    if (isCustom) {
      // Preserve native Unicode script verbatim (Hindi, Sanskrit, Bengali, Tamil, etc.)
      body.prompt = req.lyrics!.trim();
      if (req.title?.trim()) body.title = req.title.trim().slice(0, 80);
      if (styleTags) body.tags = styleTags;
    } else {
      body.gpt_description_prompt = [req.prompt.trim(), styleTags].filter(Boolean).join(" — ").slice(0, 400);
    }

    if (!req.instrumental && supportsVocalGender(modelId) && (req.vocalGender === "m" || req.vocalGender === "f")) {
      body.vocal_gender = req.vocalGender;
    }

    const fetchFn = ctx.fetchImpl || fetch;
    const res = await fetchFn(`${MUSICAPI_BASE}/sonic/create`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resolved.value}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw mapHttpError(res.status, text);
    }

    const json: any = await res.json();
    const taskId = String(json?.task_id || json?.data?.task_id || json?.id || "").trim();
    if (!taskId) {
      throw new MusicProviderError("MusicAPI.ai did not return a task ID.", {
        statusCode: 502,
        code: "INVALID_RESPONSE",
      });
    }

    return {
      providerId: "musicapi-ai",
      providerName: "MusicAPI.ai",
      modelId,
      status: "processing",
      providerTaskId: taskId,
      title: req.title?.trim() || undefined,
      lyrics: isCustom ? req.lyrics!.trim() : undefined,
      audioFormat: "mp3",
      createdAt: new Date().toISOString(),
    };
  },

  async getTaskStatus(
    providerTaskId: string,
    ctx: MusicProviderContext,
    meta?: Partial<NormalizedMusicResult>
  ): Promise<NormalizedMusicResult> {
    const resolved = await ctx.resolveSecret(ctx.userId, "MUSICAPI_AI_API_KEY");
    if (!resolved.value) {
      throw new MusicProviderError("MUSICAPI_AI_API_KEY is missing.", {
        statusCode: 400,
        code: "NOT_CONFIGURED",
      });
    }

    const fetchFn = ctx.fetchImpl || fetch;
    const res = await fetchFn(
      `${MUSICAPI_BASE}/sonic/task/${encodeURIComponent(providerTaskId)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${resolved.value}`,
          Accept: "application/json",
        },
      }
    );

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw mapHttpError(res.status, text);
    }

    const json: any = await res.json();
    const items: any[] = Array.isArray(json?.data)
      ? json.data
      : json?.data && typeof json.data === "object"
      ? [json.data]
      : [];

    const first = items[0] || {};
    const state = String(first.state || json?.state || "processing").toLowerCase();

    const base: NormalizedMusicResult = {
      providerId: "musicapi-ai",
      providerName: "MusicAPI.ai",
      modelId: meta?.modelId || "sonic-v4-5",
      status: "processing",
      providerTaskId,
      title: first.title || meta?.title,
      lyrics: first.lyrics || meta?.lyrics,
      audioFormat: "mp3",
      createdAt: meta?.createdAt || new Date().toISOString(),
    };

    if (state === "pending" || state === "queued" || state === "not_start") {
      return { ...base, status: "queued" };
    }
    if (state === "failed" || state === "error") {
      return {
        ...base,
        status: "failed",
        error: String(first.message || first.error || json?.message || "MusicAPI.ai generation failed."),
        errorCode: "UPSTREAM_FAILED",
      };
    }

    const tracks: NormalizedMusicTrack[] = items
      .filter((it) => it?.audio_url && String(it.state || "succeeded").toLowerCase() !== "failed")
      .map((it) => {
        const audioUrl = String(it.audio_url);
        return {
          id: it.clip_id ? String(it.clip_id) : undefined,
          title: it.title ? String(it.title) : base.title,
          audioUrl,
          duration: Number.isFinite(Number(it.duration)) ? Number(it.duration) : undefined,
          audioFormat: detectAudioFormatFromUrlOrMime(audioUrl),
          coverUrl: it.image_url ? String(it.image_url) : undefined,
        };
      });

    if (state === "succeeded" || state === "completed" || (tracks.length > 0 && state !== "running")) {
      const lead = tracks[0];
      return {
        ...base,
        status: "completed",
        audioUrl: lead?.audioUrl,
        duration: lead?.duration,
        audioFormat: lead?.audioFormat || "mp3",
        tracks,
      };
    }

    return { ...base, status: "processing" };
  },

  async getUsage(ctx: MusicProviderContext): Promise<MusicProviderUsage> {
    const resolved = await ctx.resolveSecret(ctx.userId, "MUSICAPI_AI_API_KEY");
    if (!resolved.value) {
      return { available: false, note: "API key not configured.", checkedAt: new Date().toISOString() };
    }
    try {
      return await fetchCredits(resolved.value, ctx.fetchImpl || fetch);
    } catch (err: any) {
      return {
        available: false,
        note: err?.message || "Could not read MusicAPI.ai credit balance.",
        checkedAt: new Date().toISOString(),
      };
    }
  },
};
