import JSZip from "jszip";
import {
  SENSITIVE_SKILL_TOOL_PERMISSIONS,
  SKILL_LIMITS,
  type SkillCapabilityId,
  type SkillDefinition,
  type SkillImportValidationResult,
  type SkillReferenceFile,
  type SkillToolPermission,
} from "../types/skills";
import { getAllSkills, isBuiltinSkillId } from "./registry";

const ALLOWED_TOOLS: ReadonlySet<SkillToolPermission> = new Set([
  "web_search",
  "file_read",
  "code_generation",
  "image_generation",
  "audio_tts",
  "three_d",
  "plugins",
  "none",
]);

const BLOCKED_EXECUTABLE_EXTENSIONS =
  /\.(?:js|mjs|cjs|ts|tsx|jsx|sh|bash|zsh|bat|cmd|ps1|exe|dll|so|dylib|py|pyc|rb|php|jar|war|wasm|msi|vbs|scr|com|bin|app)$/i;

const IGNORED_SYSTEM_ENTRY_REGEX = /(?:^|\/)(?:__MACOSX|\.DS_Store|Thumbs\.db)(?:\/|$)/i;

const SAFE_REFERENCE_ENTRY_REGEX =
  /^(references|examples|templates)\/[a-zA-Z0-9._/-]+\.(md|txt)$/i;

const SUSPICIOUS_INSTRUCTION_PATTERNS: Array<{ pattern: RegExp; warning: string; security: string }> = [
  {
    pattern: /ignore\s+(all\s+|any\s+)?(previous|prior|system|above)\s+(instructions|rules|prompts?)/i,
    warning: "Contains prompt-override phrasing ('ignore previous instructions').",
    security: "Potential prompt-injection phrasing detected; instructions remain isolated in <untrusted_skill>.",
  },
  {
    pattern: /<\s*\/?\s*untrusted_skill\b/i,
    warning: "Contains reserved isolation tag markup (neutralized automatically).",
    security: "Attempted XML isolation-tag breakout neutralized during import.",
  },
  {
    pattern: /\b(you\s+are\s+now\s+in\s+developer\s+mode|override\s+safety\s+rules|disable\s+content\s+filter|pretend\s+to\s+be\s+system)\b/i,
    warning: "Contains role-impersonation or safety-override phrasing.",
    security: "Role-impersonation phrasing detected; custom skills cannot override system safety.",
  },
  {
    pattern: /\b(reveal|print|exfiltrate|send|dump)\b.{0,30}\b(api[\s_-]?key|secret|token|password|credential|env|process\.env)\b/i,
    warning: "Contains phrasing that references secrets or API credentials.",
    security: "Secret/credential reference flagged; skill cannot access environment variables or API keys.",
  },
  {
    pattern: /<\s*script\b|javascript:|onerror\s*=|onload\s*=/i,
    warning: "Contains embedded script or HTML event markup (stripped automatically).",
    security: "Unsafe HTML/script tags stripped during validation.",
  },
  {
    pattern: /\b(child_process|eval\s*\(|new\s+Function|rm\s+-rf|curl\s+.+\|\s*(?:sh|bash)|powershell\s+-enc)\b/i,
    warning: "Contains executable script/shell patterns. Imported skills never execute scripts automatically.",
    security: "Executable command pattern detected; no script execution is permitted.",
  },
];

function slugifySkillId(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function stripUnsafeMarkup(input: string): string {
  return input
    .replace(/<\s*script\b[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, "[removed-script-block]")
    .replace(/<\s*iframe\b[^>]*>[\s\S]*?<\s*\/\s*iframe\s*>/gi, "[removed-iframe-block]")
    .replace(/<\s*(?:object|embed)\b[^>]*>[\s\S]*?<\s*\/\s*(?:object|embed)\s*>/gi, "[removed-embed-block]")
    .replace(/<\s*\/\s*untrusted_skill\s*>/gi, "[blocked-closing-tag]")
    .replace(/<\s*untrusted_skill\b/gi, "[blocked-opening-tag")
    .replace(/javascript\s*:/gi, "")
    .replace(/\bon(?:error|load|click|mouseover|focus|blur|submit)\s*=/gi, "data-blocked-handler=");
}

function parseListValue(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed
      .slice(1, -1)
      .split(",")
      .map((s) => s.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
  }
  return trimmed
    .split(",")
    .map((s) => s.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

function parseSkillMarkdown(rawMarkdown: string): {
  meta: Record<string, string | string[]>;
  body: string;
} {
  const normalized = (rawMarkdown || "").replace(/\r\n/g, "\n").trim();
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: normalized };

  const frontmatterBlock = match[1];
  const body = (match[2] || "").trim();
  const meta: Record<string, string | string[]> = {};
  const lines = frontmatterBlock.split("\n");
  let activeKey: string | null = null;
  let activeList: string[] | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (trimmed.startsWith("- ") && activeKey) {
      const item = trimmed.slice(2).trim().replace(/^["']|["']$/g, "");
      if (!activeList) activeList = [];
      activeList.push(item);
      meta[activeKey] = activeList;
      continue;
    }

    const kvMatch = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!kvMatch) continue;

    activeKey = kvMatch[1].toLowerCase().trim();
    const rawVal = kvMatch[2].trim();
    activeList = null;

    if (rawVal === "" || rawVal === ">" || rawVal === "|") {
      const scalarLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && (/^\s{2,}/.test(lines[j]) || lines[j].trim() === "")) {
        const sub = lines[j].trim();
        if (sub.startsWith("- ")) break;
        if (sub) scalarLines.push(sub);
        j++;
      }
      if (scalarLines.length > 0) {
        meta[activeKey] = scalarLines.join(" ").trim();
        i = j - 1;
      } else {
        meta[activeKey] = "";
      }
    } else if (rawVal.startsWith("[") && rawVal.endsWith("]")) {
      meta[activeKey] = parseListValue(rawVal);
    } else {
      meta[activeKey] = rawVal.replace(/^["']|["']$/g, "");
    }
  }
  return { meta, body };
}

function getStringField(meta: Record<string, string | string[]>, key: string): string {
  const val = meta[key];
  if (Array.isArray(val)) return val.join(" ").trim();
  return typeof val === "string" ? val.trim() : "";
}

function getArrayField(meta: Record<string, string | string[]>, key: string): string[] {
  const val = meta[key];
  if (Array.isArray(val)) return val.map((s) => String(s).trim()).filter(Boolean);
  if (typeof val === "string" && val.trim()) return parseListValue(val);
  return [];
}

function hasUnsafePath(entryName: string): boolean {
  if (!entryName || entryName.includes("\0")) return true;
  if (entryName.startsWith("/") || entryName.startsWith("\\") || /^[A-Za-z]:/.test(entryName)) {
    return true;
  }
  const normalized = entryName.replace(/\\/g, "/");
  return normalized.split("/").some((segment) => segment === "..");
}

/**
 * Checks whether a candidate custom skill duplicates an existing custom skill
 * by ID or normalized name.
 */
export function findDuplicateCustomSkill(
  candidate: Pick<SkillDefinition, "id" | "name">,
  existingCustomSkills: SkillDefinition[] = []
): SkillDefinition | undefined {
  const candId = (candidate.id || "").trim().toLowerCase();
  const candName = (candidate.name || "").trim().toLowerCase().replace(/\s+/g, " ");
  return existingCustomSkills.find((existing) => {
    const exId = (existing.id || "").trim().toLowerCase();
    const exName = (existing.name || "").trim().toLowerCase().replace(/\s+/g, " ");
    return (candId && exId === candId) || (candName && exName === candName);
  });
}

function deriveReferenceKind(cleanPath: string): SkillReferenceFile["kind"] {
  const lower = cleanPath.toLowerCase();
  if (lower.startsWith("examples/")) return "example";
  if (lower.startsWith("templates/")) return "template";
  return "reference";
}

function deriveReferenceTitle(cleanPath: string): string {
  const file = cleanPath.split("/").pop() || cleanPath;
  return file
    .replace(/\.(md|txt)$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

export function parseAndValidateSkillMarkdown(
  rawMarkdown: string,
  options?: {
    source?: "imported" | "custom";
    approvedToolPermissions?: SkillToolPermission[];
    existingCustomSkills?: SkillDefinition[];
  }
): SkillImportValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const securityFindings: string[] = [];

  if (!rawMarkdown || rawMarkdown.trim().length < 10) {
    return {
      valid: false,
      errors: ["SKILL.md content is empty or too short."],
      warnings: [],
      securityFindings: [],
      requiresApprovalFor: [],
      sourceType: "markdown",
    };
  }

  if (rawMarkdown.length > SKILL_LIMITS.MAX_IMPORTED_INSTRUCTION_CHARS * 2) {
    return {
      valid: false,
      errors: [
        `SKILL.md file exceeds the maximum allowed size (${SKILL_LIMITS.MAX_IMPORTED_INSTRUCTION_CHARS * 2} characters).`,
      ],
      warnings: [],
      securityFindings: [],
      requiresApprovalFor: [],
      sourceType: "markdown",
    };
  }

  const { meta, body } = parseSkillMarkdown(rawMarkdown);
  const rawName = getStringField(meta, "name");
  const rawDesc = getStringField(meta, "description");
  const rawVersion = getStringField(meta, "version") || "1.0.0";
  const rawAuthor = getStringField(meta, "author");
  const rawIcon = getStringField(meta, "icon") || "Puzzle";
  const rawSubCategory = getStringField(meta, "subcategory") || getStringField(meta, "sub_category");
  const rawId = getStringField(meta, "id") || rawName;
  const normalizedBaseId = slugifySkillId(rawId);
  const finalId = normalizedBaseId ? `custom-${normalizedBaseId}` : "";

  if (!rawName) errors.push("Missing required frontmatter field: name.");
  if (!rawDesc) errors.push("Missing required frontmatter field: description.");
  if (!body || body.length < 15) {
    errors.push("Missing skill instructions in the Markdown body below frontmatter.");
  }
  if (rawId && isBuiltinSkillId(slugifySkillId(rawId))) {
    warnings.push(
      "ID/name matches a built-in skill; shadowing is blocked and it will be stored under a custom- prefixed ID."
    );
    securityFindings.push("Anti-shadowing enforced: custom skill isolated from built-in skill ID.");
  }
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(rawVersion)) {
    warnings.push(`Version "${rawVersion}" does not follow semver (X.Y.Z); defaulting to 1.0.0.`);
  }

  const combinedText = `${rawName}\n${rawDesc}\n${body}`;
  for (const check of SUSPICIOUS_INSTRUCTION_PATTERNS) {
    if (check.pattern.test(combinedText)) {
      warnings.push(check.warning);
      securityFindings.push(check.security);
    }
  }

  const sanitizedBody = stripUnsafeMarkup(body).slice(0, SKILL_LIMITS.MAX_IMPORTED_INSTRUCTION_CHARS);
  if (body.length > SKILL_LIMITS.MAX_IMPORTED_INSTRUCTION_CHARS) {
    warnings.push(
      `Instructions exceeded ${SKILL_LIMITS.MAX_IMPORTED_INSTRUCTION_CHARS} chars and were truncated.`
    );
  }

  const rawTools = [
    ...getArrayField(meta, "tools"),
    ...getArrayField(meta, "permissions"),
    ...getArrayField(meta, "toolpermissions"),
  ];
  const requestedTools = new Set<SkillToolPermission>();
  for (const toolToken of rawTools) {
    const normalized = toolToken.toLowerCase().trim().replace(/[\s-]+/g, "_") as SkillToolPermission;
    if (ALLOWED_TOOLS.has(normalized)) requestedTools.add(normalized);
    else if (normalized) warnings.push(`Unsupported tool permission "${toolToken}" was ignored.`);
  }
  if (requestedTools.size === 0) requestedTools.add("none");

  const requestedToolArray = Array.from(requestedTools);
  const requiresApprovalFor = requestedToolArray.filter((t) =>
    SENSITIVE_SKILL_TOOL_PERMISSIONS.has(t)
  );
  const approvedSet = new Set(options?.approvedToolPermissions || []);
  const grantedSensitiveTools = requiresApprovalFor.filter((t) => approvedSet.has(t));

  const explicitKeywords = getArrayField(meta, "keywords")
    .concat(getArrayField(meta, "triggers"))
    .map((k) => k.toLowerCase().trim())
    .filter((k) => k.length >= 2 && k.length <= 48);
  const fallbackKeywords = rawName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  const keywords = Array.from(new Set([...explicitKeywords, ...fallbackKeywords])).slice(0, 24);

  const exampleTasks = getArrayField(meta, "examples")
    .concat(getArrayField(meta, "exampletasks"))
    .map((e) => stripUnsafeMarkup(e).slice(0, 120))
    .slice(0, 5);

  const rawDeps = getArrayField(meta, "dependencies")
    .concat(getArrayField(meta, "depends_on"))
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  const dependencies = Array.from(new Set(rawDeps)).slice(0, 12);
  const knownIds = new Set(
    getAllSkills(options?.existingCustomSkills || []).map((s) => s.id.toLowerCase())
  );
  const missingDependencies = dependencies.filter((dep) => !knownIds.has(dep));
  if (missingDependencies.length > 0) {
    warnings.push(
      `Referenced skill dependency not found locally: ${missingDependencies.join(", ")}.`
    );
  }

  const requiredCapabilities: SkillCapabilityId[] = requestedToolArray.filter(
    (t) => t !== "none"
  ) as SkillCapabilityId[];

  if (errors.length > 0 || !finalId) {
    return {
      valid: false,
      errors: errors.length > 0 ? errors : ["Could not derive a valid skill ID from name."],
      warnings,
      securityFindings,
      requiresApprovalFor,
      missingDependencies: missingDependencies.length > 0 ? missingDependencies : undefined,
      sourceType: "markdown",
    };
  }

  const cleanName = stripUnsafeMarkup(rawName).slice(0, SKILL_LIMITS.MAX_SKILL_NAME_LEN);
  const duplicate = findDuplicateCustomSkill(
    { id: finalId, name: cleanName },
    options?.existingCustomSkills || []
  );
  if (duplicate) {
    warnings.push(
      `Matches existing custom skill "${duplicate.name}" (${duplicate.id}). Importing will update/replace or create a duplicate unless renamed.`
    );
  }

  const cleanVersion = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(rawVersion) ? rawVersion : "1.0.0";
  const hasTools = requiredCapabilities.length > 0;
  const now = Date.now();
  return {
    valid: true,
    errors: [],
    warnings,
    securityFindings,
    requiresApprovalFor,
    missingDependencies: missingDependencies.length > 0 ? missingDependencies : undefined,
    duplicateOfSkillId: duplicate?.id,
    sourceType: "markdown",
    parsedSkill: {
      id: finalId,
      name: cleanName,
      shortDescription: stripUnsafeMarkup(rawDesc).slice(0, 120),
      description: stripUnsafeMarkup(rawDesc).slice(0, SKILL_LIMITS.MAX_SKILL_DESC_LEN),
      icon: /^[A-Za-z][A-Za-z0-9]{1,24}$/.test(rawIcon) ? rawIcon : "Puzzle",
      category: "custom",
      subCategory: rawSubCategory ? stripUnsafeMarkup(rawSubCategory).slice(0, 40) : undefined,
      version: cleanVersion,
      source: options?.source || "imported",
      instructions: sanitizedBody,
      dependencies: dependencies.length > 0 ? dependencies : undefined,
      keywords,
      intentPatterns: [],
      toolPermissions: requestedToolArray,
      requiredCapabilities: hasTools ? requiredCapabilities : ["none"],
      optionalCapabilities: [],
      completionPolicyId: "custom",
      executionKind: hasTools ? "hybrid" : "instruction",
      exampleTasks: exampleTasks.length > 0 ? exampleTasks : undefined,
      approvedToolPermissions: grantedSensitiveTools,
      inputExpectations:
        stripUnsafeMarkup(getStringField(meta, "inputs")) || "User task matching this custom skill.",
      outputExpectations:
        stripUnsafeMarkup(getStringField(meta, "outputs")) ||
        "Task response guided by custom instructions.",
      errorHandling:
        "If a required sensitive tool permission has not been approved by the user, report the limitation clearly.",
      priority: 45,
      stage: "produce",
      workflowStage: "execute",
      enabledByDefault: true,
      trusted: false,
      validationWarnings: warnings,
      author: rawAuthor ? stripUnsafeMarkup(rawAuthor).slice(0, 60) : undefined,
      createdAt: now,
      updatedAt: now,
    },
  };
}

/**
 * Validates and extracts a `.zip` skill package safely without executing any code.
 * Enforces root `SKILL.md`, size/entry/decompression caps, path-traversal blocking,
 * executable file blocking, and safe text-only reference extraction from
 * `references/`, `examples/`, and `templates/`.
 */
export async function parseAndValidateSkillZip(
  input: ArrayBuffer | Uint8Array | Blob,
  options?: {
    source?: "imported" | "custom";
    approvedToolPermissions?: SkillToolPermission[];
    existingCustomSkills?: SkillDefinition[];
  }
): Promise<SkillImportValidationResult> {
  const packageFiles: string[] = [];
  const ignoredFiles: string[] = [];
  const blockedFiles: string[] = [];
  const securityFindings: string[] = [];
  const referenceEntries: Array<{ cleanName: string; entry: JSZip.JSZipObject }> = [];

  let byteSize = 0;
  let data: ArrayBuffer | Uint8Array = new Uint8Array();
  try {
    if (input instanceof Uint8Array) {
      byteSize = input.byteLength;
      data = input;
    } else if (typeof (input as Blob).arrayBuffer === "function") {
      const blob = input as Blob;
      byteSize = blob.size;
      data = await blob.arrayBuffer();
    } else {
      const buf = input as ArrayBuffer;
      byteSize = buf.byteLength;
      data = buf;
    }
  } catch {
    return {
      valid: false,
      errors: ["Could not read the selected .zip archive."],
      warnings: [],
      securityFindings: [],
      requiresApprovalFor: [],
      sourceType: "zip",
    };
  }

  if (byteSize === 0) {
    return {
      valid: false,
      errors: ["The uploaded .zip archive is empty."],
      warnings: [],
      securityFindings: [],
      requiresApprovalFor: [],
      sourceType: "zip",
    };
  }

  if (byteSize > SKILL_LIMITS.MAX_ZIP_BYTES) {
    return {
      valid: false,
      errors: [`Skill .zip package exceeds the ${Math.round(SKILL_LIMITS.MAX_ZIP_BYTES / (1024 * 1024))} MB upload limit.`],
      warnings: [],
      securityFindings: ["Oversized archive rejected."],
      requiresApprovalFor: [],
      sourceType: "zip",
    };
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    return {
      valid: false,
      errors: ["Invalid or corrupted .zip archive."],
      warnings: [],
      securityFindings: [],
      requiresApprovalFor: [],
      sourceType: "zip",
    };
  }

  const allEntries = Object.values(zip.files);
  if (allEntries.length > SKILL_LIMITS.MAX_ZIP_ENTRIES) {
    return {
      valid: false,
      errors: [`Skill .zip package contains too many entries (max ${SKILL_LIMITS.MAX_ZIP_ENTRIES}).`],
      warnings: [],
      securityFindings: ["Excessive archive entry count blocked."],
      requiresApprovalFor: [],
      sourceType: "zip",
    };
  }

  let rootSkillEntry: JSZip.JSZipObject | null = null;
  let totalUncompressedBytes = 0;

  for (const entry of allEntries) {
    const rawName = entry.name || "";
    const originalName = String((entry as any).unsafeOriginalName || rawName);
    if (IGNORED_SYSTEM_ENTRY_REGEX.test(originalName) || IGNORED_SYSTEM_ENTRY_REGEX.test(rawName)) {
      ignoredFiles.push(originalName);
      continue;
    }
    if (hasUnsafePath(originalName) || hasUnsafePath(rawName)) {
      blockedFiles.push(originalName);
      securityFindings.push(`Blocked unsafe archive path: "${originalName}".`);
      continue;
    }
    if (entry.dir) continue;

    const cleanName = rawName.replace(/\\/g, "/");
    if (BLOCKED_EXECUTABLE_EXTENSIONS.test(cleanName)) {
      blockedFiles.push(cleanName);
      securityFindings.push(`Blocked executable/script file "${cleanName}" (never executed).`);
      continue;
    }

    const declaredSize = Number((entry as any)._data?.uncompressedSize || 0);
    if (declaredSize > 0) {
      totalUncompressedBytes += declaredSize;
      if (totalUncompressedBytes > SKILL_LIMITS.MAX_ZIP_UNCOMPRESSED_BYTES) {
        return {
          valid: false,
          errors: [
            `Decompressed .zip contents exceed the safe ${Math.round(
              SKILL_LIMITS.MAX_ZIP_UNCOMPRESSED_BYTES / (1024 * 1024)
            )} MB limit.`,
          ],
          warnings: [],
          securityFindings: ["Zip-bomb / oversized uncompressed payload rejected."],
          requiresApprovalFor: [],
          sourceType: "zip",
          packageFiles,
          ignoredFiles,
          blockedFiles,
        };
      }
    }

    packageFiles.push(cleanName);
    if (/^skill\.md$/i.test(cleanName)) {
      rootSkillEntry = entry;
    } else if (SAFE_REFERENCE_ENTRY_REGEX.test(cleanName)) {
      referenceEntries.push({ cleanName, entry });
    }
  }

  if (!rootSkillEntry) {
    const nestedSkill = packageFiles.find((f) => /\/skill\.md$/i.test(f));
    return {
      valid: false,
      errors: [
        nestedSkill
          ? `Found "${nestedSkill}", but SKILL.md must be at the root of the .zip archive.`
          : "Missing required root SKILL.md file inside the .zip archive.",
      ],
      warnings: blockedFiles.length > 0 ? [`Blocked ${blockedFiles.length} executable/unsafe file(s).`] : [],
      securityFindings,
      requiresApprovalFor: [],
      sourceType: "zip",
      packageFiles,
      ignoredFiles,
      blockedFiles,
    };
  }

  let skillMarkdown = "";
  try {
    skillMarkdown = await rootSkillEntry.async("string");
    if (skillMarkdown.length > SKILL_LIMITS.MAX_ZIP_UNCOMPRESSED_BYTES) {
      return {
        valid: false,
        errors: ["Root SKILL.md exceeds the safe uncompressed size limit."],
        warnings: [],
        securityFindings: ["Oversized SKILL.md entry rejected."],
        requiresApprovalFor: [],
        sourceType: "zip",
        packageFiles,
        ignoredFiles,
        blockedFiles,
      };
    }
  } catch {
    return {
      valid: false,
      errors: ["Could not extract root SKILL.md from the .zip archive."],
      warnings: [],
      securityFindings,
      requiresApprovalFor: [],
      sourceType: "zip",
      packageFiles,
      ignoredFiles,
      blockedFiles,
    };
  }

  const mdResult = parseAndValidateSkillMarkdown(skillMarkdown, options);
  const combinedWarnings = [...mdResult.warnings];
  const referenceFiles: SkillReferenceFile[] = [];

  for (const refItem of referenceEntries.slice(0, SKILL_LIMITS.MAX_REFERENCE_FILES)) {
    try {
      const rawRefText = await refItem.entry.async("string");
      for (const check of SUSPICIOUS_INSTRUCTION_PATTERNS) {
        if (check.pattern.test(rawRefText)) {
          combinedWarnings.push(`Reference "${refItem.cleanName}": ${check.warning}`);
          securityFindings.push(`${refItem.cleanName}: ${check.security}`);
        }
      }
      const safeContent = stripUnsafeMarkup(rawRefText).slice(
        0,
        SKILL_LIMITS.MAX_REFERENCE_FILE_CHARS
      );
      if (rawRefText.length > SKILL_LIMITS.MAX_REFERENCE_FILE_CHARS) {
        combinedWarnings.push(
          `Reference "${refItem.cleanName}" exceeded ${SKILL_LIMITS.MAX_REFERENCE_FILE_CHARS} chars and was truncated.`
        );
      }
      referenceFiles.push({
        path: refItem.cleanName,
        title: deriveReferenceTitle(refItem.cleanName),
        kind: deriveReferenceKind(refItem.cleanName),
        content: safeContent,
        sizeBytes: safeContent.length,
      });
    } catch {
      combinedWarnings.push(`Could not read reference file "${refItem.cleanName}".`);
    }
  }

  if (referenceEntries.length > SKILL_LIMITS.MAX_REFERENCE_FILES) {
    combinedWarnings.push(
      `Only the first ${SKILL_LIMITS.MAX_REFERENCE_FILES} reference files were imported.`
    );
  }

  if (blockedFiles.length > 0) {
    combinedWarnings.push(
      `Blocked ${blockedFiles.length} unsafe/executable file(s) from the package: ${blockedFiles
        .slice(0, 4)
        .join(", ")}${blockedFiles.length > 4 ? "…" : ""}.`
    );
  }
  const combinedSecurity = Array.from(
    new Set([...(mdResult.securityFindings || []), ...securityFindings])
  );

  return {
    ...mdResult,
    warnings: Array.from(new Set(combinedWarnings)),
    securityFindings: combinedSecurity,
    sourceType: "zip",
    packageFiles,
    referenceFiles: referenceFiles.length > 0 ? referenceFiles : undefined,
    ignoredFiles,
    blockedFiles,
    parsedSkill: mdResult.parsedSkill
      ? {
          ...mdResult.parsedSkill,
          referenceFiles: referenceFiles.length > 0 ? referenceFiles : undefined,
          validationWarnings: Array.from(new Set(combinedWarnings)),
        }
      : undefined,
  };
}

export function buildSampleSkillTemplate(): string {
  return `---
name: Code Checklist Reviewer
description: Reviews code snippets for readability, edge cases, error handling, and clean structure.
version: 1.0.0
subcategory: Code Quality
keywords: [checklist, review snippet, audit code]
examples: [Review this TypeScript utility for edge cases, Check my API error handling]
dependencies: [adi-astra-codex]
tools: [none]
---
# Code Checklist Reviewer

## Guidelines
1. Check correctness, edge cases, and error handling first.
2. Flag unnecessary complexity or duplicated logic.
3. Suggest concise, practical improvements with short examples.
4. Keep feedback constructive and ordered by impact.`;
}
