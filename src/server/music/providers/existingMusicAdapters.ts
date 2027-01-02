import crypto from "node:crypto";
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
} from "../types.js";

const POLLINATIONS_MODELS: MusicModelInfo[] = [
  {
    id: "lyria-3",
    name: "Lyria 3",
    description: "Pollinations AI music model via gen.pollinations.ai.",
    supportsInstrumental: true,
    isDefault: true,
  },
  {
    id: "music",
    name: "Music",
    description: "General Pollinations music generation endpoint.",
    supportsInstrumental: true,
  },
  {
    id: "stable-audio",
    name: "Stable Audio",
    description: "Instrumental textures and ambient soundtracks.",
    supportsInstrumental: true,
  },
];

export const pollinationsMusicAdapter: MusicProviderAdapter = {
  id: "pollinations",
  name: "Pollinations AI Music",
  shortDescription: "Direct audio generation via gen.pollinations.ai (Lyria 3 / Music).",
  apiKeyRequired: true,
  officialUrl: "https://enter.pollinations.ai/keys",
  freeLimits: "Requires POLLINATIONS_API_KEY (tier limits depend on your Pollinations account).",
  capabilities: {
    textToSong: true,
    customLyrics: false,
    instrumental: true,
    vocalGender: false,
    durationControl: false,
    styleTags: true,
    asyncPolling: false,
    cancellation: false,
    usageApi: false,
    supportedFormats: ["mp3", "wav"],
    indianLanguageQuality: "experimental",
  },

  async validateConfiguration(ctx: MusicProviderContext): Promise<MusicProviderConfigResult> {
    const resolved = await ctx.resolveSecret(ctx.userId, "POLLINATIONS_API_KEY");
    if (!resolved.value) {
      return {
        configured: false,
        valid: false,
        source: "none",
        integrationMode: "api",
        message: "Add POLLINATIONS_API_KEY in General → Environment.",
      };
    }
    return {
      configured: true,
      valid: true,
      source: resolved.source,
      integrationMode: "api",
      message: "Pollinations API key configured.",
    };
  },

  async testConnection(ctx: MusicProviderContext) {
    const cfg = await this.validateConfiguration(ctx);
    return {
      ok: cfg.configured && cfg.valid,
      message: cfg.configured
        ? "Pollinations API key is configured and ready for audio generation."
        : "Missing POLLINATIONS_API_KEY.",
      usage: null,
    };
  },

  getAvailableModels(): MusicModelInfo[] {
    return POLLINATIONS_MODELS;
  },

  async generateMusic(
    req: MusicGenerationRequest,
    ctx: MusicProviderContext
  ): Promise<NormalizedMusicResult> {
    const resolved = await ctx.resolveSecret(ctx.userId, "POLLINATIONS_API_KEY");
    if (!resolved.value) {
      throw new MusicProviderError(
        "Pollinations music requires POLLINATIONS_API_KEY in General → Environment.",
        { statusCode: 400, code: "NOT_CONFIGURED" }
      );
    }

    const styleTags = buildMusicStyleTags(req);
    const fullPrompt = [
      req.prompt.trim(),
      req.instrumental ? "instrumental only, no vocals" : "",
      styleTags,
      req.lyrics?.trim() ? `Lyrics theme: ${req.lyrics.trim().slice(0, 240)}` : "",
    ]
      .filter(Boolean)
      .join(", ");

    const candidates =
      req.modelId && POLLINATIONS_MODELS.some((m) => m.id === req.modelId)
        ? [req.modelId, ...POLLINATIONS_MODELS.map((m) => m.id).filter((m) => m !== req.modelId)]
        : ["lyria-3", "music", "stable-audio"];

    const fetchFn = ctx.fetchImpl || fetch;
    let lastError = "Pollinations music generation failed.";

    for (const model of candidates) {
      try {
        const url = `https://gen.pollinations.ai/audio/${encodeURIComponent(fullPrompt)}?model=${encodeURIComponent(model)}`;
        const res = await fetchFn(url, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${resolved.value}`,
          },
        });
        if (!res.ok) {
          lastError = `Pollinations (${model}) returned HTTP ${res.status}.`;
          continue;
        }
        const contentType = String(res.headers.get("content-type") || "audio/mpeg").toLowerCase();
        if (!contentType.startsWith("audio/") && !contentType.includes("octet-stream")) {
          lastError = `Pollinations (${model}) returned non-audio response.`;
          continue;
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength === 0) {
          lastError = `Pollinations (${model}) returned empty audio.`;
          continue;
        }
        const audioFormat = detectAudioFormatFromUrlOrMime("", contentType);
        const mime = contentType.startsWith("audio/") ? contentType.split(";")[0] : "audio/mpeg";
        const dataUrl = `data:${mime};base64,${buf.toString("base64")}`;

        return {
          providerId: "pollinations",
          providerName: "Pollinations AI Music",
          modelId: model,
          status: "completed",
          providerTaskId: `poll_${crypto.randomBytes(6).toString("hex")}`,
          title: req.title?.trim() || req.prompt.trim().slice(0, 60),
          audioUrl: dataUrl,
          audioFormat,
          tracks: [{ title: req.title?.trim() || req.prompt.trim().slice(0, 60), audioUrl: dataUrl, audioFormat }],
          createdAt: new Date().toISOString(),
        };
      } catch (err: any) {
        lastError = err?.message || lastError;
      }
    }

    throw new MusicProviderError(lastError, { statusCode: 502, code: "UPSTREAM_ERROR", retryable: true });
  },

  async getTaskStatus(providerTaskId: string, _ctx: MusicProviderContext, meta?: Partial<NormalizedMusicResult>) {
    return {
      providerId: "pollinations",
      providerName: "Pollinations AI Music",
      modelId: meta?.modelId || "lyria-3",
      status: meta?.status || "failed",
      providerTaskId,
      audioUrl: meta?.audioUrl,
      tracks: meta?.tracks,
      audioFormat: meta?.audioFormat || "mp3",
      createdAt: meta?.createdAt || new Date().toISOString(),
    };
  },

  async getUsage(): Promise<MusicProviderUsage> {
    return { available: false, note: "Pollinations audio does not report a live credit balance.", checkedAt: new Date().toISOString() };
  },
};

export const flux3AudioAdapter: MusicProviderAdapter = {
  id: "flux3-audio",
  name: "FLUX 3 Audio",
  shortDescription: "Custom FLUX 3 Audio endpoint configured via server environment.",
  apiKeyRequired: true,
  freeLimits: "Depends on your configured FLUX 3 Audio server endpoint.",
  capabilities: {
    textToSong: true,
    customLyrics: false,
    instrumental: true,
    vocalGender: false,
    durationControl: true,
    styleTags: true,
    asyncPolling: false,
    cancellation: false,
    usageApi: false,
    supportedFormats: ["mp3", "wav"],
    indianLanguageQuality: "experimental",
  },

  async validateConfiguration(): Promise<MusicProviderConfigResult> {
    const apiKey = (process.env.FLUX3_API_KEY || process.env.FLUX_3_API_KEY || "").trim();
    const audioUrl = (
      process.env.FLUX3_AUDIO_API_URL ||
      (process.env.FLUX3_API_BASE_URL ? `${process.env.FLUX3_API_BASE_URL.replace(/\/+$/, "")}/audio` : "")
    ).trim();
    if (!apiKey || !audioUrl) {
      return {
        configured: false,
        valid: false,
        source: "none",
        integrationMode: "api",
        message: "Set FLUX3_API_KEY and FLUX3_API_BASE_URL on the server to enable FLUX 3 Audio.",
      };
    }
    return {
      configured: true,
      valid: true,
      source: "env",
      integrationMode: "api",
      message: "FLUX 3 Audio endpoint configured.",
      baseUrl: audioUrl,
    };
  },

  async testConnection(ctx: MusicProviderContext) {
    const cfg = await this.validateConfiguration(ctx);
    return {
      ok: cfg.configured && cfg.valid,
      message: cfg.message,
      usage: null,
    };
  },

  getAvailableModels(): MusicModelInfo[] {
    return [
      {
        id: process.env.FLUX3_AUDIO_MODEL || "flux-3-audio",
        name: "FLUX 3 Audio",
        description: "Configured FLUX 3 Audio generation model.",
        isDefault: true,
      },
    ];
  },

  async generateMusic(
    req: MusicGenerationRequest,
    ctx: MusicProviderContext
  ): Promise<NormalizedMusicResult> {
    const apiKey = (process.env.FLUX3_API_KEY || process.env.FLUX_3_API_KEY || "").trim();
    const audioApiUrl = (
      process.env.FLUX3_AUDIO_API_URL ||
      (process.env.FLUX3_API_BASE_URL ? `${process.env.FLUX3_API_BASE_URL.replace(/\/+$/, "")}/audio` : "")
    ).trim();
    if (!apiKey || !audioApiUrl) {
      throw new MusicProviderError("FLUX 3 Audio is not configured on the server.", {
        statusCode: 400,
        code: "NOT_CONFIGURED",
      });
    }
    const model = process.env.FLUX3_AUDIO_MODEL || "flux-3-audio";
    const res = await (ctx.fetchImpl || fetch)(audioApiUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        prompt: [req.prompt.trim(), buildMusicStyleTags(req)].filter(Boolean).join(", "),
        duration: req.durationSec || 30,
      }),
    });
    if (!res.ok) {
      throw new MusicProviderError(`FLUX 3 Audio returned HTTP ${res.status}.`, {
        statusCode: 502,
        code: "UPSTREAM_ERROR",
      });
    }
    const data: any = await res.json();
    const audioUrl = String(data?.audioUrl || data?.url || data?.output_url || "").trim();
    if (!audioUrl) {
      throw new MusicProviderError("FLUX 3 Audio did not return an audio URL.", {
        statusCode: 502,
        code: "INVALID_RESPONSE",
      });
    }
    const audioFormat = detectAudioFormatFromUrlOrMime(audioUrl);
    return {
      providerId: "flux3-audio",
      providerName: "FLUX 3 Audio",
      modelId: model,
      status: "completed",
      providerTaskId: `flux3_${crypto.randomBytes(6).toString("hex")}`,
      title: req.title?.trim() || req.prompt.trim().slice(0, 60),
      audioUrl,
      audioFormat,
      tracks: [{ title: req.title?.trim() || req.prompt.trim().slice(0, 60), audioUrl, audioFormat }],
      createdAt: new Date().toISOString(),
    };
  },

  async getTaskStatus(providerTaskId: string, _ctx: MusicProviderContext, meta?: Partial<NormalizedMusicResult>) {
    return {
      providerId: "flux3-audio",
      providerName: "FLUX 3 Audio",
      modelId: meta?.modelId || "flux-3-audio",
      status: meta?.status || "failed",
      providerTaskId,
      audioUrl: meta?.audioUrl,
      tracks: meta?.tracks,
      audioFormat: meta?.audioFormat || "mp3",
      createdAt: meta?.createdAt || new Date().toISOString(),
    };
  },

  async getUsage(): Promise<MusicProviderUsage> {
    return { available: false, note: "FLUX 3 Audio does not expose a live credit balance.", checkedAt: new Date().toISOString() };
  },
};
