import { Router } from "express";
import {
  ADI_VOICE_PROFILES,
  INDIAN_LANGUAGE_TTS_CATALOG,
  resolveCanonicalAdiVoice,
  resolveIndianLanguageMeta,
} from "../core/voiceProfiles.js";

const CHIRP3_HD_SUPPORTED_LOCALES: Record<string, string> = {
  "en-us": "en-US",
  "en-in": "en-IN",
  "en-gb": "en-GB",
  "hi-in": "hi-IN",
  "bn-in": "bn-IN",
  "gu-in": "gu-IN",
  "kn-in": "kn-IN",
  "ml-in": "ml-IN",
  "mr-in": "mr-IN",
  "ta-in": "ta-IN",
  "te-in": "te-IN",
  "pa-in": "pa-IN",
  "or-in": "or-IN",
  "ur-in": "ur-IN",
};

export async function synthesizeWithCloudTtsChirp3Hd(params: {
  text: string;
  voiceName: string;
  languageCode?: string;
  fallbackApiKeys?: string[];
}): Promise<{ audioBase64: string; mimeType: string; voiceUsed: string } | null> {
  const cleanText = (params.text || "").trim().slice(0, 3500);
  if (!cleanText) return null;

  const rawCode = (params.languageCode || "en-US").trim();
  const mappedLocale = CHIRP3_HD_SUPPORTED_LOCALES[rawCode.toLowerCase()] || rawCode;
  const chirpVoiceSlug = params.voiceName || "Zephyr";

  const candidateVoices = Array.from(
    new Set([
      `${mappedLocale}-Chirp3-HD-${chirpVoiceSlug}`,
      `en-IN-Chirp3-HD-${chirpVoiceSlug}`,
      `en-US-Chirp3-HD-${chirpVoiceSlug}`,
    ])
  );

  // Collect potential auth credentials (explicit Cloud TTS key, Cloud key, or OAuth bearer token)
  const apiKeys = Array.from(
    new Set(
      [
        process.env.GOOGLE_CLOUD_TTS_API_KEY,
        process.env.GOOGLE_CLOUD_API_KEY,
        ...(params.fallbackApiKeys || []),
      ]
        .map((k) => (typeof k === "string" ? k.trim() : ""))
        .filter(Boolean)
    )
  );

  let bearerToken = (process.env.GOOGLE_CLOUD_TTS_ACCESS_TOKEN || "").trim();
  if (!bearerToken) {
    try {
      const { getAuthAdmin } = await import("../core/firebaseAdmin.js");
      const app = getAuthAdmin()?.app;
      const credential = (app as any)?.options?.credential;
      if (credential && typeof credential.getAccessToken === "function") {
        const tok = await credential.getAccessToken();
        if (tok?.access_token) bearerToken = tok.access_token;
      }
    } catch {}
  }

  if (apiKeys.length === 0 && !bearerToken) {
    return null;
  }

  const attemptSynth = async (voiceId: string, headers: Record<string, string>, url: string) => {
    const langFromVoice = voiceId.split("-Chirp3-HD-")[0] || "en-US";
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({
        input: { text: cleanText },
        voice: { languageCode: langFromVoice, name: voiceId },
        audioConfig: { audioEncoding: "LINEAR16", sampleRateHertz: 24000 },
      }),
    });
    if (!resp.ok) return null;
    const data: any = await resp.json().catch(() => null);
    if (data?.audioContent) {
      return {
        audioBase64: String(data.audioContent),
        mimeType: "audio/wav",
        voiceUsed: voiceId,
      };
    }
    return null;
  };

  for (const voiceId of candidateVoices) {
    if (bearerToken) {
      try {
        const out = await attemptSynth(
          voiceId,
          { Authorization: `Bearer ${bearerToken}` },
          "https://texttospeech.googleapis.com/v1/text:synthesize"
        );
        if (out) return out;
      } catch {}
    }
    for (const key of apiKeys) {
      try {
        const out = await attemptSynth(
          voiceId,
          {},
          `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key)}`
        );
        if (out) return out;
      } catch {}
    }
  }
  return null;
}

export function createVoiceRoutes(): Router {
  const router = Router();

  router.get("/api/voice/config", (_req, res) => {
    res.json({
      ttsModel: "gemini-3.8-flash-lite-tts",
      ttsFallbackModel: "gemini-3.8-flash-tts",
      ttsFallbacks: ["gemini-3.8-flash-tts", "cloud-tts-chirp3-hd"],
      ttsCloudFallback: "Cloud TTS Chirp 3 HD",
      liveModel: "gemini-3.8-live",
      live34Model: "gemini-4-live",
      liveExtendedModel: "gemini-3.8-live-extended-thinking",
      sttLiveModel: "gemini-transcribe-live-1",
      sttModel: "gemini-transcribe-1",
      sttFallbackModel: "gemini-transcribe-1",
      sttDescription: "Powered by many combined STT models with support for all 22 official Indian languages",
      ttsPublicModelId: "adi-astra-3.1-tts",
      sttPublicModelId: "adi-astra-3.1-stt",
      astraLiveModels: [
        {
          id: "adi-astra-3.2-live",
          name: "Adi Astra 3.2 Live",
        },
        {
          id: "adi-astra-3.4-live",
          name: "Adi Astra 3.4 Live",
        },
        {
          id: "adi-astra-3.5-live-deep",
          name: "Adi Astra 3.5 Live Deep",
        },
      ],
      voices: Object.values(ADI_VOICE_PROFILES).map((vp) => ({
        id: vp.adiName,
        name: vp.adiName,
        gender: vp.gender,
        personality: vp.personality,
        desc: vp.desc,
      })),
      presetMapping: {
        Nova: { tts: "Nova", live: "Nova", personality: "Warm Companion", style: ADI_VOICE_PROFILES.Nova.desc },
        Luna: { tts: "Luna", live: "Luna", personality: "Expressive Storyteller", style: ADI_VOICE_PROFILES.Luna.desc },
        Sol: { tts: "Sol", live: "Sol", personality: "Energetic Spark", style: ADI_VOICE_PROFILES.Sol.desc },
        Zypher: { tts: "Zypher", live: "Zypher", personality: "Calm Strategist", style: ADI_VOICE_PROFILES.Zypher.desc },
        Kairo: { tts: "Kairo", live: "Kairo", personality: "Precision Specialist", style: ADI_VOICE_PROFILES.Kairo.desc },
        Iris: { tts: "Iris", live: "Iris", personality: "Bold Mentor", style: ADI_VOICE_PROFILES.Iris.desc },
      },
      indianLanguagesCount: INDIAN_LANGUAGE_TTS_CATALOG.length,
      indianLanguages: INDIAN_LANGUAGE_TTS_CATALOG,
    });
  });

  router.post("/api/tts", async (req, res) => {
    try {
      const { text, language, languageCode, script, voice, ttsModel } = req.body || {};
      const cleanText = typeof text === "string" ? text.trim() : "";
      if (!cleanText) {
        return res.status(400).json({ error: "Text is required for speech synthesis." });
      }

      const indianMeta = resolveIndianLanguageMeta(language) || resolveIndianLanguageMeta(languageCode);
      const resolvedLangName =
        indianMeta?.name || (typeof language === "string" && language.trim() ? language.trim() : "English");
      const resolvedBcp47 =
        indianMeta?.bcp47 || (typeof languageCode === "string" && languageCode.trim() ? languageCode.trim() : "en-US");
      const resolvedScript = indianMeta?.script || (typeof script === "string" && script.trim() ? script.trim() : "");
      const canonicalAdiVoice = resolveCanonicalAdiVoice(voice);
      const voiceProfile = ADI_VOICE_PROFILES[canonicalAdiVoice];
      const requestedVoice = voiceProfile.modelName;
      const primaryModel = ttsModel === "gemini-3.8-flash-tts" ? "gemini-3.8-flash-tts" : "gemini-3.8-flash-lite-tts";

      const toneHint = voiceProfile.toneHint;

      const styleDirective = indianMeta
        ? `Speak fluently and naturally in ${indianMeta.name} (${indianMeta.native}, locale ${indianMeta.bcp47}, script ${indianMeta.script}) with authentic native regional pronunciation and ${toneHint}.`
        : resolvedLangName.toLowerCase() !== "auto detect" && resolvedLangName.toLowerCase() !== "auto"
        ? `Speak fluently and naturally in ${resolvedLangName} (locale ${resolvedBcp47}${
            resolvedScript ? `, script ${resolvedScript}` : ""
          }) with native pronunciation and ${toneHint}.`
        : `Speak clearly and naturally matching the exact language of the text with authentic native pronunciation and ${toneHint}.`;

      const { getLiveAIForKey, isKeyFailoverWorthyError, resolveGeminiKeyPool } = await import(
        "../core/aiClients.js"
      );
      const keyPool = resolveGeminiKeyPool(req);
      if (keyPool.length === 0) {
        return res.status(500).json({
          error:
            "No Gemini API key is configured. Add one in Settings → Adi Engine → Gemini or configure GEMINI_API_KEY on the server.",
        });
      }

      const invokeTts = async (
        apiKey: string,
        apiVersion: "v1beta" | "v1alpha",
        modelId: string,
        voiceName: string,
        withSpeechMetadata: boolean
      ) => {
        const client = getLiveAIForKey(apiKey, apiVersion);
        const part: any = { text: cleanText.slice(0, 3500) };
        if (withSpeechMetadata) {
          part.speechMetadata = { style: styleDirective };
        }
        return await client.models.generateContent({
          model: modelId,
          contents: [{ role: "user", parts: [part] }],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          } as any,
        });
      };

      const fallbackModel =
        primaryModel === "gemini-3.8-flash-tts" ? "gemini-3.8-flash-lite-tts" : "gemini-3.8-flash-tts";

      // Always preserve the exact requested voice — never silently substitute another voice on retry
      const attempts: Array<{
        apiVersion: "v1beta" | "v1alpha";
        modelId: string;
        voiceName: string;
        withSpeechMetadata: boolean;
      }> = [
        { apiVersion: "v1beta", modelId: primaryModel, voiceName: requestedVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: primaryModel, voiceName: requestedVoice, withSpeechMetadata: false },
        { apiVersion: "v1alpha", modelId: primaryModel, voiceName: requestedVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: fallbackModel, voiceName: requestedVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: fallbackModel, voiceName: requestedVoice, withSpeechMetadata: false },
      ];

      let ttsResponse: any = null;
      let usedModel = primaryModel;
      let usedVoice: string = requestedVoice;
      let lastErr: any = null;

      const isTransientErr = (err: any) => {
        const status = Number(err?.status || err?.statusCode || 0);
        const msg = String(err?.message || "").toLowerCase();
        return (
          status === 429 ||
          status >= 500 ||
          msg.includes("timeout") ||
          msg.includes("temporar") ||
          msg.includes("unavailable") ||
          msg.includes("overloaded") ||
          msg.includes("econnreset") ||
          msg.includes("fetch failed") ||
          !status
        );
      };

      const runAttempts = async () => {
        for (const attempt of attempts) {
          for (const keyEntry of keyPool) {
            try {
              const resp = await invokeTts(
                keyEntry.key,
                attempt.apiVersion,
                attempt.modelId,
                attempt.voiceName,
                attempt.withSpeechMetadata
              );
              const audioData =
                resp?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ||
                resp?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData?.data;
              if (audioData) {
                ttsResponse = resp;
                usedModel = attempt.modelId;
                usedVoice = attempt.voiceName;
                break;
              }
            } catch (err: any) {
              lastErr = err;
              if (!isKeyFailoverWorthyError(err)) {
                break;
              }
            }
          }
          if (ttsResponse) break;
        }
      };

      await runAttempts();
      if (!ttsResponse && (!lastErr || isTransientErr(lastErr))) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        await runAttempts();
      }

      const base64Audio =
        ttsResponse?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ||
        ttsResponse?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData?.data;

      if (!base64Audio) {
        const chirpFallback = await synthesizeWithCloudTtsChirp3Hd({
          text: cleanText,
          voiceName: requestedVoice,
          languageCode: resolvedBcp47,
          fallbackApiKeys: keyPool.map((k) => k.key),
        });
        if (chirpFallback) {
          return res.json({
            audioBase64: chirpFallback.audioBase64,
            mimeType: chirpFallback.mimeType,
            model: "cloud-tts-chirp3-hd",
            voiceName: chirpFallback.voiceUsed,
            requestedVoice,
            languageName: resolvedLangName,
            languageCode: resolvedBcp47,
          });
        }
        throw lastErr || new Error("TTS model returned no audio data.");
      }

      const mimeType =
        ttsResponse?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData?.mimeType ||
        "audio/wav";

      res.json({
        audioBase64: base64Audio,
        mimeType,
        model: usedModel,
        voiceName: usedVoice,
        requestedVoice,
        languageName: resolvedLangName,
        languageCode: resolvedBcp47,
      });
    } catch (err: any) {
      console.error("[Server] /api/tts error:", err?.message || err);
      res.status(err?.status || 500).json({
        error: err?.message || "Failed to synthesize speech.",
      });
    }
  });

  router.post("/api/tts/stream", async (req, res) => {
    let clientClosed = false;
    res.on("close", () => {
      if (!res.writableFinished) {
        clientClosed = true;
      }
    });

    try {
      const { text, language, languageCode, script, voice, ttsModel } = req.body || {};
      const cleanText = typeof text === "string" ? text.trim() : "";
      if (!cleanText) {
        return res.status(400).json({ error: "Text is required for speech synthesis." });
      }

      const indianMeta = resolveIndianLanguageMeta(language) || resolveIndianLanguageMeta(languageCode);
      const resolvedLangName =
        indianMeta?.name || (typeof language === "string" && language.trim() ? language.trim() : "English");
      const resolvedBcp47 =
        indianMeta?.bcp47 || (typeof languageCode === "string" && languageCode.trim() ? languageCode.trim() : "en-US");
      const resolvedScript = indianMeta?.script || (typeof script === "string" && script.trim() ? script.trim() : "");
      const canonicalAdiVoice = resolveCanonicalAdiVoice(voice);
      const voiceProfile = ADI_VOICE_PROFILES[canonicalAdiVoice];
      const requestedVoice = voiceProfile.modelName;
      const primaryModel = ttsModel === "gemini-3.8-flash-tts" ? "gemini-3.8-flash-tts" : "gemini-3.8-flash-lite-tts";

      const toneHint = voiceProfile.toneHint;

      const styleDirective = indianMeta
        ? `Speak fluently and naturally in ${indianMeta.name} (${indianMeta.native}, locale ${indianMeta.bcp47}, script ${indianMeta.script}) with authentic native regional pronunciation and ${toneHint}.`
        : resolvedLangName.toLowerCase() !== "auto detect" && resolvedLangName.toLowerCase() !== "auto"
        ? `Speak fluently and naturally in ${resolvedLangName} (locale ${resolvedBcp47}${
            resolvedScript ? `, script ${resolvedScript}` : ""
          }) with native pronunciation and ${toneHint}.`
        : `Speak clearly and naturally matching the exact language of the text with authentic native pronunciation and ${toneHint}.`;

      const fallbackModel =
        primaryModel === "gemini-3.8-flash-tts" ? "gemini-3.8-flash-lite-tts" : "gemini-3.8-flash-tts";

      // Always preserve the exact requested voice — never silently substitute another voice on retry
      const attempts: Array<{
        apiVersion: "v1beta" | "v1alpha";
        modelId: string;
        voiceName: string;
        withSpeechMetadata: boolean;
      }> = [
        { apiVersion: "v1beta", modelId: primaryModel, voiceName: requestedVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: primaryModel, voiceName: requestedVoice, withSpeechMetadata: false },
        { apiVersion: "v1alpha", modelId: primaryModel, voiceName: requestedVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: fallbackModel, voiceName: requestedVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: fallbackModel, voiceName: requestedVoice, withSpeechMetadata: false },
      ];

      const { getLiveAIForKey, isKeyFailoverWorthyError, resolveGeminiKeyPool } = await import(
        "../core/aiClients.js"
      );
      const keyPool = resolveGeminiKeyPool(req);
      if (keyPool.length === 0) {
        return res.status(500).json({
          error:
            "No Gemini API key is configured. Add one in Settings → Adi Engine → Gemini or configure GEMINI_API_KEY on the server.",
        });
      }

      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("X-Accel-Buffering", "no");
      if (typeof (res as any).flushHeaders === "function") {
        (res as any).flushHeaders();
      }

      let streamedAnyChunk = false;
      let lastErr: any = null;
      let usedModel = primaryModel;
      let usedVoice: string = requestedVoice;

      const isTransientErr = (err: any) => {
        const status = Number(err?.status || err?.statusCode || 0);
        const msg = String(err?.message || "").toLowerCase();
        return (
          status === 429 ||
          status >= 500 ||
          msg.includes("timeout") ||
          msg.includes("temporar") ||
          msg.includes("unavailable") ||
          msg.includes("overloaded") ||
          msg.includes("econnreset") ||
          msg.includes("fetch failed") ||
          !status
        );
      };

      const runStreamAttempts = async () => {
        for (const attempt of attempts) {
          if (clientClosed || streamedAnyChunk) break;
          for (const keyEntry of keyPool) {
            if (clientClosed) break;
            try {
              const client = getLiveAIForKey(keyEntry.key, attempt.apiVersion);
              const part: any = { text: cleanText.slice(0, 3500) };
              if (attempt.withSpeechMetadata) {
                part.speechMetadata = { style: styleDirective };
              }
              const responseStream = await client.models.generateContentStream({
                model: attempt.modelId,
                contents: [{ role: "user", parts: [part] }],
                config: {
                  responseModalities: ["AUDIO"],
                  speechConfig: {
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: attempt.voiceName },
                    },
                  },
                } as any,
              });

              for await (const chunk of responseStream) {
                if (clientClosed) break;
                const parts = chunk?.candidates?.[0]?.content?.parts || [];
                for (const p of parts) {
                  const b64 = p?.inlineData?.data;
                  if (b64) {
                    streamedAnyChunk = true;
                    usedModel = attempt.modelId;
                    usedVoice = attempt.voiceName;
                    res.write(
                      JSON.stringify({
                        audio: b64,
                        mimeType: p?.inlineData?.mimeType || "audio/l16;rate=24000",
                      }) + "\n"
                    );
                    if (typeof (res as any).flush === "function") {
                      (res as any).flush();
                    }
                  }
                }
              }

              if (streamedAnyChunk) break;
            } catch (err: any) {
              lastErr = err;
              if (streamedAnyChunk || !isKeyFailoverWorthyError(err)) break;
            }
          }
          if (streamedAnyChunk) break;
        }
      };

      await runStreamAttempts();
      if (!clientClosed && !streamedAnyChunk && (!lastErr || isTransientErr(lastErr))) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        if (!clientClosed) {
          await runStreamAttempts();
        }
      }

      if (!clientClosed) {
        if (!streamedAnyChunk) {
          const chirpFallback = await synthesizeWithCloudTtsChirp3Hd({
            text: cleanText,
            voiceName: requestedVoice,
            languageCode: resolvedBcp47,
            fallbackApiKeys: keyPool.map((k) => k.key),
          });
          if (chirpFallback && !clientClosed) {
            streamedAnyChunk = true;
            usedModel = "cloud-tts-chirp3-hd";
            usedVoice = chirpFallback.voiceUsed;
            res.write(
              JSON.stringify({
                audio: chirpFallback.audioBase64,
                mimeType: chirpFallback.mimeType,
              }) + "\n"
            );
          }
        }
        if (!streamedAnyChunk) {
          res.write(JSON.stringify({ error: lastErr?.message || "TTS stream produced no audio." }) + "\n");
        } else {
          res.write(
            JSON.stringify({
              done: true,
              model: usedModel,
              voiceName: usedVoice,
              requestedVoice,
              languageName: resolvedLangName,
              languageCode: resolvedBcp47,
            }) + "\n"
          );
        }
        res.end();
      }
    } catch (err: any) {
      console.error("[Server] /api/tts/stream error:", err?.message || err);
      if (!res.headersSent) {
        res.status(err?.status || 500).json({ error: err?.message || "Failed to stream speech." });
      } else if (!clientClosed) {
        res.write(JSON.stringify({ error: err?.message || "Stream failed." }) + "\n");
        res.end();
      }
    }
  });

  // Speech-to-Text endpoint (Adi Astra 3.1 STT/Transcribe powered by combined STT models + 22 Indian languages)
  router.post("/api/stt", async (req, res) => {
    try {
      const { audioBase64, audio, mimeType: rawMimeType, language, languageCode } = req.body || {};
      const rawAudio = String(audioBase64 || audio || "").trim();
      if (!rawAudio) {
        return res.status(400).json({ error: "audioBase64 is required for speech transcription." });
      }

      let cleanBase64 = rawAudio;
      let mimeType = typeof rawMimeType === "string" && rawMimeType.trim() ? rawMimeType.trim() : "audio/webm";
      if (rawAudio.startsWith("data:") && rawAudio.includes(",")) {
        const [meta, b64] = rawAudio.split(",", 2);
        cleanBase64 = b64;
        const m = meta.match(/^data:([^;]+);base64/i);
        if (m?.[1]) mimeType = m[1];
      }

      const indianMeta = resolveIndianLanguageMeta(language) || resolveIndianLanguageMeta(languageCode);
      const langPrompt = indianMeta
        ? `Transcribe the spoken audio accurately in ${indianMeta.name} (${indianMeta.native}, ${indianMeta.bcp47}, ${indianMeta.script} script). Output ONLY the verbatim transcript without commentary.`
        : language && !/^auto/i.test(String(language))
          ? `Transcribe the spoken audio accurately in ${String(language)}. Output ONLY the verbatim transcript without commentary.`
          : `Auto-detect the spoken language (supporting all 22 official Indian languages and global languages) and transcribe accurately. Output ONLY the verbatim transcript without commentary.`;

      const { getAIForKey, isKeyFailoverWorthyError, resolveGeminiKeyPool } = await import(
        "../core/aiClients.js"
      );
      const keyPool = resolveGeminiKeyPool(req);
      if (keyPool.length === 0) {
        return res.status(500).json({ error: "No Gemini API key configured for speech transcription." });
      }

      const sttCandidates = ["gemini-transcribe-1", "gemini-3.5-transcribe", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
      let transcriptText = "";
      let usedModel = sttCandidates[0];
      let lastErr: any = null;

      for (const candidateModel of sttCandidates) {
        for (const keyEntry of keyPool) {
          try {
            const resp = await getAIForKey(keyEntry.key).models.generateContent({
              model: candidateModel,
              contents: [
                {
                  role: "user",
                  parts: [
                    { inlineData: { data: cleanBase64, mimeType } },
                    { text: langPrompt },
                  ],
                },
              ],
            });
            if (typeof resp?.text === "string") {
              transcriptText = resp.text.trim();
              usedModel = candidateModel;
              break;
            }
          } catch (err: any) {
            lastErr = err;
            if (!isKeyFailoverWorthyError(err)) break;
          }
        }
        if (transcriptText || usedModel === candidateModel && !lastErr) break;
      }

      if (!transcriptText && lastErr) {
        throw lastErr;
      }

      return res.json({
        text: transcriptText,
        model: usedModel,
        publicModelId: "adi-astra-3.1-stt",
        languageName: indianMeta?.name || language || "Auto Detect",
        languageCode: indianMeta?.bcp47 || languageCode || "auto",
      });
    } catch (err: any) {
      console.error("[Server] /api/stt error:", err?.message || err);
      return res.status(err?.status || 500).json({
        error: err?.message || "Speech transcription failed.",
      });
    }
  });

  return router;
}
