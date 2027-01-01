import {
  TRIPO_MCP_FREE_MONTHLY_CREDITS,
  type DeepReasoningBlueprint,
  type StoredTripoMcpConnection,
  type TripoMcpToolInfo,
  type TripoModelOption,
} from "./types.js";
import { computeMonthlyCreditsUsed, getEffectiveMonthlyAllowance } from "./tripoMcpVault.js";

/**
 * Policy reference credit ranges ONLY used when Tripo MCP does not expose a live cost estimate.
 * Clearly tagged with costSource: "policy_reference" so UI never presents estimates as guaranteed quotes.
 */
function inferEstimatedCredits(tier: TripoModelOption["tier"], modelLabel: string): number {
  const lower = modelLabel.toLowerCase();
  if (lower.includes("3.5") || lower.includes("ultra") || tier === "hd") {
    return 30;
  }
  if (tier === "smart_mesh") {
    return 20;
  }
  return 20;
}

export function findGenerationTool(
  tools: TripoMcpToolInfo[],
  mode: "text-to-3d" | "image-to-3d" | "hd-model" | "smart-mesh"
): TripoMcpToolInfo | null {
  if (mode === "image-to-3d") {
    return (
      tools.find((t) => t.capabilityTags.includes("image_to_3d")) ||
      tools.find((t) => /image|photo|multiview/i.test(t.name)) ||
      null
    );
  }
  if (mode === "smart-mesh") {
    return (
      tools.find((t) => t.capabilityTags.includes("smart_mesh")) ||
      tools.find((t) => t.capabilityTags.includes("text_to_3d")) ||
      null
    );
  }
  return (
    tools.find((t) => t.capabilityTags.includes("text_to_3d")) ||
    tools.find((t) => /generate|create|model|3d/i.test(t.name) && !/list|get|status|cancel|export|download|upload|balance|credit|delete/i.test(t.name)) ||
    null
  );
}

export function findTaskStatusTool(tools: TripoMcpToolInfo[]): TripoMcpToolInfo | null {
  return (
    tools.find(
      (t) =>
        t.capabilityTags.includes("task_monitoring") &&
        !/cancel|delete|list/i.test(t.name)
    ) ||
    tools.find((t) => /(get|check|poll).*task|task.*(status|info|detail)/i.test(t.name)) ||
    null
  );
}

export function findTaskCancelTool(tools: TripoMcpToolInfo[]): TripoMcpToolInfo | null {
  return tools.find((t) => t.capabilityTags.includes("task_cancel")) || null;
}

export function findAssetListTool(tools: TripoMcpToolInfo[]): TripoMcpToolInfo | null {
  return tools.find((t) => t.capabilityTags.includes("asset_list")) || null;
}

export function findDownloadOrExportTool(tools: TripoMcpToolInfo[]): TripoMcpToolInfo | null {
  return (
    tools.find((t) => t.capabilityTags.includes("download")) ||
    tools.find((t) => t.capabilityTags.includes("export")) ||
    null
  );
}

export function buildTripoModelOptions(params: {
  conn: StoredTripoMcpConnection;
  blueprint: DeepReasoningBlueprint;
  mode: "text-to-3d" | "image-to-3d" | "hd-model" | "smart-mesh";
  userWantsSmartMesh?: boolean;
}): {
  options: TripoModelOption[];
  recommendedOption: TripoModelOption | null;
  verifiedBalance: number | null;
  monthlyAllowance: number;
  monthlyUsedEstimate: number;
  estimatedRemaining: number | null;
  toolFound: boolean;
} {
  const { conn, blueprint, mode, userWantsSmartMesh } = params;
  const tools = conn.discoveredTools || [];
  const genTool = findGenerationTool(tools, mode);
  const monthlyAllowance = getEffectiveMonthlyAllowance(conn);
  const monthlyUsedEstimate = computeMonthlyCreditsUsed(conn.usageHistory || []);
  const verifiedBalance = conn.balance?.verified ? conn.balance.availableCredits : null;
  const budgetCredits =
    verifiedBalance !== null
      ? verifiedBalance
      : Math.max(0, monthlyAllowance - monthlyUsedEstimate);

  const exposedModels = conn.capabilities?.exposedModels || [];
  const options: TripoModelOption[] = [];

  if (exposedModels.length > 0) {
    for (const modelName of exposedModels) {
      const lower = modelName.toLowerCase();
      const tier: TripoModelOption["tier"] =
        /h3\.5|h3\.1|hd|ultra|v3\.5|v3\.1/.test(lower)
          ? "hd"
          : /smart|low.?poly|p2|quad/.test(lower)
          ? "smart_mesh"
          : "standard";
      const est = inferEstimatedCredits(tier, modelName);
      const affordable = budgetCredits >= est;
      options.push({
        id: modelName,
        label: modelName,
        description:
          tier === "hd"
            ? "High-detail realistic mesh generation exposed by your Tripo Studio account."
            : tier === "smart_mesh"
            ? "Clean topology / game-ready Smart Mesh option."
            : "Standard Tripo Studio generation model.",
        tier,
        estimatedCredits: est,
        costSource: "policy_reference",
        available: Boolean(genTool),
        affordable,
        recommended: false,
        reason: affordable
          ? `Exposed by your connected account and fits remaining estimate (${budgetCredits} credits).`
          : `Estimated cost (${est} credits) exceeds available budget (${budgetCredits} credits).`,
        toolName: genTool?.name,
      });
    }
  } else if (genTool) {
    // Only expose honest runtime-tool option when server doesn't enumerate model enums
    const defaultEst = inferEstimatedCredits("standard", genTool.name);
    options.push({
      id: "default-mcp-model",
      label: `Tripo Studio Default (${genTool.name})`,
      description:
        genTool.description?.slice(0, 140) ||
        "Uses the default generation model configured by Tripo Studio MCP for your account.",
      tier: blueprint.domainType === "mechanical" ? "hd" : "standard",
      estimatedCredits: defaultEst,
      costSource: "policy_reference",
      available: true,
      affordable: budgetCredits >= defaultEst,
      recommended: true,
      reason:
        "Tripo MCP did not list explicit model version enums on this tool; using the server's default model. Confirm credit usage before running.",
      toolName: genTool.name,
    });
  }

  // Quality-first selection logic
  let recommendedOption: TripoModelOption | null = null;
  if (options.length > 0) {
    const affordable = options.filter((o) => o.available && o.affordable);
    const pool = affordable.length > 0 ? affordable : options;

    if (userWantsSmartMesh || blueprint.recommendedMode === "smart-mesh") {
      recommendedOption = pool.find((o) => o.tier === "smart_mesh") || pool[0];
    } else if (blueprint.domainType === "mechanical" || blueprint.domainType === "architectural" || conn.settings?.preferHdForRealistic !== false) {
      recommendedOption =
        pool.find((o) => /h3\.5/i.test(o.id)) ||
        pool.find((o) => /h3\.1/i.test(o.id)) ||
        pool.find((o) => o.tier === "hd") ||
        pool[0];
    } else {
      recommendedOption = pool.find((o) => o.tier === "hd") || pool[0];
    }

    for (const o of options) {
      if (recommendedOption && o.id === recommendedOption.id) {
        o.recommended = true;
        if (options.some((x) => /h3\.5/i.test(x.id) && !x.affordable) && !/h3\.5/i.test(o.id)) {
          o.reason = `Selected ${o.label} because H3.5 Preview exceeds your remaining credit estimate (${budgetCredits} credits).`;
        } else if (/h3\.5/i.test(o.id)) {
          o.reason = "Highest-detail HD option exposed by your Tripo Studio account within budget.";
        } else if (/h3\.1/i.test(o.id)) {
          o.reason = "Strong HD detail-to-credit value within your available Studio balance.";
        }
      }
    }
  }

  const estimatedRemaining =
    verifiedBalance !== null && recommendedOption
      ? Math.max(0, verifiedBalance - recommendedOption.estimatedCredits)
      : null;

  return {
    options,
    recommendedOption,
    verifiedBalance,
    monthlyAllowance: monthlyAllowance || TRIPO_MCP_FREE_MONTHLY_CREDITS,
    monthlyUsedEstimate,
    estimatedRemaining,
    toolFound: Boolean(genTool),
  };
}

/**
 * Safely maps Adi AI generation parameters onto the ACTUAL JSON Schema exposed by the
 * connected Tripo Studio MCP tool — never invents unsupported parameter keys.
 */
export function buildArgumentsForDiscoveredTool(
  tool: TripoMcpToolInfo,
  inputs: {
    prompt?: string;
    negativePrompt?: string;
    imageUrl?: string;
    model?: string;
    format?: string;
    taskId?: string;
    assetId?: string;
    texture?: boolean;
  }
): Record<string, unknown> {
  const props = tool.inputSchema?.properties || {};
  const args: Record<string, unknown> = {};

  for (const [key, prop] of Object.entries(props)) {
    const k = key.toLowerCase();
    if (inputs.prompt && /(^prompt$|text_?prompt|description|query)/.test(k) && !/neg/.test(k)) {
      args[key] = inputs.prompt;
    } else if (inputs.negativePrompt && /negative/.test(k)) {
      args[key] = inputs.negativePrompt;
    } else if (inputs.imageUrl && /(image_?url|image|input_?image|photo|file_?url)/.test(k)) {
      args[key] = inputs.imageUrl;
    } else if (inputs.model && inputs.model !== "default-mcp-model" && /(model|version|engine|variant)/.test(k)) {
      if (!Array.isArray(prop.enum) || prop.enum.includes(inputs.model)) {
        args[key] = inputs.model;
      }
    } else if (inputs.format && /(format|output_?format|export_?format)/.test(k)) {
      if (!Array.isArray(prop.enum) || prop.enum.includes(inputs.format)) {
        args[key] = inputs.format;
      }
    } else if (inputs.taskId && /(task_?id|job_?id|^id$)/.test(k)) {
      args[key] = inputs.taskId;
    } else if (inputs.assetId && /(asset_?id|model_?id|^id$)/.test(k)) {
      args[key] = inputs.assetId;
    } else if (typeof inputs.texture === "boolean" && /(texture|enable_?texture|pbr)/.test(k) && prop.type === "boolean") {
      args[key] = inputs.texture;
    }
  }

  return args;
}

export function extractTaskIdFromMcpResult(parsed: { text: string; json: any }): string | null {
  const obj = parsed.json && typeof parsed.json === "object" ? parsed.json : null;
  if (obj) {
    const candidates = [
      obj.task_id,
      obj.taskId,
      obj.job_id,
      obj.jobId,
      obj.id,
      obj.data?.task_id,
      obj.data?.taskId,
      obj.data?.id,
      obj.task?.id,
    ];
    for (const c of candidates) {
      if (typeof c === "string" && c.trim().length >= 4) return c.trim();
    }
  }
  const m = parsed.text.match(/(?:task[_\s-]?id|job[_\s-]?id)\s*[:=]\s*["']?([a-zA-Z0-9_-]{6,80})/i);
  return m ? m[1] : null;
}

export function extractDownloadUrlFromMcpResult(parsed: { text: string; json: any }): {
  url: string | null;
  status: string;
  progress: number | null;
  refundConfirmed: boolean;
  error?: string;
} {
  const obj = parsed.json && typeof parsed.json === "object" ? parsed.json : null;
  let status = "running";
  let progress: number | null = null;
  let url: string | null = null;
  let refundConfirmed = false;
  let error: string | undefined;

  if (obj) {
    const rawStatus = String(
      obj.status ?? obj.state ?? obj.data?.status ?? obj.task?.status ?? ""
    ).toLowerCase();
    if (/success|succeed|complete|done|finish/.test(rawStatus)) status = "completed";
    else if (/fail|error/.test(rawStatus)) status = "failed";
    else if (/cancel/.test(rawStatus)) status = "cancelled";
    else if (/queue|pend/.test(rawStatus)) status = "queued";
    else if (rawStatus) status = "running";

    const rawProg = obj.progress ?? obj.data?.progress ?? obj.percent;
    if (typeof rawProg === "number" && Number.isFinite(rawProg)) {
      progress = Math.max(0, Math.min(100, rawProg));
    }

    if (obj.refunded === true || obj.refund_confirmed === true || obj.data?.refunded === true) {
      refundConfirmed = true;
    }

    if (obj.error || obj.message && status === "failed") {
      error = String(obj.error?.message || obj.error || obj.message);
    }

    const urlCandidates = [
      obj.model_url,
      obj.modelUrl,
      obj.glb_url,
      obj.download_url,
      obj.downloadUrl,
      obj.url,
      obj.output?.model,
      obj.output?.pbr_model,
      obj.output?.base_model,
      obj.data?.output?.model,
      obj.data?.output?.pbr_model,
      obj.data?.model_url,
      obj.data?.download_url,
      obj.result?.model_url,
    ];
    for (const u of urlCandidates) {
      if (typeof u === "string" && /^https?:\/\//i.test(u.trim())) {
        url = u.trim();
        break;
      }
    }
  }

  if (!url && parsed.text) {
    const m = parsed.text.match(/https?:\/\/[^\s"')>\]]+\.(?:glb|gltf|obj|fbx|usdz|stl|3mf)(?:\?[^\s"')>\]]*)?/i);
    if (m) url = m[0];
  }

  if (status === "running" && parsed.text) {
    if (/refund(?:ed)?\s+(?:confirmed|complete|issued)/i.test(parsed.text)) {
      refundConfirmed = true;
    }
    if (/\b(?:completed|succeeded|finished|ready)\b/i.test(parsed.text) && url) {
      status = "completed";
    } else if (/\b(?:failed|error)\b/i.test(parsed.text) && !url) {
      status = "failed";
    }
  }

  return { url, status, progress, refundConfirmed, error };
}
