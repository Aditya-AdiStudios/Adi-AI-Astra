import { ThinkingLevel, Type } from "@google/genai";
import { getAI, isModelExhausted, markModelCooldownFromError } from "../../core/aiClients.js";
import type { DeepReasoningBlueprint, TripoVisualInspectionReport } from "./types.js";

const VISION_MODELS = [
  "gemini-helium",
  "gemini-4-hydrogen",
  "gemini-3-flash-preview",
];

const INSPECTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    overallAssessment: {
      type: Type.STRING,
      description: "pass | needs_improvement",
    },
    summary: { type: Type.STRING },
    objectIdentity: { type: Type.STRING },
    silhouetteCheck: { type: Type.STRING },
    componentPresence: { type: Type.STRING },
    proportionsCheck: { type: Type.STRING },
    geometryQuality: { type: Type.STRING },
    surfaceAndMaterials: { type: Type.STRING },
    missingOrDisconnectedParts: { type: Type.ARRAY, items: { type: Type.STRING } },
    defects: { type: Type.ARRAY, items: { type: Type.STRING } },
    targetedImprovements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          action: { type: Type.STRING },
          reason: { type: Type.STRING },
          estimatedAdditionalCredits: { type: Type.NUMBER },
        },
        required: ["action", "reason", "estimatedAdditionalCredits"],
      },
    },
  },
  required: [
    "overallAssessment",
    "summary",
    "objectIdentity",
    "silhouetteCheck",
    "componentPresence",
    "proportionsCheck",
    "geometryQuality",
    "surfaceAndMaterials",
    "missingOrDisconnectedParts",
    "defects",
    "targetedImprovements",
  ],
};

/**
 * Performs qualitative visual inspection using Gemini Vision on rendered views.
 * Strictly avoids inventing arbitrary numerical quality scores and preserves
 * overallAssessment: "unverified" whenever views or Vision are unavailable.
 */
export async function inspectTripoGeneratedModel(params: {
  prompt: string;
  blueprint?: DeepReasoningBlueprint | null;
  renderedViews: Array<{ angle: string; dataUri: string }>;
  meshStats?: TripoVisualInspectionReport["meshStats"];
}): Promise<TripoVisualInspectionReport> {
  const validViews = (params.renderedViews || [])
    .filter((v) => typeof v.dataUri === "string" && v.dataUri.startsWith("data:image/"))
    .slice(0, 6);

  if (validViews.length === 0) {
    return {
      inspected: false,
      visionVerified: false,
      overallAssessment: "unverified",
      summary:
        "No rendered preview images were available for Gemini Vision inspection. Visual quality remains unverified.",
      objectIdentity: "Unverified (no preview views)",
      silhouetteCheck: "Unverified",
      componentPresence: "Unverified",
      proportionsCheck: "Unverified",
      geometryQuality: "Unverified",
      surfaceAndMaterials: "Unverified",
      missingOrDisconnectedParts: [],
      defects: [],
      targetedImprovements: [],
      viewsAnalyzed: [],
      meshStats: params.meshStats,
    };
  }

  const parts: any[] = [];
  for (const view of validViews) {
    const match = view.dataUri.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match) continue;
    parts.push({ text: `View angle: ${view.angle}` });
    parts.push({
      inlineData: {
        mimeType: match[1],
        data: match[2],
      },
    });
  }

  if (parts.length === 0) {
    return {
      inspected: false,
      visionVerified: false,
      overallAssessment: "unverified",
      summary: "Preview image payloads could not be parsed. Visual quality remains unverified.",
      objectIdentity: "Unverified",
      silhouetteCheck: "Unverified",
      componentPresence: "Unverified",
      proportionsCheck: "Unverified",
      geometryQuality: "Unverified",
      surfaceAndMaterials: "Unverified",
      missingOrDisconnectedParts: [],
      defects: [],
      targetedImprovements: [],
      viewsAnalyzed: [],
      meshStats: params.meshStats,
    };
  }

  const expectedParts = params.blueprint
    ? `Main assembly: ${params.blueprint.mainAssembly.join(", ")}. Secondary: ${params.blueprint.secondaryComponents.join(", ")}. Materials: ${params.blueprint.surfaceMaterials.join(", ")}.`
    : "Use the prompt to verify expected major components and materials.";

  const statsLine = params.meshStats
    ? `Mesh stats: format=${params.meshStats.format || "unknown"}, meshes=${params.meshStats.meshCount ?? "unknown"}, vertices=${params.meshStats.vertexCount ?? "unknown"}, hasTextures=${params.meshStats.hasTextures ?? "unknown"}.`
    : "";

  parts.push({
    text: `Inspect this generated 3D model against the user's request.
User request: "${params.prompt}"
${expectedParts}
${statsLine}

Evaluate strictly and honestly:
- Object identity
- Overall silhouette
- Main component presence
- Proportions
- Geometry quality (no melted, warped, or hollow artifacts)
- Surface & PBR material appearance
- Missing or disconnected parts
Do NOT invent numerical quality scores. Set overallAssessment to "pass" only if the model convincingly represents the requested object without serious defects; otherwise "needs_improvement". Any targeted improvement must include a plain reason and rough estimated additional Tripo credits (reference estimate only).`,
  });

  for (const model of VISION_MODELS) {
    if (isModelExhausted(model)) continue;
    try {
      const ai = getAI();
      const resp = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config: {
          responseMimeType: "application/json",
          responseSchema: INSPECTION_SCHEMA,
          ...(model.startsWith("gemini-4") || model === "gemini-helium"
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } }
            : { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM }, temperature: 0.15 }),
          maxOutputTokens: 1200,
        },
      });
      const text = (resp.text || "").trim();
      if (!text) continue;
      const parsed = JSON.parse(text);
      const improvements = Array.isArray(parsed.targetedImprovements)
        ? parsed.targetedImprovements.slice(0, 4).map((imp: any) => ({
            action: String(imp.action || ""),
            reason: String(imp.reason || ""),
            estimatedAdditionalCredits: Math.max(0, Number(imp.estimatedAdditionalCredits) || 15),
            requiresConfirmation: true as const,
          }))
        : [];
      return {
        inspected: true,
        visionVerified: true,
        visionModel: model,
        overallAssessment: parsed.overallAssessment === "pass" ? "pass" : "needs_improvement",
        summary: String(parsed.summary || ""),
        objectIdentity: String(parsed.objectIdentity || ""),
        silhouetteCheck: String(parsed.silhouetteCheck || ""),
        componentPresence: String(parsed.componentPresence || ""),
        proportionsCheck: String(parsed.proportionsCheck || ""),
        geometryQuality: String(parsed.geometryQuality || ""),
        surfaceAndMaterials: String(parsed.surfaceAndMaterials || ""),
        missingOrDisconnectedParts: Array.isArray(parsed.missingOrDisconnectedParts)
          ? parsed.missingOrDisconnectedParts.map(String)
          : [],
        defects: Array.isArray(parsed.defects) ? parsed.defects.map(String) : [],
        targetedImprovements: improvements,
        viewsAnalyzed: validViews.map((v) => v.angle),
        meshStats: params.meshStats,
      };
    } catch (err: any) {
      markModelCooldownFromError(model, err);
    }
  }

  return {
    inspected: false,
    visionVerified: false,
    overallAssessment: "unverified",
    summary:
      "Gemini Vision inspection was unavailable. Model binary was downloaded and technically validated; visual quality remains unverified.",
    objectIdentity: "Unverified (Vision unavailable)",
    silhouetteCheck: "Unverified",
    componentPresence: "Unverified",
    proportionsCheck: "Unverified",
    geometryQuality: "Unverified",
    surfaceAndMaterials: "Unverified",
    missingOrDisconnectedParts: [],
    defects: [],
    targetedImprovements: [],
    viewsAnalyzed: validViews.map((v) => v.angle),
    meshStats: params.meshStats,
  };
}
