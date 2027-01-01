/**
 * Production-fix verification suite for Tripo Studio MCP OAuth 2.1 + Deep Reasoning 3D integration.
 * Covers all 15 required scenarios using mocked Supabase + mocked Tripo MCP servers.
 * Spends ZERO Tripo Studio credits and performs NO live account mutations.
 */
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import type { SupabaseClient } from "@supabase/supabase-js";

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
  saveUserTripoConnection,
  getUserTripoConnection,
  deleteUserTripoConnection,
  claimTripoPlanIdOnce,
  resetTripoMcpVaultMemoryCache,
  setTripoVaultSupabaseClientForTests,
  getTripoPersistenceStatus,
  signTripoGenerationPlan,
  verifyTripoGenerationPlanToken,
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
  resolveAuthoritativeModelCost,
  TRIPO_VERIFIED_POLICY_PRICING,
  type LiveMcpCostQuote,
} from "../src/server/threeD/tripoMcp/tripoCreditManager.js";
import { runAstraDeepReasoningPlanner } from "../src/server/threeD/tripoMcp/astraDeepReasoning.js";
import { createTripoMcpRoutes } from "../src/server/threeD/tripoMcp/tripoMcpRoutes.js";
import { inspectTripoGeneratedModel } from "../src/server/threeD/tripoMcp/tripoVisualInspector.js";
import { getStored3DModelById } from "../src/server/threeD/threeDStorage.js";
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

/**
 * In-memory mock Supabase client faithfully implementing atomic row operations
 * across `adi_oauth_states` and `user_settings` to simulate multiple serverless instances.
 */
function createMockSupabase() {
  const oauthStates = new Map<string, Record<string, any>>();
  const userSettings = new Map<string, Record<string, any>>();
  let insertConflicts = 0;
  let atomicConsumeCount = 0;

  const client = {
    from(table: string) {
      if (table === "adi_oauth_states") {
        return {
          select(_cols?: string) {
            return {
              limit(_n: number) {
                return Promise.resolve({ data: Array.from(oauthStates.values()).slice(0, _n), error: null });
              },
            };
          },
          insert(row: Record<string, any>) {
            if (oauthStates.has(row.nonce)) {
              insertConflicts++;
              return Promise.resolve({ error: { message: "duplicate key value violates unique constraint", code: "23505" } });
            }
            oauthStates.set(row.nonce, { ...row });
            return Promise.resolve({ data: { ...row }, error: null });
          },
          update(patch: Record<string, any>) {
            const filters: Record<string, any> = {};
            const isNullCols: string[] = [];
            const gtFilters: Array<[string, number]> = [];
            const chain: any = {
              eq(col: string, val: any) {
                filters[col] = val;
                return chain;
              },
              is(col: string, val: any) {
                if (val === null) isNullCols.push(col);
                return chain;
              },
              gt(col: string, val: number) {
                gtFilters.push([col, val]);
                return chain;
              },
              select(_cols?: string) {
                return chain;
              },
              maybeSingle() {
                for (const [k, row] of oauthStates.entries()) {
                  let match = true;
                  for (const [col, val] of Object.entries(filters)) {
                    if (row[col] !== val) match = false;
                  }
                  for (const col of isNullCols) {
                    if (row[col] !== null && row[col] !== undefined) match = false;
                  }
                  for (const [col, val] of gtFilters) {
                    if (!(Number(row[col]) > Number(val))) match = false;
                  }
                  if (match) {
                    const updated = { ...row, ...patch };
                    oauthStates.set(k, updated);
                    atomicConsumeCount++;
                    return Promise.resolve({ data: updated, error: null });
                  }
                }
                return Promise.resolve({ data: null, error: null });
              },
            };
            return chain;
          },
        };
      }

      if (table === "user_settings") {
        return {
          select(_cols?: string) {
            const filters: Record<string, any> = {};
            const chain: any = {
              limit(_n: number) {
                return Promise.resolve({ data: Array.from(userSettings.values()).slice(0, _n), error: null });
              },
              eq(col: string, val: any) {
                filters[col] = val;
                return chain;
              },
              maybeSingle() {
                const key = filters.user_id;
                const row = key ? userSettings.get(key) || null : null;
                return Promise.resolve({ data: row ? { ...row } : null, error: null });
              },
            };
            return chain;
          },
          insert(row: Record<string, any>) {
            if (userSettings.has(row.user_id)) {
              insertConflicts++;
              return Promise.resolve({ error: { message: "duplicate key value violates unique constraint", code: "23505" } });
            }
            userSettings.set(row.user_id, { ...row });
            return Promise.resolve({ data: { ...row }, error: null });
          },
          upsert(row: Record<string, any>, _opts?: any) {
            userSettings.set(row.user_id, { ...row });
            return Promise.resolve({ data: { ...row }, error: null });
          },
          delete() {
            let targetKey = "";
            let returnedRow: Record<string, any> | null = null;
            let executed = false;
            const exec = () => {
              if (!executed) {
                executed = true;
                returnedRow = userSettings.get(targetKey) || null;
                userSettings.delete(targetKey);
              }
            };
            const chain: any = {
              eq(col: string, val: any) {
                if (col === "user_id") targetKey = val;
                return chain;
              },
              select(_cols?: string) {
                return chain;
              },
              maybeSingle() {
                exec();
                return Promise.resolve({ data: returnedRow, error: null });
              },
              then(onFulfilled: any, onRejected: any) {
                exec();
                return Promise.resolve({ error: null }).then(onFulfilled, onRejected);
              },
            };
            return chain;
          },
        };
      }

      throw new Error(`Unexpected mock Supabase table: ${table}`);
    },
  };

  return {
    client: client as unknown as SupabaseClient,
    oauthStates,
    userSettings,
    getStats: () => ({ insertConflicts, atomicConsumeCount }),
  };
}

/**
 * Generates a valid minimal glTF 2.0 binary (GLB) containing 1 mesh and 8 vertices (cube corners).
 */
function buildMinimalValidGlb(): Buffer {
  // 8 vertices (x,y,z float32) = 96 bytes
  const positions = new Float32Array([
    0, 0, 0,
    1, 0, 0,
    1, 1, 0,
    0, 1, 0,
    0, 0, 1,
    1, 0, 1,
    1, 1, 1,
    0, 1, 1,
  ]);
  const binRaw = Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength);
  const binPad = (4 - (binRaw.length % 4)) % 4;
  const binBuf = Buffer.concat([binRaw, Buffer.alloc(binPad, 0x00)]);

  const gltfJson = {
    asset: { version: "2.0", generator: "tripo-mcp-test" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "TestCube" }],
    meshes: [
      {
        name: "TestCube",
        primitives: [{ attributes: { POSITION: 0 }, mode: 4 }],
      },
    ],
    buffers: [{ byteLength: binBuf.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: binRaw.length, target: 34962 }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 8,
        type: "VEC3",
        min: [0, 0, 0],
        max: [1, 1, 1],
      },
    ],
  };
  const jsonRaw = Buffer.from(JSON.stringify(gltfJson), "utf8");
  const jsonPad = (4 - (jsonRaw.length % 4)) % 4;
  const jsonBuf = Buffer.concat([jsonRaw, Buffer.alloc(jsonPad, 0x20)]);

  const totalLength = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const out = Buffer.alloc(totalLength);
  out.writeUInt32LE(0x46546c67, 0); // "glTF"
  out.writeUInt32LE(2, 4); // version 2
  out.writeUInt32LE(totalLength, 8);
  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16); // "JSON"
  jsonBuf.copy(out, 20);
  const binHeaderOffset = 20 + jsonBuf.length;
  out.writeUInt32LE(binBuf.length, binHeaderOffset);
  out.writeUInt32LE(0x004e4942, binHeaderOffset + 4); // "BIN\0"
  binBuf.copy(out, binHeaderOffset + 8);
  return out;
}

function makeMockConn(
  userId: string,
  mcpServerUrl: string,
  options?: { verifiedBalance?: number | null; tools?: TripoMcpToolInfo[] }
): StoredTripoMcpConnection {
  const tools: TripoMcpToolInfo[] = options?.tools || [
    {
      name: "text_to_3d",
      description: "Generate HD 3D model from text prompt",
      capabilityTags: ["text_to_3d", "hd_model"],
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string", maxLength: 320 },
          model: { type: "string", enum: ["h3.5-preview", "h3.1", "smart-mesh-p1", "smart-mesh-p2"] },
          texture: { type: "boolean" },
        },
        required: ["prompt"],
      },
    },
    {
      name: "get_task_status",
      description: "Get task status by ID",
      capabilityTags: ["task_monitoring"],
      inputSchema: {
        type: "object",
        properties: { task_id: { type: "string" } },
        required: ["task_id"],
      },
    },
  ];
  const hasVerified = options?.verifiedBalance !== undefined && options?.verifiedBalance !== null;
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
    balance: hasVerified
      ? {
          verified: true,
          availableCredits: options!.verifiedBalance!,
          monthlyAllowance: options!.verifiedBalance! >= 200 ? 200 : null,
          source: "mcp_tool",
        }
      : {
          verified: false,
          availableCredits: null,
          monthlyAllowance: null,
          source: "unavailable",
        },
    settings: defaultSpendingSettings(),
    usageHistory: [],
    updatedAt: Date.now(),
  };
}

async function main() {
  console.log("=== Tripo Studio MCP Production-Fix Verification Suite (15 Scenarios) ===\n");
  const mockDb = createMockSupabase();
  setTripoVaultSupabaseClientForTests(mockDb.client);
  process.env.ADI_3D_ALLOW_LOCAL_TEST_URLS = "true";

  // Scenario 0 (Bonus live read-only check): RFC 9728 + RFC 8414 discovery
  let discovery: Awaited<ReturnType<typeof discoverTripoOAuthMetadata>> | null = null;
  await test("0. Live RFC 9728 + RFC 8414 OAuth metadata discovery", async () => {
    discovery = await discoverTripoOAuthMetadata(true);
    assert.equal(discovery.protectedResourceMetadata.resource, TRIPO_MCP_SERVER_URL);
    assert.equal(discovery.authServerMetadata.issuer, "https://oauth.tripo3d.ai");
    assert.ok(discovery.authServerMetadata.authorization_endpoint.startsWith("https://oauth.tripo3d.ai/"));
    assert.ok(discovery.authServerMetadata.token_endpoint.startsWith("https://oauth.tripo3d.ai/"));
    assert.ok(discovery.authServerMetadata.registration_endpoint?.startsWith("https://oauth.tripo3d.ai/"));
    assert.ok(discovery.authServerMetadata.code_challenge_methods_supported?.includes("S256"));
    const scopes = selectSupportedScopes(discovery);
    assert.ok(scopes.includes("asset:create") || scopes.includes("offline_access"));
    console.log(
      `      issuer=${discovery.authServerMetadata.issuer} scopes=${scopes.length} callback=${getTripoOAuthCallbackUrl()}`
    );
  });

  // Scenario 1: Cross-instance OAuth state persistence (Instance A creates, clears memory, Instance B consumes)
  await test("1. Durable OAuth state works across two separate simulated server instances", async () => {
    resetTripoMcpVaultMemoryCache();
    const created = await createTripoOAuthState({
      userId: "user-inst-a",
      codeVerifier: "pkce-verifier-cross-instance",
      redirectUri: "https://example.com/api/3d/tripo-mcp/oauth/callback",
      scopes: ["asset:read", "asset:create"],
      issuer: "https://oauth.tripo3d.ai",
      resource: TRIPO_MCP_SERVER_URL,
      tokenEndpointAuthMethod: "none",
      clientId: "cid-cross",
    });
    assert.ok(mockDb.oauthStates.size >= 1, "State must be stored in adi_oauth_states table");

    // Simulate brand-new serverless instance (Instance B) with completely empty RAM cache
    resetTripoMcpVaultMemoryCache();
    const consumed = await consumeTripoOAuthState(created.state, created.nonce);
    assert.ok(consumed, "Instance B must read and consume OAuth state persisted by Instance A");
    assert.equal(consumed!.userId, "user-inst-a");
    assert.equal(consumed!.codeVerifier, "pkce-verifier-cross-instance");
  });

  // Scenario 2: PKCE S256 validation
  await test("2. PKCE S256 authorize URL includes resource, state, code_challenge", () => {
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

    const parsed = parseCookieHeader("foo=bar; adi_tripo_oauth_nonce=abc%3D123; empty=");
    assert.equal(parsed.adi_tripo_oauth_nonce, "abc=123");
  });

  // Scenario 3: State replay rejection, wrong-nonce rejection, expired state rejection
  await test("3. OAuth state rejects wrong nonce, replay attacks, and expired states atomically", async () => {
    const s1 = await createTripoOAuthState({
      userId: "user-replay-1",
      codeVerifier: "ver-1",
      redirectUri: "https://example.com/cb",
      scopes: ["asset:read"],
      issuer: "https://oauth.tripo3d.ai",
      resource: TRIPO_MCP_SERVER_URL,
      tokenEndpointAuthMethod: "none",
      clientId: "cid-1",
    });
    // Wrong nonce consumes state and fails
    assert.equal(await consumeTripoOAuthState(s1.state, "wrong-nonce"), null);
    // Subsequent replay with real nonce MUST fail
    assert.equal(await consumeTripoOAuthState(s1.state, s1.nonce), null);

    // Concurrent replay test: only 1 of 2 callers may succeed
    const s2 = await createTripoOAuthState({
      userId: "user-replay-2",
      codeVerifier: "ver-2",
      redirectUri: "https://example.com/cb",
      scopes: ["asset:read"],
      issuer: "https://oauth.tripo3d.ai",
      resource: TRIPO_MCP_SERVER_URL,
      tokenEndpointAuthMethod: "none",
      clientId: "cid-2",
    });
    const [r1, r2] = await Promise.all([
      consumeTripoOAuthState(s2.state, s2.nonce),
      consumeTripoOAuthState(s2.state, s2.nonce),
    ]);
    const wins = [r1, r2].filter(Boolean).length;
    assert.equal(wins, 1, "Atomic state consumption must allow exactly ONE winner");

    // Expired state rejection
    const s3 = await createTripoOAuthState({
      userId: "user-expired",
      codeVerifier: "ver-3",
      redirectUri: "https://example.com/cb",
      scopes: ["asset:read"],
      issuer: "https://oauth.tripo3d.ai",
      resource: TRIPO_MCP_SERVER_URL,
      tokenEndpointAuthMethod: "none",
      clientId: "cid-3",
    });
    for (const [k, row] of mockDb.oauthStates.entries()) {
      if (row.user_id === "user-expired") {
        mockDb.oauthStates.set(k, { ...row, expires_at: Date.now() - 1000 });
      }
    }
    assert.equal(await consumeTripoOAuthState(s3.state, s3.nonce), null);
  });

  // Scenario 4: Encrypted token isolation across users + zero plaintext leakage
  await test("4. AES-256-GCM token encryption isolates AAD between users", () => {
    const secret = "tripo_access_token_sample_secret_value";
    const cipherA = encryptTripoToken("user-alpha", secret);
    assert.ok(!cipherA.includes(secret), "Ciphertext must not contain plaintext");
    assert.equal(decryptTripoToken("user-alpha", cipherA), secret);
    assert.equal(decryptTripoToken("user-beta", cipherA), null, "Cross-user decryption must fail");
  });

  // Scenarios 5, 6, 7: MCP initialize + tools/list (SSE) + tools/call (+ 404 reset)
  await test("5-7. Streamable HTTP MCP client handles initialize, tools/list SSE, tools/call & 404 reset", async () => {
    let seenSession = "";
    let force404Once = false;
    const mockTools = [
      {
        name: "text_to_3d",
        description: "Generate a 3D model from text prompt (GLB)",
        inputSchema: {
          type: "object",
          properties: {
            prompt: { type: "string" },
            model: { type: "string", enum: ["h3.5-preview", "h3.1", "smart-mesh-p1", "smart-mesh-p2"] },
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
          res.writeHead(200, { "Content-Type": "application/json", "Mcp-Session-Id": seenSession });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-03-26" } }));
          return;
        }
        if (body.method === "tools/list") {
          assert.equal(incomingSession, seenSession);
          res.writeHead(200, { "Content-Type": "text/event-stream" });
          res.write(`event: message\n`);
          res.write(`data: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: mockTools } })}\n\n`);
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
        res.end("unknown");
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

      force404Once = true;
      const callRes = await sendTripoMcpRpc({
        conn: mockConn,
        method: "tools/call",
        rpcParams: { name: "text_to_3d", arguments: { prompt: "jeep" } },
      });
      const text = callRes.result.content[0].text;
      const parsed = { text, json: JSON.parse(text) };
      assert.equal(extractTaskIdFromMcpResult(parsed), "tripo-task-999");
      assert.equal(extractDownloadUrlFromMcpResult(parsed).url, "https://cdn.tripo3d.ai/models/demo.glb");
    } finally {
      clearTripoMcpSession(testUserId);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  // Scenario 8: Actual model schema mapping (only declared keys, valid enums, maxLength slicing)
  await test("8. buildArgumentsForDiscoveredTool maps only declared keys, valid enums, and slices maxLength", () => {
    const tool: TripoMcpToolInfo = {
      name: "generate_mesh",
      description: "Generate 3D mesh from text prompt",
      capabilityTags: ["text_to_3d", "hd_model"],
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string", maxLength: 20 },
          model: { type: "string", enum: ["h3.5-preview", "h3.1"] },
          texture: { type: "boolean" },
        },
        required: ["prompt"],
      },
    };
    const found = findGenerationTool([tool], "hd-model");
    assert.equal(found?.name, "generate_mesh");

    const argsValid = buildArgumentsForDiscoveredTool(tool, {
      prompt: "A very long military jeep prompt that exceeds twenty chars",
      negativePrompt: "low poly",
      model: "h3.5-preview",
      texture: true,
      format: "glb",
    });
    assert.equal(String(argsValid.prompt).length, 20, "Prompt must respect schema maxLength");
    assert.equal(argsValid.model, "h3.5-preview");
    assert.equal(argsValid.texture, true);
    assert.equal("negativePrompt" in argsValid, false, "Must not invent undeclared keys");
    assert.equal("format" in argsValid, false, "Must not invent undeclared keys");

    const argsInvalidEnum = buildArgumentsForDiscoveredTool(tool, {
      prompt: "Jeep",
      model: "nonexistent-model-v99",
    });
    assert.equal("model" in argsInvalidEnum, false, "Must reject invalid enum values");
  });

  // Scenario 9: Model-specific verified Tripo pricing + live quote preference + unverified balance null
  await test("9. Verified model pricing (H3.1=15, H3.5=30, P1=35, P2=100), live quote preference, null unverified balance", async () => {
    assert.equal(TRIPO_VERIFIED_POLICY_PRICING["h3.1"].credits, 15);
    assert.equal(TRIPO_VERIFIED_POLICY_PRICING["h3.5-preview"].credits, 30);
    assert.equal(TRIPO_VERIFIED_POLICY_PRICING["smart-mesh-p1"].credits, 35);
    assert.equal(TRIPO_VERIFIED_POLICY_PRICING["smart-mesh-p2"].credits, 100);

    const bp = await runAstraDeepReasoningPlanner({
      prompt: "Detailed agricultural tractor with rubber tires and cab",
      deepThinking: false,
    });

    const connUnverified = makeMockConn("price-user-unverified", TRIPO_MCP_SERVER_URL, {
      verifiedBalance: null,
    });
    const optsUnverified = buildTripoModelOptions({
      conn: connUnverified,
      blueprint: bp,
      mode: "text-to-3d",
    });
    const h31 = optsUnverified.options.find((o) => o.id === "h3.1");
    const h35 = optsUnverified.options.find((o) => o.id === "h3.5-preview");
    const p1 = optsUnverified.options.find((o) => o.id === "smart-mesh-p1");
    const p2 = optsUnverified.options.find((o) => o.id === "smart-mesh-p2");
    assert.equal(h31?.estimatedCredits, 15);
    assert.equal(h35?.estimatedCredits, 30);
    assert.equal(p1?.estimatedCredits, 35);
    assert.equal(p2?.estimatedCredits, 100);
    assert.equal(h35?.costSource, "policy_reference");
    assert.equal(h35?.isGuaranteedQuote, false);
    assert.ok(h35?.estimateTimestamp, "Estimate must carry a timestamp");
    assert.equal(h35?.affordable, null, "Unverified balance must yield affordable=null (not fabricate 200)");

    // Live MCP quote MUST override policy reference
    const liveQuote: LiveMcpCostQuote = {
      credits: 24,
      timestamp: new Date().toISOString(),
      note: "Quoted by mock Tripo billing tool",
    };
    const resolved = resolveAuthoritativeModelCost({
      modelId: "h3.5-preview",
      tool: null,
      liveQuotes: { "h3.5-preview": liveQuote },
    });
    assert.equal(resolved.estimatedCredits, 24);
    assert.equal(resolved.costSource, "mcp_live_estimate");
    assert.equal(resolved.isGuaranteedQuote, true);
  });

  // Scenarios 10, 11, 12, 13: Full Express route test with mocked Tripo MCP server + real GLB download
  await test("10-13. Routes enforce signed plans, reject tampered credits/bypass/replays, poll task, download & store GLB with honest telemetry", async () => {
    const validGlb = buildMinimalValidGlb();
    let pollCount = 0;

    // Mock Tripo MCP + CDN HTTP server on loopback
    const mockTripoServer = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/models/mock-jeep.glb") {
        res.writeHead(200, { "Content-Type": "model/gltf-binary", "Content-Length": String(validGlb.length) });
        res.end(validGlb);
        return;
      }
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = JSON.parse(raw || "{}");
        if (body.method === "initialize") {
          res.writeHead(200, { "Content-Type": "application/json", "Mcp-Session-Id": "sess-e2e-1" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-03-26" } }));
          return;
        }
        if (body.method === "tools/call") {
          const toolName = body.params?.name;
          if (toolName === "text_to_3d") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: body.id,
                result: {
                  content: [{ type: "text", text: JSON.stringify({ task_id: "mock-task-777", status: "running" }) }],
                },
              })
            );
            return;
          }
          if (toolName === "get_task_status") {
            pollCount++;
            const addr = mockTripoServer.address() as { port: number };
            const donePayload =
              pollCount === 1
                ? { task_id: "mock-task-777", status: "running", progress: 45 }
                : {
                    task_id: "mock-task-777",
                    status: "completed",
                    progress: 100,
                    glb_url: `http://127.0.0.1:${addr.port}/models/mock-jeep.glb`,
                  };
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: body.id,
                result: { content: [{ type: "text", text: JSON.stringify(donePayload) }] },
              })
            );
            return;
          }
        }
        res.writeHead(400);
        res.end("bad mock rpc");
      });
    });

    await new Promise<void>((resolve) => mockTripoServer.listen(0, "127.0.0.1", resolve));
    const mockAddr = mockTripoServer.address() as { port: number };
    const testUserId = "e2e-mock-user-1";
    const conn = makeMockConn(testUserId, `http://127.0.0.1:${mockAddr.port}/mcp`, {
      verifiedBalance: 120,
    });
    conn.settings.maxCreditsPerJob = 50;
    await saveUserTripoConnection(conn);

    // Mount Express router with test auth resolver
    const app = express();
    app.use(express.json());
    app.use(
      createTripoMcpRoutes({
        testAuthResolver: async (req) => (req.headers["x-test-user"] ? String(req.headers["x-test-user"]) : null),
      })
    );
    const apiServer = http.createServer(app);
    await new Promise<void>((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
    const apiAddr = apiServer.address() as { port: number };
    const base = `http://127.0.0.1:${apiAddr.port}/api/3d/tripo-mcp`;
    const authHeaders = { "Content-Type": "application/json", "x-test-user": testUserId };

    try {
      // Unauthed requests still fail 401
      const unauth = await fetch(`${base}/status`);
      assert.equal(unauth.status, 401);

      // Bad callback HTML never 5xx
      const cbRes = await fetch(`${base}/oauth/callback?code=fake&state=invalid-state`);
      assert.ok(cbRes.status < 500);
      const cbHtml = await cbRes.text();
      assert.ok(cbHtml.includes("OAUTH_AUTH_ERROR"));
      assert.ok(cbHtml.includes('"provider":"tripo-mcp"'));

      // Call /plan (spends 0 credits, returns signed planToken)
      const planRes = await fetch(`${base}/plan`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ prompt: "Military Jeep", mode: "text-to-3d", deepThinking: false }),
      });
      assert.equal(planRes.status, 200);
      const plan = await planRes.json();
      assert.ok(plan.planToken, "Backend must return signed planToken");
      assert.equal(plan.blueprint.executionMode === "ai_single_pass" || plan.blueprint.executionMode === "deterministic_fallback", true);
      assert.equal(typeof plan.blueprint.aiCallCount, "number");

      // Scenario 11a: Missing/forged planToken rejected (403 INVALID_PLAN_SIGNATURE)
      const badSigRes = await fetch(`${base}/generate`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          planToken: `${plan.planToken}tampered`,
          prompt: "Military Jeep",
          optimizedPrompt: plan.blueprint.optimizedPrompt,
          mode: "text-to-3d",
          selectedModel: "h3.5-preview",
          estimatedCredits: 30,
          confirmed: true,
        }),
      });
      assert.equal(badSigRes.status, 403);
      assert.equal((await badSigRes.json()).code, "INVALID_PLAN_SIGNATURE");

      // Scenario 11b: Modified model ID not in signed plan rejected (403 INVALID_PLAN_MODEL)
      const badModelRes = await fetch(`${base}/generate`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          planToken: plan.planToken,
          prompt: "Military Jeep",
          optimizedPrompt: plan.blueprint.optimizedPrompt,
          mode: "text-to-3d",
          selectedModel: "unauthorized-ultra-model",
          estimatedCredits: 30,
          confirmed: true,
        }),
      });
      assert.equal(badModelRes.status, 403);
      assert.equal((await badModelRes.json()).code, "INVALID_PLAN_MODEL");

      // Scenario 10: Tampered frontend estimatedCredits rejected (400 CREDIT_ESTIMATE_TAMPERED)
      const tamperedRes = await fetch(`${base}/generate`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          planToken: plan.planToken,
          prompt: "Military Jeep",
          optimizedPrompt: plan.blueprint.optimizedPrompt,
          mode: "text-to-3d",
          selectedModel: "h3.5-preview",
          estimatedCredits: 1, // Tampered down from 30!
          confirmed: true,
        }),
      });
      assert.equal(tamperedRes.status, 400);
      assert.equal((await tamperedRes.json()).code, "CREDIT_ESTIMATE_TAMPERED");

      // Scenario 11c: Exceeding per-job credit limit rejected (403 JOB_CREDIT_LIMIT_EXCEEDED) — smart-mesh-p2 is 100 > 50
      const overLimitRes = await fetch(`${base}/generate`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          planToken: plan.planToken,
          prompt: "Military Jeep",
          optimizedPrompt: plan.blueprint.optimizedPrompt,
          mode: "text-to-3d",
          selectedModel: "smart-mesh-p2",
          estimatedCredits: 100,
          confirmed: true,
        }),
      });
      assert.equal(overLimitRes.status, 403);
      assert.equal((await overLimitRes.json()).code, "JOB_CREDIT_LIMIT_EXCEEDED");

      // Scenario 11d: Missing explicit confirmation rejected (403 CREDIT_CONFIRMATION_REQUIRED)
      const noConfirmRes = await fetch(`${base}/generate`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          planToken: plan.planToken,
          prompt: "Military Jeep",
          optimizedPrompt: plan.blueprint.optimizedPrompt,
          mode: "text-to-3d",
          selectedModel: "h3.5-preview",
          estimatedCredits: 30,
          confirmed: false,
        }),
      });
      assert.equal(noConfirmRes.status, 403);
      assert.equal((await noConfirmRes.json()).code, "CREDIT_CONFIRMATION_REQUIRED");

      // Valid confirmed generation succeeds
      const genRes = await fetch(`${base}/generate`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          planToken: plan.planToken,
          prompt: "Military Jeep",
          optimizedPrompt: plan.blueprint.optimizedPrompt,
          mode: "text-to-3d",
          selectedModel: "h3.5-preview",
          estimatedCredits: 30,
          confirmed: true,
        }),
      });
      assert.equal(genRes.status, 200);
      const genData = await genRes.json();
      assert.equal(genData.taskId, "mock-task-777");
      assert.equal(genData.authoritativeCredits, 30);

      // Scenario 11e: Duplicate replay of SAME planId rejected (409 DUPLICATE_GENERATION_REQUEST)
      const dupRes = await fetch(`${base}/generate`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          planToken: plan.planToken,
          prompt: "Military Jeep",
          optimizedPrompt: plan.blueprint.optimizedPrompt,
          mode: "text-to-3d",
          selectedModel: "h3.5-preview",
          estimatedCredits: 30,
          confirmed: true,
        }),
      });
      assert.equal(dupRes.status, 409);
      assert.equal((await dupRes.json()).code, "DUPLICATE_GENERATION_REQUEST");

      // Scenario 12: Task polling running -> completed
      const poll1 = await (await fetch(`${base}/tasks/mock-task-777`, { headers: authHeaders })).json();
      assert.equal(poll1.status, "running");

      const poll2Res = await fetch(`${base}/tasks/mock-task-777`, { headers: authHeaders });
      const poll2 = await poll2Res.json();
      assert.equal(
        poll2.status,
        "completed",
        `Expected completed poll, got HTTP ${poll2Res.status}: ${JSON.stringify(poll2)}`
      );
      assert.ok(poll2.modelRecord, "Completed task must download, validate, and store GLB modelRecord");

      // Scenario 13: Verify costTier, inspectionPassed=false, actual tool recorded, real vertex/mesh stats
      const rec = poll2.modelRecord;
      assert.equal(rec.pipelineTelemetry.costTier, "user-account-credits");
      assert.equal(rec.pipelineTelemetry.inspectionPassed, false, "Must NOT set inspectionPassed=true before real inspection");
      assert.equal(rec.pipelineTelemetry.semanticValidationPassed, false);
      assert.equal(rec.pipelineTelemetry.visionVerified, false);
      assert.equal(rec.pipelineTelemetry.qaStageStatus, "semantic_qa_unverified");
      assert.ok(
        rec.pipelineTelemetry.actualProvider.includes("text_to_3d") &&
          rec.pipelineTelemetry.toolsExecuted.some((t: any) => String(t.detail || "").includes("text_to_3d")),
        "Must record actual MCP tool executed in actualProvider and toolsExecuted detail"
      );
      assert.equal(rec.vertexCount, 8, "Must record real vertexCount from validated GLB");
      assert.equal(rec.pipelineTelemetry.componentCount, 1, "Must record real mesh/component count from GLB");

      // Scenario 15 (via /inspect route): No views => honest "unverified" persisted to model telemetry
      const inspectRes = await fetch(`${base}/inspect`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          modelId: rec.id,
          prompt: "Military Jeep",
          renderedViews: [],
        }),
      });
      assert.equal(inspectRes.status, 200);
      const inspectJson = await inspectRes.json();
      assert.equal(inspectJson.overallAssessment, "unverified");
      assert.equal(inspectJson.inspected, false);
      assert.equal(inspectJson.visionVerified, false);

      const storedAfter = await getStored3DModelById({ modelId: rec.id, userId: testUserId });
      if (storedAfter?.pipelineTelemetry) {
        assert.equal(storedAfter.pipelineTelemetry.inspectionPassed, false);
        assert.equal(storedAfter.pipelineTelemetry.visionVerified, false);
        assert.equal(storedAfter.pipelineTelemetry.qaStageStatus, "semantic_qa_unverified");
      }
    } finally {
      clearTripoMcpSession(testUserId);
      await deleteUserTripoConnection(testUserId).catch(() => {});
      await new Promise<void>((resolve) => apiServer.close(() => resolve()));
      await new Promise<void>((resolve) => mockTripoServer.close(() => resolve()));
    }
  });

  // Scenario 14: Supabase persistence + atomic plan claim + fail-closed prod guard
  await test("14. Supabase persistence, unique plan claim, and production fail-closed guard", async () => {
    // Save/load/delete user connection persisted in mock Supabase user_settings
    const conn = makeMockConn("persist-user-1", TRIPO_MCP_SERVER_URL, { verifiedBalance: 80 });
    await saveUserTripoConnection(conn);
    const loaded = await getUserTripoConnection("persist-user-1");
    assert.ok(loaded);
    assert.equal(loaded!.balance.availableCredits, 80);
    await deleteUserTripoConnection("persist-user-1");
    assert.equal(await getUserTripoConnection("persist-user-1"), null);

    // Atomic single-claim planId
    const claimed1 = await claimTripoPlanIdOnce("persist-user-1", "plan-unique-xyz", Date.now() + 60_000);
    const claimed2 = await claimTripoPlanIdOnce("persist-user-1", "plan-unique-xyz", Date.now() + 60_000);
    assert.equal(claimed1, true);
    assert.equal(claimed2, false, "Duplicate planId claim must fail via unique PK conflict");

    // Verify signed plan rejects cross-user use
    const tok = signTripoGenerationPlan({
      planId: "p-cross",
      userId: "alice",
      mode: "text-to-3d",
      allowedModels: {
        "h3.5-preview": {
          pricingKey: "h3.5-preview",
          estimatedCredits: 30,
          costSource: "policy_reference",
          estimateTimestamp: new Date().toISOString(),
          toolName: "text_to_3d",
        },
      },
      maxCreditsPerJob: 150,
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000,
    });
    assert.ok(verifyTripoGenerationPlanToken(tok, "alice"));
    assert.equal(verifyTripoGenerationPlanToken(tok, "bob"), null);

    // Production fail-closed guard when Supabase is unconfigured
    const prevEnv = process.env.NODE_ENV;
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      setTripoVaultSupabaseClientForTests(null);
      process.env.NODE_ENV = "production";
      delete process.env.SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      const status = await getTripoPersistenceStatus();
      assert.equal(status.mode, "unconfigured");
      assert.equal(status.durable, false);
      await assert.rejects(
        () =>
          createTripoOAuthState({
            userId: "prod-fail-user",
            codeVerifier: "v",
            redirectUri: "https://example.com/cb",
            scopes: ["asset:read"],
            issuer: "https://oauth.tripo3d.ai",
            resource: TRIPO_MCP_SERVER_URL,
            tokenEndpointAuthMethod: "none",
            clientId: "cid",
          }),
        (err: any) => err?.statusCode === 503 && err?.code === "TRIPO_STORAGE_UNCONFIGURED"
      );
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevUrl !== undefined) process.env.SUPABASE_URL = prevUrl;
      if (prevKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
      setTripoVaultSupabaseClientForTests(mockDb.client);
    }
  });

  // Scenario 15 (unit): Visual inspector preserves "unverified" when no views or invalid data URI supplied
  await test("15. Visual inspector preserves unverified status when views are missing or unparseable", async () => {
    const empty = await inspectTripoGeneratedModel({
      prompt: "Tractor",
      renderedViews: [],
    });
    assert.equal(empty.overallAssessment, "unverified");
    assert.equal(empty.visionVerified, false);
    assert.equal(empty.inspected, false);

    const badUri = await inspectTripoGeneratedModel({
      prompt: "Tractor",
      renderedViews: [{ angle: "front", dataUri: "not-a-valid-data-uri" }],
    });
    assert.equal(badUri.overallAssessment, "unverified");
    assert.equal(badUri.visionVerified, false);
  });

  // Bonus: Verify honest single-pass vs deterministic fallback planner reporting
  await test("Bonus. Deep Reasoning Planner honestly reports executionMode, thinkingLevelUsed, aiCallCount", async () => {
    const bp = await runAstraDeepReasoningPlanner({
      prompt: "Astronomical refractor telescope on equatorial tripod mount",
      deepThinking: true,
      preferHd: true,
    });
    assert.equal(bp.stages.length, 12);
    assert.ok(bp.optimizedPrompt.length >= 40);
    if (bp.executionMode === "ai_single_pass") {
      assert.equal(bp.aiCallCount, 1);
      assert.equal(bp.thinkingLevelUsed, "high");
    } else {
      assert.equal(bp.executionMode, "deterministic_fallback");
      assert.equal(bp.aiCallCount, 0);
      assert.equal(bp.thinkingLevelUsed, "none");
    }
    console.log(
      `      exec=${bp.executionMode} thinking=${bp.thinkingLevelUsed} calls=${bp.aiCallCount} model=${bp.reasoningModel}`
    );
  });

  setTripoVaultSupabaseClientForTests(null);
  console.log(`\n=== Result: ${passed} passed, ${failed} failed ===`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
