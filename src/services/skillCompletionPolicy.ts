import type {
  SkillCompletionPolicyId,
  SkillDefinition,
  SkillExecutionRecord,
  SkillExecutionStatus,
} from "../types/skills";

export interface SkillCompletionContext {
  succeeded: boolean;
  cancelled?: boolean;
  errorMessage?: string;
  webSourcesCount?: number;
  webSearchExecuted?: boolean;
  hasGeneratedImages?: boolean;
  generatedImagesCount?: number;
  hasGeneratedVideos?: boolean;
  hasGeneratedAudios?: boolean;
  generatedArtifactsCount?: number;
  hasAttachments?: boolean;
  datasetProcessed?: boolean;
  pluginCallsCount?: number;
  codeExecutionVerified?: boolean;
  playableBuildProduced?: boolean;
  promptOnlyImageRequest?: boolean;
}

export interface SkillCompletionEvaluation {
  status: SkillExecutionStatus;
  contributionSummary: string;
  actualToolCalls: string[];
  verifiedOutputs: string[];
  partialReason?: string;
  error?: string;
}

function inferPolicyId(skill?: Partial<SkillDefinition>, skillId?: string): SkillCompletionPolicyId {
  if (skill?.completionPolicyId) return skill.completionPolicyId;
  const id = (skill?.id || skillId || "").toLowerCase();
  if (id === "adi-astra-research") return "research";
  if (id === "adi-document-expert") return "document";
  if (id === "adi-image-director") return "image";
  if (id === "adi-game-developer") return "game";
  if (id === "adi-data-analyst") return "data";
  if (id === "adi-multilingual") return "multilingual";
  if (id === "adi-astra-codex") return "codex";
  if (id === "adi-web-developer") return "web";
  if (skill && skill.source !== "builtin") return "custom";
  return "instruction";
}

/**
 * Evaluates the truthful final status of a skill execution based on its
 * completion policy and what actually ran during the request.
 * Never reports tool execution as completed when only instructions were supplied.
 */
export function evaluateSkillCompletion(
  record: SkillExecutionRecord,
  skill: SkillDefinition | undefined,
  ctx: SkillCompletionContext
): SkillCompletionEvaluation {
  const actualToolCalls = [...(record.actualToolCalls || [])];
  const verifiedOutputs = [...(record.verifiedOutputs || [])];

  if (ctx.cancelled) {
    return {
      status: "cancelled",
      contributionSummary: "Cancelled before completion.",
      actualToolCalls,
      verifiedOutputs,
      partialReason: ctx.errorMessage || "Request was cancelled by user.",
    };
  }

  if (record.status === "blocked") {
    return {
      status: "blocked",
      contributionSummary: "Skill was blocked because required capabilities or approvals were missing.",
      actualToolCalls,
      verifiedOutputs,
      partialReason: record.partialReason || record.toolCheckNote,
      error: record.error || record.toolCheckNote,
    };
  }

  if (!ctx.succeeded) {
    return {
      status: "failed",
      contributionSummary: "Skill did not complete due to request failure.",
      actualToolCalls,
      verifiedOutputs,
      error: ctx.errorMessage || record.error || "Execution did not complete.",
    };
  }

  const pushUnique = (list: string[], value: string) => {
    if (value && !list.includes(value)) list.push(value);
  };

  if (ctx.webSearchExecuted || (typeof ctx.webSourcesCount === "number" && ctx.webSourcesCount > 0)) {
    pushUnique(actualToolCalls, "web_search");
  }
  if (ctx.hasGeneratedImages || (ctx.generatedImagesCount || 0) > 0) {
    pushUnique(actualToolCalls, "image_generation");
  }
  if (ctx.hasGeneratedVideos) {
    pushUnique(actualToolCalls, "video_generation");
  }
  if (ctx.hasGeneratedAudios) {
    pushUnique(actualToolCalls, "audio_generation");
  }
  if ((ctx.generatedArtifactsCount || 0) > 0) {
    pushUnique(actualToolCalls, "document_generation");
  }
  if (ctx.datasetProcessed) {
    pushUnique(actualToolCalls, "data_analysis");
  }
  if (ctx.hasAttachments) {
    pushUnique(actualToolCalls, "file_read");
  }
  if ((ctx.pluginCallsCount || 0) > 0) {
    pushUnique(actualToolCalls, "plugins");
  }
  if (ctx.codeExecutionVerified) {
    pushUnique(actualToolCalls, "code_execution");
  }

  const policy = inferPolicyId(skill, record.skillId);
  const missingToolNote = record.toolCheckNote;

  switch (policy) {
    case "research": {
      const sourceCount = ctx.webSourcesCount || 0;
      if (sourceCount > 0) {
        pushUnique(verifiedOutputs, `${sourceCount} web ${sourceCount === 1 ? "source" : "sources"}`);
        return {
          status: "completed",
          contributionSummary: `Synthesized ${sourceCount} live web ${sourceCount === 1 ? "source" : "sources"} with citations.`,
          actualToolCalls,
          verifiedOutputs,
        };
      }
      const reason = missingToolNote || "Live web search did not return verified sources for this response.";
      return {
        status: "partially_completed",
        contributionSummary: "Provided research guidance without verified live web sources.",
        actualToolCalls,
        verifiedOutputs,
        partialReason: reason,
        error: reason,
      };
    }

    case "image": {
      const imgCount = ctx.generatedImagesCount || (ctx.hasGeneratedImages ? 1 : 0);
      if (imgCount > 0) {
        pushUnique(verifiedOutputs, `${imgCount} generated ${imgCount === 1 ? "image" : "images"}`);
        return {
          status: "completed",
          contributionSummary: `Directed and generated ${imgCount} ${imgCount === 1 ? "image" : "images"}.`,
          actualToolCalls,
          verifiedOutputs,
        };
      }
      if (ctx.promptOnlyImageRequest) {
        return {
          status: "applied",
          contributionSummary: "Crafted image prompt and art direction (no image file generated).",
          actualToolCalls: actualToolCalls.filter((t) => t !== "image_generation"),
          verifiedOutputs,
        };
      }
      const reason = missingToolNote || "No image output was generated during this request.";
      return {
        status: "partially_completed",
        contributionSummary: "Applied art direction guidance without generating an image file.",
        actualToolCalls: actualToolCalls.filter((t) => t !== "image_generation"),
        verifiedOutputs,
        partialReason: reason,
        error: reason,
      };
    }

    case "document": {
      const artifactCount = ctx.generatedArtifactsCount || 0;
      if (artifactCount > 0) {
        pushUnique(verifiedOutputs, `${artifactCount} generated ${artifactCount === 1 ? "file" : "files"}`);
        return {
          status: "completed",
          contributionSummary: `Generated ${artifactCount} downloadable document ${artifactCount === 1 ? "artifact" : "artifacts"}.`,
          actualToolCalls,
          verifiedOutputs,
        };
      }
      if (ctx.hasAttachments) {
        pushUnique(verifiedOutputs, "Analyzed attached document");
        return {
          status: "completed",
          contributionSummary: "Analyzed attached document structure and content.",
          actualToolCalls,
          verifiedOutputs,
        };
      }
      return {
        status: "applied",
        contributionSummary: "Provided document structure and drafting guidance (no file exported).",
        actualToolCalls: actualToolCalls.filter((t) => t !== "document_generation" && t !== "file_read"),
        verifiedOutputs,
      };
    }

    case "data": {
      if (ctx.datasetProcessed) {
        pushUnique(verifiedOutputs, "Processed dataset");
        return {
          status: "completed",
          contributionSummary: "Analyzed attached dataset and produced quantitative findings.",
          actualToolCalls,
          verifiedOutputs,
        };
      }
      if (ctx.hasAttachments) {
        pushUnique(verifiedOutputs, "Read attached data");
        return {
          status: "completed",
          contributionSummary: "Reviewed attached tabular file and summarized insights.",
          actualToolCalls,
          verifiedOutputs,
        };
      }
      return {
        status: "applied",
        contributionSummary: "Applied analytical reasoning and formulas (no dataset file was processed).",
        actualToolCalls: actualToolCalls.filter((t) => t !== "data_analysis" && t !== "file_read"),
        verifiedOutputs,
      };
    }

    case "game": {
      if (ctx.playableBuildProduced || ctx.codeExecutionVerified) {
        pushUnique(verifiedOutputs, "Verified build/execution");
        return {
          status: "completed",
          contributionSummary: "Generated and verified playable game build output.",
          actualToolCalls,
          verifiedOutputs,
        };
      }
      return {
        status: "applied",
        contributionSummary: "Applied game architecture and code guidance (not compiled or playtested in this turn).",
        actualToolCalls: actualToolCalls.filter((t) => t !== "code_execution"),
        verifiedOutputs,
      };
    }

    case "codex": {
      if (ctx.codeExecutionVerified) {
        pushUnique(verifiedOutputs, "Sandbox execution passed");
        return {
          status: "completed",
          contributionSummary: "Engineered and execution-verified code output.",
          actualToolCalls,
          verifiedOutputs,
        };
      }
      return {
        status: "applied",
        contributionSummary: "Applied software engineering instructions (code not executed or tested in this chat).",
        actualToolCalls: actualToolCalls.filter((t) => t !== "code_execution"),
        verifiedOutputs,
      };
    }

    case "web": {
      if (ctx.codeExecutionVerified || (ctx.generatedArtifactsCount || 0) > 0) {
        pushUnique(verifiedOutputs, "Verified web output");
        return {
          status: "completed",
          contributionSummary: "Produced web code/artifact with verified output.",
          actualToolCalls,
          verifiedOutputs,
        };
      }
      return {
        status: "applied",
        contributionSummary: "Applied web engineering and responsive UI guidance (not executed in a live build).",
        actualToolCalls: actualToolCalls.filter((t) => t !== "code_execution"),
        verifiedOutputs,
      };
    }

    case "multilingual": {
      return {
        status: "applied",
        contributionSummary: "Applied multilingual translation and tone guidance to the response.",
        actualToolCalls: [],
        verifiedOutputs,
      };
    }

    case "custom": {
      if (missingToolNote) {
        return {
          status: "partially_completed",
          contributionSummary: "Applied custom instructions without restricted/unavailable tools.",
          actualToolCalls,
          verifiedOutputs,
          partialReason: missingToolNote,
          error: missingToolNote,
        };
      }
      if (actualToolCalls.length > 0 && skill?.executionKind === "tool_workflow") {
        return {
          status: "completed",
          contributionSummary: "Completed custom skill workflow with active tools.",
          actualToolCalls,
          verifiedOutputs,
        };
      }
      return {
        status: "applied",
        contributionSummary: "Applied isolated custom skill instructions to the response.",
        actualToolCalls: skill?.executionKind === "instruction" ? [] : actualToolCalls,
        verifiedOutputs,
      };
    }

    case "instruction":
    default: {
      if (missingToolNote) {
        return {
          status: "partially_completed",
          contributionSummary: "Applied skill guidance without unavailable tool access.",
          actualToolCalls,
          verifiedOutputs,
          partialReason: missingToolNote,
          error: missingToolNote,
        };
      }
      return {
        status: "applied",
        contributionSummary: "Applied specialized instructions to response.",
        actualToolCalls: [],
        verifiedOutputs,
      };
    }
  }
}

export const USABLE_SKILL_STATUSES: ReadonlySet<SkillExecutionStatus> = new Set([
  "completed",
  "applied",
  "partially_completed",
]);

export const IN_PROGRESS_SKILL_STATUSES: ReadonlySet<SkillExecutionStatus> = new Set([
  "detected",
  "selected",
  "loading",
  "activated",
  "running",
]);

export const TERMINAL_SKILL_STATUSES: ReadonlySet<SkillExecutionStatus> = new Set([
  "completed",
  "applied",
  "partially_completed",
  "failed",
  "skipped",
  "cancelled",
  "blocked",
]);
