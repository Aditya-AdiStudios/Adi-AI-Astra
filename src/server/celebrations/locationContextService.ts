import {
  SUPPORTED_COUNTRIES,
  type LocationPermissionMode,
  type UserGreetingPreferences,
  type UserLocationContext,
} from "../../shared/celebrations.js";
import { kvGet, kvSet } from "../storage/persistentStore.js";

const LOCATION_KV_NAMESPACE = "celebration_location";

export function isValidTimezone(tz: string): boolean {
  try {
    if (!tz || typeof tz !== "string") return false;
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getLocalDateParts(
  timezone = "Asia/Kolkata",
  date: Date = new Date()
): { dateKey: string; tomorrowKey: string; year: number; month: number; day: number; hour: number; minute: number } {
  const safeTz = isValidTimezone(timezone) ? timezone : "Asia/Kolkata";
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  const year = parseInt(get("year"), 10) || date.getUTCFullYear();
  const month = parseInt(get("month"), 10) || date.getUTCMonth() + 1;
  const day = parseInt(get("day"), 10) || date.getUTCDate();
  const hour = (parseInt(get("hour"), 10) || 0) % 24;
  const minute = parseInt(get("minute"), 10) || 0;

  const dateKey = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const tDate = new Date(Date.UTC(year, month - 1, day + 1));
  const tomorrowKey = `${tDate.getUTCFullYear()}-${String(tDate.getUTCMonth() + 1).padStart(2, "0")}-${String(tDate.getUTCDate()).padStart(2, "0")}`;

  return { dateKey, tomorrowKey, year, month, day, hour, minute };
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function diffDaysBetweenDateKeys(fromKey: string, toKey: string): number {
  const [y1, m1, d1] = fromKey.split("-").map((n) => parseInt(n, 10));
  const [y2, m2, d2] = toKey.split("-").map((n) => parseInt(n, 10));
  const a = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const b = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.round((b - a) / 86_400_000);
}

function inferCountryName(code: string, fallback = "India"): string {
  const upper = String(code || "").trim().toUpperCase();
  const match = SUPPORTED_COUNTRIES.find((c) => c.code === upper);
  return match?.name || fallback;
}

/**
 * Reverse-geocodes granted coordinates to country/state/city ONLY.
 * Precise lat/lng coordinates are deliberately NOT persisted anywhere.
 */
export async function resolveLocationFromCoordinates(params: {
  latitude: number;
  longitude: number;
  mode: LocationPermissionMode;
  timezone?: string;
}): Promise<UserLocationContext> {
  if (params.mode === "disabled") {
    throw new Error("Location permission is disabled.");
  }
  const lat = Number(params.latitude);
  const lon = Number(params.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new Error("Invalid coordinates.");
  }

  // Round coordinates for privacy before querying external reverse-geocoding
  const precision = params.mode === "precise" ? 2 : 1;
  const safeLat = Number(lat.toFixed(precision));
  const safeLon = Number(lon.toFixed(precision));
  const tz = isValidTimezone(params.timezone || "") ? String(params.timezone) : "Asia/Kolkata";

  let countryCode = "IN";
  let country = "India";
  let state = "";
  let city = "";

  try {
    const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(String(safeLat))}&longitude=${encodeURIComponent(String(safeLon))}&localityLanguage=en`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const data: any = await res.json();
      countryCode = String(data?.countryCode || "IN").trim().toUpperCase().slice(0, 8);
      country = String(data?.countryName || inferCountryName(countryCode)).trim().slice(0, 80);
      state = String(data?.principalSubdivision || "").trim().slice(0, 80);
      city = String(data?.city || data?.locality || "").trim().slice(0, 80);
    }
  } catch {
    // Secondary fallback to Nominatim (polite User-Agent, no raw GPS persistence)
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(String(safeLat))}&lon=${encodeURIComponent(String(safeLon))}&zoom=${params.mode === "precise" ? 10 : 6}`;
      const res = await fetch(url, {
        headers: { "User-Agent": "AdiAI-CelebrationContext/1.0" },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const data: any = await res.json();
        const addr = data?.address || {};
        countryCode = String(addr.country_code || "IN").trim().toUpperCase().slice(0, 8);
        country = String(addr.country || inferCountryName(countryCode)).trim().slice(0, 80);
        state = String(addr.state || addr.region || "").trim().slice(0, 80);
        city = String(addr.city || addr.town || addr.county || "").trim().slice(0, 80);
      }
    } catch {}
  }

  // Approximate mode intentionally omits fine-grained city if not needed
  const context: UserLocationContext = {
    permissionMode: params.mode,
    countryCode,
    country,
    state,
    city: params.mode === "precise" ? city : "",
    timezone: tz,
    source: params.mode === "precise" ? "browser_precise" : "browser_approximate",
    updatedAt: Date.now(),
  };

  return context;
}

export async function saveUserLocationContext(
  userId: string,
  context: UserLocationContext
): Promise<UserLocationContext> {
  const sanitized: UserLocationContext = {
    permissionMode: context.permissionMode,
    countryCode: String(context.countryCode || "IN").trim().toUpperCase().slice(0, 8),
    country: String(context.country || inferCountryName(context.countryCode)).trim().slice(0, 80),
    state: String(context.state || "").trim().slice(0, 80),
    city: context.permissionMode === "precise" ? String(context.city || "").trim().slice(0, 80) : "",
    timezone: isValidTimezone(context.timezone) ? context.timezone : "Asia/Kolkata",
    source: context.source,
    updatedAt: Date.now(),
  };
  if (userId && userId !== "anonymous" && !userId.startsWith("guest_")) {
    await kvSet(LOCATION_KV_NAMESPACE, userId, sanitized);
  }
  return sanitized;
}

export async function resolveEffectiveLocationContext(params: {
  userId?: string;
  prefs: UserGreetingPreferences;
  overrideCountryCode?: string;
  overrideCountry?: string;
  overrideState?: string;
  overrideCity?: string;
  overrideTimezone?: string;
}): Promise<UserLocationContext> {
  const tz = isValidTimezone(params.overrideTimezone || "")
    ? String(params.overrideTimezone)
    : isValidTimezone(params.prefs.timezone)
    ? params.prefs.timezone
    : "Asia/Kolkata";

  if (params.overrideCountry || params.overrideState || params.overrideCountryCode) {
    const code = String(params.overrideCountryCode || params.prefs.manualCountryCode || "IN")
      .trim()
      .toUpperCase()
      .slice(0, 8);
    return {
      permissionMode: params.prefs.locationMode,
      countryCode: code,
      country: String(params.overrideCountry || inferCountryName(code, params.prefs.manualCountry || "India")).trim().slice(0, 80),
      state: String(params.overrideState || "").trim().slice(0, 80),
      city: String(params.overrideCity || "").trim().slice(0, 80),
      timezone: tz,
      source: "profile_manual",
      updatedAt: Date.now(),
    };
  }

  if (params.userId && params.prefs.locationMode !== "disabled") {
    try {
      const saved = await kvGet<UserLocationContext>(LOCATION_KV_NAMESPACE, params.userId);
      if (saved && saved.countryCode) {
        return {
          ...saved,
          permissionMode: params.prefs.locationMode,
          city: params.prefs.locationMode === "precise" ? saved.city : "",
          timezone: tz,
        };
      }
    } catch {}
  }

  const manualCode = String(params.prefs.manualCountryCode || "IN").trim().toUpperCase();
  return {
    permissionMode: params.prefs.locationMode,
    countryCode: manualCode,
    country: params.prefs.manualCountry || inferCountryName(manualCode, "India"),
    state: params.prefs.manualState || "",
    city: params.prefs.manualCity || "",
    timezone: tz,
    source: params.prefs.manualState || params.prefs.manualCountryCode ? "profile_manual" : "default",
    updatedAt: params.prefs.updatedAt || Date.now(),
  };
}
