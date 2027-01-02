import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Isolate persistent store inside a temp directory before importing server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adi-music-test-"));
process.env.ADI_PERSISTENT_DATA_DIR = tmpDir;
process.env.ADI_VAULT_SECRET = "test-vault-secret-for-unit-tests-only-32bytes!";

for (const k of [
  "FREE_AI_MUSIC_API_KEY",
  "MUSICAPI_AI_API_KEY",
  "ACE_STEP_API_BASE_URL",
  "ACE_STEP_API_KEY",
  "POLLINATIONS_API_KEY",
  "FLUX3_API_KEY",
  "FLUX_3_API_KEY",
  "FLUX3_API_BASE_URL",
]) {
  delete process.env[k];
}

import {
  saveUserSecretValue,
  getUserSecretValue,
  getMaskedSecretsStatus,
  deleteUserSecretValue,
} from "../src/server/services/userSecretsStore.js";
import {
  routeAndGenerateMusic,
  getAndRefreshMusicJob,
  cancelMusicJob,
  saveTrackToLibrary,
  listUserLibraryTracks,
  deleteUserLibraryTrack,
  getAllMusicProviderStatuses,
  type MusicProviderContext,
} from "../src/server/music/musicRouter.js";
import { musicApiAdapter } from "../src/server/music/providers/musicApiAdapter.js";
import { aceStepAdapter } from "../src/server/music/providers/aceStepAdapter.js";
import { freeAiMusicAdapter } from "../src/server/music/providers/freeAiMusicAdapter.js";
import { assertSafePublicUrl } from "../src/server/security/ssrfGuard.js";
import { createMusicRoutes } from "../src/server/music/musicRoutes.js";
import { detectAudioFormatFromUrlOrMime } from "../src/server/music/types.js";

function makeJsonResponse(body: any, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(
  userId: string,
  secrets: Record<string, string>,
  fetchImpl?: typeof fetch
): MusicProviderContext {
  return {
    userId,
    fetchImpl,
    resolveSecret: async (uid, key) => {
      assert.equal(uid, userId, "resolveSecret must never cross user boundary");
      const val = secrets[key];
      return val ? { value: val, source: "user" } : { value: null, source: "none" };
    },
  };
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`FAIL  ${name}`);
    console.error(`      ${err?.stack || err?.message || err}`);
  }
}

async function run() {
  // 1. Auth middleware enforcement on /api/music routes
  await test("1. Unauthenticated access is rejected on /api/music/providers", async () => {
    const router = createMusicRoutes({ authAdmin: null });
    const routeLayer = (router as any).stack.find(
      (l: any) => l.route?.path === "/api/music/providers" && l.route?.methods?.get
    );
    assert.ok(routeLayer, "GET /api/music/providers route must exist");
    let statusCode = 200;
    let jsonBody: any = null;
    const req: any = { headers: {}, query: {} };
    const res: any = {
      setHeader: () => {},
      status: (c: number) => {
        statusCode = c;
        return res;
      },
      json: (b: any) => {
        jsonBody = b;
        return res;
      },
    };
    await routeLayer.route.stack[0].handle(req, res);
    assert.equal(statusCode, 401, "Missing auth token must return 401");
    assert.ok(jsonBody?.error, "Error message expected on 401");
  });

  // 2. Secret encryption, masking, validation & deletion
  await test("2. Secrets store encrypts at rest, masks values, rejects unsafe URLs, and deletes cleanly", async () => {
    const rawKey = "mapi_test_secret_1234567890abcdef";
    const saved = await saveUserSecretValue("userA", "MUSICAPI_AI_API_KEY", rawKey);
    assert.equal(saved.configured, true);
    assert.equal(saved.source, "user");
    assert.ok(!saved.maskedHint?.includes(rawKey), "Masked hint must never leak raw secret");

    const decrypted = await getUserSecretValue("userA", "MUSICAPI_AI_API_KEY");
    assert.equal(decrypted, rawKey);

    const otherUserVal = await getUserSecretValue("userB", "MUSICAPI_AI_API_KEY");
    assert.equal(otherUserVal, null, "User B must not read User A's secret");

    const statusList = await getMaskedSecretsStatus("userA");
    const serialized = JSON.stringify(statusList);
    assert.ok(!serialized.includes(rawKey), "Masked status payload must never include raw secret");

    await assert.rejects(
      () => saveUserSecretValue("userA", "ACE_STEP_API_BASE_URL", "http://127.0.0.1:8001"),
      "Loopback ACE-Step URL must be rejected"
    );

    await assert.rejects(
      () => saveUserSecretValue("userA", "SUPABASE_URL", "http://example.supabase.co"),
      "Non-HTTPS Supabase URL must be rejected"
    );

    const files = fs.readdirSync(tmpDir);
    for (const f of files) {
      const content = fs.readFileSync(path.join(tmpDir, f), "utf8");
      assert.ok(!content.includes(rawKey), `Disk file ${f} must not store plaintext secret`);
    }

    await deleteUserSecretValue("userA", "MUSICAPI_AI_API_KEY");
    assert.equal(await getUserSecretValue("userA", "MUSICAPI_AI_API_KEY"), null);
  });

  // 3. MusicAPI.ai testConnection & getUsage
  await test("3. MusicAPI.ai testConnection and getUsage read /api/v1/get-credits", async () => {
    const seenUrls: string[] = [];
    const seenAuth: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      seenUrls.push(url);
      seenAuth.push(String((init?.headers as any)?.Authorization || ""));
      return makeJsonResponse({ code: 200, data: { credits: 140, extra_credits: 20 } });
    };

    const ctx = makeCtx("userA", { MUSICAPI_AI_API_KEY: "test_key_xyz" }, mockFetch);
    const conn = await musicApiAdapter.testConnection(ctx);
    assert.equal(conn.ok, true);
    assert.equal(conn.usage?.remainingCredits, 160);
    assert.equal(seenUrls[0], "https://api.musicapi.ai/api/v1/get-credits");
    assert.equal(seenAuth[0], "Bearer test_key_xyz");

    const usage = await musicApiAdapter.getUsage(ctx);
    assert.equal(usage.available, true);
    assert.equal(usage.remainingCredits, 160);
    assert.equal(usage.extraCredits, 20);
  });

  // 4. MusicAPI.ai generation: custom lyrics, instrumental, vocal_gender, native scripts
  await test("4. MusicAPI.ai create sends custom lyrics, vocal_gender, instrumental & preserves native Indian scripts", async () => {
    const payloads: any[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/sonic/create")) {
        payloads.push(JSON.parse(String(init?.body || "{}")));
        return makeJsonResponse({ task_id: "sonic_task_001" });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const ctx = makeCtx("userA", { MUSICAPI_AI_API_KEY: "test_key_xyz" }, mockFetch);
    const hindiLyrics = "[Verse 1]\nचाँदनी रात में तेरा नाम लिया\n[Chorus]\nदिल ने तुझे फिर याद किया";
    const created = await musicApiAdapter.generateMusic(
      {
        mode: "lyrics",
        prompt: "Romantic monsoon ballad",
        lyrics: hindiLyrics,
        title: "चाँदनी रात",
        modelId: "sonic-v4-5",
        vocalGender: "f",
        language: "Hindi",
        genre: "Bollywood",
        mood: "Romantic",
      },
      ctx
    );

    assert.equal(created.status, "processing");
    assert.equal(created.providerTaskId, "sonic_task_001");
    assert.equal(payloads[0].custom_mode, true);
    assert.equal(payloads[0].prompt, hindiLyrics);
    assert.equal(payloads[0].vocal_gender, "f");
    assert.equal(payloads[0].mv, "sonic-v4-5");
    assert.equal(payloads[0].make_instrumental, false);

    await musicApiAdapter.generateMusic(
      {
        mode: "text",
        prompt: "Ambient lo-fi rain study beat",
        instrumental: true,
        modelId: "sonic-v4",
      },
      ctx
    );
    assert.equal(payloads[1].make_instrumental, true);
    assert.equal(payloads[1].vocal_gender, undefined, "vocal_gender should not be sent on sonic-v4");
  });

  // 5. Async polling & failed task handling
  await test("5. MusicAPI.ai polls queued -> processing -> completed (2 tracks) and handles failed status", async () => {
    let callCount = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/get-credits")) {
        return makeJsonResponse({ code: 200, data: { credits: 60, extra_credits: 0 } });
      }
      if (url.endsWith("/sonic/create")) {
        return makeJsonResponse({ task_id: "poll_task_1" });
      }
      if (url.includes("/sonic/task/poll_task_1")) {
        callCount += 1;
        if (callCount === 1) {
          return makeJsonResponse({ code: 200, data: [{ state: "pending" }] });
        }
        return makeJsonResponse({
          code: 200,
          data: [
            {
              state: "succeeded",
              title: "Starlight",
              audio_url: "https://cdn.example.com/track1.mp3",
              duration: 182,
            },
            {
              state: "succeeded",
              title: "Starlight (Alt)",
              audio_url: "https://cdn.example.com/track2.mp3",
              duration: 179,
            },
          ],
        });
      }
      if (url.includes("/sonic/task/fail_task_1")) {
        return makeJsonResponse({
          code: 200,
          data: [{ state: "failed", message: "Content policy rejected prompt." }],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const ctx = makeCtx("userA", { MUSICAPI_AI_API_KEY: "test_key_xyz" }, mockFetch);
    const { job } = await routeAndGenerateMusic(
      { providerId: "musicapi-ai", mode: "text", prompt: "Warm acoustic sunset song" },
      ctx
    );
    assert.equal(job.status, "processing");

    const poll1 = await getAndRefreshMusicJob("userA", job.id, ctx);
    assert.equal(poll1?.status, "queued");

    const poll2 = await getAndRefreshMusicJob("userA", job.id, ctx);
    assert.equal(poll2?.status, "completed");
    assert.equal(poll2?.tracks?.length, 2);
    assert.equal(poll2?.audioUrl, "https://cdn.example.com/track1.mp3");
    assert.equal(poll2?.audioFormat, "mp3");

    const failedResult = await musicApiAdapter.getTaskStatus("fail_task_1", ctx);
    assert.equal(failedResult.status, "failed");
    assert.match(failedResult.error || "", /rejected/i);
  });

  // 6. ACE-Step 1.5 XL unconfigured => honest website_only
  await test("6. ACE-Step 1.5 XL without API URL honestly reports website_only with official links", async () => {
    const ctx = makeCtx("userA", {});
    const cfg = await aceStepAdapter.validateConfiguration(ctx);
    assert.equal(cfg.configured, false);
    assert.equal(cfg.integrationMode, "website_only");
    assert.equal(aceStepAdapter.officialUrl, "https://acestep.io");
    assert.equal(aceStepAdapter.repoUrl, "https://github.com/ACE-Music/ACE-Step-1.5");

    const testRes = await aceStepAdapter.testConnection(ctx);
    assert.equal(testRes.ok, false);
    assert.match(testRes.message, /Website generation available; direct API integration unavailable/i);
  });

  // 7. SSRF guard blocks loopback, private IPs, metadata, and embedded creds
  await test("7. SSRF guard blocks localhost, metadata, RFC1918, and credentialed URLs", async () => {
    const badUrls = [
      "http://127.0.0.1:8001/release_task",
      "http://localhost:8001/release_task",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.5:8000/api",
      "http://192.168.1.1/api",
      "http://user:pass@example.com/api",
    ];
    for (const url of badUrls) {
      await assert.rejects(() => assertSafePublicUrl(url), `Should block unsafe URL: ${url}`);
    }
  });

  // 8. ACE-Step 1.5 XL mocked AceStep.io v2 & self-hosted FastAPI
  await test("8. ACE-Step 1.5 XL supports AceStep.io v2 and self-hosted FastAPI with relative URL normalization", async () => {
    const mockCloudFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v2/generate-audio")) {
        return makeJsonResponse({ task_id: "ace_cloud_1" });
      }
      if (url.endsWith("/api/v2/task-status/ace_cloud_1")) {
        return makeJsonResponse({ status: "completed", audio_url: "https://cdn.acestep.io/out.mp3", duration: 60 });
      }
      throw new Error(`Unexpected cloud URL: ${url}`);
    };
    const cloudCtx = makeCtx(
      "userA",
      { ACE_STEP_API_BASE_URL: "https://acestep.io", ACE_STEP_API_KEY: "ace_secret" },
      mockCloudFetch
    );
    const cloudCfg = await aceStepAdapter.validateConfiguration(cloudCtx);
    assert.equal(cloudCfg.valid, true);
    const cloudGen = await aceStepAdapter.generateMusic({ mode: "text", prompt: "Cinematic strings" }, cloudCtx);
    assert.equal(cloudGen.providerTaskId, "ace_cloud_1");
    const cloudPoll = await aceStepAdapter.getTaskStatus("ace_cloud_1", cloudCtx);
    assert.equal(cloudPoll.status, "completed");
    assert.equal(cloudPoll.audioUrl, "https://cdn.acestep.io/out.mp3");

    const mockSelfFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/release_task")) {
        return makeJsonResponse({ data: { task_id: "ace_local_1" } });
      }
      if (url.endsWith("/query_result")) {
        return makeJsonResponse({
          data: [
            {
              status: 1,
              result: JSON.stringify([{ file: "/v1/audio?path=track.wav" }]),
            },
          ],
        });
      }
      throw new Error(`Unexpected self-hosted URL: ${url}`);
    };
    const selfCtx = makeCtx("userA", { ACE_STEP_API_BASE_URL: "https://93.184.216.34:8001" }, mockSelfFetch);
    const selfGen = await aceStepAdapter.generateMusic({ mode: "text", prompt: "Tabla fusion" }, selfCtx);
    assert.equal(selfGen.providerTaskId, "ace_local_1");
    const selfPoll = await aceStepAdapter.getTaskStatus("ace_local_1", selfCtx);
    assert.equal(selfPoll.status, "completed");
    assert.equal(selfPoll.audioUrl, "https://93.184.216.34:8001/v1/audio?path=track.wav");
    assert.equal(selfPoll.audioFormat, "wav");
  });

  // 9. Free.ai Music honest unavailable status
  await test("9. Free.ai Music honestly reports API_UNVERIFIED / unavailable", async () => {
    const ctx = makeCtx("userA", { FREE_AI_MUSIC_API_KEY: "dummy_key" });
    const cfg = await freeAiMusicAdapter.validateConfiguration(ctx);
    assert.equal(cfg.integrationMode, "unavailable");
    assert.equal(cfg.valid, false);
    await assert.rejects(
      () => freeAiMusicAdapter.generateMusic({ mode: "text", prompt: "Test song" }, ctx),
      (err: any) => err?.code === "API_UNVERIFIED"
    );
  });

  // 10. Auto Select routing, quota fallback & idempotency
  await test("10. Auto Select skips unverified/low-quota providers, falls back to Pollinations, and deduplicates idempotency keys", async () => {
    let musicApiCalls = 0;
    let pollinationsCalls = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/get-credits")) {
        return makeJsonResponse({ code: 200, data: { credits: 5, extra_credits: 0 } });
      }
      if (url.endsWith("/sonic/create")) {
        musicApiCalls += 1;
        return makeJsonResponse({ task_id: "should_not_run" });
      }
      if (url.includes("gen.pollinations.ai")) {
        pollinationsCalls += 1;
        return new Response(new Uint8Array([73, 68, 51, 3, 0]), {
          status: 200,
          headers: { "Content-Type": "audio/mpeg" },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const ctx = makeCtx(
      "userA",
      {
        FREE_AI_MUSIC_API_KEY: "unused",
        MUSICAPI_AI_API_KEY: "low_credit_key",
        POLLINATIONS_API_KEY: "poll_key_123",
      },
      mockFetch
    );

    const first = await routeAndGenerateMusic(
      {
        providerId: "auto",
        mode: "text",
        prompt: "Peaceful morning flute melody",
        idempotencyKey: "idem_key_001",
      },
      ctx
    );
    assert.equal(musicApiCalls, 0, "Should not charge MusicAPI when credits < 20");
    assert.equal(pollinationsCalls, 1);
    assert.equal(first.job.providerId, "pollinations");
    assert.equal(first.job.status, "completed");

    const second = await routeAndGenerateMusic(
      {
        providerId: "auto",
        mode: "text",
        prompt: "Peaceful morning flute melody",
        idempotencyKey: "idem_key_001",
      },
      ctx
    );
    assert.equal(second.deduplicated, true);
    assert.equal(second.job.id, first.job.id);
    assert.equal(pollinationsCalls, 1, "Idempotent retry must not invoke provider twice");

    const statuses = await getAllMusicProviderStatuses(ctx);
    assert.equal(statuses.find((s) => s.id === "free-ai-music")?.integrationMode, "unavailable");
    assert.equal(statuses.find((s) => s.id === "ace-step-1.5-xl")?.integrationMode, "website_only");
    assert.equal(statuses.find((s) => s.id === "musicapi-ai")?.available, true);
  });

  // 11. User isolation on jobs and library
  await test("11. User B cannot read, cancel, or delete User A's jobs or saved library tracks", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/get-credits")) {
        return makeJsonResponse({ code: 200, data: { credits: 100, extra_credits: 0 } });
      }
      if (url.endsWith("/sonic/create")) {
        return makeJsonResponse({ task_id: "iso_task_1" });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };
    const ctxA = makeCtx("userA", { MUSICAPI_AI_API_KEY: "keyA" }, mockFetch);
    const ctxB = makeCtx("userB", { MUSICAPI_AI_API_KEY: "keyB" }, mockFetch);

    const { job } = await routeAndGenerateMusic(
      { providerId: "musicapi-ai", mode: "text", prompt: "Private song" },
      ctxA
    );
    assert.equal(await getAndRefreshMusicJob("userB", job.id, ctxB), null);
    assert.equal(await cancelMusicJob("userB", job.id, ctxB), null);

    const savedTrack = await saveTrackToLibrary("userA", {
      jobId: job.id,
      providerId: "musicapi-ai",
      modelId: "sonic-v4-5",
      title: "Private Track",
      audioUrl: "https://cdn.example.com/private.mp3",
      audioFormat: "mp3",
      instrumental: false,
    });
    assert.equal((await listUserLibraryTracks("userB")).length, 0);
    assert.equal(await deleteUserLibraryTrack("userB", savedTrack.id), false);
    assert.equal(await deleteUserLibraryTrack("userA", savedTrack.id), true);
  });

  // 12. Native Indian scripts preserved verbatim across request/job persistence
  await test("12. Native Indian scripts (Hindi, Sanskrit, Bengali, Tamil, Telugu, Punjabi) are preserved verbatim", async () => {
    const samples: Array<[string, string]> = [
      ["Hindi", "तेरी मुस्कान मेरी सुबह है"],
      ["Sanskrit", "सत्यमेव जयते नानृतम्"],
      ["Bengali", "আমার সোনার বাংলা"],
      ["Tamil", "யாதும் ஊரே யாவரும் கேளிர்"],
      ["Telugu", "తెలుగు వెలుగు నవ గీతం"],
      ["Punjabi", "ਦਿਲ ਦੀਆਂ ਗੱਲਾਂ ਸੁਣ ਵੇ"],
    ];
    let lastLyrics = "";
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/get-credits")) {
        return makeJsonResponse({ code: 200, data: { credits: 1000, extra_credits: 0 } });
      }
      if (url.endsWith("/sonic/create")) {
        const body = JSON.parse(String(init?.body || "{}"));
        lastLyrics = body.prompt;
        return makeJsonResponse({ task_id: `lang_${Math.random().toString(36).slice(2, 8)}` });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };
    const ctx = makeCtx("userA", { MUSICAPI_AI_API_KEY: "keyA" }, mockFetch);
    for (const [lang, text] of samples) {
      const { job } = await routeAndGenerateMusic(
        { providerId: "musicapi-ai", mode: "lyrics", language: lang, prompt: lang, lyrics: text },
        ctx
      );
      assert.equal(lastLyrics, text, `${lang} script must be sent verbatim`);
      assert.equal(job.lyrics, text, `${lang} script must be persisted verbatim`);
    }
  });

  // 13. Format detection for data URLs and audio extensions
  await test("13. Audio format detection accurately resolves mp3, wav, ogg, flac, and data URLs", () => {
    assert.equal(detectAudioFormatFromUrlOrMime("data:audio/mpeg;base64,SUQz"), "mp3");
    assert.equal(detectAudioFormatFromUrlOrMime("data:audio/wav;base64,UklGR"), "wav");
    assert.equal(detectAudioFormatFromUrlOrMime("https://cdn.example.com/song.wav?sig=1"), "wav");
    assert.equal(detectAudioFormatFromUrlOrMime("https://cdn.example.com/song.mp3"), "mp3");
    assert.equal(detectAudioFormatFromUrlOrMime("https://cdn.example.com/audio", "audio/flac"), "flac");
  });

  fs.rmSync(tmpDir, { recursive: true, force: true });

  console.log(`\nTest Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.error(err);
  process.exit(1);
});
