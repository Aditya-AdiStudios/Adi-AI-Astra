import type { ThreeDGenerationMode, ThreeDQualityLevel } from "./types.js";
import { assertSafeExternalAssetUrl } from "./meshValidation.js";

const TRIPO_API_BASE = "https://openapi.tripo3d.ai/v3";
// Verified Tripo v3 model versions: v3.1-20260211 (default), v3.5-20261108, P2-20260801
export const TRIPO_DEFAULT_MODEL_VERSION = "v3.1-20260211";
const TRIPO_RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

export function getTripoModelVersion(): string {
  const override = String(process.env.TRIPO_MODEL_VERSION || "").trim();
  if (override && /^[a-zA-Z0-9._-]+$/.test(override)) {
    return override;
  }
  return TRIPO_DEFAULT_MODEL_VERSION;
}

export function getTripoApiKey(): string {
  let val = String(process.env.TRIPO_API_KEY || "").trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  if (
    !val ||
    val.length < 12 ||
    /^(?:MY_|YOUR_|PLACEHOLDER|REPLACE|EXAMPLE|TEST_KEY|NONE|NULL|UNDEFINED)/i.test(val)
  ) {
    return "";
  }
  return val;
}

export function isTripoConfigured(): boolean {
  return Boolean(getTripoApiKey());
}

export interface TripoSubmitOptions {
  mode: ThreeDGenerationMode;
  prompt?: string;
  imageBase64?: string;
  imageExtension?: string;
  multiViewImages?: Partial<
    Record<"front" | "back" | "left" | "right", { base64: string; extension: string }>
  >;
  quality?: ThreeDQualityLevel;
  originalTaskId?: string;
}

export interface TripoSubmitResult {
  taskId: string;
  modelVersion: string;
  endpoint: string;
}

export interface TripoTaskStatusResult {
  taskId: string;
  status: "queued" | "running" | "success" | "failed";
  progress: number;
  primaryModelUrl?: string;
  renderedImageUrl?: string;
  error?: string;
  code?: string;
  statusCode?: number;
  retryable?: boolean;
}

function classifyTripoError(status: number, bodyText: string): { code: string; retryable: boolean; message: string } {
  let detail = bodyText.slice(0, 260);
  try {
    const parsed = JSON.parse(bodyText);
    detail = String(parsed?.message || parsed?.error?.message || parsed?.error || detail).slice(0, 260);
  } catch {}
  const isCredits =
    status === 402 || /insufficient|credit|balance|quota|billing|payment/i.test(detail);
  if (isCredits) {
    return {
      code: "INSUFFICIENT_CREDITS",
      retryable: false,
      message: `Tripo V3 credit/billing error (${status}): ${detail}. Top up your Tripo credits or switch providers.`,
    };
  }
  if (status === 401 || status === 403) {
    return {
      code: "AUTH_ERROR",
      retryable: false,
      message: `Tripo V3 authorization error (${status}): ${detail || "Invalid TRIPO_API_KEY"}. Verify TRIPO_API_KEY in environment secrets.`,
    };
  }
  if (status === 429) {
    return {
      code: "RATE_LIMITED",
      retryable: true,
      message: `Tripo V3 rate limit reached (${status}): ${detail}`,
    };
  }
  return {
    code: TRIPO_RETRYABLE_STATUSES.has(status) ? "TRANSIENT_UPSTREAM_ERROR" : "UPSTREAM_ERROR",
    retryable: TRIPO_RETRYABLE_STATUSES.has(status),
    message: `Tripo V3 error (${status}): ${detail}`,
  };
}

export async function submitTripoTask(options: TripoSubmitOptions): Promise<TripoSubmitResult> {
  const apiKey = getTripoApiKey();
  if (!apiKey) {
    const err: any = new Error("Tripo V3 requires TRIPO_API_KEY to be configured on the server.");
    err.statusCode = 503;
    err.code = "PROVIDER_NOT_CONFIGURED";
    err.retryable = false;
    throw err;
  }

  const modelVersion = getTripoModelVersion();
  const quality = options.quality || "high";
  const textureQuality = quality === "ultra" ? "HD" : "standard";
  const faceLimit = quality === "ultra" ? 120000 : quality === "high" ? 60000 : 30000;

  let endpoint = `${TRIPO_API_BASE}/generation/text-to-model`;
  let body: Record<string, unknown>;

  if (options.mode === "enhance-3d" && options.originalTaskId) {
    endpoint = `${TRIPO_API_BASE}/generation/texture-model`;
    body = {
      original_model_task_id: options.originalTaskId,
      texture: true,
      pbr: true,
      texture_quality: textureQuality,
    };
  } else if (options.multiViewImages && Object.keys(options.multiViewImages).length >= 2) {
    endpoint = `${TRIPO_API_BASE}/generation/multiview-to-model`;
    const files: Array<Record<string, string>> = [];
    for (const viewKey of ["front", "left", "back", "right"] as const) {
      const entry = options.multiViewImages[viewKey];
      if (entry) {
        files.push({ type: entry.extension || "png", data: entry.base64 });
      }
    }
    body = {
      files,
      model: modelVersion,
      pbr: true,
      texture: true,
      texture_quality: textureQuality,
      face_limit: faceLimit,
      output_format: "glb",
    };
  } else if (options.imageBase64) {
    endpoint = `${TRIPO_API_BASE}/generation/image-to-model`;
    body = {
      file: {
        type: options.imageExtension || "png",
        data: options.imageBase64,
      },
      model: modelVersion,
      pbr: true,
      texture: true,
      texture_quality: textureQuality,
      face_limit: faceLimit,
      output_format: "glb",
    };
  } else {
    const basePrompt = String(options.prompt || "").trim();
    const enhanced = basePrompt
      ? basePrompt.slice(0, 950)
      : "Detailed realistic 3D mechanical object with PBR textures";
    body = {
      prompt: enhanced,
      model: modelVersion,
      pbr: true,
      texture: true,
      texture_quality: textureQuality,
      face_limit: faceLimit,
      output_format: "glb",
    };
  }

  let lastErr: any = null;
  const maxAttempts = 3;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(25000),
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        const classified = classifyTripoError(response.status, errText);
        const err: any = new Error(classified.message);
        err.statusCode = response.status;
        err.code = classified.code;
        err.retryable = classified.retryable;
        if (!classified.retryable || attempt === maxAttempts - 1) {
          throw err;
        }
        lastErr = err;
        await new Promise((r) => setTimeout(r, 700 * Math.pow(2, attempt)));
        continue;
      }

      const data: any = await response.json();
      const taskId = data?.data?.task_id || data?.task_id;
      if (!taskId) {
        const err: any = new Error("Tripo V3 did not return a valid task_id.");
        err.statusCode = 502;
        err.code = "MALFORMED_PROVIDER_RESPONSE";
        err.retryable = false;
        throw err;
      }

      return {
        taskId: String(taskId),
        modelVersion,
        endpoint,
      };
    } catch (err: any) {
      if (err?.code === "AUTH_ERROR" || err?.code === "INSUFFICIENT_CREDITS" || err?.retryable === false) {
        throw err;
      }
      lastErr = err;
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt)));
        continue;
      }
    }
  }

  const finalErr: any = new Error(lastErr?.message || "Failed to submit Tripo V3 task.");
  finalErr.statusCode = lastErr?.statusCode || (lastErr?.name === "TimeoutError" ? 504 : 502);
  finalErr.code = lastErr?.code || "TRANSIENT_UPSTREAM_ERROR";
  finalErr.retryable = true;
  throw finalErr;
}

export async function pollTripoTask(taskId: string): Promise<TripoTaskStatusResult> {
  const apiKey = getTripoApiKey();
  if (!apiKey) {
    return {
      taskId,
      status: "failed",
      progress: 0,
      code: "PROVIDER_NOT_CONFIGURED",
      retryable: false,
      error: "Missing TRIPO_API_KEY on server.",
    };
  }

  let response: Response;
  try {
    response = await fetch(`${TRIPO_API_BASE}/tasks/${encodeURIComponent(taskId)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15000),
    });
  } catch (err: any) {
    const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError";
    return {
      taskId,
      status: "failed",
      progress: 0,
      code: isTimeout ? "PROVIDER_TIMEOUT" : "NETWORK_ERROR",
      statusCode: isTimeout ? 504 : 503,
      retryable: true,
      error: `Tripo V3 status transient error: ${err?.message || "Connection failed"}`,
    };
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    const classified = classifyTripoError(response.status, errText);
    return {
      taskId,
      status: "failed",
      progress: 0,
      code: classified.code,
      statusCode: response.status,
      retryable: classified.retryable,
      error: classified.message,
    };
  }

  const tripoData: any = await response.json();
  const rawStatus = String(tripoData?.data?.status || "").toLowerCase();
  const rawProgress = Number(tripoData?.data?.progress) || 0;
  const output = tripoData?.data?.output || {};

  if (rawStatus === "failed" || rawStatus === "cancelled" || rawStatus === "unknown") {
    return {
      taskId,
      status: "failed",
      progress: rawProgress,
      code: rawStatus === "cancelled" ? "PROVIDER_CANCELLED" : "PROVIDER_TASK_FAILED",
      retryable: false,
      error: tripoData?.data?.error || "Tripo V3 task failed.",
    };
  }

  if (rawStatus === "success") {
    const primaryModelUrl = output.pbr_model || output.model || output.base_model;
    if (primaryModelUrl) {
      assertSafeExternalAssetUrl(String(primaryModelUrl));
    }
    const renderedImageUrl = output.rendered_image ? String(output.rendered_image) : undefined;
    if (renderedImageUrl) {
      try {
        assertSafeExternalAssetUrl(renderedImageUrl);
      } catch {
        // Ignore unsafe optional preview URL
      }
    }
    return {
      taskId,
      status: primaryModelUrl ? "success" : "failed",
      progress: 100,
      primaryModelUrl: primaryModelUrl ? String(primaryModelUrl) : undefined,
      renderedImageUrl,
      code: primaryModelUrl ? undefined : "NO_OUTPUT_URL",
      retryable: false,
      error: primaryModelUrl ? undefined : "Tripo V3 succeeded but returned no model URL.",
    };
  }

  return {
    taskId,
    status: rawStatus === "queued" ? "queued" : "running",
    progress: rawProgress,
  };
}
