/**
 * Read-only verification suite for Tripo Studio MCP OAuth 2.1 + Deep Reasoning 3D integration.
 * Spends ZERO Tripo credits and performs no live account mutations.
 */
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";

import {
  discoverTripoOAuthMetadata,
  generatePkcePair,
  buildTripoAuthorizeUrl,
  parseCookieHeader,
  selectSupportedScopes,
  getTripoOAuthCallbackUrl,
} from "../src/server/threeD/tripoMcp/tripoMcpOAuth.js";
import {
  encryptTripoToken,
  decryptTripoToken,
  createTripoOAuthState,
  consumeTripoOAuthState,
  defaultSpendingSettings,
  deleteUserTripoConnection,
} from "../src/server/threeD/tripoMcp/tripoMcpVault.js";
import {
  sendTripoMcpRpc,
  clearTripoMcpSession,
  buildCapabilitySummary,
} from "../src/server/threeD/tripoMcp/tripoMcpClient.js";
import {
  buildArgumentsForDiscoveredTool,
  buildTripoModelOptions,
  findGenerationTool,
  extractTaskIdFromMcpResult,
  extractDownloadUrlFromMcpResult,
} from "../src/server/threeD/tripoMcp/tripoCreditManager.js";
import { runAstraDeepReasoningPlanner } from "../src/server/threeD/tripoMcp/astraDeepReasoning.js";
import { createTripoMcpRoutes } from "../src/server/threeD/tripoMcp/tripoMcpRoutes.js";
import {
  TRIPO_MCP_SERVER_URL,
  type StoredTripoMcpConnection,
  type TripoMcpToolInfo,
} from "../src/server/threeD/tripoMcp/types.js";

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`FAIL  ${name}`);
    console.error(`      ${err?.stack || err?.message || err}`);
  }
}

function makeMockConn(userId: string, mcpServerUrl: string): StoredTripoMcpConnection {
  const tools: TripoMcpToolInfo[] = [
    {
      name: "text_to_3d",
      description: "Generate HD 3D model from text prompt",
      capabilityTags: ["text_to_3d", "hd_model"],
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string" },
          model: { type: "string", enum: ["h3.5-preview", "h3.1", "smart-mesh"] },
          texture: { type: "boolean" },
        },
        required: ["prompt"],
      },
    },
  ];
  return {
    userId,
    status: "connected",
    mcpServerUrl,
    resource: TRIPO_MCP_SERVER_URL,
    issuer: "https://oauth.tripo3d.ai",
    clientId: "mock-client",
    tokenEndpointAuthMethod: "none",
    redirectUri: "https://example.com/api/3d/tripo-mcp/oauth/callback",
    encryptedAccessToken: encryptTripoToken(userId, "mock-token-123"),
    tokenType: "Bearer",
    scopes: ["asset:read", "asset:create"],
    expiresAt: Date.now() + 3600_000,
    authorizedAt: Date.now(),
    renewalDueAt: Date.now() + 30 * 86400_000,
    discoveredTools: tools,
    capabilities: buildCapabilitySummary(tools),
    balance: {
      verified: true,
      availableCredits: 200,
      monthlyAllowance: 200,
      source: "mcp_tool",
    },
    settings: defaultSpendingSettings(),
    usageHistory: [],
    updatedAt: Date.now(),
  };
}

async function main() {
  console.log("=== Tripo Studio MCP Read-Only Verification ===\n");

  // 1. Live RFC 9728 + RFC 8414 discovery
  let discovery: Awaited<ReturnType<typeof discoverTripoOAuthMetadata>> | null = null;
  await test("Live RFC 9728 + RFC 8414 OAuth metadata discovery", async () => {
    discovery = await discoverTripoOAuthMetadata(true);
    assert.equal(discovery.protectedResourceMetadata.resource, TRIPO_MCP_SERVER_URL);
    assert.equal(discovery.authServerMetadata.issuer, "https://oauth.tripo3d.ai");
    assert.ok(
      discovery.authServerMetadata.authorization_endpoint.startsWith("https://oauth.tripo3d.ai/")
    );
    assert.ok(
      discovery.authServerMetadata.token_endpoint.startsWith("https://oauth.tripo3d.ai/")
    );
    assert.ok(
      discovery.authServerMetadata.registration_endpoint?.startsWith("https://oauth.tripo3d.ai/")
    );
    assert.ok(
      discovery.authServerMetadata.code_challenge_methods_supported?.includes("S256"),
      "Expected S256 PKCE support"
    );
    const scopes = selectSupportedScopes(discovery);
    assert.ok(
      scopes.includes("asset:create") || scopes.includes("offline_access"),
      "Expected Tripo scopes"
    );
    console.log(
      `      issuer=${discovery.authServerMetadata.issuer} scopes=${scopes.length} callback=${getTripoOAuthCallbackUrl()}`
    );
  });

  // 2. PKCE S256 & Authorize URL builder
  await test("PKCE S256 authorize URL includes resource, state, code_challenge", () => {
    assert.ok(discovery, "Discovery metadata required");
    const pkce = generatePkcePair();
    assert.ok(pkce.codeVerifier.length >= 43);
    assert.ok(pkce.codeChallenge.length >= 43);
    assert.notEqual(pkce.codeVerifier, pkce.codeChallenge);

    const urlStr = buildTripoAuthorizeUrl({
      discovery: discovery!,
      clientId: "test-dcr-client",
      redirectUri: "https://example.com/api/3d/tripo-mcp/oauth/callback",
      scopes: ["asset:read", "asset:create", "offline_access"],
      state: "test-state-123",
      codeChallenge: pkce.codeChallenge,
    });
    const url = new URL(urlStr);
    assert.equal(url.origin, "https://oauth.tripo3d.ai");
    assert.equal(url.searchParams.get("response_type"), "code");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.equal(url.searchParams.get("code_challenge"), pkce.codeChallenge);
    assert.equal(url.searchParams.get("resource"), TRIPO_MCP_SERVER_URL);
    assert.equal(url.searchParams.get("state"), "test-state-123");
    assert.equal(url.searchParams.get("client_id"), "test-dcr-client");
  });

  // 3. Single-use CSRF state + constant-time nonceHash
  await test("Single-use CSRF state and browser-bound nonce verification", () => {
    const created = createTripoOAuthState({
      userId: "user-test-1",
      codeVerifier: "verifier-abc",
      redirectUri: "https://example.com/callback",
      scopes: ["asset:read"],
      issuer: "https://oauth.tripo3d.ai",
      resource: TRIPO_MCP_SERVER_URL,
      tokenEndpointAuthMethod: "none",
      clientId: "cid-1",
    });
    // Wrong nonce must fail AND consume state
    const wrongNonce = consumeTripoOAuthState(created.state, "wrong-nonce");
    assert.equal(wrongNonce, null);

    // Replay of consumed state must fail
    const replayAfterFail = consumeTripoOAuthState(created.state, created.nonce);
    assert.equal(replayAfterFail, null);

    // Valid pass then replay fail
    const created2 = createTripoOAuthState({
      userId: "user-test-2",
      codeVerifier: "verifier-xyz",
      redirectUri: "https://example.com/callback",
      scopes: ["asset:read"],
      issuer: "https://oauth.tripo3d.ai",
      resource: TRIPO_MCP_SERVER_URL,
      tokenEndpointAuthMethod: "none",
      clientId: "cid-2",
    });
    const ok = consumeTripoOAuthState(created2.state, created2.nonce);
    assert.ok(ok);
    assert.equal(ok!.userId, "user-test-2");
    assert.equal(ok!.codeVerifier, "verifier-xyz");
    const replay = consumeTripoOAuthState(created2.state, created2.nonce);
    assert.equal(replay, null);
  });

  // 4. Per-user AES-256-GCM encryption isolation
  await test("Per-user AES-256-GCM token encryption isolates AAD between users", () => {
    const secret = "tripo_access_token_sample_secret_value";
    const cipherA = encryptTripoToken("user-alpha", secret);
    assert.ok(!cipherA.includes(secret), "Ciphertext must not contain plaintext");
    assert.equal(decryptTripoToken("user-alpha", cipherA), secret);
    assert.equal(decryptTripoToken("user-beta", cipherA), null, "Cross-user decryption must fail");
  });

  // 5. Cookie header parser
  await test("parseCookieHeader parses standard and encoded cookies safely", () => {
    const parsed = parseCookieHeader("foo=bar; adi_tripo_oauth_nonce=abc%3D123; empty=");
    assert.equal(parsed.foo, "bar");
    assert.equal(parsed.adi_tripo_oauth_nonce, "abc=123");
    assert.equal(parsed.empty, "");
  });

  // 6. Streamable HTTP MCP client against local mock server (JSON + SSE + Session ID + 404 reset)
  await test("Streamable HTTP MCP client handles initialize, Mcp-Session-Id, SSE, tools/list, tools/call", async () => {
    let seenSession = "";
    let force404Once = false;
    const mockTools = [
      {
        name: "text_to_3d",
        description: "Generate a 3D model from text prompt (GLB)",
        inputSchema: {
          type: "object",
          properties: {
            prompt: { type: "string", description: "Text prompt" },
            model: { type: "string", enum: ["h3.5-preview", "h3.1", "smart-mesh"] },
            texture: { type: "boolean" },
          },
          required: ["prompt"],
        },
      },
      {
        name: "get_task_status",
        description: "Check generation task status",
        inputSchema: {
          type: "object",
          properties: { task_id: { type: "string" } },
          required: ["task_id"],
        },
      },
    ];

    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        assert.equal(req.headers.authorization, "Bearer mock-token-123");
        const body = JSON.parse(raw || "{}");
        const incomingSession = String(req.headers["mcp-session-id"] || "");

        if (force404Once && incomingSession) {
          force404Once = false;
          res.writeHead(404);
          res.end("session expired");
          return;
        }

        if (body.method === "initialize") {
          seenSession = "sess-mock-001";
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Mcp-Session-Id": seenSession,
          });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { protocolVersion: "2025-03-26", serverInfo: { name: "mock-tripo" } },
            })
          );
          return;
        }

        if (body.method === "tools/list") {
          assert.equal(incomingSession, seenSession);
          res.writeHead(200, { "Content-Type": "text/event-stream" });
          res.write(`event: message\n`);
          res.write(
            `data: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: mockTools } })}\n\n`
          );
          res.end();
          return;
        }

        if (body.method === "tools/call") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      task_id: "tripo-task-999",
                      glb_url: "https://cdn.tripo3d.ai/models/demo.glb",
                    }),
                  },
                ],
              },
            })
          );
          return;
        }

        res.writeHead(400);
        res.end("unknown method");
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    const testUserId = "mock-mcp-test-user";
    const mockConn = makeMockConn(testUserId, `http://127.0.0.1:${addr.port}/mcp`);

    try {
      const init = await sendTripoMcpRpc({ conn: mockConn, method: "initialize" });
      assert.equal(init.sessionId, "sess-mock-001");

      const list = await sendTripoMcpRpc({ conn: mockConn, method: "tools/list" });
      assert.equal(list.result.tools.length, 2);

      // Verify 404 session reset retry
      force404Once = true;
      const callRes = await sendTripoMcpRpc({
        conn: mockConn,
        method: "tools/call",
        rpcParams: { name: "text_to_3d", arguments: { prompt: "jeep" } },
      });
      const text = callRes.result.content[0].text;
      const parsed = { text, json: JSON.parse(text) };
      assert.equal(extractTaskIdFromMcpResult(parsed), "tripo-task-999");
      assert.equal(
        extractDownloadUrlFromMcpResult(parsed).url,
        "https://cdn.tripo3d.ai/models/demo.glb"
      );
    } finally {
      clearTripoMcpSession(testUserId);
      await deleteUserTripoConnection(testUserId).catch(() => {});
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  // 7. Express routes auth & safe callback error handling
  await test("Tripo MCP routes enforce Firebase auth and return clean callback HTML on bad state", async () => {
    const app = express();
    app.use(express.json());
    app.use(createTripoMcpRoutes());

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}/api/3d/tripo-mcp`;

    try {
      const statusRes = await fetch(`${base}/status`);
      assert.equal(statusRes.status, 401);

      const startRes = await fetch(`${base}/oauth/start`, { method: "POST" });
      assert.equal(startRes.status, 401);

      const genRes = await fetch(`${base}/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "test", confirmed: false }),
      });
      assert.equal(genRes.status, 401);

      const cbRes = await fetch(`${base}/oauth/callback?code=fake&state=invalid-state`);
      assert.ok(cbRes.status < 500, `Callback must never return 5xx, got ${cbRes.status}`);
      const cbHtml = await cbRes.text();
      assert.ok(cbHtml.includes("postMessage"), "Callback HTML must postMessage to opener");
      assert.ok(cbHtml.includes("OAUTH_AUTH_ERROR"), "Callback HTML must emit OAUTH_AUTH_ERROR on bad state");
      assert.ok(cbHtml.includes('"provider":"tripo-mcp"'), "Callback HTML must identify provider tripo-mcp");

      // Trailing slash variant
      const cbTrailRes = await fetch(`${base}/oauth/callback/?code=fake&state=invalid-state`);
      assert.ok(cbTrailRes.status < 500);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  // 8. Tool schema argument mapping & capability summary
  await test("buildArgumentsForDiscoveredTool only maps declared schema keys & valid enums", () => {
    const tool: TripoMcpToolInfo = {
      name: "generate_mesh",
      description: "Generate 3D mesh from text prompt",
      capabilityTags: ["text_to_3d", "hd_model"],
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string" },
          model: { type: "string", enum: ["h3.5-preview", "h3.1"] },
          texture: { type: "boolean" },
        },
        required: ["prompt"],
      },
    };
    const summary = buildCapabilitySummary([tool]);
    assert.equal(summary.textTo3D, true);
    assert.equal(summary.hdModel, true);
    assert.equal(summary.imageTo3D, false);

    const found = findGenerationTool([tool], "hd-model");
    assert.equal(found?.name, "generate_mesh");

    const argsValid = buildArgumentsForDiscoveredTool(tool, {
      prompt: "Military Jeep",
      negativePrompt: "low poly",
      model: "h3.5-preview",
      texture: true,
      format: "glb",
    });
    assert.deepEqual(argsValid, {
      prompt: "Military Jeep",
      model: "h3.5-preview",
      texture: true,
    });
    assert.equal("negativePrompt" in argsValid, false, "Must not invent undeclared keys");
    assert.equal("format" in argsValid, false, "Must not invent undeclared keys");

    const argsInvalidEnum = buildArgumentsForDiscoveredTool(tool, {
      prompt: "Military Jeep",
      model: "nonexistent-model-v99",
    });
    assert.equal("model" in argsInvalidEnum, false, "Must reject invalid enum values");
  });

  // 9. 12-stage Deep Reasoning Planner + Model Option Selection on 4 benchmark subjects
  const subjects = [
    "Military Jeep with spare tire, headlights, and olive drab body",
    "Detailed Agricultural Tractor with large rear tread tires and roll bar",
    "Quadcopter Drone with 4 rotors, brushless motors, and gimbal camera",
    "Astronomical Refractor Telescope on equatorial mount with tripod",
  ];
  for (const subject of subjects) {
    await test(`12-stage Deep Reasoning Planner + Credit Options: ${subject.split(" ").slice(0, 3).join(" ")}`, async () => {
      const bp = await runAstraDeepReasoningPlanner({
        prompt: subject,
        deepThinking: true,
        preferHd: true,
      });
      assert.equal(bp.stages.length, 12, `Expected 12 reasoning stages, got ${bp.stages.length}`);
      assert.ok(bp.optimizedPrompt.length >= 80, "Expected non-trivial optimized prompt");
      assert.ok(bp.optimizedPrompt.length <= 750, "Optimized prompt should stay concise");
      assert.ok(bp.mainAssembly.length >= 1, "Expected main assembly");
      assert.ok(bp.surfaceMaterials.length >= 1, "Expected PBR surface materials");

      // High budget check
      const connHigh = makeMockConn("credit-test-user", TRIPO_MCP_SERVER_URL);
      const optsHigh = buildTripoModelOptions({
        conn: connHigh,
        blueprint: bp,
        mode: bp.recommendedMode,
      });
      assert.ok(optsHigh.options.length >= 2);
      assert.ok(optsHigh.options.every((o) => o.costSource === "policy_reference"));
      assert.equal(optsHigh.recommendedOption?.affordable, true);

      // Low budget check
      const connLow = makeMockConn("credit-test-low", TRIPO_MCP_SERVER_URL);
      connLow.balance.availableCredits = 5;
      const optsLow = buildTripoModelOptions({
        conn: connLow,
        blueprint: bp,
        mode: bp.recommendedMode,
      });
      assert.equal(
        optsLow.options.every((o) => !o.affordable || o.estimatedCredits <= 5),
        true
      );
      console.log(
        `      mode=${bp.recommendedMode} model=${bp.reasoningModel} chars=${bp.optimizedPrompt.length} rec=${optsHigh.recommendedOption?.id}`
      );
    });
  }

  console.log(`\n=== Result: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
