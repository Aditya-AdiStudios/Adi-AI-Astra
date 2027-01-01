import { ThinkingLevel, Type } from "@google/genai";
import { getAI, isModelExhausted, markModelCooldownFromError } from "../../core/aiClients.js";
import { classifyObjectCategory } from "../tools/astraObjectTemplates.js";
import type { DeepReasoningBlueprint, DeepReasoningStage } from "./types.js";

/**
 * Valid, non-deprecated models ordered by reasoning strength (free/standard tier compatible first).
 * Paid-only models are intentionally excluded unless already verified available on the attached key.
 */
const DEEP_REASONING_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
];

const FAST_REASONING_MODELS = [
  "gemini-helium",
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-4-hydrogen",
];

const MODEL_AVAILABILITY_TTL_MS = 5 * 60 * 1000;
const MODELS_LIST_TIMEOUT_MS = 4_000;
const PLANNER_MODEL_TIMEOUT_MS = 25_000;
let cachedAvailableModels: { ids: Set<string>; checkedAt: number } | null = null;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function supportsHighThinking(model: string): boolean {
  return (
    model.startsWith("gemini-4") ||
    model === "gemini-helium" ||
    model.startsWith("gemini-3")
  );
}

function isGemini4OrHelium(model: string): boolean {
  return model.startsWith("gemini-4") || model === "gemini-helium";
}

/**
 * Checks actual Gemini model availability via ai.models.list() (cached 5 min).
 * Returns null if listing is unavailable or slow (e.g., restricted key or offline test),
 * allowing callers to try candidate models while reporting modelAvailabilityVerified: false.
 */
export async function checkAvailableGeminiModels(force = false): Promise<Set<string> | null> {
  if (
    !force &&
    cachedAvailableModels &&
    Date.now() - cachedAvailableModels.checkedAt < MODEL_AVAILABILITY_TTL_MS
  ) {
    return cachedAvailableModels.ids;
  }
  try {
    const ai = getAI();
    const ids = await withTimeout(
      (async () => {
        const listPager = await ai.models.list();
        const found = new Set<string>();
        let count = 0;
        for await (const m of listPager as AsyncIterable<{ name?: string }>) {
          const raw = String(m?.name || "").replace(/^models\//, "").trim();
          if (raw) found.add(raw);
          count++;
          if (count >= 250) break;
        }
        return found;
      })(),
      MODELS_LIST_TIMEOUT_MS,
      "Gemini models.list"
    );
    if (ids.size > 0) {
      cachedAvailableModels = { ids, checkedAt: Date.now() };
      return ids;
    }
  } catch {
    // Do not throw if models.list is blocked or times out; caller falls back to trying candidates directly
  }
  return null;
}

const DEEP_REASONING_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    category: { type: Type.STRING },
    domainType: {
      type: Type.STRING,
      description: "organic | mechanical | architectural | abstract",
    },
    realWorldStructure: { type: Type.STRING },
    overallProportions: { type: Type.STRING },
    mainAssembly: { type: Type.ARRAY, items: { type: Type.STRING } },
    secondaryComponents: { type: Type.ARRAY, items: { type: Type.STRING } },
    surfaceMaterials: { type: Type.ARRAY, items: { type: Type.STRING } },
    geometricCharacteristics: { type: Type.STRING },
    recommendedMode: {
      type: Type.STRING,
      description: "text-to-3d | image-to-3d | hd-model | smart-mesh",
    },
    optimizedPrompt: {
      type: Type.STRING,
      description:
        "Concise, high-impact natural-language 3D generation prompt prioritizing silhouette, key mechanical/organic components, and realistic PBR surface materials for Tripo Studio.",
    },
    negativeConstraints: { type: Type.STRING },
    validationNotes: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    "title",
    "category",
    "domainType",
    "realWorldStructure",
    "overallProportions",
    "mainAssembly",
    "secondaryComponents",
    "surfaceMaterials",
    "geometricCharacteristics",
    "recommendedMode",
    "optimizedPrompt",
    "negativeConstraints",
    "validationNotes",
  ],
};

function normalizeDomain(raw: string, prompt: string): DeepReasoningBlueprint["domainType"] {
  const s = `${raw} ${prompt}`.toLowerCase();
  if (/organic|human|character|animal|creature|dragon|bird|plant|tree|person|face|monster/.test(s)) {
    return "organic";
  }
  if (/building|house|temple|bridge|tower|castle|architecture|interior|room|gate|palace/.test(s)) {
    return "architectural";
  }
  if (/abstract|sculpture|geometric art|fractal|crystal|logo|totem/.test(s)) {
    return "abstract";
  }
  return "mechanical";
}

function buildAnalysisSections(input: {
  prompt: string;
  category: string;
  domainType: string;
  realWorldStructure: string;
  overallProportions: string;
  mainAssembly: string[];
  secondaryComponents: string[];
  surfaceMaterials: string[];
  geometricCharacteristics: string;
  recommendedMode: string;
  optimizedPrompt: string;
  validationNotes: string[];
  isFallback: boolean;
}): DeepReasoningStage[] {
  const st = input.isFallback ? "fallback" : "completed";
  return [
    { stage: 1, name: "Object Understanding", status: st, output: input.prompt.slice(0, 140) },
    { stage: 2, name: "Category Identification", status: st, output: input.category },
    { stage: 3, name: "Real-World Structure", status: st, output: input.realWorldStructure },
    { stage: 4, name: "Overall Proportions", status: st, output: input.overallProportions },
    { stage: 5, name: "Major Components", status: st, output: input.mainAssembly.join(", ") },
    { stage: 6, name: "Secondary Components", status: st, output: input.secondaryComponents.join(", ") },
    { stage: 7, name: "Surface Materials", status: st, output: input.surfaceMaterials.join(", ") },
    { stage: 8, name: "Geometric Characteristics", status: st, output: input.geometricCharacteristics },
    { stage: 9, name: "Domain Classification", status: st, output: input.domainType },
    { stage: 10, name: "Generation Mode Selection", status: st, output: input.recommendedMode },
    { stage: 11, name: "Prompt Optimization", status: st, output: input.optimizedPrompt },
    {
      stage: 12,
      name: "Pre-Flight Validation",
      status: st,
      output: input.validationNotes.join(" · ") || "Prompt validated.",
    },
  ];
}

function buildDeterministicFallbackBlueprint(params: {
  prompt: string;
  hasReferenceImage: boolean;
  deepThinking: boolean;
  maxPromptLength: number;
}): DeepReasoningBlueprint {
  const p = params.prompt.trim();
  const cat = classifyObjectCategory(p);
  const domainType = normalizeDomain(cat, p);
  const isJeep = /jeep|4x4|humvee|off-?road|wrangler|military\s*vehicle/i.test(p);
  const isTractor = /tractor|harvester|farm/i.test(p);
  const isDrone = /drone|quadcopter|uav/i.test(p);
  const isTelescope = /telescope|refractor|observatory/i.test(p);

  let mainAssembly = [
    "Primary core body/housing",
    "Structural base or frame",
    "Key functional attachments",
  ];
  let secondaryComponents = ["Fasteners and trim", "Recessed panel seams", "Surface accents and vents"];
  let surfaceMaterials = [
    "Brushed metal / painted shell",
    "Matte rubber/polymer grips",
    "Realistic roughness variation",
  ];
  const realWorldStructure =
    "Single cohesive standalone 3D asset with connected sub-assemblies and balanced weight distribution.";
  let overallProportions = "Balanced real-world aspect ratio, grounded cleanly at base level.";
  const geometricCharacteristics =
    "Clean hard-surface bevels and crisp silhouettes with watertight connected geometry.";

  if (isJeep) {
    mainAssembly = [
      "Ladder chassis frame",
      "Front engine compartment",
      "Rear cargo body tub",
      "Open/enclosed cabin",
      "Roll cage & roof structure",
      "Four heavy off-road wheels & axles",
    ];
    secondaryComponents = [
      "Split windshield",
      "Side mirrors",
      "Doors & handles",
      "Round headlights & tail lights",
      "7-slot front grille",
      "Winch bumper",
      "Flared wheel arches",
      "Seats & steering wheel",
      "Rear spare tire",
    ];
    surfaceMaterials = [
      "Matte olive tactical painted metal",
      "Deep-tread vulcanized rubber tires",
      "Clear automotive glass",
      "Powder-coated steel rims & winch",
    ];
    overallProportions =
      "Length:Width:Height approx 2.1 : 1.0 : 0.95 with high ground clearance and wide wheel track.";
  } else if (isTractor) {
    mainAssembly = [
      "Heavy cast-iron chassis",
      "Elevated engine hood",
      "Glass operator cab",
      "Oversized rear drive wheels & smaller front steering wheels",
      "Rear hitch assembly",
    ];
    secondaryComponents = [
      "Hydraulic cylinders",
      "Exhaust stack",
      "Headlights & cab work lights",
      "Steps & grab rails",
      "Fenders",
      "Operator seat & steering column",
    ];
    surfaceMaterials = [
      "Glossy industrial enamel metal",
      "Heavy lugged agricultural rubber tires",
      "Tinted cab glass",
      "Chrome hydraulic rods",
    ];
    overallProportions =
      "Rear wheels roughly 1.6x taller than front wheels, long elevated nose, upright cab behind center.";
  } else if (isDrone) {
    mainAssembly = [
      "Aerodynamic central fuselage",
      "Four symmetric carbon arms",
      "Four brushless motors & propellers",
      "3-axis underside camera gimbal",
      "Skid landing gear",
    ];
    secondaryComponents = [
      "Top battery pack",
      "LED navigation tips",
      "Cooling vents",
      "Camera lens barrel",
      "Vibration damping mounts",
    ];
    surfaceMaterials = [
      "Woven matte carbon fiber",
      "Anodized aluminum motor bells",
      "Glass camera optics",
      "Matte molded composite shell",
    ];
    overallProportions =
      "Low profile X-frame wider than tall; balanced propeller spacing with no overlapping blade arcs.";
  } else if (isTelescope) {
    mainAssembly = [
      "Optical main tube (OTA)",
      "Dew shield & objective lens cell",
      "Equatorial/alt-az mount head",
      "Heavy three-leg tripod",
    ];
    secondaryComponents = [
      "Focuser & eyepiece drawtube",
      "Finder scope & rings",
      "Counterweight shaft & weights",
      "Central spreader tray",
      "Rubber tripod feet",
    ];
    surfaceMaterials = [
      "Satin painted aluminum tube",
      "Anodized black mount hardware",
      "Anti-reflective coated glass optics",
      "Brushed stainless steel tripod legs",
    ];
    overallProportions =
      "Tall stable tripod spreading wide at ground; long slender optical tube tilted cleanly on mount head.";
  }

  const recommendedMode: DeepReasoningBlueprint["recommendedMode"] = params.hasReferenceImage
    ? "image-to-3d"
    : domainType === "mechanical" || domainType === "architectural"
    ? "hd-model"
    : "text-to-3d";

  const optimizedPrompt = [
    p.replace(/\s+/g, " ").slice(0, 180),
    `single complete 3D asset with ${mainAssembly.slice(0, 5).join(", ")}`,
    `detailed ${secondaryComponents.slice(0, 6).join(", ")}`,
    `realistic PBR materials: ${surfaceMaterials.slice(0, 3).join(", ")}`,
    "clean connected watertight geometry, accurate proportions",
  ]
    .join(". ")
    .slice(0, params.maxPromptLength);

  const validationNotes = [
    "Deterministic local structural template used (live Gemini reasoning unavailable). No AI reasoning call executed.",
  ];

  return {
    title: p.split(/\s+/).slice(0, 4).join(" ") || "3D Asset",
    category: cat,
    domainType,
    realWorldStructure,
    overallProportions,
    mainAssembly,
    secondaryComponents,
    surfaceMaterials,
    geometricCharacteristics,
    recommendedMode,
    optimizedPrompt,
    negativeConstraints:
      "floating detached parts, primitive boxes, blurry melted textures, cropped frame, duplicate limbs, background clutter",
    validationNotes,
    stages: buildAnalysisSections({
      prompt: p,
      category: cat,
      domainType,
      realWorldStructure,
      overallProportions,
      mainAssembly,
      secondaryComponents,
      surfaceMaterials,
      geometricCharacteristics,
      recommendedMode,
      optimizedPrompt,
      validationNotes,
      isFallback: true,
    }),
    reasoningModel: "astra-deterministic-fallback",
    deepThinkingUsed: false,
    executionMode: "deterministic_fallback",
    thinkingLevelUsed: "none",
    aiCallCount: 0,
    promptMaxLengthUsed: params.maxPromptLength,
    modelAvailabilityVerified: false,
  };
}

export interface TripoToolInputCapabilities {
  toolName?: string | null;
  promptMaxLength?: number | null;
  supportsNegativePrompt?: boolean;
  supportsImageTo3D?: boolean;
  supportsModelSelection?: boolean;
  supportsTextureToggle?: boolean;
  supportedFormats?: string[];
}

export async function runAstraDeepReasoningPlanner(params: {
  prompt: string;
  hasReferenceImage?: boolean;
  deepThinking?: boolean;
  preferHd?: boolean;
  referenceImage?: { mimeType: string; base64Data: string } | null;
  tripoInputCapabilities?: TripoToolInputCapabilities | null;
}): Promise<DeepReasoningBlueprint> {
  const cleanPrompt = String(params.prompt || "").trim();
  if (!cleanPrompt && !params.hasReferenceImage) {
    throw new Error("Please describe the 3D object you want to create.");
  }

  const deepThinking = params.deepThinking !== false;
  const maxPromptLength = Math.max(
    120,
    Math.min(1000, params.tripoInputCapabilities?.promptMaxLength || 520)
  );
  const desiredCandidates = deepThinking ? DEEP_REASONING_MODELS : FAST_REASONING_MODELS;

  const availableModels = await checkAvailableGeminiModels();
  const modelAvailabilityVerified = availableModels !== null;
  const filteredCandidates = availableModels
    ? desiredCandidates.filter((m) => availableModels.has(m))
    : desiredCandidates;
  const candidateModels =
    filteredCandidates.length > 0 ? filteredCandidates : desiredCandidates;

  const capNotes = params.tripoInputCapabilities
    ? `Connected Tripo tool: ${params.tripoInputCapabilities.toolName || "unknown"}
Prompt max characters: ${maxPromptLength}
Supports separate negative prompt field: ${Boolean(params.tripoInputCapabilities.supportsNegativePrompt)}
Supports image-to-3d input: ${Boolean(params.tripoInputCapabilities.supportsImageTo3D)}
Supports texture toggle: ${Boolean(params.tripoInputCapabilities.supportsTextureToggle)}
Supported export formats: ${(params.tripoInputCapabilities.supportedFormats || []).join(", ") || "default"}`
    : `No connected Tripo tool schema provided yet; keep optimizedPrompt concise (<= ${maxPromptLength} chars).`;

  const systemInstruction = `You are the Astra 3D Engineering Analysis Planner for Tripo Studio MCP.
Perform a thorough engineering breakdown in ONE structured response and output a concise, high-impact optimized prompt tailored to Tripo Studio's actual input schema.
Rules:
- Be physically accurate: include real structural assemblies, secondary details, proportions, and PBR materials.
- Keep optimizedPrompt <= ${maxPromptLength} characters (aim for 220-${Math.min(500, maxPromptLength)} chars) prioritizing silhouette, structural parts, and materials Tripo can actually sculpt.
- If the connected tool does NOT support a separate negative prompt field, keep negative constraints brief or integrate positive clarity (e.g. "watertight connected single asset").
- Do NOT claim reasoning increases mesh resolution by itself; reasoning prepares an accurate prompt and selects the appropriate mode.
- Choose "image-to-3d" if a reference image is provided, "hd-model" for realistic mechanical/architectural/complex detailed objects, "smart-mesh" only if the user explicitly requests low-poly/game-ready quad topology, else "text-to-3d".`;

  const contents: any[] = [];
  if (params.referenceImage?.base64Data) {
    contents.push({
      inlineData: {
        mimeType: params.referenceImage.mimeType,
        data: params.referenceImage.base64Data,
      },
    });
  }
  contents.push({
    text: `User 3D Request: "${cleanPrompt || "Recreate the subject in the reference image as a detailed 3D asset"}"
Has Reference Image: ${Boolean(params.hasReferenceImage)}
Deep Thinking Requested: ${deepThinking}
Prefer High-Detail HD: ${params.preferHd !== false}
${capNotes}

Output the structured JSON engineering blueprint (12 structured analysis sections inside one single AI call).`,
  });

  for (const model of candidateModels) {
    if (isModelExhausted(model)) continue;
    const canThink = supportsHighThinking(model);
    const thinkingLevel = deepThinking
      ? canThink
        ? ThinkingLevel.HIGH
        : undefined
      : canThink
      ? ThinkingLevel.LOW
      : undefined;

    try {
      const ai = getAI();
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: [{ role: "user", parts: contents }],
          config: {
            systemInstruction,
            responseMimeType: "application/json",
            responseSchema: DEEP_REASONING_SCHEMA,
            ...(isGemini4OrHelium(model) ? {} : { temperature: 0.25 }),
            maxOutputTokens: deepThinking ? 4096 : 1600,
            ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
          },
        }),
        PLANNER_MODEL_TIMEOUT_MS,
        `Gemini planner (${model})`
      );

      const rawText = (response.text || "").trim();
      if (!rawText) continue;
      const parsed = JSON.parse(rawText);
      const domainType = normalizeDomain(String(parsed.domainType || ""), cleanPrompt);
      const mainAssembly = Array.isArray(parsed.mainAssembly)
        ? parsed.mainAssembly.map(String).slice(0, 12)
        : [];
      const secondaryComponents = Array.isArray(parsed.secondaryComponents)
        ? parsed.secondaryComponents.map(String).slice(0, 16)
        : [];
      const surfaceMaterials = Array.isArray(parsed.surfaceMaterials)
        ? parsed.surfaceMaterials.map(String).slice(0, 10)
        : [];
      const validationNotes = Array.isArray(parsed.validationNotes)
        ? parsed.validationNotes.map(String).slice(0, 8)
        : ["Engineering blueprint produced in a single structured AI call."];
      const recommendedModeRaw = String(parsed.recommendedMode || "text-to-3d");
      const recommendedMode: DeepReasoningBlueprint["recommendedMode"] = params.hasReferenceImage
        ? "image-to-3d"
        : recommendedModeRaw === "hd-model" ||
          recommendedModeRaw === "smart-mesh" ||
          recommendedModeRaw === "image-to-3d"
        ? recommendedModeRaw
        : "text-to-3d";

      const optimizedPrompt = String(parsed.optimizedPrompt || cleanPrompt)
        .trim()
        .slice(0, maxPromptLength);

      const thinkingLevelUsed: DeepReasoningBlueprint["thinkingLevelUsed"] =
        thinkingLevel === ThinkingLevel.HIGH
          ? "high"
          : thinkingLevel === ThinkingLevel.LOW
          ? "low"
          : "none";

      const stages = buildAnalysisSections({
        prompt: cleanPrompt || "Reference image 3D reconstruction",
        category: String(parsed.category || classifyObjectCategory(cleanPrompt)),
        domainType,
        realWorldStructure: String(parsed.realWorldStructure || ""),
        overallProportions: String(parsed.overallProportions || ""),
        mainAssembly,
        secondaryComponents,
        surfaceMaterials,
        geometricCharacteristics: String(parsed.geometricCharacteristics || ""),
        recommendedMode,
        optimizedPrompt,
        validationNotes,
        isFallback: false,
      });

      return {
        title: String(parsed.title || cleanPrompt.slice(0, 40) || "3D Asset"),
        category: String(parsed.category || classifyObjectCategory(cleanPrompt)),
        domainType,
        realWorldStructure: String(parsed.realWorldStructure || ""),
        overallProportions: String(parsed.overallProportions || ""),
        mainAssembly,
        secondaryComponents,
        surfaceMaterials,
        geometricCharacteristics: String(parsed.geometricCharacteristics || ""),
        recommendedMode,
        optimizedPrompt,
        negativeConstraints: String(parsed.negativeConstraints || ""),
        validationNotes,
        stages,
        reasoningModel: model,
        deepThinkingUsed: deepThinking && thinkingLevelUsed === "high",
        executionMode: "ai_single_pass",
        thinkingLevelUsed,
        aiCallCount: 1,
        promptMaxLengthUsed: maxPromptLength,
        modelAvailabilityVerified,
      };
    } catch (err: any) {
      markModelCooldownFromError(model, err);
    }
  }

  return buildDeterministicFallbackBlueprint({
    prompt: cleanPrompt || "3D asset from reference image",
    hasReferenceImage: Boolean(params.hasReferenceImage),
    deepThinking,
    maxPromptLength,
  });
}
