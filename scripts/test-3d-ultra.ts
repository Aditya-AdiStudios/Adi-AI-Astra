import assert from "node:assert/strict";
import http from "node:http";
import * as THREE from "three";
import { createBaseExpressApp } from "../src/server/core/expressFactory.js";
import { createThreeDRoutes } from "../src/server/threeD/threeDRoutes.js";
import { selectPipelineAndToolsWithGemini } from "../src/server/threeD/tools/astraPlanner.js";
import {
  classifyObjectCategory,
  synthesizeTemplateBlueprint,
} from "../src/server/threeD/tools/astraObjectTemplates.js";
import { buildProceduralSceneFromBlueprint } from "../src/server/threeD/tools/astraProceduralGenerator.js";
import { inspectProceduralScene } from "../src/server/threeD/tools/astraMeshInspector.js";
import { inspectSemantics3D } from "../src/server/threeD/tools/astraSemantic3DInspector.js";
import { runAstraTextureStudio } from "../src/server/threeD/tools/astraTextureStudio.js";
import { exportGroupToGLB } from "../src/server/threeD/tools/astraExportStudio.js";
import { validateThreeDBinary } from "../src/server/threeD/meshValidation.js";
import { submitFal3DJob, pollFal3DStatus, getFalApiKey } from "../src/server/threeD/fal3DClient.js";
import {
  saveThreeDJob,
  getThreeDJob,
  listActiveThreeDJobsForRecovery,
  recordDeduplicatedJob,
  getRecentDeduplicatedJob,
  signJobResumeToken,
  verifyJobResumeToken,
} from "../src/server/threeD/threeDJobStore.js";
import { disposeSceneResources } from "../src/server/threeD/tools/astraPipelineOrchestrator.js";
import type { ThreeDJobState } from "../src/server/threeD/types.js";

interface ScenarioResult {
  id: number;
  name: string;
  passed: boolean;
  detail: string;
}

const scenarios: ScenarioResult[] = [];

async function runScenario(id: number, name: string, fn: () => Promise<string> | string) {
  try {
    const detail = await fn();
    scenarios.push({ id, name, passed: true, detail });
  } catch (err: any) {
    scenarios.push({ id, name, passed: false, detail: err?.message || String(err) });
  }
}

async function testCorsAndRoutes() {
  const app = createBaseExpressApp();
  app.use(createThreeDRoutes());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    await runScenario(1, "CORS preflight allows 3D headers", async () => {
      const res = await fetch(`${baseUrl}/api/3d/generate`, {
        method: "OPTIONS",
        headers: {
          Origin: "https://adi-ai-astra.vercel.app",
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type,authorization,x-adi-job-token,x-adi-allow-paid-3d,last-event-id",
        },
      });
      assert.equal(res.status, 204);
      const allowHeaders = (res.headers.get("access-control-allow-headers") || "").toLowerCase();
      assert.ok(allowHeaders.includes("x-adi-job-token"), "missing x-adi-job-token");
      assert.ok(allowHeaders.includes("x-adi-allow-paid-3d"), "missing x-adi-allow-paid-3d");
      assert.ok(allowHeaders.includes("last-event-id"), "missing Last-Event-ID");
      assert.equal(res.headers.get("access-control-allow-origin"), "https://adi-ai-astra.vercel.app");
      return "204 OK with required CORS headers & credentials";
    });

    await runScenario(2, "Malformed JSON error still includes CORS headers", async () => {
      const res = await fetch(`${baseUrl}/api/3d/generate`, {
        method: "POST",
        headers: {
          Origin: "https://adi-ai-astra.vercel.app",
          "Content-Type": "application/json",
        },
        body: "{bad-json",
      });
      assert.equal(res.status, 400);
      assert.equal(res.headers.get("access-control-allow-origin"), "https://adi-ai-astra.vercel.app");
      return `HTTP ${res.status} JSON error emitted CORS origin header`;
    });

    await runScenario(3, "Structured 400 validation error includes requestId & code", async () => {
      const res = await fetch(`${baseUrl}/api/3d/generate`, {
        method: "POST",
        headers: {
          Origin: "https://adi-ai-astra.vercel.app",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prompt: "", mode: "text-to-3d" }),
      });
      assert.equal(res.status, 400);
      const body: any = await res.json();
      assert.ok(res.headers.get("x-request-id"), "missing x-request-id header");
      assert.ok(body.requestId, "missing requestId body");
      assert.ok(body.code, "missing structured error code");
      return `HTTP ${res.status} code=${body.code} requestId=${body.requestId}`;
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function testProviderFailureModes() {
  const prevFalKey = process.env.FAL_KEY;
  const prevFalBase = process.env.ADI_FAL_QUEUE_BASE;
  const prevLocalTest = process.env.ADI_3D_ALLOW_LOCAL_TEST_URLS;

  try {
    await runScenario(4, "Missing FAL_KEY fails honestly with PROVIDER_NOT_CONFIGURED", async () => {
      delete process.env.FAL_KEY;
      delete process.env.FAL_API_KEY;
      delete process.env.VITE_FAL_KEY;
      assert.equal(getFalApiKey(), "");
      let caught: any = null;
      try {
        await submitFal3DJob({ mode: "text-to-3d", prompt: "test cube", quality: "high" });
      } catch (e) {
        caught = e;
      }
      assert.ok(caught, "expected error");
      assert.equal(caught.code, "PROVIDER_NOT_CONFIGURED");
      assert.equal(caught.retryable, false);
      return `code=${caught.code} status=${caught.statusCode}`;
    });

    // Mock fal.ai queue server for scenarios 5-7
    let mockMode: "401" | "402" | "503-then-200" | "poll-503" = "401";
    let hitCount = 0;
    const mockFal = http.createServer((req, res) => {
      hitCount++;
      if (mockMode === "401") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ detail: "Invalid API key" }));
        return;
      }
      if (mockMode === "402") {
        res.writeHead(402, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ detail: "Insufficient credits balance" }));
        return;
      }
      if (mockMode === "503-then-200") {
        if (hitCount === 1) {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ detail: "Upstream busy" }));
          return;
        }
        const port = (mockFal.address() as any).port;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            request_id: "req_retry_ok",
            status_url: `http://127.0.0.1:${port}/status/req_retry_ok`,
            response_url: `http://127.0.0.1:${port}/response/req_retry_ok`,
            cancel_url: `http://127.0.0.1:${port}/cancel/req_retry_ok`,
          })
        );
        return;
      }
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ detail: "Temporary gateway failure" }));
    });
    await new Promise<void>((resolve) => mockFal.listen(0, "127.0.0.1", resolve));
    const port = (mockFal.address() as any).port;
    process.env.FAL_KEY = "fal_test_valid_length_key_12345";
    process.env.ADI_3D_ALLOW_LOCAL_TEST_URLS = "true";
    process.env.ADI_FAL_QUEUE_BASE = `http://127.0.0.1:${port}`;

    try {
      await runScenario(5, "Invalid key (401) is NOT retried and reports AUTH_ERROR", async () => {
        mockMode = "401";
        hitCount = 0;
        let caught: any = null;
        try {
          await submitFal3DJob({ mode: "text-to-3d", prompt: "jeep", quality: "high" });
        } catch (e) {
          caught = e;
        }
        assert.equal(caught?.code, "AUTH_ERROR");
        assert.equal(caught?.retryable, false);
        assert.equal(hitCount, 1, `expected 1 attempt, got ${hitCount}`);
        return `1 hit, code=${caught.code}, retryable=${caught.retryable}`;
      });

      await runScenario(6, "Insufficient credits (402) is NOT retried", async () => {
        mockMode = "402";
        hitCount = 0;
        let caught: any = null;
        try {
          await submitFal3DJob({ mode: "text-to-3d", prompt: "jeep", quality: "high" });
        } catch (e) {
          caught = e;
        }
        assert.equal(caught?.code, "INSUFFICIENT_CREDITS");
        assert.equal(caught?.retryable, false);
        assert.equal(hitCount, 1, `expected 1 attempt, got ${hitCount}`);
        return `1 hit, code=${caught.code}, retryable=${caught.retryable}`;
      });

      await runScenario(7, "Transient 503 retries and recovers with request_id", async () => {
        mockMode = "503-then-200";
        hitCount = 0;
        const result = await submitFal3DJob({ mode: "text-to-3d", prompt: "jeep", quality: "high" });
        assert.equal(result.requestId, "req_retry_ok");
        assert.equal(hitCount, 2, `expected 2 attempts (1 retry), got ${hitCount}`);
        return `recovered on attempt ${hitCount} requestId=${result.requestId}`;
      });

      await runScenario(8, "Transient poll 503 marked retryable", async () => {
        mockMode = "poll-503";
        const res = await pollFal3DStatus(`http://127.0.0.1:${port}/status/any`);
        assert.equal(res.status, "FAILED");
        assert.equal(res.retryable, true);
        return `code=${res.code} retryable=${res.retryable}`;
      });
    } finally {
      await new Promise<void>((resolve) => mockFal.close(() => resolve()));
    }
  } finally {
    if (prevFalKey === undefined) delete process.env.FAL_KEY;
    else process.env.FAL_KEY = prevFalKey;
    if (prevFalBase === undefined) delete process.env.ADI_FAL_QUEUE_BASE;
    else process.env.ADI_FAL_QUEUE_BASE = prevFalBase;
    if (prevLocalTest === undefined) delete process.env.ADI_3D_ALLOW_LOCAL_TEST_URLS;
    else process.env.ADI_3D_ALLOW_LOCAL_TEST_URLS = prevLocalTest;
  }
}

async function testRoutingAndPersistence() {
  await runScenario(9, "Quality-first router prefers cloud AI for military jeep when configured", async () => {
    const decision = await selectPipelineAndToolsWithGemini({
      prompt: "realistic military jeep 4x4 with winch and canvas roof",
      mode: "text-to-3d",
      quality: "high",
      requestedProvider: "auto",
      hasReferenceImage: false,
      hasMultiView: false,
      blenderAvailable: false,
      falConfigured: true,
      tripoConfigured: true,
      paidProviderAuthorized: true,
    });
    assert.equal(decision.selectedMethod, "gemini-fal");
    assert.equal(decision.costTier, "external-paid");
    return `selected=${decision.selectedMethod} (${decision.plannerModel})`;
  });

  await runScenario(10, "Local fallback flags requiresCloudUpgrade honestly when keys missing", async () => {
    const decision = await selectPipelineAndToolsWithGemini({
      prompt: "realistic military jeep 4x4",
      mode: "text-to-3d",
      quality: "high",
      requestedProvider: "auto",
      hasReferenceImage: false,
      hasMultiView: false,
      blenderAvailable: false,
      falConfigured: false,
      tripoConfigured: false,
      paidProviderAuthorized: false,
    });
    assert.equal(decision.costTier, "free-local");
    assert.equal(decision.requiresCloudUpgrade, true);
    return `selected=${decision.selectedMethod} requiresCloudUpgrade=true`;
  });

  await runScenario(11, "Durable job store persists recovery fields & resume token", async () => {
    const job: ThreeDJobState = {
      jobId: "test-durable-job-001",
      userId: "test-user",
      engineId: "adi-astra-3d-ultra",
      status: "generating",
      progress: 40,
      statusMessage: "Generating...",
      providerRequested: "auto",
      providerUsed: "fal",
      modelId: "fal-ai/meshy/v6/text-to-3d",
      quality: "high",
      mode: "text-to-3d",
      prompt: "military jeep",
      enhancedPrompt: "military jeep",
      falRequestId: "fal_req_123",
      falCancelUrl: "https://queue.fal.run/cancel/123",
      retryCount: 2,
      heartbeatAt: Date.now(),
      cancelRequested: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await saveThreeDJob(job);
    const loaded = await getThreeDJob(job.jobId);
    assert.equal(loaded?.retryCount, 2);
    assert.equal(loaded?.falCancelUrl, "https://queue.fal.run/cancel/123");
    const active = await listActiveThreeDJobsForRecovery();
    assert.ok(active.some((j) => j.jobId === job.jobId));
    const token = signJobResumeToken(job);
    const decoded = verifyJobResumeToken(token);
    assert.equal(decoded?.falCancelUrl, "https://queue.fal.run/cancel/123");
    return "Persisted & recovered active job + signed cancel URL";
  });

  await runScenario(12, "Duplicate job idempotency returns same job", async () => {
    const job = (await getThreeDJob("test-durable-job-001"))!;
    recordDeduplicatedJob("dedup-test-key", job.jobId, signJobResumeToken(job));
    const dup = await getRecentDeduplicatedJob("dedup-test-key");
    assert.equal(dup?.job.jobId, job.jobId);
    return `deduplicated=${dup?.job.jobId}`;
  });

  await runScenario(13, "Corrupted HTML GLB payload is rejected", () => {
    const htmlBuf = Buffer.from("<html><body>502 Bad Gateway</body></html>", "utf8");
    const res = validateThreeDBinary(htmlBuf, "glb");
    assert.equal(res.valid, false);
    return `rejected: ${res.reason}`;
  });

  await runScenario(14, "Gate A rejects trivial single-box mesh", async () => {
    const g = new THREE.Group();
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: "#888888" })
    );
    box.name = "SingleBox";
    g.add(box);
    try {
      const meshReport = inspectProceduralScene(g, 1, 2);
      const semReport = await inspectSemantics3D({
        root: g,
        prompt: "military jeep 4x4",
        quality: "high",
        attempt: 1,
        enableVision: false,
      });
      assert.equal(semReport.passed, false);
      assert.equal(semReport.qaStageStatus, "semantic_qa_failed");
      return `tech=${meshReport.passed}, semantic=${semReport.qaStageStatus}, score=${semReport.score}`;
    } finally {
      disposeSceneResources(g);
    }
  });

  await runScenario(15, "Gate B reports semantic_qa_unverified when Vision is disabled/unavailable", async () => {
    const bp = synthesizeTemplateBlueprint({
      category: "quadcopter_drone",
      prompt: "professional quadcopter drone",
      preferredPipeline: "gemini-blender",
    });
    assert.ok(bp, "expected quadcopter_drone template blueprint");
    const { root } = buildProceduralSceneFromBlueprint(bp);
    try {
      const semReport = await inspectSemantics3D({
        root,
        prompt: "professional quadcopter drone",
        blueprint: bp,
        quality: "high",
        attempt: 1,
        enableVision: false,
      });
      assert.equal(semReport.visionVerified, false);
      assert.equal(semReport.qaStageStatus, "semantic_qa_unverified");
      return `visionVerified=${semReport.visionVerified}, status=${semReport.qaStageStatus}, score=${semReport.score}`;
    } finally {
      disposeSceneResources(root);
    }
  });
}

async function runBenchmarks() {
  const prompts = [
    { label: "Military Jeep", prompt: "realistic military jeep 4x4 with winch bumper and canvas roof" },
    { label: "Agricultural Tractor", prompt: "realistic agricultural tractor with loader and cab" },
    { label: "Quadcopter Drone", prompt: "professional quadcopter drone with camera gimbal and propellers" },
    { label: "Astronomical Telescope", prompt: "astronomical refractor telescope on equatorial tripod mount" },
  ];

  console.log("\n=== 4 BENCHMARK BUILDS (Local Procedural / Blender Compiler) ===");
  console.log("Prompt | Category | Completed | Tris | Components | Tech QA | Visual QA | Status | Score");
  console.log("---|---|---|---|---|---|---|---|---");

  for (const item of prompts) {
    const category = classifyObjectCategory(item.prompt);
    const bp = synthesizeTemplateBlueprint({
      category,
      prompt: item.prompt,
      preferredPipeline: "gemini-blender",
    });
    if (!bp) {
      console.log(`${item.label} | ${category} | NO TEMPLATE | 0 | 0 | FAIL | UNVERIFIED | semantic_qa_failed | 0/100`);
      continue;
    }
    const { root } = buildProceduralSceneFromBlueprint(bp);
    try {
      const meshReport = inspectProceduralScene(root, 1, 2);
      const texSets = runAstraTextureStudio(root, "standard");
      const glb = exportGroupToGLB(root, texSets);
      const glbCheck = validateThreeDBinary(glb, "glb");
      const semReport = await inspectSemantics3D({
        root,
        prompt: item.prompt,
        blueprint: bp,
        quality: "high",
        attempt: 1,
        enableVision: false,
      });
      console.log(
        `${item.label} | ${category} | ${glbCheck.valid ? "GLB OK" : "FAIL"} (${(glb.length / 1024).toFixed(0)}KB) | ${meshReport.totalTriangles} | ${meshReport.totalMeshes} | ${meshReport.passed ? "PASS" : "FAIL"} | ${semReport.visionVerified ? "VERIFIED" : "UNVERIFIED"} | ${semReport.qaStageStatus} | ${semReport.score}/100`
      );
    } finally {
      disposeSceneResources(root);
    }
  }
}

async function main() {
  await testCorsAndRoutes();
  await testProviderFailureModes();
  await testRoutingAndPersistence();

  console.log("=== 15 DIAGNOSTIC SCENARIOS ===");
  let passedCount = 0;
  for (const s of scenarios) {
    if (s.passed) passedCount++;
    console.log(`[${s.passed ? "PASS" : "FAIL"}] #${s.id} ${s.name} — ${s.detail}`);
  }
  console.log(`\nScenarios passed: ${passedCount}/${scenarios.length}`);

  await runBenchmarks();

  if (passedCount !== scenarios.length) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Test harness fatal error:", err);
  process.exit(1);
});
