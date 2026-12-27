import {
  ALL_SKILL_CAPABILITY_IDS,
  type CapabilityDetail,
  type CapabilityStatus,
  type RuntimeCapabilityReport,
  type SkillCapabilityId,
  type SkillToolAvailability,
} from "../types/skills";
import { getPuterModelToolCapabilities } from "./puterEngine";

export interface RuntimeCapabilityInput {
  engine: "adi_ai" | "gemini" | "puter";
  modelId: string;
  /** True only when a web search provider/tool handler is actively usable for this request. */
  webSearchAvailable?: boolean;
  /** True when the user configured a search API key/provider (not proof it is working!). */
  webSearchConfigured?: boolean;
  /** True when user attached files/documents in this turn or session context. */
  hasAttachments?: boolean;
  attachmentNames?: string[];
  attachmentMimeTypes?: string[];
  /** True when client/server file-reading parsers are available. */
  fileReaderAvailable?: boolean;
  /** True when artifact/file export handlers are registered. */
  fileWriteHandlerAvailable?: boolean;
  /** True when an actual code execution sandbox handler is registered & reachable. */
  codeExecutionHandlerAvailable?: boolean;
  /** True when image generation handler is wired for this request. */
  imageGenerationHandlerAvailable?: boolean;
  /** True when image generation is explicitly suppressed (e.g., text-only prompt, codex, canvas). */
  imageGenerationSuppressed?: boolean;
  /** True when image editing handler is wired and usable. */
  imageEditingHandlerAvailable?: boolean;
  /** True when video generation handler is wired and usable. */
  videoGenerationHandlerAvailable?: boolean;
  /** True when audio/music generation handler is wired and usable. */
  audioGenerationHandlerAvailable?: boolean;
  /** Explicit override for TTS (otherwise probed from browser speechSynthesis or server TTS handler). */
  audioTtsAvailable?: boolean;
  /** Explicit override for STT (otherwise probed from browser SpeechRecognition / webkitSpeechRecognition). */
  speechRecognitionAvailable?: boolean;
  /** True when 3D studio / generation handler is registered. */
  threeDHandlerAvailable?: boolean;
  /** True when user has at least one connected plugin with valid handler. */
  hasConnectedPlugins?: boolean;
  /** True when plugin execution handler is wired (defaults true if hasConnectedPlugins is true). */
  pluginHandlerAvailable?: boolean;
  /** True when server/client dataset processing handler is wired. */
  dataAnalysisHandlerAvailable?: boolean;
  /** True when document export/generation handler (DOCX/PDF/XLSX/CSV) is wired. */
  documentGenerationHandlerAvailable?: boolean;
  /** Available AUTE server tool names registered right now. */
  availableServerToolNames?: string[];
  /** Request mode flags. */
  isCanvasMode?: boolean;
  adiType?: string;
  userCreationMode?: string;
  /** Feature flags. */
  isUnpersonalized?: boolean;
  /** User permission denials. */
  deniedCapabilities?: SkillCapabilityId[];
  /** Capabilities currently failing due to provider/network errors. */
  temporarilyFailingCapabilities?: Partial<Record<SkillCapabilityId, string>>;
  /** Optional explicit Puter capability override for tests/non-browser environments. */
  puterCapabilitiesOverride?: {
    supportsNativeToolCalling: boolean;
    supportsAgentToolLoop: boolean;
    note?: string;
  };
  /** Optional browser capability probe override for deterministic testing. */
  browserApisOverride?: {
    hasSpeechSynthesis?: boolean;
    hasSpeechRecognition?: boolean;
  };
  /** Optional provider connectivity status note. */
  providerConnected?: boolean;
}

const DATA_FILE_REGEX = /\.(csv|xlsx?|tsv|json|parquet)\b|text\/csv|spreadsheet|excel/i;
const IMAGE_FILE_REGEX = /\.(png|jpe?g|webp|gif)\b|image\//i;
const DOC_FILE_REGEX = /\.(pdf|docx?|pptx?|txt|md|rtf)\b|application\/pdf|wordprocessing|presentation/i;

function makeDetail(
  id: SkillCapabilityId,
  status: CapabilityStatus,
  handlerRegistered: boolean,
  reason: string,
  provider?: string
): CapabilityDetail {
  return {
    id,
    status,
    available: status === "available" || status === "connected",
    handlerRegistered,
    provider,
    reason,
  };
}

function detectBrowserSpeechSynthesis(override?: { hasSpeechSynthesis?: boolean }): boolean {
  if (typeof override?.hasSpeechSynthesis === "boolean") return override.hasSpeechSynthesis;
  if (typeof window === "undefined") return false;
  return typeof (window as any).speechSynthesis !== "undefined";
}

function detectBrowserSpeechRecognition(override?: { hasSpeechRecognition?: boolean }): boolean {
  if (typeof override?.hasSpeechRecognition === "boolean") return override.hasSpeechRecognition;
  if (typeof window === "undefined") return false;
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

/**
 * Centralized Runtime Capability Resolver used by Adi Astra Skills 2.0.
 * Computes honest per-capability availability from the active engine, model,
 * registered handlers, attachments, request mode, permissions, and failure state.
 * Never infers working providers solely from API key presence or marks
 * code_execution available just because code_generation exists.
 */
export function resolveRuntimeCapabilities(input: RuntimeCapabilityInput): RuntimeCapabilityReport {
  const engine = input.engine;
  const modelId = (input.modelId || "auto").trim();
  const modelLower = modelId.toLowerCase();
  const denied = new Set(input.deniedCapabilities || []);
  const failing = input.temporarilyFailingCapabilities || {};
  const serverTools = new Set((input.availableServerToolNames || []).map((t) => t.toLowerCase()));
  const attachmentText = [...(input.attachmentNames || []), ...(input.attachmentMimeTypes || [])].join(" ");
  const hasAttachments = Boolean(input.hasAttachments || (input.attachmentNames && input.attachmentNames.length > 0));
  const hasDataAttachment = hasAttachments && DATA_FILE_REGEX.test(attachmentText);
  const hasImageAttachment = hasAttachments && IMAGE_FILE_REGEX.test(attachmentText);
  const hasDocAttachment = hasAttachments && DOC_FILE_REGEX.test(attachmentText);

  const isCodexMode = input.adiType === "codex" || modelLower.includes("codex");
  const isCanvasMode = Boolean(input.isCanvasMode || input.userCreationMode === "canvas");
  const isDeepResearchMode = input.userCreationMode === "deep-research";

  const puterCaps =
    engine === "puter"
      ? input.puterCapabilitiesOverride || getPuterModelToolCapabilities(modelId)
      : null;

  const isMediaOnlyModel =
    (engine === "puter" && puterCaps ? !puterCaps.supportsAgentToolLoop : false) ||
    /(?:^|[-_/:])(imagen|flux|sdxl|txt2img|txt2vid|whisper|tts|lyria|veo)(?:$|[-_/:])/i.test(modelLower);

  const providerConnected = input.providerConnected !== false;
  const capabilities = {} as Record<SkillCapabilityId, CapabilityDetail>;

  const finalize = (detail: CapabilityDetail): CapabilityDetail => {
    if (denied.has(detail.id)) {
      return makeDetail(detail.id, "unavailable", detail.handlerRegistered, "Blocked by user permission settings.", detail.provider);
    }
    if (failing[detail.id]) {
      return makeDetail(
        detail.id,
        "temporarily_failing",
        detail.handlerRegistered,
        failing[detail.id] || "Provider or handler is temporarily failing.",
        detail.provider
      );
    }
    return detail;
  };

  // 1. Reasoning-only baseline
  capabilities.none = finalize(
    makeDetail("none", "available", true, "Core reasoning is always available for text models.", engine)
  );

  // 2. Web search (never infer from API key alone; require live handler/tool availability)
  const hasServerWebTool =
    serverTools.has("web_search") ||
    serverTools.has("search_web") ||
    serverTools.has("deep_research") ||
    serverTools.has("google_search");
  if (!providerConnected) {
    capabilities.web_search = finalize(
      makeDetail("web_search", "unavailable", false, "AI provider is not currently connected.", engine)
    );
  } else if (isMediaOnlyModel) {
    capabilities.web_search = finalize(
      makeDetail("web_search", "unavailable", false, `Model "${modelId}" is media-only and cannot call web search.`, engine)
    );
  } else if (input.webSearchAvailable === true || hasServerWebTool || isDeepResearchMode) {
    capabilities.web_search = finalize(
      makeDetail(
        "web_search",
        "connected",
        true,
        hasServerWebTool
          ? "Live web search tool handler is registered."
          : isDeepResearchMode
          ? "Deep Research pipeline is active for this request."
          : "Grounded web search handler is enabled for this engine/model.",
        engine
      )
    );
  } else if (input.webSearchConfigured) {
    // Key/config exists, but runtime availability was NOT confirmed!
    capabilities.web_search = finalize(
      makeDetail(
        "web_search",
        "configured",
        false,
        "Search provider is configured, but live tool availability is not verified for this turn.",
        engine
      )
    );
  } else {
    capabilities.web_search = finalize(
      makeDetail("web_search", "unavailable", false, "No live web search tool is available for this request.", engine)
    );
  }

  // 3. File read (strict: requires attachments or explicit file-read handler)
  const hasFileReadHandler = Boolean(
    input.fileReaderAvailable || serverTools.has("read_file") || serverTools.has("file_read") || serverTools.has("parse_document")
  );
  if (hasAttachments || (hasFileReadHandler && (hasDocAttachment || hasDataAttachment || hasImageAttachment))) {
    capabilities.file_read = finalize(
      makeDetail("file_read", "available", true, "Attachment is present and readable for this request.", "local_parser")
    );
  } else if (hasFileReadHandler && !hasAttachments) {
    capabilities.file_read = finalize(
      makeDetail("file_read", "configured", true, "File reader is installed, but no file is attached in this request.", "local_parser")
    );
  } else {
    capabilities.file_read = finalize(
      makeDetail("file_read", "unavailable", false, "No file is attached and no file-reading handler is active.", "local_parser")
    );
  }

  // 4. File write / export
  const hasFileWrite = Boolean(
    input.fileWriteHandlerAvailable ||
      serverTools.has("create_file") ||
      serverTools.has("write_file") ||
      serverTools.has("export_artifact")
  );
  capabilities.file_write = finalize(
    hasFileWrite
      ? makeDetail("file_write", "available", true, "Artifact/file creation handler is registered.", "artifact_service")
      : makeDetail("file_write", "unavailable", false, "No file-writing or export handler is active for this request.", "artifact_service")
  );

  // 5. Code generation (distinct from code_execution!)
  if (isMediaOnlyModel) {
    capabilities.code_generation = finalize(
      makeDetail("code_generation", "unavailable", false, `Model "${modelId}" does not support code generation.`, engine)
    );
  } else if (!providerConnected) {
    capabilities.code_generation = finalize(
      makeDetail("code_generation", "unavailable", false, "Active model provider is not connected.", engine)
    );
  } else {
    capabilities.code_generation = finalize(
      makeDetail("code_generation", "available", true, "Active model can draft and review source code.", engine)
    );
  }

  // 6. Code execution (STRICT: never mark available just because code_generation exists!)
  const hasExecHandler = Boolean(
    input.codeExecutionHandlerAvailable ||
      serverTools.has("code_execution") ||
      serverTools.has("run_code") ||
      serverTools.has("execute_code") ||
      serverTools.has("sandbox_exec")
  );
  capabilities.code_execution = finalize(
    hasExecHandler
      ? makeDetail("code_execution", "available", true, "Verified code execution sandbox handler is registered.", "sandbox")
      : makeDetail(
          "code_execution",
          "unavailable",
          false,
          "No live code execution sandbox is active in this chat request (code generation only).",
          "sandbox"
        )
  );

  // 7. Image generation (respect suppression, codex, canvas, handler absence)
  const imgSuppressed = Boolean(input.imageGenerationSuppressed || isCodexMode || isCanvasMode);
  const imgHandler = input.imageGenerationHandlerAvailable === true;
  if (imgSuppressed) {
    capabilities.image_generation = finalize(
      makeDetail(
        "image_generation",
        "unavailable",
        imgHandler,
        isCodexMode
          ? "Image generation is disabled in Codex coding mode."
          : isCanvasMode
          ? "Image generation is disabled in Canvas mode."
          : "Image generation is suppressed for this non-image request.",
        "image_pipeline"
      )
    );
  } else if (!imgHandler) {
    capabilities.image_generation = finalize(
      makeDetail("image_generation", "unavailable", false, "No image generation handler is active for this request.", "image_pipeline")
    );
  } else {
    capabilities.image_generation = finalize(
      makeDetail("image_generation", "available", true, "Image generation handler is active.", "image_pipeline")
    );
  }

  // 8. Image editing (requires handler + not suppressed + image attachment/context)
  const imgEditHandler = input.imageEditingHandlerAvailable === true;
  if (imgSuppressed) {
    capabilities.image_editing = finalize(
      makeDetail("image_editing", "unavailable", imgEditHandler, "Image editing is disabled or suppressed for this request mode.", "image_pipeline")
    );
  } else if (imgEditHandler && hasImageAttachment) {
    capabilities.image_editing = finalize(
      makeDetail("image_editing", "available", true, "Image editing handler and reference image are available.", "image_pipeline")
    );
  } else if (imgEditHandler) {
    capabilities.image_editing = finalize(
      makeDetail("image_editing", "configured", true, "Image editing handler is available, but no reference image is attached.", "image_pipeline")
    );
  } else {
    capabilities.image_editing = finalize(
      makeDetail("image_editing", "unavailable", false, "No image editing handler is active for this request.", "image_pipeline")
    );
  }

  // 9. Video generation
  capabilities.video_generation = finalize(
    input.videoGenerationHandlerAvailable === true && !isCodexMode && !isCanvasMode
      ? makeDetail("video_generation", "available", true, "Video generation handler is active.", "video_pipeline")
      : makeDetail("video_generation", "unavailable", Boolean(input.videoGenerationHandlerAvailable), "Video generation is not active for this request.", "video_pipeline")
  );

  // 10. Audio / music generation
  capabilities.audio_generation = finalize(
    input.audioGenerationHandlerAvailable === true && !isCodexMode
      ? makeDetail("audio_generation", "available", true, "Audio/music generation handler is active.", "audio_pipeline")
      : makeDetail("audio_generation", "unavailable", Boolean(input.audioGenerationHandlerAvailable), "Audio/music generation is not active for this request.", "audio_pipeline")
  );

  // 11. Text-to-Speech (STRICTLY separate from speech_recognition!)
  const ttsOk =
    typeof input.audioTtsAvailable === "boolean"
      ? input.audioTtsAvailable
      : detectBrowserSpeechSynthesis(input.browserApisOverride);
  capabilities.audio_tts = finalize(
    ttsOk
      ? makeDetail("audio_tts", "available", true, "Text-to-speech playback API is available.", "tts")
      : makeDetail("audio_tts", "unavailable", false, "Text-to-speech playback API is unavailable in this environment.", "tts")
  );

  // 12. Speech Recognition (STRICTLY separate from audio_tts!)
  const sttOk =
    typeof input.speechRecognitionAvailable === "boolean"
      ? input.speechRecognitionAvailable
      : detectBrowserSpeechRecognition(input.browserApisOverride);
  capabilities.speech_recognition = finalize(
    sttOk
      ? makeDetail("speech_recognition", "available", true, "Speech recognition API is available.", "stt")
      : makeDetail("speech_recognition", "unavailable", false, "Speech recognition API is unavailable in this environment.", "stt")
  );

  // 13. 3D creation
  const threeDOk = input.threeDHandlerAvailable === true && !isCanvasMode;
  capabilities.three_d = finalize(
    threeDOk
      ? makeDetail("three_d", "available", true, "3D generation studio handler is available.", "three_d")
      : makeDetail("three_d", "unavailable", Boolean(input.threeDHandlerAvailable), "3D generation handler is not active for this request.", "three_d")
  );

  // 14. Connected plugins
  const pluginHandler = input.pluginHandlerAvailable !== false;
  if (input.isUnpersonalized) {
    capabilities.plugins = finalize(
      makeDetail("plugins", "unavailable", false, "Plugins are disabled in unpersonalized/incognito sessions.", "plugins")
    );
  } else if (input.hasConnectedPlugins && pluginHandler) {
    capabilities.plugins = finalize(
      makeDetail("plugins", "connected", true, "Connected plugin handler is active for this session.", "plugins")
    );
  } else if (input.hasConnectedPlugins && !pluginHandler) {
    capabilities.plugins = finalize(
      makeDetail("plugins", "configured", false, "Plugins are connected, but the runtime handler is unavailable.", "plugins")
    );
  } else {
    capabilities.plugins = finalize(
      makeDetail("plugins", "unavailable", false, "No plugins are connected.", "plugins")
    );
  }

  // 15. Data analysis (strictly requires attachment/dataset or server data tool)
  const hasDataHandler = Boolean(
    input.dataAnalysisHandlerAvailable ||
      serverTools.has("analyze_csv") ||
      serverTools.has("analyze_data") ||
      serverTools.has("data_analysis") ||
      serverTools.has("create_spreadsheet")
  );
  if (hasDataAttachment || hasDataHandler) {
    capabilities.data_analysis = finalize(
      makeDetail(
        "data_analysis",
        "available",
        true,
        hasDataAttachment ? "Structured dataset attachment is available." : "Dataset analysis tool handler is registered.",
        "data_lab"
      )
    );
  } else {
    capabilities.data_analysis = finalize(
      makeDetail("data_analysis", "unavailable", false, "No dataset attachment or data-processing tool handler is active.", "data_lab")
    );
  }

  // 16. Document generation (export DOCX/PDF/XLSX/PPTX/CSV)
  const hasDocGenHandler = Boolean(
    input.documentGenerationHandlerAvailable ||
      serverTools.has("create_document") ||
      serverTools.has("export_pdf") ||
      serverTools.has("export_docx") ||
      serverTools.has("generate_artifact")
  );
  capabilities.document_generation = finalize(
    hasDocGenHandler
      ? makeDetail("document_generation", "available", true, "Document export/artifact generator is registered.", "artifact_service")
      : makeDetail("document_generation", "unavailable", false, "No document export handler is active for this request (drafting text only).", "artifact_service")
  );

  const availabilityMap = {} as Record<SkillCapabilityId, boolean>;
  const degradedCapabilities: SkillCapabilityId[] = [];
  for (const id of ALL_SKILL_CAPABILITY_IDS) {
    const det = capabilities[id];
    availabilityMap[id] = det.available;
    if (det.status === "temporarily_failing" || det.status === "configured") {
      degradedCapabilities.push(id);
    }
  }

  return {
    engine,
    modelId,
    capabilities,
    availabilityMap,
    degradedCapabilities,
    resolvedAt: Date.now(),
  };
}

export function getToolAvailabilityFromReport(report: RuntimeCapabilityReport): SkillToolAvailability {
  const m = report.availabilityMap;
  return {
    web_search: m.web_search,
    file_read: m.file_read,
    code_generation: m.code_generation,
    image_generation: m.image_generation,
    audio_tts: m.audio_tts,
    three_d: m.three_d,
    plugins: m.plugins,
    none: m.none,
    file_write: m.file_write,
    code_execution: m.code_execution,
    image_editing: m.image_editing,
    video_generation: m.video_generation,
    audio_generation: m.audio_generation,
    speech_recognition: m.speech_recognition,
    data_analysis: m.data_analysis,
    document_generation: m.document_generation,
  };
}

export function normalizeToolAvailabilityToMap(
  availability: SkillToolAvailability
): Record<SkillCapabilityId, boolean> {
  return {
    web_search: Boolean(availability.web_search),
    file_read: Boolean(availability.file_read),
    file_write: Boolean(availability.file_write),
    code_generation: Boolean(availability.code_generation),
    code_execution: Boolean(availability.code_execution),
    image_generation: Boolean(availability.image_generation),
    image_editing: Boolean(availability.image_editing),
    video_generation: Boolean(availability.video_generation),
    audio_generation: Boolean(availability.audio_generation),
    audio_tts: Boolean(availability.audio_tts),
    speech_recognition: Boolean(availability.speech_recognition),
    three_d: Boolean(availability.three_d),
    plugins: Boolean(availability.plugins),
    data_analysis: Boolean(availability.data_analysis),
    document_generation: Boolean(availability.document_generation),
    none: availability.none !== false,
  };
}
