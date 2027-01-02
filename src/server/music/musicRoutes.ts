import { Router } from "express";
import { getAI } from "../core/aiClients.js";
import { checkUserRateLimit, requireAuthenticatedCaller } from "../security/firebaseAuth.js";
import { safeFetch } from "../security/ssrfGuard.js";
import {
  buildDefaultMusicContext,
  cancelMusicJob,
  deleteUserLibraryTrack,
  getAllMusicProviderStatuses,
  getAndRefreshMusicJob,
  getMusicAdapter,
  listUserLibraryTracks,
  routeAndGenerateMusic,
  saveTrackToLibrary,
} from "./musicRouter.js";
import { MusicProviderError, type MusicProviderId } from "./types.js";

function sanitizeDownloadName(name: string, ext: string): string {
  const cleaned = String(name || "adi-track")
    .replace(/[^\p{L}\p{N}\s._-]+/gu, "")
    .trim()
    .slice(0, 80);
  const base = cleaned || "adi-track";
  return base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`;
}

export function createMusicRoutes(deps: { authAdmin?: any } = {}): Router {
  const router = Router();

  router.get("/api/music/providers", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    try {
      const includeUsage = req.query.usage === "true" || req.query.usage === "1";
      const ctx = buildDefaultMusicContext(caller.userId);
      const providers = await getAllMusicProviderStatuses(ctx, { includeUsage });
      return res.json({ success: true, providers });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to load music providers.",
      });
    }
  });

  router.post("/api/music/providers/:providerId/test", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    const rate = checkUserRateLimit(`music_test:${caller.userId}`, 15, 60_000);
    if (!rate.allowed) {
      return res.status(429).json({
        success: false,
        error: `Too many connection tests. Wait ${Math.ceil(rate.retryAfterMs / 1000)}s.`,
      });
    }

    const adapter = getMusicAdapter(String(req.params.providerId || ""));
    if (!adapter) {
      return res.status(404).json({ success: false, error: "Music provider not found." });
    }

    try {
      const ctx = buildDefaultMusicContext(caller.userId);
      const result = await adapter.testConnection(ctx);
      return res.json({ success: true, providerId: adapter.id, ...result });
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        ok: false,
        message: err?.message || "Connection test failed.",
      });
    }
  });

  router.get("/api/music/usage", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    try {
      const ctx = buildDefaultMusicContext(caller.userId);
      const providers = await getAllMusicProviderStatuses(ctx, { includeUsage: true });
      const usage: Record<string, any> = {};
      for (const p of providers) {
        usage[p.id] = p.usage || { available: false, checkedAt: new Date().toISOString() };
      }
      return res.json({ success: true, usage });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Failed to fetch usage." });
    }
  });

  router.post("/api/music/lyrics", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    const rate = checkUserRateLimit(`music_lyrics:${caller.userId}`, 20, 60_000);
    if (!rate.allowed) {
      return res.status(429).json({
        success: false,
        error: `Too many lyrics requests. Wait ${Math.ceil(rate.retryAfterMs / 1000)}s.`,
      });
    }

    const { prompt, language = "English", genre = "", mood = "", title = "" } = req.body || {};
    if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
      return res.status(400).json({ success: false, error: "Describe what the song should be about." });
    }

    try {
      const ai = getAI();
      const langInstruction =
        language && language !== "Auto Detect"
          ? `Write ALL sung lyrics in authentic ${language} using its genuine native Unicode script (do NOT romanize unless requested). Keep structural tags like [Verse 1], [Chorus], [Bridge], [Outro] in English brackets.`
          : "Match the language and script of the user's prompt. Keep structural tags like [Verse 1], [Chorus], [Bridge], [Outro] in English brackets.";

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [
          {
            role: "user",
            parts: [
              {
                text: [
                  "You are an expert songwriter. Output ONLY the finished song lyrics with clear section headers ([Verse 1], [Chorus], [Verse 2], [Bridge], [Outro]). Do not add commentary or markdown code fences.",
                  langInstruction,
                  title ? `Song title: ${String(title).slice(0, 80)}` : "",
                  genre ? `Genre: ${String(genre).slice(0, 60)}` : "",
                  mood ? `Mood: ${String(mood).slice(0, 60)}` : "",
                  `Idea: ${prompt.trim().slice(0, 600)}`,
                ]
                  .filter(Boolean)
                  .join("\n"),
              },
            ],
          },
        ],
      });

      const lyrics = String(response?.text || "").trim();
      if (!lyrics) {
        return res.status(502).json({ success: false, error: "AI returned empty lyrics." });
      }
      return res.json({ success: true, lyrics });
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: err?.message || "Failed to generate lyrics.",
      });
    }
  });

  router.post("/api/music/generate", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    const rate = checkUserRateLimit(`music_gen:${caller.userId}`, 10, 60_000);
    if (!rate.allowed) {
      return res.status(429).json({
        success: false,
        error: `Too many generation requests. Wait ${Math.ceil(rate.retryAfterMs / 1000)}s.`,
      });
    }

    const body = req.body || {};
    const mode = body.mode === "lyrics" ? "lyrics" : "text";
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const lyrics = typeof body.lyrics === "string" ? body.lyrics.trim() : "";

    if (mode === "text" && !prompt) {
      return res.status(400).json({ success: false, error: "Enter a song description." });
    }
    if (mode === "lyrics" && !lyrics) {
      return res.status(400).json({ success: false, error: "Enter or generate custom lyrics." });
    }

    try {
      const ctx = buildDefaultMusicContext(caller.userId);
      const { job, deduplicated } = await routeAndGenerateMusic(
        {
          providerId: (body.providerId || "auto") as "auto" | MusicProviderId,
          mode,
          prompt: prompt || lyrics.slice(0, 180),
          title: typeof body.title === "string" ? body.title.trim().slice(0, 100) : undefined,
          lyrics: mode === "lyrics" ? lyrics.slice(0, 4000) : undefined,
          instrumental: Boolean(body.instrumental),
          vocalGender: body.vocalGender === "m" || body.vocalGender === "f" ? body.vocalGender : "auto",
          language: typeof body.language === "string" ? body.language.trim() : undefined,
          genre: typeof body.genre === "string" ? body.genre.trim() : undefined,
          mood: typeof body.mood === "string" ? body.mood.trim() : undefined,
          durationSec: Number.isFinite(Number(body.durationSec)) ? Number(body.durationSec) : undefined,
          modelId: typeof body.modelId === "string" ? body.modelId.trim() : undefined,
          tags: typeof body.tags === "string" ? body.tags.trim() : undefined,
          idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : undefined,
        },
        ctx
      );
      return res.json({ success: true, job, deduplicated: Boolean(deduplicated) });
    } catch (err: any) {
      const status = err instanceof MusicProviderError ? err.statusCode : 500;
      return res.status(status).json({
        success: false,
        code: err instanceof MusicProviderError ? err.code : "MUSIC_ERROR",
        error: err?.message || "Music generation failed.",
      });
    }
  });

  router.get("/api/music/jobs/:jobId", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    try {
      const ctx = buildDefaultMusicContext(caller.userId);
      const job = await getAndRefreshMusicJob(caller.userId, String(req.params.jobId || ""), ctx);
      if (!job) {
        return res.status(404).json({ success: false, error: "Music job not found." });
      }
      return res.json({ success: true, job });
    } catch (err: any) {
      const status = err instanceof MusicProviderError ? err.statusCode : 500;
      return res.status(status).json({
        success: false,
        error: err?.message || "Failed to refresh music job.",
      });
    }
  });

  router.post("/api/music/jobs/:jobId/cancel", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    try {
      const ctx = buildDefaultMusicContext(caller.userId);
      const job = await cancelMusicJob(caller.userId, String(req.params.jobId || ""), ctx);
      if (!job) {
        return res.status(404).json({ success: false, error: "Music job not found." });
      }
      return res.json({ success: true, job });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to cancel music job.",
      });
    }
  });

  router.get("/api/music/jobs/:jobId/download", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    try {
      const ctx = buildDefaultMusicContext(caller.userId);
      const job = await getAndRefreshMusicJob(caller.userId, String(req.params.jobId || ""), ctx);
      if (!job) {
        return res.status(404).json({ success: false, error: "Music job not found." });
      }
      const trackIdx = Number(req.query.track || 0);
      const track =
        Array.isArray(job.tracks) && job.tracks[trackIdx] ? job.tracks[trackIdx] : null;
      const targetUrl = track?.audioUrl || job.audioUrl;
      if (!targetUrl) {
        return res.status(404).json({ success: false, error: "Audio is not ready yet." });
      }

      const ext = (track?.audioFormat || job.audioFormat || "mp3").replace(/[^a-z0-9]/g, "") || "mp3";
      const filename = sanitizeDownloadName(track?.title || job.title || "adi-music", ext);

      if (targetUrl.startsWith("data:audio/")) {
        const match = targetUrl.match(/^data:([^;]+);base64,(.+)$/);
        if (!match) {
          return res.status(400).json({ success: false, error: "Invalid audio data URL." });
        }
        const buf = Buffer.from(match[2], "base64");
        res.setHeader("Content-Type", match[1]);
        res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
        return res.send(buf);
      }

      const upstream = await safeFetch(targetUrl, { method: "GET" });
      if (!upstream.ok) {
        return res.status(502).json({ success: false, error: "Could not download audio from provider." });
      }
      const contentType = upstream.headers.get("content-type") || (ext === "wav" ? "audio/wav" : "audio/mpeg");
      const arr = Buffer.from(await upstream.arrayBuffer());
      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      return res.send(arr);
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: err?.message || "Failed to download audio.",
      });
    }
  });

  router.get("/api/music/library", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    try {
      const tracks = await listUserLibraryTracks(caller.userId);
      return res.json({ success: true, tracks });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to load music library.",
      });
    }
  });

  router.post("/api/music/library", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    const body = req.body || {};
    if (!body.audioUrl || typeof body.audioUrl !== "string") {
      return res.status(400).json({ success: false, error: "audioUrl is required." });
    }
    if (!body.providerId || typeof body.providerId !== "string") {
      return res.status(400).json({ success: false, error: "providerId is required." });
    }

    try {
      const track = await saveTrackToLibrary(caller.userId, {
        jobId: typeof body.jobId === "string" ? body.jobId : undefined,
        providerId: body.providerId as MusicProviderId,
        modelId: typeof body.modelId === "string" ? body.modelId : "default",
        title: typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : "Untitled Track",
        prompt: typeof body.prompt === "string" ? body.prompt.slice(0, 1000) : undefined,
        lyrics: typeof body.lyrics === "string" ? body.lyrics.slice(0, 4000) : undefined,
        language: typeof body.language === "string" ? body.language : undefined,
        genre: typeof body.genre === "string" ? body.genre : undefined,
        mood: typeof body.mood === "string" ? body.mood : undefined,
        instrumental: Boolean(body.instrumental),
        audioUrl: body.audioUrl,
        audioFormat:
          body.audioFormat === "wav" || body.audioFormat === "ogg" || body.audioFormat === "flac"
            ? body.audioFormat
            : "mp3",
        duration: Number.isFinite(Number(body.duration)) ? Number(body.duration) : undefined,
        coverUrl: typeof body.coverUrl === "string" ? body.coverUrl : undefined,
      });
      return res.json({ success: true, track });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to save track.",
      });
    }
  });

  router.delete("/api/music/library/:trackId", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    try {
      const ok = await deleteUserLibraryTrack(caller.userId, String(req.params.trackId || ""));
      if (!ok) {
        return res.status(404).json({ success: false, error: "Track not found." });
      }
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to delete track.",
      });
    }
  });

  return router;
}
