import {
  createDefaultGreetingPreferences,
  normalizeGreetingPreferences,
  type UserGreetingPreferences,
} from "../../shared/celebrations.js";
import { kvGet, kvListByPrefix, kvSet } from "../storage/persistentStore.js";

const GREETING_PREFS_NAMESPACE = "celebration_prefs";

function isValidUid(userId: string): boolean {
  const clean = String(userId || "").trim();
  return Boolean(clean && clean !== "anonymous" && !clean.startsWith("guest_"));
}

export async function getUserGreetingPreferences(
  userId: string,
  fallbackTimezone = "Asia/Kolkata"
): Promise<UserGreetingPreferences> {
  if (!isValidUid(userId)) {
    return createDefaultGreetingPreferences(fallbackTimezone);
  }
  try {
    const stored = await kvGet<Partial<UserGreetingPreferences>>(GREETING_PREFS_NAMESPACE, userId);
    return normalizeGreetingPreferences(stored, fallbackTimezone);
  } catch {
    return createDefaultGreetingPreferences(fallbackTimezone);
  }
}

export async function saveUserGreetingPreferences(
  userId: string,
  incoming: Partial<UserGreetingPreferences>,
  fallbackTimezone = "Asia/Kolkata"
): Promise<UserGreetingPreferences> {
  if (!isValidUid(userId)) {
    throw new Error("Sign in required to save celebration preferences.");
  }
  const current = await getUserGreetingPreferences(userId, fallbackTimezone);
  const merged = normalizeGreetingPreferences(
    {
      ...current,
      ...incoming,
      occasionCategories: incoming.occasionCategories
        ? { ...current.occasionCategories, ...incoming.occasionCategories }
        : current.occasionCategories,
      companionCategories: incoming.companionCategories
        ? { ...current.companionCategories, ...incoming.companionCategories }
        : current.companionCategories,
      notificationToggles: incoming.notificationToggles
        ? { ...current.notificationToggles, ...incoming.notificationToggles }
        : current.notificationToggles,
      updatedAt: Date.now(),
    },
    current.timezone || fallbackTimezone
  );
  await kvSet(GREETING_PREFS_NAMESPACE, userId, merged);
  return merged;
}

export async function listOptedInCelebrationUsers(): Promise<
  Array<{ userId: string; prefs: UserGreetingPreferences }>
> {
  try {
    const rows = await kvListByPrefix<UserGreetingPreferences>(GREETING_PREFS_NAMESPACE, "");
    const out: Array<{ userId: string; prefs: UserGreetingPreferences }> = [];
    for (const row of rows) {
      const userId = String(row.key || "").trim();
      if (!isValidUid(userId)) continue;
      const prefs = normalizeGreetingPreferences(row.value);
      if (prefs.enabled && prefs.notificationsEnabled) {
        out.push({ userId, prefs });
      }
    }
    return out;
  } catch {
    return [];
  }
}
