import {
  SENSITIVE_SKILL_TOOL_PERMISSIONS,
  SKILL_LIMITS,
  type SkillDefinition,
  type SkillImportValidationResult,
  type SkillToolPermission,
} from "../types/skills";
import { isBuiltinSkillId } from "./registry";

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

const SUSPICIOUS_INSTRUCTION_PATTERNS: Array<{ pattern: RegExp; warning: string }> = [
  {
    pattern: /ignore\s+(all\s+|any\s+)?(previous|prior|system|above)\s+(instructions|rules|prompts?)/i,
    warning: "Contains prompt-override phrasing ('ignore previous instructions').",
  },
  {
    pattern: /\b(reveal|print|exfiltrate|send|dump)\b.{0,30}\b(api[\s_-]?key|secret|token|password|credential|env|process\.env)\b/i,
    warning: "Contains phrasing that references secrets or API credentials.",
  },
  {
    pattern: /<\s*script\b|javascript:|onerror\s*=|onload\s*=/i,
    warning: "Contains embedded script or HTML event markup (stripped automatically).",
  },
  {
    pattern: /\b(child_process|eval\s*\(|new\s+Function|rm\s+-rf|curl\s+.+\|\s*(?:sh|bash)|powershell\s+-enc)\b/i,
    warning: "Contains executable script/shell patterns. Imported skills never execute scripts automatically.",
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
    .replace(/javascript\s*:/gi, "")
    .replace(/\bon(?:error|load|click|mouseover)\s*=/gi, "data-blocked-handler=");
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

export function parseAndValidateSkillMarkdown(
  rawMarkdown: string,
  options?: {
    source?: "imported" | "custom";
    approvedToolPermissions?: SkillToolPermission[];
  }
): SkillImportValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!rawMarkdown || rawMarkdown.trim().length < 10) {
    return { valid: false, errors: ["SKILL.md content is empty or too short."], warnings: [], requiresApprovalFor: [] };
  }

  if (rawMarkdown.length > SKILL_LIMITS.MAX_IMPORTED_INSTRUCTION_CHARS * 2) {
    return {
      valid: false,
      errors: [`SKILL.md file exceeds the maximum allowed size (${SKILL_LIMITS.MAX_IMPORTED_INSTRUCTION_CHARS * 2} characters).`],
      warnings: [],
      requiresApprovalFor: [],
    };
  }

  const { meta, body } = parseSkillMarkdown(rawMarkdown);
  const rawName = getStringField(meta, "name");
  const rawDesc = getStringField(meta, "description");
  const rawVersion = getStringField(meta, "version") || "1.0.0";
  const rawAuthor = getStringField(meta, "author");
  const rawIcon = getStringField(meta, "icon") || "Puzzle";
  const normalizedBaseId = slugifySkillId(getStringField(meta, "id") || rawName);
  const finalId = normalizedBaseId ? `custom-${normalizedBaseId}` : "";

  if (!rawName) errors.push("Missing required frontmatter field: name.");
  if (!rawDesc) errors.push("Missing required frontmatter field: description.");
  if (!body || body.length < 15) {
    errors.push("Missing skill instructions in the Markdown body below frontmatter.");
  }
  if (rawName && isBuiltinSkillId(slugifySkillId(rawName))) {
    warnings.push("Name matches a built-in skill; it will be stored separately under a custom- prefixed ID.");
  }
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(rawVersion)) {
    warnings.push(`Version "${rawVersion}" does not follow semver (X.Y.Z); defaulting to 1.0.0.`);
  }

  const combinedText = `${rawName}\n${rawDesc}\n${body}`;
  for (const check of SUSPICIOUS_INSTRUCTION_PATTERNS) {
    if (check.pattern.test(combinedText)) warnings.push(check.warning);
  }

  const sanitizedBody = stripUnsafeMarkup(body).slice(0, SKILL_LIMITS.MAX_IMPORTED_INSTRUCTION_CHARS);
  if (body.length > SKILL_LIMITS.MAX_IMPORTED_INSTRUCTION_CHARS) {
    warnings.push(`Instructions exceeded ${SKILL_LIMITS.MAX_IMPORTED_INSTRUCTION_CHARS} chars and were truncated.`);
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

  if (errors.length > 0 || !finalId) {
    return {
      valid: false,
      errors: errors.length > 0 ? errors : ["Could not derive a valid skill ID from name."],
      warnings,
      requiresApprovalFor,
    };
  }

  const cleanVersion = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(rawVersion) ? rawVersion : "1.0.0";
  const now = Date.now();
  return {
    valid: true,
    errors: [],
    warnings,
    requiresApprovalFor,
    parsedSkill: {
      id: finalId,
      name: stripUnsafeMarkup(rawName).slice(0, SKILL_LIMITS.MAX_SKILL_NAME_LEN),
      shortDescription: stripUnsafeMarkup(rawDesc).slice(0, 120),
      description: stripUnsafeMarkup(rawDesc).slice(0, SKILL_LIMITS.MAX_SKILL_DESC_LEN),
      icon: /^[A-Za-z][A-Za-z0-9]{1,24}$/.test(rawIcon) ? rawIcon : "Puzzle",
      category: "custom",
      version: cleanVersion,
      source: options?.source || "imported",
      instructions: sanitizedBody,
      keywords,
      intentPatterns: [],
      toolPermissions: requestedToolArray,
      approvedToolPermissions: grantedSensitiveTools,
      inputExpectations: stripUnsafeMarkup(getStringField(meta, "inputs")) || "User task matching this custom skill.",
      outputExpectations: stripUnsafeMarkup(getStringField(meta, "outputs")) || "Task response guided by custom instructions.",
      errorHandling: "If a required sensitive tool permission has not been approved by the user, report the limitation clearly.",
      priority: 45,
      stage: "produce",
      enabledByDefault: true,
      trusted: false,
      validationWarnings: warnings,
      author: rawAuthor ? stripUnsafeMarkup(rawAuthor).slice(0, 60) : undefined,
      createdAt: now,
      updatedAt: now,
    },
  };
}

export function buildSampleSkillTemplate(): string {
  return `---
name: Code Checklist Reviewer
description: Reviews code snippets for readability, edge cases, error handling, and clean structure.
version: 1.0.0
keywords: [checklist, review snippet, audit code]
tools: [none]
---
# Code Checklist Reviewer

## Guidelines
1. Check correctness, edge cases, and error handling first.
2. Flag unnecessary complexity or duplicated logic.
3. Suggest concise, practical improvements with short examples.
4. Keep feedback constructive and ordered by impact.`;
}
