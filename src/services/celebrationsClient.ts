import { apiFetch } from "../config/api";
import {
  createDefaultGreetingPreferences,
  type CelebrationDashboardPayload,
  type DailyConversationCard,
  type GeneratedGreetingResult,
  type GreetingHistoryEntry,
  type GreetingLanguage,
  type GreetingStyle,
  type LocationPermissionMode,
  type OccasionCategory,
  type OccasionRecord,
  type OccasionSourceRef,
  type UserGreetingPreferences,
  type UserLocationContext,
} from "../shared/celebrations";
import { auth } from "./firebase";

const DISMISS_CARD_KEY = (dateKey: string) => `adi_celebration_dismissed_${dateKey}`;
const LOCAL_PREFS_CACHE_KEY = (uid?: string) => `adi_celebration_prefs_${uid || "guest"}`;

export function getBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
  } catch {
    return "Asia/Kolkata";
  }
}

export function isTodayCompanionDismissed(dateKey: string): boolean {
  try {
    return localStorage.getItem(DISMISS_CARD_KEY(dateKey)) === "1";
  } catch {
    return false;
  }
}

export function dismissTodayCompanion(dateKey: string): void {
  try {
    localStorage.setItem(DISMISS_CARD_KEY(dateKey), "1");
  } catch {}
}

export function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function formatReadableDate(dateKey: string): string {
  const [y, m, d] = String(dateKey || "").split("-").map((n) => parseInt(n, 10));
  if (!y || !m || !d) return dateKey;
  try {
    return new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(y, m - 1, d)));
  } catch {
    return dateKey;
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const user = auth.currentUser;
    if (user && typeof user.getIdToken === "function") {
      const token = await user.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
  } catch {}
  return headers;
}

export function getCachedLocalGreetingPrefs(uid?: string): UserGreetingPreferences {
  try {
    const raw = localStorage.getItem(LOCAL_PREFS_CACHE_KEY(uid));
    if (raw) {
      return { ...createDefaultGreetingPreferences(getBrowserTimezone()), ...JSON.parse(raw) };
    }
  } catch {}
  return createDefaultGreetingPreferences(getBrowserTimezone());
}

function cacheLocalGreetingPrefs(uid: string | undefined, prefs: UserGreetingPreferences): void {
  try {
    localStorage.setItem(LOCAL_PREFS_CACHE_KEY(uid), JSON.stringify(prefs));
  } catch {}
}

export async function fetchCelebrationDashboard(params: {
  days?: 7 | 15 | 30;
  refresh?: boolean;
  userName?: string;
  countryCode?: string;
  country?: string;
  state?: string;
  city?: string;
} = {}): Promise<CelebrationDashboardPayload & { preferences: UserGreetingPreferences }> {
  const qs = new URLSearchParams();
  qs.set("days", String(params.days || 15));
  qs.set("timezone", getBrowserTimezone());
  if (params.refresh) qs.set("refresh", "true");
  if (params.userName) qs.set("name", params.userName.slice(0, 60));
  if (params.countryCode) qs.set("countryCode", params.countryCode);
  if (params.country) qs.set("country", params.country);
  if (params.state) qs.set("state", params.state);
  if (params.city) qs.set("city", params.city);

  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/celebrations/dashboard?${qs.toString()}`, { headers });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Unable to load celebrations.");
  }
  return data as CelebrationDashboardPayload & { preferences: UserGreetingPreferences };
}

export async function searchOccasionsLive(params: {
  query: string;
  countryCode?: string;
  state?: string;
}): Promise<{
  query: string;
  results: Array<{ title: string; url: string; domain: string; snippet: string; trustTier: OccasionSourceRef["trustTier"] }>;
  discovered: OccasionRecord[];
}> {
  const qs = new URLSearchParams();
  qs.set("query", params.query);
  qs.set("timezone", getBrowserTimezone());
  if (params.countryCode) qs.set("countryCode", params.countryCode);
  if (params.state) qs.set("state", params.state);

  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/celebrations/discover?${qs.toString()}`, { headers });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Unable to search occasions.");
  }
  return data;
}

export async function generateCelebrationGreeting(params: {
  occasionId?: string;
  occasionName: string;
  date?: string;
  emoji?: string;
  category?: OccasionCategory;
  locationRelevance?: string;
  shortDescription?: string;
  language?: GreetingLanguage;
  style?: GreetingStyle;
  recipient?: string;
  userName?: string;
  forceRegenerate?: boolean;
}): Promise<GeneratedGreetingResult> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/celebrations/greeting", {
    method: "POST",
    headers,
    body: JSON.stringify({ ...params, timezone: getBrowserTimezone() }),
  });
  const data = await res.json();
  if (!res.ok || !data?.success || !data?.greeting) {
    throw new Error(data?.error || "Unable to generate greeting.");
  }
  return data.greeting as GeneratedGreetingResult;
}

export async function fetchDailyCompanion(params: {
  language?: GreetingLanguage;
  userName?: string;
} = {}): Promise<DailyConversationCard[]> {
  const qs = new URLSearchParams();
  qs.set("timezone", getBrowserTimezone());
  if (params.language) qs.set("language", params.language);
  if (params.userName) qs.set("name", params.userName.slice(0, 60));
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/celebrations/daily-companion?${qs.toString()}`, { headers });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Unable to load daily companion.");
  }
  return (data.cards || []) as DailyConversationCard[];
}

export async function fetchGreetingPreferences(): Promise<{
  authenticated: boolean;
  preferences: UserGreetingPreferences;
  location: UserLocationContext;
}> {
  const headers = await getAuthHeaders();
  const qs = new URLSearchParams({ timezone: getBrowserTimezone() });
  const res = await apiFetch(`/api/celebrations/preferences?${qs.toString()}`, { headers });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Unable to load preferences.");
  }
  cacheLocalGreetingPrefs(auth.currentUser?.uid, data.preferences);
  return {
    authenticated: Boolean(data.authenticated),
    preferences: data.preferences as UserGreetingPreferences,
    location: data.location as UserLocationContext,
  };
}

export async function saveGreetingPreferences(
  updates: Partial<UserGreetingPreferences>
): Promise<{ preferences: UserGreetingPreferences; location: UserLocationContext }> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/celebrations/preferences", {
    method: "PUT",
    headers,
    body: JSON.stringify({ preferences: { ...updates, timezone: updates.timezone || getBrowserTimezone() } }),
  });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Sign in to save preferences.");
  }
  cacheLocalGreetingPrefs(auth.currentUser?.uid, data.preferences);
  return {
    preferences: data.preferences as UserGreetingPreferences,
    location: data.location as UserLocationContext,
  };
}

export async function updateManualLocation(params: {
  mode: LocationPermissionMode;
  countryCode: string;
  country: string;
  state: string;
  city?: string;
}): Promise<{ preferences: UserGreetingPreferences; location: UserLocationContext }> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/celebrations/location", {
    method: "POST",
    headers,
    body: JSON.stringify({ ...params, timezone: getBrowserTimezone() }),
  });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Unable to update location.");
  }
  cacheLocalGreetingPrefs(auth.currentUser?.uid, data.preferences);
  return {
    preferences: data.preferences as UserGreetingPreferences,
    location: data.location as UserLocationContext,
  };
}

/**
 * Explicitly requests browser geolocation ONLY when invoked by a user action.
 * Coordinates are rounded and reverse-geocoded on the server; raw GPS is never stored.
 */
export async function updateLocationFromBrowser(
  mode: Exclude<LocationPermissionMode, "disabled">
): Promise<{ preferences: UserGreetingPreferences; location: UserLocationContext }> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    throw new Error("Location access is not available on this device or browser.");
  }

  const position = await new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: mode === "precise",
      timeout: 10_000,
      maximumAge: 300_000,
    });
  });

  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/celebrations/location", {
    method: "POST",
    headers,
    body: JSON.stringify({
      mode,
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      timezone: getBrowserTimezone(),
    }),
  });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Unable to save location preferences.");
  }
  cacheLocalGreetingPrefs(auth.currentUser?.uid, data.preferences);
  return {
    preferences: data.preferences as UserGreetingPreferences,
    location: data.location as UserLocationContext,
  };
}

export async function fetchGreetingHistory(limit = 30): Promise<GreetingHistoryEntry[]> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/celebrations/history?limit=${limit}`, { headers });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Unable to load greeting history.");
  }
  return (data.history || []) as GreetingHistoryEntry[];
}

export async function clearGreetingHistory(): Promise<number> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/celebrations/history", {
    method: "DELETE",
    headers,
  });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Unable to clear greeting history.");
  }
  return Number(data.deleted || 0);
}

export async function scheduleOccasionReminder(params: {
  occasionId: string;
  occasionName: string;
  date: string;
  daysBefore?: number;
}): Promise<any> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/celebrations/remind", {
    method: "POST",
    headers,
    body: JSON.stringify({
      ...params,
      timezone: getBrowserTimezone(),
    }),
  });
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Sign in to schedule reminders.");
  }
  return data.reminder;
}
