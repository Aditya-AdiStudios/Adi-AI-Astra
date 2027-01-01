import {
  TRIPO_PRICING_POLICY_SOURCE_URL,
  TRIPO_PRICING_POLICY_VERIFIED_AT,
  type DeepReasoningBlueprint,
  type StoredTripoMcpConnection,
  type TripoMcpToolInfo,
  type TripoModelOption,
  type TripoPricingModelKey,
} from "./types.js";
import { computeMonthlyCreditsUsed, getVerifiedMonthlyAllowance } from "./tripoMcpVault.js";

/**
 * Verified current Tripo Studio standard generation pricing (credits) from tripo3d.ai/pricing.
 * Tagged strictly as costSource: "policy_reference" and isGuaranteedQuote: false unless the
 * connected Tripo MCP server returns a live per-job quote.
 */
export const TRIPO_VERIFIED_POLICY_PRICING: Record<
  Exclude<TripoPricingModelKey, "unknown">,
  { credits: number; label: string; tier: TripoModelOption["tier"]; note: string }
> = {
  "h3.5-preview": {
    credits: 30,
    label: "H3.5 Preview",
    tier: "hd",
    note: `Tripo Studio policy reference (30 credits standard; add-ons may apply). Verified ${TRIPO_PRICING_POLICY_VERIFIED_AT.slice(0, 10)} at ${TRIPO_PRICING_POLICY_SOURCE_URL}. Not a live guaranteed quote.`,
  },
  "h3.1": {
    credits: 15,
    label: "H3.1",
    tier: "hd",
    note: `Tripo Studio policy reference (15 credits standard; H3.1/H3.0/H2.5). Verified ${TRIPO_PRICING_POLICY_VERIFIED_AT.slice(0, 10)} at ${TRIPO_PRICING_POLICY_SOURCE_URL}. Not a live guaranteed quote.`,
  },
  "smart-mesh-p1": {
    credits: 35,
    label: "Smart Mesh P1.0",
    tier: "smart_mesh",
    note: `Tripo Studio policy reference (35 credits standard generation). Verified ${TRIPO_PRICING_POLICY_VERIFIED_AT.slice(0, 10)} at ${TRIPO_PRICING_POLICY_SOURCE_URL}. Not a live guaranteed quote.`,
  },
  "smart-mesh-p2": {
    credits: 100,
    label: "Smart Mesh P2.0",
    tier: "smart_mesh",
    note: `Tripo Studio policy reference (100 credits standard generation). Verified ${TRIPO_PRICING_POLICY_VERIFIED_AT.slice(0, 10)} at ${TRIPO_PRICING_POLICY_SOURCE_URL}. Not a live guaranteed quote.`,
  },
  "mcp-default": {
    credits: 30,
    label: "Tripo Studio MCP Default",
    tier: "standard",
    note: `Conservative policy reference (30 credits, matching H3.5 Preview standard) used when Tripo MCP does not enumerate model versions or live quotes. Not a guaranteed quote.`,
  },
};

export function classifyTripoPricingKey(modelIdOrLabel: string): TripoPricingModelKey {
  const s = String(modelIdOrLabel || "").toLowerCase().trim();
  if (!s || s === "default-mcp-model") return "mcp-default";
  // Order specific checks before generic ones
  if (/(smart.?mesh.*p2|\bp2(?:\.0)?\b)/i.test(s)) return "smart-mesh-p2";
  if (/(smart.?mesh.*p1|\bp1(?:\.0)?\b)/i.test(s)) return "smart-mesh-p1";
  if (/h3\.5|v3\.5|3\.5.?preview/i.test(s)) return "h3.5-preview";
  if (/h3\.1|v3\.1|h3\.0|v3\.0|h2\.5|v2\.5/i.test(s)) return "h3.1";
  return "unknown";
}

export interface LiveMcpCostQuote {
  credits: number;
  timestamp: string;
  note: string;
}

/**
 * Extracts a live estimate if exposed directly on tool annotations/metadata.
 */
export function extractAnnotationCreditQuote(
  tool: TripoMcpToolInfo | null,
  modelId: string
): LiveMcpCostQuote | null {
  if (!tool?.annotations) return null;
  const ann = tool.annotations as Record<string, any>;
  const perModel = ann.creditCosts || ann.pricing || ann.estimated_credits_by_model;
  if (perModel && typeof perModel === "object" && modelId in perModel) {
    const val = Number(perModel[modelId]);
    if (Number.isFinite(val) && val >= 0) {
      return {
        credits: Math.round(val),
        timestamp: new Date().toISOString(),
        note: `Live credit estimate reported by Tripo MCP tool "${tool.name}" annotation.`,
      };
    }
  }
  const direct = ann.estimatedCredits ?? ann.estimated_credits ?? ann.credit_cost;
  if (typeof direct === "number" && Number.isFinite(direct) && direct >= 0) {
    return {
      credits: Math.round(direct),
      timestamp: new Date().toISOString(),
      note: `Live credit estimate reported by Tripo MCP tool "${tool.name}" annotation.`,
    };
  }
  return null;
}

export function resolveAuthoritativeModelCost(params: {
  modelId: string;
  tool: TripoMcpToolInfo | null;
  liveQuotes?: Record<string, LiveMcpCostQuote>;
}): {
  pricingKey: TripoPricingModelKey;
  tier: TripoModelOption["tier"];
  estimatedCredits: number;
  costSource: "mcp_live_estimate" | "policy_reference";
  estimateTimestamp: string;
  estimateNote: string;
  isGuaranteedQuote: boolean;
} {
  const { modelId, tool, liveQuotes } = params;
  const pricingKey = classifyTripoPricingKey(modelId);
  const policyEntry =
    pricingKey === "unknown"
      ? TRIPO_VERIFIED_POLICY_PRICING["mcp-default"]
      : TRIPO_VERIFIED_POLICY_PRICING[pricingKey];

  // 1. Prefer explicit live quote returned by an MCP estimate tool
  const liveToolQuote = liveQuotes?.[modelId] || extractAnnotationCreditQuote(tool, modelId);
  if (liveToolQuote && Number.isFinite(liveToolQuote.credits) && liveToolQuote.credits >= 0) {
    return {
      pricingKey,
      tier: policyEntry.tier,
      estimatedCredits: Math.round(liveToolQuote.credits),
      costSource: "mcp_live_estimate",
      estimateTimestamp: liveToolQuote.timestamp,
      estimateNote: liveToolQuote.note,
      isGuaranteedQuote: true,
    };
  }

  // 2. Fall back transparently to verified policy reference (never labeled as a guaranteed quote)
  return {
    pricingKey,
    tier: policyEntry.tier,
    estimatedCredits: policyEntry.credits,
    costSource: "policy_reference",
    estimateTimestamp: TRIPO_PRICING_POLICY_VERIFIED_AT,
    estimateNote:
      pricingKey === "unknown"
        ? `Unrecognized model "${modelId}" — using conservative policy reference (${policyEntry.credits} credits). Not a guaranteed quote; confirm actual pricing inside Tripo Studio.`
        : policyEntry.note,
    isGuaranteedQuote: false,
  };
}

export function findEstimateTool(tools: TripoMcpToolInfo[]): TripoMcpToolInfo | null {
  return (
    tools.find(
      (t) =>
        (t.capabilityTags.includes("billing") || /estimate|quote|price|cost/i.test(t.name)) &&
        /(estimate|quote|price|cost|credit)/i.test(t.name) &&
        !/(balance|wallet|history|invoice|buy|purchase)/i.test(t.name)
    ) || null
  );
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
    tools.find(
      (t) =>
        /generate|create|model|3d/i.test(t.name) &&
        !/list|get|status|cancel|export|download|upload|balance|credit|delete|estimate|quote/i.test(
          t.name
        )
    ) ||
    null
  );
}

export function findTaskStatusTool(tools: TripoMcpToolInfo[]): TripoMcpToolInfo | null {
  return (
    tools.find(
      (t) =>
        t.capabilityTags.includes("task_monitoring") && !/cancel|delete|list/i.test(t.name)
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

/**
 * Inspects actual connected MCP generation tool schemas to inform prompt optimization.
 */
export function inspectTripoToolInputCapabilities(tool: TripoMcpToolInfo | null): {
  toolName: string | null;
  promptMaxLength: number | null;
  supportsNegativePrompt: boolean;
  supportsImageTo3D: boolean;
  supportsModelSelection: boolean;
  supportsTextureToggle: boolean;
  supportedFormats: string[];
} {
  if (!tool) {
    return {
      toolName: null,
      promptMaxLength: null,
      supportsNegativePrompt: false,
      supportsImageTo3D: false,
      supportsModelSelection: false,
      supportsTextureToggle: false,
      supportedFormats: [],
    };
  }
  const props = tool.inputSchema?.properties || {};
  let promptMaxLength: number | null = null;
  let supportsNegativePrompt = false;
  let supportsImageTo3D = tool.capabilityTags.includes("image_to_3d");
  let supportsModelSelection = false;
  let supportsTextureToggle = false;
  const supportedFormats: string[] = [];

  for (const [key, prop] of Object.entries(props)) {
    const k = key.toLowerCase();
    if (/(^prompt$|text_?prompt|description|query)/.test(k) && !/neg/.test(k)) {
      if (typeof prop?.maxLength === "number" && prop.maxLength > 0) {
        promptMaxLength = prop.maxLength;
      }
    }
    if (/negative/.test(k)) supportsNegativePrompt = true;
    if (/(image_?url|image|input_?image|photo|file_?url)/.test(k)) supportsImageTo3D = true;
    if (/(model|version|engine|variant)/.test(k)) supportsModelSelection = true;
    if (/(texture|enable_?texture|pbr)/.test(k)) supportsTextureToggle = true;
    if (/(format|output_?format|export_?format)/.test(k) && Array.isArray(prop?.enum)) {
      for (const v of prop.enum) supportedFormats.push(String(v).toLowerCase());
    }
  }

  return {
    toolName: tool.name,
    promptMaxLength,
    supportsNegativePrompt,
    supportsImageTo3D,
    supportsModelSelection,
    supportsTextureToggle,
    supportedFormats,
  };
}

export function buildTripoModelOptions(params: {
  conn: StoredTripoMcpConnection;
  blueprint: DeepReasoningBlueprint;
  mode: "text-to-3d" | "image-to-3d" | "hd-model" | "smart-mesh";
  userWantsSmartMesh?: boolean;
  liveQuotes?: Record<string, LiveMcpCostQuote>;
}): {
  options: TripoModelOption[];
  recommendedOption: TripoModelOption | null;
  verifiedBalance: number | null;
  monthlyAllowance: number | null;
  monthlyUsedEstimate: number;
  estimatedRemaining: number | null;
  toolFound: boolean;
} {
  const { conn, blueprint, mode, userWantsSmartMesh, liveQuotes } = params;
  const tools = conn.discoveredTools || [];
  const genTool = findGenerationTool(tools, mode);
  const monthlyAllowance = getVerifiedMonthlyAllowance(conn);
  const monthlyUsedEstimate = computeMonthlyCreditsUsed(conn.usageHistory || []);
  const verifiedBalance = conn.balance?.verified ? conn.balance.availableCredits : null;

  const exposedModels = conn.capabilities?.exposedModels || [];
  const options: TripoModelOption[] = [];

  const pushModelOption = (id: string, labelOverride?: string, descriptionOverride?: string) => {
    const cost = resolveAuthoritativeModelCost({ modelId: id, tool: genTool, liveQuotes });
    const affordable =
      verifiedBalance !== null ? verifiedBalance >= cost.estimatedCredits : null;
    const costTag =
      cost.costSource === "mcp_live_estimate"
        ? `Live MCP estimate: ${cost.estimatedCredits} credits.`
        : `Policy reference estimate (~${cost.estimatedCredits} credits; not a live quote).`;

    options.push({
      id,
      label:
        labelOverride ||
        (cost.pricingKey !== "unknown" && cost.pricingKey !== "mcp-default"
          ? `${TRIPO_VERIFIED_POLICY_PRICING[cost.pricingKey].label} (${id})`
          : id),
      description:
        descriptionOverride ||
        (cost.tier === "hd"
          ? "High-detail realistic mesh generation exposed by your Tripo Studio account."
          : cost.tier === "smart_mesh"
          ? "Clean topology / game-ready Smart Mesh option."
          : "Standard Tripo Studio generation model."),
      pricingKey: cost.pricingKey,
      tier: cost.tier,
      estimatedCredits: cost.estimatedCredits,
      costSource: cost.costSource,
      estimateTimestamp: cost.estimateTimestamp,
      estimateNote: cost.estimateNote,
      isGuaranteedQuote: cost.isGuaranteedQuote,
      available: Boolean(genTool),
      affordable,
      recommended: false,
      reason:
        affordable === false
          ? `Estimated cost (${cost.estimatedCredits} credits) exceeds verified balance (${verifiedBalance} credits). ${costTag}`
          : affordable === true
          ? `Fits verified balance (${verifiedBalance} credits). ${costTag}`
          : `Account balance is unverified — check remaining credits in Tripo Studio before confirming. ${costTag}`,
      toolName: genTool?.name,
    });
  };

  if (exposedModels.length > 0) {
    for (const modelName of exposedModels) {
      pushModelOption(modelName);
    }
  } else if (genTool) {
    pushModelOption(
      "default-mcp-model",
      `Tripo Studio Default (${genTool.name})`,
      genTool.description?.slice(0, 140) ||
        "Uses the default generation model configured by Tripo Studio MCP for your account."
    );
  }

  // Quality-first selection logic respecting verified balance when available
  let recommendedOption: TripoModelOption | null = null;
  if (options.length > 0) {
    const knownAffordable = options.filter((o) => o.available && o.affordable !== false);
    const pool = knownAffordable.length > 0 ? knownAffordable : options;

    if (userWantsSmartMesh || blueprint.recommendedMode === "smart-mesh") {
      recommendedOption =
        pool.find((o) => o.pricingKey === "smart-mesh-p1") ||
        pool.find((o) => o.tier === "smart_mesh") ||
        pool[0];
    } else if (
      blueprint.domainType === "mechanical" ||
      blueprint.domainType === "architectural" ||
      conn.settings?.preferHdForRealistic !== false
    ) {
      recommendedOption =
        pool.find((o) => o.pricingKey === "h3.5-preview") ||
        pool.find((o) => o.pricingKey === "h3.1") ||
        pool.find((o) => o.tier === "hd") ||
        pool[0];
    } else {
      recommendedOption = pool.find((o) => o.tier === "hd") || pool[0];
    }

    for (const o of options) {
      if (recommendedOption && o.id === recommendedOption.id) {
        o.recommended = true;
        if (
          options.some((x) => x.pricingKey === "h3.5-preview" && x.affordable === false) &&
          o.pricingKey !== "h3.5-preview"
        ) {
          o.reason = `Selected ${o.label} because H3.5 Preview exceeds your verified balance (${verifiedBalance} credits).`;
        } else if (o.pricingKey === "h3.5-preview") {
          o.reason = `Highest-detail HD option (${o.estimatedCredits} credits ${
            o.costSource === "mcp_live_estimate" ? "live MCP estimate" : "policy ref"
          }).`;
        } else if (o.pricingKey === "h3.1") {
          o.reason = `Strong HD detail-to-credit value (${o.estimatedCredits} credits ${
            o.costSource === "mcp_live_estimate" ? "live MCP estimate" : "policy ref"
          }).`;
        }
      }
    }
  }

  // Only compute remaining balance when balance is verified by Tripo
  const estimatedRemaining =
    verifiedBalance !== null && recommendedOption
      ? Math.max(0, verifiedBalance - recommendedOption.estimatedCredits)
      : null;

  return {
    options,
    recommendedOption,
    verifiedBalance,
    monthlyAllowance,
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
      const maxLen = typeof prop.maxLength === "number" && prop.maxLength > 0 ? prop.maxLength : null;
      args[key] = maxLen ? inputs.prompt.slice(0, maxLen) : inputs.prompt;
    } else if (inputs.negativePrompt && /negative/.test(k)) {
      args[key] = inputs.negativePrompt;
    } else if (inputs.imageUrl && /(image_?url|image|input_?image|photo|file_?url)/.test(k)) {
      args[key] = inputs.imageUrl;
    } else if (
      inputs.model &&
      inputs.model !== "default-mcp-model" &&
      /(model|version|engine|variant)/.test(k)
    ) {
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
    } else if (
      typeof inputs.texture === "boolean" &&
      /(texture|enable_?texture|pbr)/.test(k) &&
      prop.type === "boolean"
    ) {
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

    if (obj.error || (obj.message && status === "failed")) {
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
    const m = parsed.text.match(
      /https?:\/\/[^\s"')>\]]+\.(?:glb|gltf|obj|fbx|usdz|stl|3mf)(?:\?[^\s"')>\]]*)?/i
    );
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
