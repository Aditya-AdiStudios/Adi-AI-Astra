import {
  MusicProviderError,
  type MusicGenerationRequest,
  type MusicModelInfo,
  type MusicProviderAdapter,
  type MusicProviderConfigResult,
  type MusicProviderContext,
  type MusicProviderUsage,
  type NormalizedMusicResult,
} from "../types.js";

const FREE_AI_MODELS: MusicModelInfo[] = [];

/**
 * Honest adapter for Free.ai Music API.
 * Web verification found no official standardized public REST API documentation for `free.ai` music generation.
 * This adapter NEVER fabricates undocumented endpoints or fake quotas.
 */
export const freeAiMusicAdapter: MusicProviderAdapter = {
  id: "free-ai-music",
  name: "Free.ai Music",
  shortDescription: "Reserved slot — official public REST API docs are not verified.",
  apiKeyRequired: true,
  officialUrl: "https://free.ai",
  freeLimits: "No verified official public REST API documentation or quota table found.",
  capabilities: {
    textToSong: false,
    customLyrics: false,
    instrumental: false,
    vocalGender: false,
    durationControl: false,
    styleTags: false,
    asyncPolling: false,
    cancellation: false,
    usageApi: false,
    supportedFormats: ["mp3"],
    indianLanguageQuality: "experimental",
  },

  async validateConfiguration(ctx: MusicProviderContext): Promise<MusicProviderConfigResult> {
    const resolved = await ctx.resolveSecret(ctx.userId, "FREE_AI_MUSIC_API_KEY");
    return {
      configured: Boolean(resolved.value),
      valid: false,
      source: resolved.source,
      integrationMode: "unavailable",
      message:
        "No official standardized Free.ai Music REST API documentation was verified. Use MusicAPI.ai, ACE-Step 1.5 XL, or Pollinations instead.",
    };
  },

  async testConnection(): Promise<{ ok: boolean; message: string; usage?: MusicProviderUsage | null }> {
    return {
      ok: false,
      message:
        "Free.ai Music direct API integration is unavailable because no verified public REST API specification exists.",
      usage: null,
    };
  },

  getAvailableModels(): MusicModelInfo[] {
    return FREE_AI_MODELS;
  },

  async generateMusic(
    _req: MusicGenerationRequest,
    _ctx: MusicProviderContext
  ): Promise<NormalizedMusicResult> {
    throw new MusicProviderError(
      "Free.ai Music direct API is unavailable: no official standardized REST API docs were verified.",
      { statusCode: 501, code: "API_UNVERIFIED", retryable: false }
    );
  },

  async getTaskStatus(providerTaskId: string): Promise<NormalizedMusicResult> {
    return {
      providerId: "free-ai-music",
      providerName: "Free.ai Music",
      modelId: "unavailable",
      status: "failed",
      providerTaskId,
      error: "Free.ai Music API is not verified or supported for direct calls.",
      errorCode: "API_UNVERIFIED",
      createdAt: new Date().toISOString(),
    };
  },

  async getUsage(): Promise<MusicProviderUsage> {
    return {
      available: false,
      note: "Usage endpoint unavailable (no verified Free.ai Music REST API docs).",
      checkedAt: new Date().toISOString(),
    };
  },
};
