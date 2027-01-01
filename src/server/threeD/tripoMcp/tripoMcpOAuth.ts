import crypto from "node:crypto";
import {
  TRIPO_MCP_AUTH_RENEWAL_MS,
  TRIPO_MCP_FREE_MONTHLY_CREDITS,
  TRIPO_MCP_PROTECTED_RESOURCE_URL,
  TRIPO_MCP_SERVER_URL,
  type StoredTripoMcpConnection,
  type TripoAuthServerMetadata,
  type TripoOAuthDiscoveryResult,
  type TripoProtectedResourceMetadata,
} from "./types.js";
import {
  decryptDynamicClientSecret,
  decryptTripoToken,
  encryptTripoToken,
  getDynamicClientRecord,
  saveDynamicClientRecord,
  saveUserTripoConnection,
} from "./tripoMcpVault.js";

const DISCOVERY_TTL_MS = 60 * 60 * 1000;
const REQUESTED_SCOPE_PREFERENCE = [
  "asset:read",
  "asset:download",
  "asset:upload",
  "asset:create",
  "asset:edit",
  "task:read",
  "task:cancel",
  "billing:read",
  "offline_access",
];

let cachedDiscovery: TripoOAuthDiscoveryResult | null = null;

export function getAppBaseUrl(): string {
  const raw = String(process.env["APP_URL"] || "").trim();
  if (raw) return raw.replace(/\/+$/, "");
  const port = Number(process.env["PORT"] || 3000);
  return `http://localhost:${port}`;
}

export function getExpectedAppOrigin(): string {
  return new URL(getAppBaseUrl()).origin;
}

export function getTripoOAuthCallbackUrl(): string {
  return `${getAppBaseUrl()}/api/3d/tripo-mcp/oauth/callback`;
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function assertTrustedTripoHttpsUrl(rawUrl: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid ${label} URL returned by Tripo OAuth metadata.`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`${label} must use HTTPS.`);
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "tripo3d.ai" && !host.endsWith(".tripo3d.ai")) {
    throw new Error(`Refusing unexpected ${label} host: ${host}`);
  }
  return parsed.toString();
}

export async function discoverTripoOAuthMetadata(
  forceRefresh = false
): Promise<TripoOAuthDiscoveryResult> {
  if (!forceRefresh && cachedDiscovery && Date.now() - cachedDiscovery.discoveredAt < DISCOVERY_TTL_MS) {
    return cachedDiscovery;
  }

  const prmRes = await fetch(TRIPO_MCP_PROTECTED_RESOURCE_URL, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!prmRes.ok) {
    throw new Error(`Failed to fetch Tripo protected resource metadata (HTTP ${prmRes.status}).`);
  }
  const prm = (await prmRes.json()) as TripoProtectedResourceMetadata;
  if (!prm?.resource || !Array.isArray(prm.authorization_servers) || prm.authorization_servers.length === 0) {
    throw new Error("Tripo protected resource metadata is missing resource or authorization_servers.");
  }

  const authServerIssuer = assertTrustedTripoHttpsUrl(
    prm.authorization_servers[0],
    "authorization_server"
  ).replace(/\/+$/, "");

  const asmUrl = `${authServerIssuer}/.well-known/oauth-authorization-server`;
  const asmRes = await fetch(asmUrl, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!asmRes.ok) {
    throw new Error(`Failed to fetch Tripo OAuth authorization server metadata (HTTP ${asmRes.status}).`);
  }
  const asm = (await asmRes.json()) as TripoAuthServerMetadata;
  if (!asm?.authorization_endpoint || !asm?.token_endpoint) {
    throw new Error("Tripo OAuth server metadata is missing authorization_endpoint or token_endpoint.");
  }

  assertTrustedTripoHttpsUrl(asm.authorization_endpoint, "authorization_endpoint");
  assertTrustedTripoHttpsUrl(asm.token_endpoint, "token_endpoint");
  if (asm.registration_endpoint) {
    assertTrustedTripoHttpsUrl(asm.registration_endpoint, "registration_endpoint");
  }
  if (asm.revocation_endpoint) {
    assertTrustedTripoHttpsUrl(asm.revocation_endpoint, "revocation_endpoint");
  }

  const discovery: TripoOAuthDiscoveryResult = {
    mcpServerUrl: TRIPO_MCP_SERVER_URL,
    resource: prm.resource,
    protectedResourceMetadata: prm,
    authServerMetadata: asm,
    discoveredAt: Date.now(),
  };
  cachedDiscovery = discovery;
  return discovery;
}

export function selectSupportedScopes(discovery: TripoOAuthDiscoveryResult): string[] {
  const supported = new Set<string>([
    ...(discovery.protectedResourceMetadata.scopes_supported || []),
    ...(discovery.authServerMetadata.scopes_supported || []),
  ]);
  if (supported.size === 0) {
    return REQUESTED_SCOPE_PREFERENCE;
  }
  const picked = REQUESTED_SCOPE_PREFERENCE.filter((s) => supported.has(s));
  return picked.length > 0 ? picked : Array.from(supported).slice(0, 12);
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(48).toString("base64url");
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier, "utf8")
    .digest("base64url");
  return { codeVerifier, codeChallenge };
}

export async function ensureTripoDynamicClient(
  discovery: TripoOAuthDiscoveryResult,
  redirectUri: string
): Promise<{
  clientId: string;
  clientSecret?: string;
  tokenEndpointAuthMethod: "none" | "client_secret_post" | "client_secret_basic";
}> {
  const issuer = discovery.authServerMetadata.issuer;
  const cached = await getDynamicClientRecord(redirectUri, issuer);
  if (cached?.clientId) {
    return {
      clientId: cached.clientId,
      clientSecret: decryptDynamicClientSecret(cached),
      tokenEndpointAuthMethod: cached.tokenEndpointAuthMethod,
    };
  }

  const registrationEndpoint = discovery.authServerMetadata.registration_endpoint;
  if (!registrationEndpoint) {
    throw new Error("Tripo OAuth server metadata does not expose a dynamic client registration_endpoint.");
  }

  const authMethods = discovery.authServerMetadata.token_endpoint_auth_methods_supported || [];
  const preferredMethod: "none" | "client_secret_post" = authMethods.includes("none")
    ? "none"
    : "client_secret_post";

  const registerPayload = {
    client_name: "Adi AI Astra 3D Ultra",
    redirect_uris: [redirectUri],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: preferredMethod,
    scope: selectSupportedScopes(discovery).join(" "),
  };

  const res = await fetch(registrationEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(registerPayload),
    signal: AbortSignal.timeout(15_000),
  });

  const text = await res.text().catch(() => "");
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok || !data?.client_id) {
    throw new Error(
      `Tripo Dynamic Client Registration failed (HTTP ${res.status}): ${
        data?.error_description || data?.error || text.slice(0, 200) || "missing client_id"
      }`
    );
  }

  const method =
    data.token_endpoint_auth_method === "client_secret_basic" ||
    data.token_endpoint_auth_method === "client_secret_post" ||
    data.token_endpoint_auth_method === "none"
      ? data.token_endpoint_auth_method
      : data.client_secret
      ? "client_secret_post"
      : "none";

  await saveDynamicClientRecord({
    clientId: String(data.client_id),
    clientSecret: typeof data.client_secret === "string" ? data.client_secret : undefined,
    redirectUri,
    tokenEndpointAuthMethod: method,
    registeredAt: Date.now(),
    issuer,
  });

  return {
    clientId: String(data.client_id),
    clientSecret: typeof data.client_secret === "string" ? data.client_secret : undefined,
    tokenEndpointAuthMethod: method,
  };
}

export function buildTripoAuthorizeUrl(params: {
  discovery: TripoOAuthDiscoveryResult;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scopes: string[];
}): string {
  const url = new URL(params.discovery.authServerMetadata.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("scope", params.scopes.join(" "));
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("resource", params.discovery.resource);
  return url.toString();
}

export async function exchangeTripoAuthCode(params: {
  discovery: TripoOAuthDiscoveryResult;
  clientId: string;
  clientSecret?: string;
  tokenEndpointAuthMethod: "none" | "client_secret_post" | "client_secret_basic";
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<{
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  expiresIn?: number;
  scope?: string;
}> {
  const tokenEndpoint = assertTrustedTripoHttpsUrl(
    params.discovery.authServerMetadata.token_endpoint,
    "token_endpoint"
  );

  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
    resource: params.discovery.resource,
  });

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/x-www-form-urlencoded",
  };

  if (params.tokenEndpointAuthMethod === "client_secret_basic" && params.clientSecret) {
    const basic = Buffer.from(`${params.clientId}:${params.clientSecret}`, "utf8").toString("base64");
    headers.Authorization = `Basic ${basic}`;
  } else {
    form.set("client_id", params.clientId);
    if (params.tokenEndpointAuthMethod === "client_secret_post" && params.clientSecret) {
      form.set("client_secret", params.clientSecret);
    }
  }

  const res = await fetch(tokenEndpoint, {
    method: "POST",
    headers,
    body: form.toString(),
    signal: AbortSignal.timeout(15_000),
  });

  const rawText = await res.text().catch(() => "");
  let data: any = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (!res.ok || !data?.access_token) {
    throw new Error(
      `Tripo token exchange failed (HTTP ${res.status}): ${
        data?.error_description || data?.error || rawText.slice(0, 200) || "missing access_token"
      }`
    );
  }

  return {
    accessToken: String(data.access_token),
    refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : undefined,
    tokenType: String(data.token_type || "Bearer"),
    expiresIn: typeof data.expires_in === "number" ? data.expires_in : undefined,
    scope: typeof data.scope === "string" ? data.scope : undefined,
  };
}

export async function refreshTripoAccessToken(
  conn: StoredTripoMcpConnection
): Promise<StoredTripoMcpConnection> {
  const refreshToken = decryptTripoToken(conn.userId, conn.encryptedRefreshToken);
  if (!refreshToken) {
    conn.status = "expired";
    conn.lastError = "Tripo Studio refresh token is unavailable. Please reconnect your account.";
    await saveUserTripoConnection(conn);
    throw new Error(conn.lastError);
  }

  const discovery = await discoverTripoOAuthMetadata();
  const tokenEndpoint = assertTrustedTripoHttpsUrl(
    discovery.authServerMetadata.token_endpoint,
    "token_endpoint"
  );

  const clientSecret = decryptTripoToken(conn.userId, conn.encryptedClientSecret) || undefined;
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    resource: conn.resource || discovery.resource,
  });

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/x-www-form-urlencoded",
  };

  if (conn.tokenEndpointAuthMethod === "client_secret_basic" && clientSecret) {
    const basic = Buffer.from(`${conn.clientId}:${clientSecret}`, "utf8").toString("base64");
    headers.Authorization = `Basic ${basic}`;
  } else {
    form.set("client_id", conn.clientId);
    if (conn.tokenEndpointAuthMethod === "client_secret_post" && clientSecret) {
      form.set("client_secret", clientSecret);
    }
  }

  const res = await fetch(tokenEndpoint, {
    method: "POST",
    headers,
    body: form.toString(),
    signal: AbortSignal.timeout(15_000),
  });

  const rawText = await res.text().catch(() => "");
  let data: any = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (!res.ok || !data?.access_token) {
    const isRevoked = res.status === 400 || res.status === 401;
    conn.status = isRevoked ? "revoked" : "expired";
    conn.lastError =
      data?.error_description ||
      data?.error ||
      `Authorization refresh failed (HTTP ${res.status}). Please reauthorize Tripo Studio.`;
    await saveUserTripoConnection(conn);
    throw new Error(conn.lastError);
  }

  const now = Date.now();
  const updated: StoredTripoMcpConnection = {
    ...conn,
    status: "connected",
    encryptedAccessToken: encryptTripoToken(conn.userId, String(data.access_token)),
    encryptedRefreshToken:
      typeof data.refresh_token === "string"
        ? encryptTripoToken(conn.userId, data.refresh_token)
        : conn.encryptedRefreshToken,
    expiresAt: typeof data.expires_in === "number" ? now + data.expires_in * 1000 : undefined,
    renewalDueAt: conn.renewalDueAt || now + TRIPO_MCP_AUTH_RENEWAL_MS,
    lastError: undefined,
    balance: conn.balance || {
      verified: false,
      availableCredits: null,
      monthlyAllowance: TRIPO_MCP_FREE_MONTHLY_CREDITS,
      source: "unavailable",
    },
    updatedAt: now,
  };
  await saveUserTripoConnection(updated);
  return updated;
}

export async function revokeTripoTokens(conn: StoredTripoMcpConnection): Promise<void> {
  try {
    const discovery = await discoverTripoOAuthMetadata();
    const revokeUrl = discovery.authServerMetadata.revocation_endpoint;
    if (!revokeUrl) return;
    assertTrustedTripoHttpsUrl(revokeUrl, "revocation_endpoint");

    const clientSecret = decryptTripoToken(conn.userId, conn.encryptedClientSecret) || undefined;
    const tokens = [
      decryptTripoToken(conn.userId, conn.encryptedRefreshToken),
      decryptTripoToken(conn.userId, conn.encryptedAccessToken),
    ].filter((t): t is string => Boolean(t));

    for (const token of tokens) {
      const form = new URLSearchParams({ token, client_id: conn.clientId });
      if (clientSecret && conn.tokenEndpointAuthMethod === "client_secret_post") {
        form.set("client_secret", clientSecret);
      }
      const headers: Record<string, string> = {
        "Content-Type": "application/x-www-form-urlencoded",
      };
      if (clientSecret && conn.tokenEndpointAuthMethod === "client_secret_basic") {
        headers.Authorization = `Basic ${Buffer.from(`${conn.clientId}:${clientSecret}`).toString("base64")}`;
      }
      await fetch(revokeUrl, {
        method: "POST",
        headers,
        body: form.toString(),
        signal: AbortSignal.timeout(8_000),
      }).catch(() => {});
    }
  } catch {
    // Best-effort revocation; caller still removes local encrypted credentials
  }
}

export function renderTripoOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string
): string {
  const payload = success
    ? { type: "OAUTH_AUTH_SUCCESS", provider: "tripo-mcp" }
    : {
        type: "OAUTH_AUTH_ERROR",
        provider: "tripo-mcp",
        error: errorMessage || "Tripo Studio authorization failed.",
      };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const titleText = success
    ? "Tripo Studio Connected"
    : "Tripo Studio Connection Failed";
  const bodyText = success
    ? "Your Tripo Studio account has been connected. This window will close automatically."
    : errorMessage || "Authorization could not be completed. You can close this window and try again.";
  const safeBodyText = bodyText
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${titleText}</title>
    <style>
      body{font-family:system-ui,-apple-system,sans-serif;background:#0b101d;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}
      .card{max-width:400px;background:#111827;border:1px solid rgba(255,255,255,.12);border-radius:20px;padding:28px}
      h1{font-size:18px;margin:0 0 10px}
      p{font-size:13px;color:#94a3b8;line-height:1.5;margin:0}
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${titleText}</h1>
      <p>${safeBodyText}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(msg, window.location.origin);
            setTimeout(function () { window.close(); }, 300);
            return;
          }
        } catch (e) {}
        setTimeout(function () { window.location.href = '/'; }, 1200);
      })();
    </script>
  </body>
</html>`;
}
