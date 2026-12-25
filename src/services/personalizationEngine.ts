import {
  doc,
  getDoc,
  setDoc,
  collection,
  getDocs,
  query,
  orderBy,
  limit,
  deleteDoc,
} from "firebase/firestore";
import { auth, db, isFirestoreQuotaExceeded } from "./firebase";
import {
  createDefaultPersonalizationProfile,
  PERSONALIZATION_LIMITS,
  type FeedbackCategory,
  type LearnedPreferenceItem,
  type PersonalizationPreferenceCategory,
  type PersonalizationPreferenceSource,
  type PersonalizationProfile,
  type ResponseFeedbackRecord,
} from "../types/personalization";

const STORAGE_PREFIX = "adi_personalization_profile_v1_";
const FEEDBACK_LOCAL_PREFIX = "adi_personalization_feedback_v1_";
const PROFILE_CACHE_TTL_MS = 5 * 60 * 1000;
const PROFILE_DOC_ID = "profile";

interface CachedProfileEntry {
  profile: PersonalizationProfile;
  fetchedAt: number;
  syncedFromRemote: boolean;
}

const memoryProfileCache = new Map<string, CachedProfileEntry>();

function getStorageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId || "guest"}`;
}

function getFeedbackStorageKey(userId: string): string {
  return `${FEEDBACK_LOCAL_PREFIX}${userId || "guest"}`;
}

function resolveActiveUserId(explicitUid?: string | null): string | null {
  if (explicitUid && explicitUid.trim()) return explicitUid.trim();
  try {
    if (auth.currentUser?.uid) return auth.currentUser.uid;
    if (typeof window !== "undefined") {
      return localStorage.getItem("adi_current_user_uid") || null;
    }
  } catch {}
  return null;
}

function isRemoteAllowed(userId: string): boolean {
  if (!userId || userId === "guest" || userId.startsWith("guest_")) return false;
  if (isFirestoreQuotaExceeded()) return false;
  return Boolean(auth.currentUser && auth.currentUser.uid === userId);
}

function emitProfileChanged(profile: PersonalizationProfile): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(
      new CustomEvent("adi-personalization-profile-changed", {
        detail: {
          userId: profile.userId,
          modelTrainingEnabled: profile.modelTrainingEnabled,
          count: profile.learnedPreferences.length,
        },
      })
    );
  } catch {}
}

/**
 * Checks whether text appears to contain sensitive secrets, credentials, payment data,
 * or private identifiers that must NEVER be analyzed or stored in personalization data.
 */
export function containsSensitiveData(text: string): boolean {
  if (!text) return false;
  return (
    /\b(password|passwd|passcode|otp|pin\s*code|cvv|cvc|secret\s*key|private\s*key|api[\s_-]?key|access[\s_-]?token|bearer\s+[a-z0-9._-]{16,})\b/i.test(
      text
    ) ||
    /\b(astra_live_|AIza[0-9A-Za-z\-_]{20,}|sk-[a-zA-Z0-9]{16,}|ghp_[a-zA-Z0-9]{20,}|eyJ[a-zA-Z0-9_-]{12,}\.[a-zA-Z0-9_-]{12,})\b/.test(
      text
    ) ||
    /\b(?:\d[ -]*?){13,19}\b/.test(text) || // Credit/debit card-like digit sequences
    /\b\d{4}\s\d{4}\s\d{4}\b/.test(text) || // Aadhaar-like
    /\b\d{3}-\d{2}-\d{4}\b/.test(text) // SSN-like
  );
}

function sanitizeExcerpt(text: string, maxLen: number): string {
  if (!text || containsSensitiveData(text)) return "";
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/\b\+?\d[\d\s\-()]{8,}\d\b/g, "[phone]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function clampString(val: string | null | undefined, maxLen: number): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function sanitizeProfileForStorage(profile: PersonalizationProfile): PersonalizationProfile {
  const safeLearned = (Array.isArray(profile.learnedPreferences) ? profile.learnedPreferences : [])
    .slice(0, PERSONALIZATION_LIMITS.MAX_LEARNED_PREFERENCES)
    .map((item) => ({
      id: String(item.id || `${item.category}_${item.key}`).replace(/[^a-zA-Z0-9_\-]/g, "_").slice(0, 64),
      key: String(item.key || "pref").slice(0, 64),
      category: item.category,
      label: String(item.label || "").slice(0, PERSONALIZATION_LIMITS.MAX_PREF_LABEL_LEN),
      value: String(item.value || "").slice(0, PERSONALIZATION_LIMITS.MAX_PREF_VALUE_LEN),
      confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
      evidenceCount: Math.max(1, Math.min(9999, Math.round(Number(item.evidenceCount) || 1))),
      source: item.source,
      updatedAt: Number(item.updatedAt) || Date.now(),
      ...(item.userEdited ? { userEdited: true } : {}),
    }));

  const safeConfidence: Record<string, number> = {};
  for (const [k, v] of Object.entries(profile.confidenceScores || {}).slice(0, 40)) {
    const cleanKey = k.replace(/[^a-zA-Z0-9_\-]/g, "_").slice(0, 64);
    safeConfidence[cleanKey] = Math.max(0, Math.min(1, Number(v) || 0));
  }

  const safeCounters: Record<string, number> = {};
  for (const [k, v] of Object.entries(profile.signalCounters || {}).slice(0, 60)) {
    const cleanKey = k.replace(/[^a-zA-Z0-9_\-]/g, "_").slice(0, 64);
    safeCounters[cleanKey] = Math.max(0, Math.min(9999, Math.round(Number(v) || 0)));
  }

  return {
    userId: String(profile.userId || "guest"),
    modelTrainingEnabled: Boolean(profile.modelTrainingEnabled),
    consentGivenAt: typeof profile.consentGivenAt === "number" ? profile.consentGivenAt : null,
    preferredLanguage: clampString(profile.preferredLanguage, PERSONALIZATION_LIMITS.MAX_FIELD_LEN),
    preferredTone: clampString(profile.preferredTone, PERSONALIZATION_LIMITS.MAX_FIELD_LEN),
    preferredResponseLength: clampString(profile.preferredResponseLength, PERSONALIZATION_LIMITS.MAX_FIELD_LEN),
    preferredExplanationStyle: clampString(profile.preferredExplanationStyle, PERSONALIZATION_LIMITS.MAX_FIELD_LEN),
    preferredFormatting: clampString(profile.preferredFormatting, PERSONALIZATION_LIMITS.MAX_FIELD_LEN),
    studyPreferences: clampString(profile.studyPreferences, PERSONALIZATION_LIMITS.MAX_FIELD_LEN),
    technicalKnowledgeLevel: clampString(profile.technicalKnowledgeLevel, PERSONALIZATION_LIMITS.MAX_FIELD_LEN),
    communicationStyle: clampString(profile.communicationStyle, PERSONALIZATION_LIMITS.MAX_FIELD_LEN),
    frequentlyRequestedFormats: (Array.isArray(profile.frequentlyRequestedFormats)
      ? profile.frequentlyRequestedFormats
      : []
    )
      .map((s) => String(s).trim().slice(0, 64))
      .filter(Boolean)
      .slice(0, PERSONALIZATION_LIMITS.MAX_FORMAT_ITEMS),
    positiveFeedbackPatterns: (Array.isArray(profile.positiveFeedbackPatterns)
      ? profile.positiveFeedbackPatterns
      : []
    )
      .map((s) => String(s).trim().slice(0, 120))
      .filter(Boolean)
      .slice(0, PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS),
    negativeFeedbackPatterns: (Array.isArray(profile.negativeFeedbackPatterns)
      ? profile.negativeFeedbackPatterns
      : []
    )
      .map((s) => String(s).trim().slice(0, 120))
      .filter(Boolean)
      .slice(0, PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS),
    learnedPreferences: safeLearned,
    confidenceScores: safeConfidence,
    signalCounters: safeCounters,
    totalInteractionsAnalyzed: Math.max(0, Math.round(Number(profile.totalInteractionsAnalyzed) || 0)),
    totalLikesAnalyzed: Math.max(0, Math.round(Number(profile.totalLikesAnalyzed) || 0)),
    totalDislikesAnalyzed: Math.max(0, Math.round(Number(profile.totalDislikesAnalyzed) || 0)),
    lastUpdated: Number(profile.lastUpdated) || Date.now(),
    version: 1,
  };
}

function readLocalProfile(userId: string): PersonalizationProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(getStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return sanitizeProfileForStorage({
      ...createDefaultPersonalizationProfile(userId),
      ...parsed,
      userId,
    });
  } catch {
    return null;
  }
}

function writeLocalProfile(profile: PersonalizationProfile): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(getStorageKey(profile.userId), JSON.stringify(profile));
  } catch {}
}

/**
 * Synchronous, zero-latency cache read used by Live Call and fast chat routing.
 */
export function getCachedProfileSync(explicitUid?: string | null): PersonalizationProfile | null {
  const userId = resolveActiveUserId(explicitUid) || "guest";
  const cached = memoryProfileCache.get(userId);
  if (cached) return cached.profile;
  const local = readLocalProfile(userId);
  if (local) {
    memoryProfileCache.set(userId, {
      profile: local,
      fetchedAt: Date.now(),
      syncedFromRemote: false,
    });
    return local;
  }
  return null;
}

export function isModelTrainingEnabledSync(explicitUid?: string | null): boolean {
  const profile = getCachedProfileSync(explicitUid);
  return Boolean(profile?.modelTrainingEnabled);
}

/**
 * Loads the authenticated user's personalization profile with cache-first semantics.
 */
export async function loadPersonalizationProfile(
  explicitUid?: string | null,
  options?: { forceRemote?: boolean }
): Promise<PersonalizationProfile> {
  const userId = resolveActiveUserId(explicitUid) || "guest";
  const cached = memoryProfileCache.get(userId);
  const isFresh = cached && Date.now() - cached.fetchedAt < PROFILE_CACHE_TTL_MS;

  if (!options?.forceRemote && isFresh && (cached.syncedFromRemote || !isRemoteAllowed(userId))) {
    return cached.profile;
  }

  const localFallback = cached?.profile || readLocalProfile(userId) || createDefaultPersonalizationProfile(userId);

  if (!isRemoteAllowed(userId)) {
    memoryProfileCache.set(userId, { profile: localFallback, fetchedAt: Date.now(), syncedFromRemote: false });
    return localFallback;
  }

  try {
    const ref = doc(db, "users", userId, "personalization", PROFILE_DOC_ID);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const merged = sanitizeProfileForStorage({
        ...createDefaultPersonalizationProfile(userId),
        ...snap.data(),
        userId,
      });
      writeLocalProfile(merged);
      memoryProfileCache.set(userId, { profile: merged, fetchedAt: Date.now(), syncedFromRemote: true });
      return merged;
    }
    memoryProfileCache.set(userId, { profile: localFallback, fetchedAt: Date.now(), syncedFromRemote: true });
    return localFallback;
  } catch (err: any) {
    console.warn("[Personalization] Firestore read failed, using local cache:", err?.message || err);
    memoryProfileCache.set(userId, { profile: localFallback, fetchedAt: Date.now(), syncedFromRemote: false });
    return localFallback;
  }
}

let pendingRemoteSyncTimer: number | null = null;
const pendingRemoteProfiles = new Map<string, PersonalizationProfile>();

async function saveProfileToRemoteNow(profile: PersonalizationProfile): Promise<void> {
  if (!isRemoteAllowed(profile.userId)) return;
  try {
    const ref = doc(db, "users", profile.userId, "personalization", PROFILE_DOC_ID);
    await setDoc(ref, sanitizeProfileForStorage(profile));
  } catch (err: any) {
    console.warn("[Personalization] Firestore sync skipped/pending:", err?.message || err);
  }
}

export async function savePersonalizationProfile(
  profile: PersonalizationProfile,
  options?: { immediate?: boolean; silentEvent?: boolean }
): Promise<PersonalizationProfile> {
  const clean = sanitizeProfileForStorage({
    ...profile,
    lastUpdated: Date.now(),
  });
  writeLocalProfile(clean);
  memoryProfileCache.set(clean.userId, {
    profile: clean,
    fetchedAt: Date.now(),
    syncedFromRemote: isRemoteAllowed(clean.userId),
  });
  if (!options?.silentEvent) {
    emitProfileChanged(clean);
  }

  if (options?.immediate) {
    pendingRemoteProfiles.delete(clean.userId);
    await saveProfileToRemoteNow(clean);
  } else if (isRemoteAllowed(clean.userId)) {
    // Debounce background writes to keep Firestore write quota ultra-low
    pendingRemoteProfiles.set(clean.userId, clean);
    if (pendingRemoteSyncTimer === null && typeof window !== "undefined") {
      pendingRemoteSyncTimer = window.setTimeout(() => {
        pendingRemoteSyncTimer = null;
        const batch = Array.from(pendingRemoteProfiles.values());
        pendingRemoteProfiles.clear();
        for (const p of batch) {
          void saveProfileToRemoteNow(p);
        }
      }, 1500);
    }
  }
  return clean;
}

export async function setModelTrainingEnabled(
  userId: string | null | undefined,
  enabled: boolean,
  options?: { recordConsent?: boolean }
): Promise<PersonalizationProfile> {
  const uid = resolveActiveUserId(userId) || "guest";
  const current = await loadPersonalizationProfile(uid);
  const next: PersonalizationProfile = {
    ...current,
    userId: uid,
    modelTrainingEnabled: enabled,
    consentGivenAt: enabled
      ? options?.recordConsent || !current.consentGivenAt
        ? Date.now()
        : current.consentGivenAt
      : current.consentGivenAt,
    lastUpdated: Date.now(),
  };
  return savePersonalizationProfile(next, { immediate: true });
}

export async function resetPersonalizationProfile(
  userId: string | null | undefined,
  options?: { keepEnabled?: boolean }
): Promise<PersonalizationProfile> {
  const uid = resolveActiveUserId(userId) || "guest";
  const current = await loadPersonalizationProfile(uid);
  const fresh = createDefaultPersonalizationProfile(uid);
  if (options?.keepEnabled && current.modelTrainingEnabled) {
    fresh.modelTrainingEnabled = true;
    fresh.consentGivenAt = current.consentGivenAt;
  }
  try {
    if (typeof window !== "undefined") {
      localStorage.removeItem(getFeedbackStorageKey(uid));
    }
  } catch {}
  const saved = await savePersonalizationProfile(fresh, { immediate: true });

  // Best-effort clear remote feedback records (bounded)
  if (isRemoteAllowed(uid)) {
    try {
      const colRef = collection(db, "users", uid, "feedback");
      const snap = await getDocs(query(colRef, limit(50)));
      await Promise.all(snap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
    } catch {}
  }
  return saved;
}

export async function updateLearnedPreference(
  userId: string | null | undefined,
  preferenceId: string,
  updates: { label?: string; value: string }
): Promise<PersonalizationProfile> {
  const uid = resolveActiveUserId(userId) || "guest";
  const profile = await loadPersonalizationProfile(uid);
  const nextValue = updates.value.trim().slice(0, PERSONALIZATION_LIMITS.MAX_PREF_VALUE_LEN);
  if (!nextValue) return profile;

  const updatedItems = profile.learnedPreferences.map((item) => {
    if (item.id !== preferenceId) return item;
    return {
      ...item,
      label: updates.label ? updates.label.trim().slice(0, PERSONALIZATION_LIMITS.MAX_PREF_LABEL_LEN) : item.label,
      value: nextValue,
      confidence: 1,
      source: "manual" as const,
      userEdited: true,
      updatedAt: Date.now(),
    };
  });

  const target = updatedItems.find((i) => i.id === preferenceId);
  const next: PersonalizationProfile = {
    ...profile,
    learnedPreferences: updatedItems,
    confidenceScores: {
      ...profile.confidenceScores,
      ...(target ? { [target.key]: 1 } : {}),
    },
  };
  applyTopLevelField(next, target?.key, nextValue);
  return savePersonalizationProfile(next, { immediate: true });
}

export async function removeLearnedPreference(
  userId: string | null | undefined,
  preferenceId: string
): Promise<PersonalizationProfile> {
  const uid = resolveActiveUserId(userId) || "guest";
  const profile = await loadPersonalizationProfile(uid);
  const removed = profile.learnedPreferences.find((i) => i.id === preferenceId);
  const remaining = profile.learnedPreferences.filter((i) => i.id !== preferenceId);
  const nextCounters = { ...profile.signalCounters };
  const nextConfidence = { ...profile.confidenceScores };
  if (removed) {
    delete nextCounters[removed.key];
    delete nextConfidence[removed.key];
    for (const k of Object.keys(nextCounters)) {
      if (k.startsWith(`${removed.category}_`)) {
        delete nextCounters[k];
      }
    }
  }
  const next: PersonalizationProfile = {
    ...profile,
    learnedPreferences: remaining,
    signalCounters: nextCounters,
    confidenceScores: nextConfidence,
  };
  if (removed) {
    applyTopLevelField(next, removed.key, null);
  }
  return savePersonalizationProfile(next, { immediate: true });
}

function applyTopLevelField(profile: PersonalizationProfile, key: string | undefined, value: string | null): void {
  switch (key) {
    case "preferredLanguage":
      profile.preferredLanguage = value;
      break;
    case "preferredTone":
      profile.preferredTone = value;
      break;
    case "preferredResponseLength":
      profile.preferredResponseLength = value;
      break;
    case "preferredExplanationStyle":
      profile.preferredExplanationStyle = value;
      break;
    case "preferredFormatting":
      profile.preferredFormatting = value;
      break;
    case "studyPreferences":
      profile.studyPreferences = value;
      break;
    case "technicalKnowledgeLevel":
      profile.technicalKnowledgeLevel = value;
      break;
    case "communicationStyle":
      profile.communicationStyle = value;
      break;
    default:
      break;
  }
}

function upsertLearnedPreference(
  profile: PersonalizationProfile,
  params: {
    key: string;
    category: PersonalizationPreferenceCategory;
    label: string;
    value: string;
    source: PersonalizationPreferenceSource;
    increment?: number;
    minEvidence?: number;
  }
): boolean {
  const inc = params.increment ?? 1;
  const counterKey = `${params.key}__${params.value.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 28)}`;
  const nextCount = (profile.signalCounters[counterKey] || 0) + inc;
  profile.signalCounters[counterKey] = nextCount;

  const existingIdx = profile.learnedPreferences.findIndex((i) => i.key === params.key);
  const existing = existingIdx >= 0 ? profile.learnedPreferences[existingIdx] : null;

  // Never overwrite an explicit user-edited preference automatically
  if (existing?.userEdited) return false;

  const minEvidence = params.minEvidence ?? PERSONALIZATION_LIMITS.MIN_EVIDENCE_FOR_PROMOTION;
  if (nextCount < minEvidence) {
    return false;
  }

  // Only replace an existing learned preference if new evidence surpasses or matches with recent signal
  if (existing && existing.value !== params.value && nextCount < existing.evidenceCount) {
    return false;
  }

  const confidence = Math.min(0.96, Number((0.46 + Math.min(nextCount, 10) * 0.05).toFixed(2)));
  const item: LearnedPreferenceItem = {
    id: `pref_${params.key}`.replace(/[^a-zA-Z0-9_\-]/g, "_").slice(0, 64),
    key: params.key,
    category: params.category,
    label: params.label,
    value: params.value,
    confidence,
    evidenceCount: nextCount,
    source: params.source,
    updatedAt: Date.now(),
  };

  if (existingIdx >= 0) {
    profile.learnedPreferences[existingIdx] = item;
  } else {
    profile.learnedPreferences.push(item);
    if (profile.learnedPreferences.length > PERSONALIZATION_LIMITS.MAX_LEARNED_PREFERENCES) {
      // Drop lowest-confidence non-edited item
      profile.learnedPreferences.sort((a, b) => {
        if (a.userEdited !== b.userEdited) return a.userEdited ? -1 : 1;
        return b.confidence - a.confidence || b.updatedAt - a.updatedAt;
      });
      profile.learnedPreferences = profile.learnedPreferences.slice(
        0,
        PERSONALIZATION_LIMITS.MAX_LEARNED_PREFERENCES
      );
    }
  }

  profile.confidenceScores[params.key] = confidence;
  applyTopLevelField(profile, params.key, params.value);
  return true;
}

function pushUniqueBounded(list: string[], entry: string, maxLen: number): void {
  const clean = entry.trim().slice(0, 120);
  if (!clean) return;
  const idx = list.findIndex((i) => i.toLowerCase() === clean.toLowerCase());
  if (idx >= 0) list.splice(idx, 1);
  list.unshift(clean);
  if (list.length > maxLen) list.length = maxLen;
}

/**
 * Analyzes an eligible user message asynchronously to extract stable communication,
 * language, length, formatting, and study preferences. Never blocks response generation.
 */
export function recordInteractionSignalAsync(params: {
  userId?: string | null;
  userMessage: string;
  isTemporaryChat?: boolean;
  isUnpersonalized?: boolean;
}): void {
  if (params.isTemporaryChat || params.isUnpersonalized) return;
  const raw = (params.userMessage || "").trim();
  if (raw.length < 3 || containsSensitiveData(raw)) return;

  const uid = resolveActiveUserId(params.userId) || "guest";
  const cached = getCachedProfileSync(uid);
  if (!cached?.modelTrainingEnabled) return;

  // Fire-and-forget on next tick so chat/live latency is completely unaffected
  setTimeout(async () => {
    try {
      const profile = await loadPersonalizationProfile(uid);
      if (!profile.modelTrainingEnabled) return;

      const lower = raw.toLowerCase();
      let changed = false;

      // 1. Language detection (Devanagari Hindi, Romanized Hinglish, English)
      const hasDevanagari = /[\u0900-\u097F]{2,}/.test(raw);
      const hinglishMatches = (
        lower.match(
          /\b(kya|hai|hain|bata|batao|kar|karo|kaise|nahi|nhi|haan|han|yaar|bhai|re|ree|samjha|samjhao|chahiye|mera|meri|tera|meri|aaj|kal|thik|theek|accha|achha|matlab|sirf|thoda|zyada|bahut|bhi|aur|mein|me|ho|raha|rahi|rha|rhi|kaisa|kaisi|mujhe|tumhe|yeh|ye|woh|wo|kaun|kyun|kyu|kab|kahan|ek|do|karna|hota|hoti|milega|de|dedo)\b/g
        ) || []
      ).length;

      if (hasDevanagari) {
        if (
          upsertLearnedPreference(profile, {
            key: "preferredLanguage",
            category: "language",
            label: "Preferred Language",
            value: "Hindi",
            source: "interaction",
            minEvidence: 2,
          })
        ) {
          changed = true;
        }
      } else if (hinglishMatches >= 2) {
        if (
          upsertLearnedPreference(profile, {
            key: "preferredLanguage",
            category: "language",
            label: "Preferred Language",
            value: "Hinglish",
            source: "interaction",
            minEvidence: 2,
          })
        ) {
          changed = true;
        }
      }

      // 2. Response length preferences
      const wantsShort =
        /\b(short|brief|concise|tl;?dr|in\s*(?:1|2|3|few)\s*(?:lines?|sentences?|words?)|quick answer|summary only|pointwise|one[- ]line|chhota|chota|short me|short mein|important points only)\b/i.test(
          lower
        );
      const wantsDetailed =
        /\b(detailed|in[- ]depth|deep dive|thorough|elaborate|comprehensive|explain everything|full explanation|complete guide|detail mein|detail me|vistaar)\b/i.test(
          lower
        );

      if (wantsShort && !wantsDetailed) {
        if (
          upsertLearnedPreference(profile, {
            key: "preferredResponseLength",
            category: "length",
            label: "Response Length",
            value: "Short and concise",
            source: "interaction",
            minEvidence: 2,
          })
        ) {
          changed = true;
        }
      } else if (wantsDetailed && !wantsShort) {
        if (
          upsertLearnedPreference(profile, {
            key: "preferredResponseLength",
            category: "length",
            label: "Response Length",
            value: "Detailed and thorough",
            source: "interaction",
            minEvidence: 2,
          })
        ) {
          changed = true;
        }
      }

      // 3. Friendly / casual / Hinglish tone vs Formal / academic tone
      const isCasualFriendly =
        /\b(hi re|hi ree|hey bro|yo bro|oye|yaar|bhai|dude|bestie|haha|hehe|lol|lmao|sup|what'?s up|kya scene|bata kya|maja|mast)\b/i.test(
          lower
        ) || /[😂🤣😄😊👋🔥✨❤️😎😁😉]/.test(raw);
      const isFormalRequest =
        /\b(formal email|official letter|resignation|cover letter|thesis|dissertation|legal notice|academic paper|citation|ieee|apa format|executive summary|board presentation)\b/i.test(
          lower
        );

      if (isCasualFriendly && !isFormalRequest) {
        if (
          upsertLearnedPreference(profile, {
            key: "preferredTone",
            category: "tone",
            label: "Preferred Tone",
            value: "Friendly and casual",
            source: "interaction",
            minEvidence: 2,
          })
        ) {
          changed = true;
        }
        if (
          upsertLearnedPreference(profile, {
            key: "communicationStyle",
            category: "communication",
            label: "Communication Style",
            value: "Informal and conversational with natural emojis when appropriate",
            source: "interaction",
            minEvidence: 2,
          })
        ) {
          changed = true;
        }
      } else if (isFormalRequest) {
        if (
          upsertLearnedPreference(profile, {
            key: "communicationStyle",
            category: "communication",
            label: "Communication Style",
            value: "Clear, professional, and structured",
            source: "interaction",
            minEvidence: 3,
          })
        ) {
          changed = true;
        }
      }

      // 4. Formatting preferences
      if (/\b(bullet|bullets|bullet points?|points? mein|key points?)\b/i.test(lower)) {
        pushUniqueBounded(profile.frequentlyRequestedFormats, "Bullet points", PERSONALIZATION_LIMITS.MAX_FORMAT_ITEMS);
        if (
          upsertLearnedPreference(profile, {
            key: "preferredFormatting",
            category: "formatting",
            label: "Formatting Style",
            value: "Bullet points",
            source: "interaction",
            minEvidence: 2,
          })
        ) {
          changed = true;
        }
      } else if (/\b(table|tabular|comparison table|in a table)\b/i.test(lower)) {
        pushUniqueBounded(profile.frequentlyRequestedFormats, "Tables", PERSONALIZATION_LIMITS.MAX_FORMAT_ITEMS);
        if (
          upsertLearnedPreference(profile, {
            key: "preferredFormatting",
            category: "formatting",
            label: "Formatting Style",
            value: "Tables and structured comparisons",
            source: "interaction",
            minEvidence: 2,
          })
        ) {
          changed = true;
        }
      } else if (/\b(step[- ]by[- ]step|numbered steps?|walk me through|tutorial)\b/i.test(lower)) {
        pushUniqueBounded(profile.frequentlyRequestedFormats, "Step-by-step", PERSONALIZATION_LIMITS.MAX_FORMAT_ITEMS);
        if (
          upsertLearnedPreference(profile, {
            key: "preferredFormatting",
            category: "formatting",
            label: "Formatting Style",
            value: "Numbered step-by-step explanations",
            source: "interaction",
            minEvidence: 2,
          })
        ) {
          changed = true;
        }
      }

      // 5. Study / exam preferences
      if (/\b(exam|board|ncert|cbse|icse|jee|neet|homework|revision|notes?|definition|important questions?|syllabus|schoolwork|class\s*\d+)\b/i.test(lower)) {
        const studyVal = wantsShort
          ? "Simple exam-friendly answers with key points only"
          : "Clear study-friendly explanations with examples";
        if (
          upsertLearnedPreference(profile, {
            key: "studyPreferences",
            category: "study",
            label: "Study Preference",
            value: studyVal,
            source: "interaction",
            minEvidence: 2,
          })
        ) {
          changed = true;
        }
      }

      // 6. Explanation style & technical level
      if (/\b(eli5|like i'?m 5|simple words?|easy language|for beginners?|no jargon|aasan bhasha|simple example)\b/i.test(lower)) {
        if (
          upsertLearnedPreference(profile, {
            key: "preferredExplanationStyle",
            category: "style",
            label: "Explanation Style",
            value: "Simple, easy-to-understand explanations with relatable examples",
            source: "interaction",
            minEvidence: 2,
          })
        ) {
          changed = true;
        }
        if (
          upsertLearnedPreference(profile, {
            key: "technicalKnowledgeLevel",
            category: "technical",
            label: "Technical Depth",
            value: "Beginner-friendly",
            source: "interaction",
            minEvidence: 2,
          })
        ) {
          changed = true;
        }
      } else if (/\b(with examples?|practical example|real[- ]world example)\b/i.test(lower)) {
        if (
          upsertLearnedPreference(profile, {
            key: "preferredExplanationStyle",
            category: "style",
            label: "Explanation Style",
            value: "Example-driven practical explanations",
            source: "interaction",
            minEvidence: 2,
          })
        ) {
          changed = true;
        }
      } else if (/\b(big-?o|time complexity|architecture|concurrency|benchmark|production[- ]grade|kernel|microservice|system design)\b/i.test(lower)) {
        if (
          upsertLearnedPreference(profile, {
            key: "technicalKnowledgeLevel",
            category: "technical",
            label: "Technical Depth",
            value: "Advanced / engineering-grade",
            source: "interaction",
            minEvidence: 3,
          })
        ) {
          changed = true;
        }
      }

      profile.totalInteractionsAnalyzed = (profile.totalInteractionsAnalyzed || 0) + 1;
      await savePersonalizationProfile(profile, {
        immediate: false,
        silentEvent: !changed,
      });
    } catch (err) {
      console.warn("[Personalization] Signal extraction skipped:", err);
    }
  }, 0);
}

/**
 * Classifies feedback shortcomings from reason text and response characteristics
 * without assuming every dislike is about response length.
 */
export function classifyFeedbackCategories(params: {
  rating: "like" | "dislike";
  reason?: string;
  responseText?: string;
}): FeedbackCategory[] {
  const r = (params.reason || "").toLowerCase();
  const categories = new Set<FeedbackCategory>();

  const isTooShort =
    /\b(too short|too brief|not enough detail|insufficient(?: detail)?|missing(?: detail)?|more detail(?:ed|s)?|incomplete|cut off|shallow)\b/.test(r);
  if (isTooShort) {
    categories.add("too_short");
  }

  const isExplicitTooLong =
    /\b(too long|verbose|too much|lengthy|wall of text|shorter|ramble|wordy|keep it brief|be brief|too detailed)\b/.test(r);
  const impliesTooLong =
    !isTooShort && /\b(long|short|brief)\b/.test(r) && !/\bnot long\b/.test(r);
  if (isExplicitTooLong || impliesTooLong) {
    categories.add("too_long");
  }
  if (/\b(accurate|accuracy|wrong|incorrect|hallucinat|false|mistake|error)\b/.test(r)) {
    categories.add("accuracy");
  }
  if (/\b(relevant|relevance|off[- ]topic|unrelated|didn'?t answer|wrong question)\b/.test(r)) {
    categories.add("relevance");
  }
  if (/\b(tone|formal|robotic|rude|cold|casual|friendly|boring|preachy)\b/.test(r)) {
    categories.add("tone");
  }
  if (/\b(format|formatting|bullet|table|messy|hard to read|structure|markdown)\b/.test(r)) {
    categories.add("formatting");
  }
  if (/\b(instruction|follow|ignored|told you|asked for|constraint)\b/.test(r)) {
    categories.add("instructions");
  }
  if (/\b(understand|confusing|unclear|explanation|complex|jargon)\b/.test(r)) {
    categories.add("clarity");
  }

  if (categories.size === 0) {
    // Only infer weak hint from response shape when user gave no explicit reason
    categories.add("other");
  }
  return Array.from(categories);
}

/**
 * Records Like / Dislike feedback and updates the user's personal preference profile
 * when repeated patterns emerge. Never modifies shared Astra model weights.
 */
export function recordFeedbackSignalAsync(params: {
  userId?: string | null;
  sessionId?: string;
  messageId?: string;
  modelUsed?: string;
  rating: "like" | "dislike";
  reason?: string;
  promptText?: string;
  responseText?: string;
}): void {
  const uid = resolveActiveUserId(params.userId) || "guest";
  const cached = getCachedProfileSync(uid);
  if (!cached?.modelTrainingEnabled) return;

  setTimeout(async () => {
    try {
      const profile = await loadPersonalizationProfile(uid);
      if (!profile.modelTrainingEnabled) return;

      const responseText = (params.responseText || "").trim();
      const responseWordCount = responseText ? responseText.split(/\s+/).filter(Boolean).length : 0;
      const categories = classifyFeedbackCategories({
        rating: params.rating,
        reason: params.reason,
        responseText,
      });

      const record: ResponseFeedbackRecord = {
        id: `fb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        userId: uid,
        ...(params.sessionId ? { sessionId: params.sessionId.slice(0, 128) } : {}),
        ...(params.messageId ? { messageId: params.messageId.slice(0, 128) } : {}),
        ...(params.modelUsed ? { modelUsed: params.modelUsed.slice(0, PERSONALIZATION_LIMITS.MAX_MODEL_LEN) } : {}),
        rating: params.rating,
        ...(params.reason ? { reason: sanitizeExcerpt(params.reason, PERSONALIZATION_LIMITS.MAX_REASON_LEN) } : {}),
        categories,
        responseWordCount,
        ...(params.promptText ? { promptExcerpt: sanitizeExcerpt(params.promptText, PERSONALIZATION_LIMITS.MAX_PROMPT_EXCERPT_LEN) } : {}),
        createdAt: Date.now(),
      };

      // Cache compact local feedback history (max 40 entries)
      if (typeof window !== "undefined") {
        try {
          const raw = localStorage.getItem(getFeedbackStorageKey(uid));
          const list: ResponseFeedbackRecord[] = raw ? JSON.parse(raw) : [];
          list.unshift(record);
          localStorage.setItem(getFeedbackStorageKey(uid), JSON.stringify(list.slice(0, 40)));
        } catch {}
      }

      // Persist asynchronously to Firestore if signed in
      if (isRemoteAllowed(uid)) {
        try {
          const fbRef = doc(db, "users", uid, "feedback", record.id);
          await setDoc(fbRef, record);
        } catch (err: any) {
          console.warn("[Personalization] Feedback Firestore write skipped:", err?.message || err);
        }
      }

      const hasBullets = /(^|\n)\s*[-•*]\s+/m.test(responseText);
      const hasTable = /\|.+\|\n\|[\s:-]+\|/m.test(responseText);
      const hasSteps = /(^|\n)\s*\d+[.)]\s+/m.test(responseText);

      if (params.rating === "like") {
        profile.totalLikesAnalyzed = (profile.totalLikesAnalyzed || 0) + 1;
        if (responseWordCount > 0 && responseWordCount <= 90) {
          pushUniqueBounded(profile.positiveFeedbackPatterns, "Appreciates concise, direct answers", PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS);
          upsertLearnedPreference(profile, {
            key: "preferredResponseLength",
            category: "length",
            label: "Response Length",
            value: "Short and concise",
            source: "like",
            minEvidence: 2,
          });
        } else if (responseWordCount >= 220) {
          pushUniqueBounded(profile.positiveFeedbackPatterns, "Appreciates thorough, detailed answers", PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS);
          upsertLearnedPreference(profile, {
            key: "preferredResponseLength",
            category: "length",
            label: "Response Length",
            value: "Detailed and thorough",
            source: "like",
            minEvidence: 2,
          });
        }
        if (hasBullets) {
          pushUniqueBounded(profile.positiveFeedbackPatterns, "Likes bullet-point formatting", PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS);
          upsertLearnedPreference(profile, {
            key: "preferredFormatting",
            category: "formatting",
            label: "Formatting Style",
            value: "Bullet points",
            source: "like",
            minEvidence: 2,
          });
        } else if (hasTable) {
          pushUniqueBounded(profile.positiveFeedbackPatterns, "Likes comparison tables", PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS);
        } else if (hasSteps) {
          pushUniqueBounded(profile.positiveFeedbackPatterns, "Likes step-by-step structure", PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS);
        }
      } else {
        profile.totalDislikesAnalyzed = (profile.totalDislikesAnalyzed || 0) + 1;

        for (const cat of categories) {
          if (cat === "too_long") {
            pushUniqueBounded(profile.negativeFeedbackPatterns, "Dislikes overly long responses", PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS);
            upsertLearnedPreference(profile, {
              key: "preferredResponseLength",
              category: "length",
              label: "Response Length",
              value: "Short and concise",
              source: "dislike",
              minEvidence: 2,
            });
          } else if (cat === "too_short") {
            pushUniqueBounded(profile.negativeFeedbackPatterns, "Dislikes overly brief answers missing detail", PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS);
            upsertLearnedPreference(profile, {
              key: "preferredResponseLength",
              category: "length",
              label: "Response Length",
              value: "Detailed and thorough",
              source: "dislike",
              minEvidence: 2,
            });
          } else if (cat === "tone") {
            pushUniqueBounded(profile.negativeFeedbackPatterns, "Sensitive to mismatched tone (e.g., overly formal/robotic)", PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS);
            if (/formal|robotic|cold|stiff/i.test(params.reason || "")) {
              upsertLearnedPreference(profile, {
                key: "preferredTone",
                category: "tone",
                label: "Preferred Tone",
                value: "Friendly and conversational",
                source: "dislike",
                minEvidence: 2,
              });
            }
          } else if (cat === "formatting") {
            pushUniqueBounded(profile.negativeFeedbackPatterns, "Dislikes cluttered or unclear formatting", PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS);
            upsertLearnedPreference(profile, {
              key: "preferredFormatting",
              category: "formatting",
              label: "Formatting Style",
              value: "Clean structured bullet points",
              source: "dislike",
              minEvidence: 2,
            });
          } else if (cat === "clarity") {
            pushUniqueBounded(profile.negativeFeedbackPatterns, "Needs simpler, clearer explanations", PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS);
            upsertLearnedPreference(profile, {
              key: "preferredExplanationStyle",
              category: "style",
              label: "Explanation Style",
              value: "Simple, easy-to-understand explanations with key points",
              source: "dislike",
              minEvidence: 2,
            });
          } else if (cat === "accuracy") {
            pushUniqueBounded(profile.negativeFeedbackPatterns, "Prioritize strict factual verification", PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS);
          } else if (cat === "relevance") {
            pushUniqueBounded(profile.negativeFeedbackPatterns, "Stay tightly focused on the user's exact question", PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS);
          } else if (cat === "instructions") {
            pushUniqueBounded(profile.negativeFeedbackPatterns, "Follow explicit user constraints and format requests strictly", PERSONALIZATION_LIMITS.MAX_FEEDBACK_PATTERNS);
          }
        }
      }

      await savePersonalizationProfile(profile, { immediate: true });
    } catch (err) {
      console.warn("[Personalization] Feedback signal skipped:", err);
    }
  }, 0);
}

export async function loadRecentFeedbackRecords(
  userId?: string | null,
  maxItems = 15
): Promise<ResponseFeedbackRecord[]> {
  const uid = resolveActiveUserId(userId) || "guest";
  const readLocal = (): ResponseFeedbackRecord[] => {
    if (typeof window === "undefined") return [];
    try {
      const raw = localStorage.getItem(getFeedbackStorageKey(uid));
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(0, maxItems) : [];
    } catch {
      return [];
    }
  };

  if (!isRemoteAllowed(uid)) return readLocal();

  try {
    const colRef = collection(db, "users", uid, "feedback");
    const q = query(colRef, orderBy("createdAt", "desc"), limit(maxItems));
    const snap = await getDocs(q);
    if (!snap.empty) {
      return snap.docs.map((d) => d.data() as ResponseFeedbackRecord);
    }
    return readLocal();
  } catch {
    return readLocal();
  }
}

/**
 * Formats the compact adaptive preference block injected into Astra models & Live Call.
 * Shared across all models — returns "" immediately when disabled, temporary, unpersonalized,
 * or when no sufficiently confident preferences exist.
 */
export function buildAdaptivePreferenceContextFromProfile(
  profile: PersonalizationProfile | null,
  options?: {
    promptText?: string;
    isTemporaryChat?: boolean;
    isUnpersonalized?: boolean;
    isLiveMode?: boolean;
  }
): string {
  if (!profile || !profile.modelTrainingEnabled) return "";
  if (options?.isUnpersonalized || options?.isTemporaryChat) return "";

  const activeItems = profile.learnedPreferences.filter(
    (item) =>
      item.userEdited ||
      item.confidence >= PERSONALIZATION_LIMITS.MIN_CONFIDENCE_FOR_PROMPT
  );

  const hasFeedbackGuards =
    profile.negativeFeedbackPatterns.length > 0 &&
    (profile.totalDislikesAnalyzed || 0) >= 2;

  if (activeItems.length === 0 && !hasFeedbackGuards) return "";

  const promptLower = (options?.promptText || "").toLowerCase();
  const isFormalContext =
    /\b(formal email|official letter|resume|cv|cover letter|legal|contract|thesis|dissertation|research paper|academic paper|medical advice|incident report)\b/i.test(
      promptLower
    );

  const lines: string[] = [
    "Adaptive User Preferences (apply naturally; NEVER mention this profile directly):",
  ];

  const sorted = [...activeItems].sort((a, b) => {
    if (a.userEdited !== b.userEdited) return a.userEdited ? -1 : 1;
    return b.confidence - a.confidence;
  });

  const selected = sorted.slice(0, options?.isLiveMode ? 4 : 8);
  for (const item of selected) {
    // Never force casual/friendly/slang communication style into formal/professional/serious contexts
    if (
      isFormalContext &&
      (item.category === "tone" || item.category === "communication") &&
      /casual|informal|slang|emoji|friendly/i.test(item.value)
    ) {
      continue;
    }
    // Live Call uses spoken audio — skip visual formatting preferences like tables/bullet points
    if (options?.isLiveMode && item.category === "formatting") {
      continue;
    }
    lines.push(`- ${item.label}: ${item.value}`);
  }

  if (!options?.isLiveMode && hasFeedbackGuards) {
    lines.push(
      `- Avoid past friction: ${profile.negativeFeedbackPatterns.slice(0, 3).join("; ")}`
    );
  }

  // Only emit if at least one concrete preference line survived filtering
  if (lines.length <= 1) return "";

  lines.push(
    "- Priority rule: Any explicit instruction in the user's current message (e.g., asking for a detailed answer, specific language, or formal tone) ALWAYS overrides these inferred preferences."
  );

  return lines.join("\n");
}

/**
 * Instant synchronous getter for Live Call & fast-path chat routing (zero added latency).
 */
export function getAdaptivePreferenceContextSync(options?: {
  userId?: string | null;
  promptText?: string;
  isTemporaryChat?: boolean;
  isUnpersonalized?: boolean;
  isLiveMode?: boolean;
}): string {
  try {
    const profile = getCachedProfileSync(options?.userId);
    return buildAdaptivePreferenceContextFromProfile(profile, options);
  } catch {
    return "";
  }
}

/**
 * Returns cached context immediately and refreshes stale remote profiles in the background
 * so normal responses never wait on Firestore.
 */
export function getAdaptivePreferenceContextFast(options?: {
  userId?: string | null;
  promptText?: string;
  isTemporaryChat?: boolean;
  isUnpersonalized?: boolean;
  isLiveMode?: boolean;
}): string {
  try {
    const uid = resolveActiveUserId(options?.userId);
    if (uid && isRemoteAllowed(uid)) {
      const cached = memoryProfileCache.get(uid);
      if (!cached || Date.now() - cached.fetchedAt > PROFILE_CACHE_TTL_MS) {
        // Non-blocking background refresh
        void loadPersonalizationProfile(uid).catch(() => {});
      }
    }
    return getAdaptivePreferenceContextSync(options);
  } catch {
    return "";
  }
}
