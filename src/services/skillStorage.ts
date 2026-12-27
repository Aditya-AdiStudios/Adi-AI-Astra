import {
  DEFAULT_SKILL_PREFERENCES,
  SKILL_LIMITS,
  type SkillDefinition,
  type SkillExecutionRecord,
  type SkillPreferences,
  type SkillToolPermission,
} from "../types/skills";
import { isBuiltinSkillId } from "../skills/registry";

const PREFS_KEY_PREFIX = "adi_astra_skills_prefs_v1_";
const CUSTOM_KEY_PREFIX = "adi_astra_skills_custom_v1_";
const HISTORY_KEY_PREFIX = "adi_astra_skills_history_v1_";

function normUid(userId?: string | null): string {
  return (userId || "").trim() || "guest";
}

function emitSkillsChanged(userId?: string | null, detail?: Record<string, any>) {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(
      new CustomEvent("adi-skills-changed", { detail: { userId: normUid(userId), ...detail } })
    );
  } catch {}
}

export function loadSkillPreferences(userId?: string | null): SkillPreferences {
  if (typeof localStorage === "undefined") return { ...DEFAULT_SKILL_PREFERENCES };
  try {
    const raw = localStorage.getItem(`${PREFS_KEY_PREFIX}${normUid(userId)}`);
    if (!raw) return { ...DEFAULT_SKILL_PREFERENCES };
    const parsed = JSON.parse(raw);
    const maxActive = Number(parsed?.maxActiveSkills);
    return {
      autoSkillsEnabled: parsed?.autoSkillsEnabled !== false,
      showActivityIndicator: parsed?.showActivityIndicator !== false,
      maxActiveSkills: Number.isFinite(maxActive)
        ? Math.max(
            SKILL_LIMITS.MIN_ACTIVE_SKILLS,
            Math.min(SKILL_LIMITS.MAX_ACTIVE_SKILLS_HARD, Math.round(maxActive))
          )
        : SKILL_LIMITS.DEFAULT_MAX_ACTIVE_SKILLS,
      disabledSkillIds: Array.isArray(parsed?.disabledSkillIds)
        ? Array.from(
            new Set<string>(
              parsed.disabledSkillIds.filter((id: unknown): id is string => typeof id === "string")
            )
          )
        : [],
      pinnedManualSkillIds: Array.isArray(parsed?.pinnedManualSkillIds)
        ? Array.from(
            new Set<string>(
              parsed.pinnedManualSkillIds.filter(
                (id: unknown): id is string => typeof id === "string"
              )
            )
          ).slice(0, SKILL_LIMITS.MAX_ACTIVE_SKILLS_HARD)
        : [],
      updatedAt: Number(parsed?.updatedAt) || 0,
    };
  } catch {
    return { ...DEFAULT_SKILL_PREFERENCES };
  }
}

export function saveSkillPreferences(
  prefs: SkillPreferences,
  userId?: string | null
): SkillPreferences {
  const sanitized: SkillPreferences = {
    autoSkillsEnabled: Boolean(prefs.autoSkillsEnabled),
    showActivityIndicator: Boolean(prefs.showActivityIndicator),
    maxActiveSkills: Math.max(
      SKILL_LIMITS.MIN_ACTIVE_SKILLS,
      Math.min(SKILL_LIMITS.MAX_ACTIVE_SKILLS_HARD, Math.round(prefs.maxActiveSkills || 3))
    ),
    disabledSkillIds: Array.from(new Set(prefs.disabledSkillIds || [])),
    pinnedManualSkillIds: Array.from(new Set(prefs.pinnedManualSkillIds || [])).slice(
      0,
      SKILL_LIMITS.MAX_ACTIVE_SKILLS_HARD
    ),
    updatedAt: Date.now(),
  };
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(`${PREFS_KEY_PREFIX}${normUid(userId)}`, JSON.stringify(sanitized));
    } catch {}
  }
  emitSkillsChanged(userId, { type: "preferences" });
  return sanitized;
}

export function resetSkillPreferences(userId?: string | null): SkillPreferences {
  return saveSkillPreferences(
    { ...DEFAULT_SKILL_PREFERENCES, disabledSkillIds: [], pinnedManualSkillIds: [], updatedAt: Date.now() },
    userId
  );
}

export function toggleSkillEnabled(
  skillId: string,
  enabled: boolean,
  userId?: string | null
): SkillPreferences {
  const current = loadSkillPreferences(userId);
  const disabled = new Set(current.disabledSkillIds);
  const pinned = new Set(current.pinnedManualSkillIds);
  if (enabled) disabled.delete(skillId);
  else {
    disabled.add(skillId);
    pinned.delete(skillId);
  }
  return saveSkillPreferences(
    { ...current, disabledSkillIds: Array.from(disabled), pinnedManualSkillIds: Array.from(pinned) },
    userId
  );
}

export function toggleManualPinnedSkill(
  skillId: string,
  userId?: string | null
): SkillPreferences {
  const current = loadSkillPreferences(userId);
  const pinned = new Set(current.pinnedManualSkillIds);
  const disabled = new Set(current.disabledSkillIds);
  if (pinned.has(skillId)) pinned.delete(skillId);
  else {
    disabled.delete(skillId);
    if (pinned.size >= SKILL_LIMITS.MAX_ACTIVE_SKILLS_HARD) {
      const oldest = pinned.values().next().value;
      if (oldest) pinned.delete(oldest);
    }
    pinned.add(skillId);
  }
  return saveSkillPreferences(
    { ...current, disabledSkillIds: Array.from(disabled), pinnedManualSkillIds: Array.from(pinned) },
    userId
  );
}

export function loadCustomSkills(userId?: string | null): SkillDefinition[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(`${CUSTOM_KEY_PREFIX}${normUid(userId)}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (s: any) =>
          s &&
          typeof s.id === "string" &&
          typeof s.name === "string" &&
          typeof s.instructions === "string" &&
          !isBuiltinSkillId(s.id)
      )
      .map((s: any) => ({
        ...s,
        trusted: false,
        source: s.source === "custom" ? "custom" : "imported",
        category: "custom" as const,
      }))
      .slice(0, SKILL_LIMITS.MAX_CUSTOM_SKILLS);
  } catch {
    return [];
  }
}

export function saveCustomSkill(
  skill: SkillDefinition,
  userId?: string | null
): SkillDefinition[] {
  if (isBuiltinSkillId(skill.id)) {
    throw new Error("Custom skills cannot overwrite a built-in Adi Astra skill ID.");
  }
  const existing = loadCustomSkills(userId);
  const sanitized: SkillDefinition = {
    ...skill,
    trusted: false,
    source: skill.source === "custom" ? "custom" : "imported",
    category: "custom",
    updatedAt: Date.now(),
    createdAt: skill.createdAt || Date.now(),
  };
  const next = [sanitized, ...existing.filter((s) => s.id !== sanitized.id)].slice(
    0,
    SKILL_LIMITS.MAX_CUSTOM_SKILLS
  );
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(`${CUSTOM_KEY_PREFIX}${normUid(userId)}`, JSON.stringify(next));
    } catch {}
  }
  emitSkillsChanged(userId, { type: "custom_skills" });
  return next;
}

export function deleteCustomSkill(
  skillId: string,
  userId?: string | null
): SkillDefinition[] {
  const next = loadCustomSkills(userId).filter((s) => s.id !== skillId);
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(`${CUSTOM_KEY_PREFIX}${normUid(userId)}`, JSON.stringify(next));
    } catch {}
  }
  const prefs = loadSkillPreferences(userId);
  if (prefs.disabledSkillIds.includes(skillId) || prefs.pinnedManualSkillIds.includes(skillId)) {
    saveSkillPreferences(
      {
        ...prefs,
        disabledSkillIds: prefs.disabledSkillIds.filter((id) => id !== skillId),
        pinnedManualSkillIds: prefs.pinnedManualSkillIds.filter((id) => id !== skillId),
      },
      userId
    );
  } else {
    emitSkillsChanged(userId, { type: "custom_skills" });
  }
  return next;
}

export function updateCustomSkillApprovedTools(
  skillId: string,
  approvedTools: SkillToolPermission[],
  userId?: string | null
): SkillDefinition[] {
  const existing = loadCustomSkills(userId);
  const target = existing.find((s) => s.id === skillId);
  if (!target) return existing;
  return saveCustomSkill(
    {
      ...target,
      approvedToolPermissions: Array.from(
        new Set(approvedTools.filter((t) => target.toolPermissions.includes(t)))
      ),
    },
    userId
  );
}

export function loadSkillExecutionHistory(userId?: string | null): SkillExecutionRecord[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(`${HISTORY_KEY_PREFIX}${normUid(userId)}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, SKILL_LIMITS.MAX_HISTORY_RECORDS) : [];
  } catch {
    return [];
  }
}

export function recordSkillExecutionHistory(
  records: SkillExecutionRecord[],
  userId?: string | null
): void {
  if (!records || records.length === 0 || typeof localStorage === "undefined") return;
  const terminalRecords = records
    .filter(
      (r) =>
        r.status === "completed" ||
        r.status === "applied" ||
        r.status === "failed" ||
        r.status === "partially_completed" ||
        r.status === "cancelled" ||
        r.status === "blocked"
    )
    .map((r) => ({
      ...r,
      // Store only a short non-sensitive excerpt, never full conversation transcripts
      promptExcerpt: typeof r.promptExcerpt === "string" ? r.promptExcerpt.slice(0, 120) : undefined,
    }));
  if (terminalRecords.length === 0) return;

  try {
    const existing = loadSkillExecutionHistory(userId);
    const seen = new Set<string>();
    const merged: SkillExecutionRecord[] = [];
    for (const item of [...terminalRecords, ...existing]) {
      if (!item?.executionId || seen.has(item.executionId)) continue;
      seen.add(item.executionId);
      merged.push(item);
      if (merged.length >= SKILL_LIMITS.MAX_HISTORY_RECORDS) break;
    }
    localStorage.setItem(`${HISTORY_KEY_PREFIX}${normUid(userId)}`, JSON.stringify(merged));
    emitSkillsChanged(userId, { type: "history" });
  } catch {}
}

export function clearSkillExecutionHistory(userId?: string | null): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(`${HISTORY_KEY_PREFIX}${normUid(userId)}`);
    emitSkillsChanged(userId, { type: "history" });
  } catch {}
}
