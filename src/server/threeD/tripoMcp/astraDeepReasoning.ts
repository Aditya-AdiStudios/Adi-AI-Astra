import { ThinkingLevel, Type } from "@google/genai";
import { getAI, isModelExhausted, markModelCooldownFromError } from "../../core/aiClients.js";
import { classifyObjectCategory } from "../tools/astraObjectTemplates.js";
import type { DeepReasoningBlueprint, DeepReasoningStage } from "./types.js";

const DEEP_REASONING_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];

const FAST_REASONING_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen",
];

const DEEP_REASONING_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    category: { type: Type.STRING },
    domainType: { type: Type.STRING, description: "organic | mechanical | architectural | abstract" },
    realWorldStructure: { type: Type.STRING },
    overallProportions: { type: Type.STRING },
    mainAssembly: { type: Type.ARRAY, items: { type: Type.STRING } },
    secondaryComponents: { type: Type.ARRAY, items: { type: Type.STRING } },
    surfaceMaterials: { type: Type.ARRAY, items: { type: Type.STRING } },
    geometricCharacteristics: { type: Type.STRING },
    recommendedMode: { type: Type.STRING, description: "text-to-3d | image-to-3d | hd-model | smart-mesh" },
    optimizedPrompt: {
      type: Type.STRING,
      description:
        "Concise, high-impact natural-language 3D generation prompt (220-520 chars) prioritizing silhouette, key mechanical/organic components, and realistic PBR surface materials for Tripo Studio.",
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

function buildFallbackBlueprint(params: {
  prompt: string;
  hasReferenceImage: boolean;
  deepThinking: boolean;
}): DeepReasoningBlueprint {
  const p = params.prompt.trim();
  const cat = classifyObjectCategory(p);
  const domainType = normalizeDomain(cat, p);
  const isJeep = /jeep|4x4|humvee|off-?road|wrangler|military\s*vehicle/i.test(p);
  const isTractor = /tractor|harvester|farm/i.test(p);
  const isDrone = /drone|quadcopter|uav/i.test(p);
  const isTelescope = /telescope|refractor|observatory/i.test(p);

  let mainAssembly = ["Primary core body/housing", "Structural base or frame", "Key functional attachments"];
  let secondaryComponents = ["Fasteners and trim", "Recessed panel seams", "Surface accents and vents"];
  let surfaceMaterials = ["Brushed metal / painted shell", "Matte rubber/polymer grips", "Realistic roughness variation"];
  let realWorldStructure = "Single cohesive standalone 3D asset with connected sub-assemblies and balanced weight distribution.";
  let overallProportions = "Balanced real-world aspect ratio, grounded cleanly at base level.";
  let geometricCharacteristics = "Clean hard-surface bevels and crisp silhouettes with watertight connected geometry.";

  if (isJeep) {
    mainAssembly = ["Ladder chassis frame", "Front engine compartment", "Rear cargo body tub", "Open/enclosed cabin", "Roll cage & canvas roof structure", "Four heavy off-road wheels & axles"];
    secondaryComponents = ["Split windshield", "Side windows", "Doors & door handles", "Side mirrors", "Round headlights & tail lights", "7-slot front grille", "Winch front bumper & rear bumper", "Flared wheel arches", "Seats, dashboard & steering wheel", "Exhaust pipe & rear spare tire"];
    surfaceMaterials = ["Matte olive/tactical painted military metal", "Deep-tread vulcanized rubber tires", "Clear automotive glass windows", "Powder-coated steel rims & winch hardware", "Clear lens headlights with metallic reflectors"];
    overallProportions = "Length:Width:Height approx 2.1 : 1.0 : 0.95 with high ground clearance and wide wheel track.";
  } else if (isTractor) {
    mainAssembly = ["Heavy cast-iron chassis", "Elevated engine hood", "Glass operator cab", "Two oversized rear drive wheels & two smaller front steering wheels", "Front loader/rear hitch assembly"];
    secondaryComponents = ["Hydraulic cylinders", "Exhaust stack", "Headlights & cab work lights", "Steps & grab rails", "Fenders", "Operator seat & steering column"];
    surfaceMaterials = ["Glossy industrial enamel painted metal", "Heavy lugged rubber agricultural tires", "Tinted cab glass", "Chrome hydraulic piston rods", "Weathered steel hitch"];
    overallProportions = "Rear wheels roughly 1.6x taller than front wheels, long elevated nose, upright cab behind center.";
  } else if (isDrone) {
    mainAssembly = ["Aerodynamic central fuselage", "Four symmetric carbon arms", "Four brushless motors & propellers", "3-axis underside camera gimbal", "Skid landing gear"];
    secondaryComponents = ["Top battery pack", "LED navigation tips", "Cooling vents", "Camera lens barrel", "Vibration damping mounts"];
    surfaceMaterials = ["Woven matte carbon fiber", "Anodized aluminum motor bells", "Glass camera optics", "Matte molded composite shell"];
    overallProportions = "Low profile X-frame wider than tall; balanced propeller spacing with no overlapping blade arcs.";
  } else if (isTelescope) {
    mainAssembly = ["Optical main tube (OTA)", "Dew shield & objective lens cell", "Equatorial/alt-az mount head", "Heavy three-leg tripod"];
    secondaryComponents = ["Focuser & eyepiece drawtube", "Finder scope & rings", "Counterweight shaft & weights", "Central spreader tray", "Rubber tripod feet"];
    surfaceMaterials = ["Gloss white/satin painted aluminum tube", "Anodized black mount hardware", "Anti-reflective coated glass optics", "Brushed stainless steel tripod legs"];
    overallProportions = "Tall stable tripod spreading wide at ground; long slender optical tube tilted cleanly on mount head.";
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
    "clean connected watertight geometry, accurate proportions, neutral studio lighting",
  ].join(". ").slice(0, 520);

  const stages = buildStagesList({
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
    validationNotes: ["Structural fallback planner used because live Gemini reasoning model was unavailable."],
    isFallback: true,
  });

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
    negativeConstraints: "floating detached parts, primitive boxes, blurry melted textures, cropped frame, duplicate limbs, background clutter",
    validationNotes: ["Generated with local deterministic structural template (Gemini API unavailable)."],
    stages,
    reasoningModel: "astra-structural-fallback",
    deepThinkingUsed: params.deepThinking,
  };
}

function buildStagesList(input: {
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
    { stage: 12, name: "Pre-Flight Validation", status: st, output: input.validationNotes.join(" · ") || "Prompt validated." },
  ];
}

export async function runAstraDeepReasoningPlanner(params: {
  prompt: string;
  hasReferenceImage?: boolean;
  deepThinking?: boolean;
  preferHd?: boolean;
  referenceImage?: { mimeType: string; base64Data: string } | null;
}): Promise<DeepReasoningBlueprint> {
  const cleanPrompt = String(params.prompt || "").trim();
  if (!cleanPrompt && !params.hasReferenceImage) {
    throw new Error("Please describe the 3D object you want to create.");
  }

  const deepThinking = params.deepThinking !== false;
  const candidateModels = deepThinking ? DEEP_REASONING_MODELS : FAST_REASONING_MODELS;

  const systemInstruction = `You are the Astra 3D Deep Reasoning Planner for Tripo Studio MCP.
Your job is to deeply analyze the user's 3D request and produce an accurate real-world engineering blueprint plus a concise, high-impact optimized prompt for Tripo Studio's 3D generator.
Rules:
- Be physically accurate: include real structural assemblies, secondary details, proportions, and PBR materials.
- Prioritize the most visually important features that Tripo can actually sculpt (keep optimizedPrompt between 220 and 520 characters — do NOT send bloated prose).
- Do NOT claim your reasoning creates higher mesh resolution by itself; reasoning prepares an accurate prompt and selects the right generation mode.
- Choose "image-to-3d" if a reference image is provided, "hd-model" for realistic mechanical/architectural/complex detailed objects, "smart-mesh" only if the user explicitly asks for low-poly/game-ready quad topology, else "text-to-3d".`;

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
Deep Thinking Mode: ${deepThinking}
Prefer High-Detail HD: ${params.preferHd !== false}

Analyze across all 12 stages and output the structured JSON blueprint.`,
  });

  for (const model of candidateModels) {
    if (isModelExhausted(model)) continue;
    try {
      const ai = getAI();
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts: contents }],
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: DEEP_REASONING_SCHEMA,
          temperature: 0.25,
          maxOutputTokens: deepThinking ? 2200 : 1200,
          ...(deepThinking && model.includes("gemini-4")
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } }
            : {}),
        },
      });

      const rawText = (response.text || "").trim();
      if (!rawText) continue;
      const parsed = JSON.parse(rawText);
      const domainType = normalizeDomain(String(parsed.domainType || ""), cleanPrompt);
      const mainAssembly = Array.isArray(parsed.mainAssembly) ? parsed.mainAssembly.map(String).slice(0, 12) : [];
      const secondaryComponents = Array.isArray(parsed.secondaryComponents)
        ? parsed.secondaryComponents.map(String).slice(0, 16)
        : [];
      const surfaceMaterials = Array.isArray(parsed.surfaceMaterials)
        ? parsed.surfaceMaterials.map(String).slice(0, 10)
        : [];
      const validationNotes = Array.isArray(parsed.validationNotes)
        ? parsed.validationNotes.map(String).slice(0, 8)
        : ["Blueprint verified."];
      const recommendedModeRaw = String(parsed.recommendedMode || "text-to-3d");
      const recommendedMode: DeepReasoningBlueprint["recommendedMode"] = params.hasReferenceImage
        ? "image-to-3d"
        : recommendedModeRaw === "hd-model" ||
          recommendedModeRaw === "smart-mesh" ||
          recommendedModeRaw === "image-to-3d"
        ? recommendedModeRaw
        : "text-to-3d";

      const optimizedPrompt = String(parsed.optimizedPrompt || cleanPrompt).trim().slice(0, 560);
      const stages = buildStagesList({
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
        deepThinkingUsed: deepThinking,
      };
    } catch (err: any) {
      markModelCooldownFromError(model, err);
    }
  }

  return buildFallbackBlueprint({
    prompt: cleanPrompt || "3D asset from reference image",
    hasReferenceImage: Boolean(params.hasReferenceImage),
    deepThinking,
  });
}
