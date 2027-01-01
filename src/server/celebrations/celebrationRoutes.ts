import { Router } from "express";
import {
  SUPPORTED_GREETING_LANGUAGES,
  type CelebrationDashboardPayload,
  type GreetingLanguage,
  type GreetingStyle,
  type LocationPermissionMode,
  type OccasionCategory,
  type UserGreetingPreferences,
} from "../../shared/celebrations.js";
import { sanitizeNotificationDeepLink } from "../../shared/notifications.js";
import { scheduleUserNotification } from "../notifications/notificationService.js";
import {
  checkUserRateLimit,
  requireAuthenticatedCaller,
  resolveCallerIdentity,
} from "../security/firebaseAuth.js";
import { getCelebrationSchedulerStatus } from "./celebrationNotificationService.js";
import { buildDailyCompanionCards } from "./dailyConversationService.js";
import { generatePersonalizedGreeting } from "./greetingGenerationService.js";
import {
  clearUserGreetingHistory,
  listUserGreetingHistory,
} from "./greetingHistoryService.js";
import {
  addDaysToDateKey,
  getLocalDateParts,
  isValidTimezone,
  resolveEffectiveLocationContext,
  resolveLocationFromCoordinates,
  saveUserLocationContext,
} from "./locationContextService.js";
import {
  getOccasionsForWindow,
  searchOccasionsOnDemand,
} from "./occasionDiscoveryService.js";
import {
  getUserGreetingPreferences,
  saveUserGreetingPreferences,
} from "./userGreetingPreferencesService.js";

const VALID_LANGUAGES = new Set<string>(SUPPORTED_GREETING_LANGUAGES.map((l) => l.code));
const VALID_STYLES = new Set<GreetingStyle>(["short", "warm_long", "friendly", "professional", "bilingual"]);
const VALID_LOCATION_MODES = new Set<LocationPermissionMode>(["disabled", "approximate", "precise"]);
const VALID_CATEGORIES = new Set<OccasionCategory>([
  "indian_festival",
  "national",
  "regional",
  "international",
  "awareness",
  "cultural",
]);

function normalizeWindowDays(raw: unknown): 7 | 15 | 30 {
  const n = Number(raw);
  if (n === 7) return 7;
  if (n === 30) return 30;
  return 15;
}

function sanitizeLanguage(raw: unknown, fallback: GreetingLanguage): GreetingLanguage {
  const s = String(raw || "").trim();
  return VALID_LANGUAGES.has(s) ? (s as GreetingLanguage) : fallback;
}

function sanitizeStyle(raw: unknown, fallback: GreetingStyle): GreetingStyle {
  const s = String(raw || "").trim();
  return VALID_STYLES.has(s as GreetingStyle) ? (s as GreetingStyle) : fallback;
}

function sanitizeShortString(raw: unknown, maxLen: number): string {
  return String(raw || "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .trim()
    .slice(0, maxLen);
}

function getClientKey(req: any, userId: string): string {
  if (userId) return `u:${userId}`;
  const fwd = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  return `ip:${fwd || req.ip || "local"}`;
}

export function createCelebrationRoutes(deps: { authAdmin?: any } = {}): Router {
  const router = Router();
  const { authAdmin } = deps;

  /**
   * GET /api/celebrations/dashboard
   * Returns today/tomorrow/upcoming occasions + daily companion cards + user preferences.
   * Safe for both authenticated users and guests (guests receive defaults & non-persisted data).
   */
  router.get("/api/celebrations/dashboard", async (req: any, res: any) => {
    try {
      const caller = await resolveCallerIdentity(req, authAdmin);
      const userId = caller.isAuthenticated ? caller.userId : "";
      const windowDays = normalizeWindowDays(req.query?.days);
      const requestedTz = sanitizeShortString(req.query?.timezone, 64);
      const safeTz = isValidTimezone(requestedTz) ? requestedTz : "Asia/Kolkata";

      const prefs = await getUserGreetingPreferences(userId, safeTz);
      const effectiveTz = isValidTimezone(requestedTz) ? requestedTz : prefs.timezone || "Asia/Kolkata";

      const location = await resolveEffectiveLocationContext({
        userId: userId || undefined,
        prefs,
        overrideCountryCode: sanitizeShortString(req.query?.countryCode, 8) || undefined,
        overrideCountry: sanitizeShortString(req.query?.country, 80) || undefined,
        overrideState: sanitizeShortString(req.query?.state, 80) || undefined,
        overrideCity: sanitizeShortString(req.query?.city, 80) || undefined,
        overrideTimezone: effectiveTz,
      });

      const localParts = getLocalDateParts(effectiveTz);
      const forceRefresh = String(req.query?.refresh || "").toLowerCase() === "true";

      if (forceRefresh) {
        const rl = checkUserRateLimit(`celeb_refresh:${getClientKey(req, userId)}`, 6, 60_000);
        if (!rl.allowed) {
          return res.status(429).json({
            error: "Please wait a moment before refreshing occasions again.",
          });
        }
      }

      const { occasions, cacheStatus, lastRefreshedAt } = await getOccasionsForWindow({
        todayKey: localParts.dateKey,
        windowDays,
        location,
        enabledCategories: prefs.occasionCategories,
        forceRefresh,
        allowLiveSearch: true,
      });

      const todayOccasions = occasions.filter((o) => o.countdownDays === 0);
      const tomorrowOccasions = occasions.filter((o) => o.countdownDays === 1);
      const upcomingOccasions = occasions.filter((o) => o.countdownDays >= 2);

      const userName = sanitizeShortString(caller.name || req.query?.name, 60);
      const companionCards = buildDailyCompanionCards({
        userName,
        timezone: effectiveTz,
        language: prefs.language,
        enabledCategories: prefs.companionCategories,
      });

      let featuredGreeting = null;
      if (todayOccasions.length > 0) {
        try {
          featuredGreeting = await generatePersonalizedGreeting({
            userId: userId || undefined,
            userName,
            occasion: todayOccasions[0],
            language: prefs.language,
            style: prefs.style,
            saveToHistory: false,
          });
        } catch {
          featuredGreeting = null;
        }
      }

      const payload: CelebrationDashboardPayload & { preferences: UserGreetingPreferences } = {
        dateKey: localParts.dateKey,
        tomorrowKey: localParts.tomorrowKey,
        timezone: effectiveTz,
        windowDays,
        location,
        todayOccasions,
        tomorrowOccasions,
        upcomingOccasions,
        featuredGreeting,
        companionCards,
        preferences: prefs,
        cacheStatus,
        lastRefreshedAt,
        scheduler: getCelebrationSchedulerStatus(),
      };

      return res.json({ success: true, ...payload });
    } catch (err: any) {
      return res.status(500).json({
        error: "Unable to load celebrations right now.",
        details: err?.message ? String(err.message).slice(0, 160) : undefined,
      });
    }
  });

  /**
   * GET /api/celebrations/discover
   * On-demand live web search for festivals, observances, or regional occasions.
   */
  router.get("/api/celebrations/discover", async (req: any, res: any) => {
    try {
      const caller = await resolveCallerIdentity(req, authAdmin);
      const userId = caller.isAuthenticated ? caller.userId : "";
      const rl = checkUserRateLimit(`celeb_discover:${getClientKey(req, userId)}`, 10, 60_000);
      if (!rl.allowed) {
        return res.status(429).json({ error: "Search rate limit reached. Please try again shortly." });
      }

      const query = sanitizeShortString(req.query?.query, 160);
      const requestedTz = sanitizeShortString(req.query?.timezone, 64);
      const safeTz = isValidTimezone(requestedTz) ? requestedTz : "Asia/Kolkata";
      const prefs = await getUserGreetingPreferences(userId, safeTz);
      const location = await resolveEffectiveLocationContext({
        userId: userId || undefined,
        prefs,
        overrideCountryCode: sanitizeShortString(req.query?.countryCode, 8) || undefined,
        overrideCountry: sanitizeShortString(req.query?.country, 80) || undefined,
        overrideState: sanitizeShortString(req.query?.state, 80) || undefined,
        overrideTimezone: safeTz,
      });

      const localParts = getLocalDateParts(safeTz);
      const result = await searchOccasionsOnDemand({
        query,
        location,
        todayKey: localParts.dateKey,
      });

      return res.json({
        success: true,
        todayDateKey: localParts.dateKey,
        location,
        ...result,
      });
    } catch {
      return res.status(500).json({ error: "Unable to search occasions right now." });
    }
  });

  /**
   * POST /api/celebrations/greeting
   * Generates a personalized greeting (with duplicate prevention when not regenerating).
   */
  router.post("/api/celebrations/greeting", async (req: any, res: any) => {
    try {
      const caller = await resolveCallerIdentity(req, authAdmin);
      const userId = caller.isAuthenticated ? caller.userId : "";
      const rl = checkUserRateLimit(`celeb_greeting:${getClientKey(req, userId)}`, 20, 60_000);
      if (!rl.allowed) {
        return res.status(429).json({ error: "Too many greeting requests. Please wait a moment." });
      }

      const body = req.body || {};
      const safeTz = isValidTimezone(body.timezone) ? String(body.timezone) : "Asia/Kolkata";
      const prefs = await getUserGreetingPreferences(userId, safeTz);
      const localParts = getLocalDateParts(prefs.timezone || safeTz);

      const occasionName = sanitizeShortString(body.occasionName, 100);
      if (!occasionName) {
        return res.status(400).json({ error: "Please provide an occasion name." });
      }

      const rawCategory = sanitizeShortString(body.category, 40) as OccasionCategory;
      const category: OccasionCategory = VALID_CATEGORIES.has(rawCategory) ? rawCategory : "cultural";
      const rawDate = sanitizeShortString(body.date, 20);
      const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : localParts.dateKey;
      const occasionId =
        sanitizeShortString(body.occasionId, 80) ||
        `${occasionName.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_${dateKey}`;
      const emoji = sanitizeShortString(body.emoji, 12) || "🎉";
      const locationRelevance = sanitizeShortString(body.locationRelevance, 80) || "Celebration";
      const shortDescription = sanitizeShortString(body.shortDescription, 220) || occasionName;

      const language = sanitizeLanguage(body.language, prefs.language);
      const style = sanitizeStyle(body.style, prefs.style);
      const recipient = sanitizeShortString(body.recipient, 80) || undefined;
      const userName = sanitizeShortString(body.userName || caller.name, 60);
      const forceRegenerate = Boolean(body.forceRegenerate);

      const greeting = await generatePersonalizedGreeting({
        userId: userId || undefined,
        userName,
        occasion: {
          id: occasionId,
          name: occasionName,
          emoji,
          date: dateKey,
          category,
          locationRelevance,
          shortDescription,
        },
        language,
        style,
        recipient,
        forceRegenerate,
        saveToHistory: Boolean(userId),
        greetingType: recipient ? "manual" : "occasion",
      });

      return res.json({ success: true, greeting });
    } catch {
      return res.status(500).json({ error: "Unable to generate greeting right now." });
    }
  });

  /**
   * GET /api/celebrations/daily-companion
   * Returns personalized time-aware daily companion cards.
   */
  router.get("/api/celebrations/daily-companion", async (req: any, res: any) => {
    try {
      const caller = await resolveCallerIdentity(req, authAdmin);
      const userId = caller.isAuthenticated ? caller.userId : "";
      const requestedTz = sanitizeShortString(req.query?.timezone, 64);
      const safeTz = isValidTimezone(requestedTz) ? requestedTz : "Asia/Kolkata";
      const prefs = await getUserGreetingPreferences(userId, safeTz);
      const language = sanitizeLanguage(req.query?.language, prefs.language);
      const userName = sanitizeShortString(caller.name || req.query?.name, 60);

      const cards = buildDailyCompanionCards({
        userName,
        timezone: isValidTimezone(requestedTz) ? requestedTz : prefs.timezone || safeTz,
        language,
        enabledCategories: prefs.companionCategories,
      });

      return res.json({ success: true, cards });
    } catch {
      return res.status(500).json({ error: "Unable to load daily companion cards." });
    }
  });

  /**
   * GET /api/celebrations/preferences
   */
  router.get("/api/celebrations/preferences", async (req: any, res: any) => {
    try {
      const caller = await resolveCallerIdentity(req, authAdmin);
      const userId = caller.isAuthenticated ? caller.userId : "";
      const requestedTz = sanitizeShortString(req.query?.timezone, 64);
      const safeTz = isValidTimezone(requestedTz) ? requestedTz : "Asia/Kolkata";
      const preferences = await getUserGreetingPreferences(userId, safeTz);
      const location = await resolveEffectiveLocationContext({
        userId: userId || undefined,
        prefs: preferences,
        overrideTimezone: safeTz,
      });
      return res.json({
        success: true,
        authenticated: caller.isAuthenticated,
        preferences,
        location,
      });
    } catch {
      return res.status(500).json({ error: "Unable to load celebration preferences." });
    }
  });

  /**
   * PUT /api/celebrations/preferences (auth required)
   */
  router.put("/api/celebrations/preferences", async (req: any, res: any) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const incoming = req.body?.preferences || req.body || {};
      const safeTz = isValidTimezone(incoming.timezone) ? String(incoming.timezone) : "Asia/Kolkata";
      const saved = await saveUserGreetingPreferences(caller.userId, incoming, safeTz);
      const location = await resolveEffectiveLocationContext({
        userId: caller.userId,
        prefs: saved,
      });
      return res.json({ success: true, preferences: saved, location });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || "Unable to save celebration preferences." });
    }
  });

  /**
   * POST /api/celebrations/location (auth required)
   * Updates user's location-based experience setting.
   * Raw GPS coordinates are NEVER persisted — only rounded reverse-geocoded country/state/city.
   */
  router.post("/api/celebrations/location", async (req: any, res: any) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const body = req.body || {};
      const rawMode = String(body.mode || "disabled").trim() as LocationPermissionMode;
      const mode: LocationPermissionMode = VALID_LOCATION_MODES.has(rawMode) ? rawMode : "disabled";
      const safeTz = isValidTimezone(body.timezone) ? String(body.timezone) : "Asia/Kolkata";

      let updatedPrefs = await saveUserGreetingPreferences(
        caller.userId,
        {
          locationMode: mode,
          timezone: safeTz,
          ...(body.countryCode !== undefined
            ? { manualCountryCode: sanitizeShortString(body.countryCode, 8).toUpperCase() || "IN" }
            : {}),
          ...(body.country !== undefined
            ? { manualCountry: sanitizeShortString(body.country, 80) || "India" }
            : {}),
          ...(body.state !== undefined ? { manualState: sanitizeShortString(body.state, 80) } : {}),
          ...(body.city !== undefined ? { manualCity: sanitizeShortString(body.city, 80) } : {}),
        },
        safeTz
      );

      let location;
      if (mode === "disabled") {
        location = await saveUserLocationContext(caller.userId, {
          permissionMode: "disabled",
          countryCode: updatedPrefs.manualCountryCode || "IN",
          country: updatedPrefs.manualCountry || "India",
          state: updatedPrefs.manualState || "",
          city: "",
          timezone: safeTz,
          source: updatedPrefs.manualState || updatedPrefs.manualCountryCode ? "profile_manual" : "default",
          updatedAt: Date.now(),
        });
      } else if (
        body.latitude !== undefined &&
        body.longitude !== undefined &&
        Number.isFinite(Number(body.latitude)) &&
        Number.isFinite(Number(body.longitude))
      ) {
        const resolved = await resolveLocationFromCoordinates({
          latitude: Number(body.latitude),
          longitude: Number(body.longitude),
          mode,
          timezone: safeTz,
        });
        location = await saveUserLocationContext(caller.userId, resolved);
        updatedPrefs = await saveUserGreetingPreferences(
          caller.userId,
          {
            locationMode: mode,
            timezone: safeTz,
            manualCountryCode: resolved.countryCode,
            manualCountry: resolved.country,
            manualState: resolved.state,
            manualCity: mode === "precise" ? resolved.city : "",
          },
          safeTz
        );
      } else {
        location = await saveUserLocationContext(caller.userId, {
          permissionMode: mode,
          countryCode: sanitizeShortString(body.countryCode || updatedPrefs.manualCountryCode || "IN", 8).toUpperCase(),
          country: sanitizeShortString(body.country || updatedPrefs.manualCountry || "India", 80),
          state: sanitizeShortString(body.state ?? updatedPrefs.manualState, 80),
          city: mode === "precise" ? sanitizeShortString(body.city ?? updatedPrefs.manualCity, 80) : "",
          timezone: safeTz,
          source: "profile_manual",
          updatedAt: Date.now(),
        });
      }

      return res.json({ success: true, preferences: updatedPrefs, location });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || "Unable to update location preferences." });
    }
  });

  /**
   * GET /api/celebrations/history (auth required)
   */
  router.get("/api/celebrations/history", async (req: any, res: any) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const limit = Math.min(Math.max(Number(req.query?.limit) || 40, 1), 100);
      const history = await listUserGreetingHistory(caller.userId, limit);
      return res.json({ success: true, history });
    } catch {
      return res.status(500).json({ error: "Unable to load greeting history." });
    }
  });

  /**
   * DELETE /api/celebrations/history (auth required)
   */
  router.delete("/api/celebrations/history", async (req: any, res: any) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const deleted = await clearUserGreetingHistory(caller.userId);
      return res.json({ success: true, deleted });
    } catch {
      return res.status(500).json({ error: "Unable to clear greeting history." });
    }
  });

  /**
   * POST /api/celebrations/remind (auth required)
   * Schedules a reminder for an upcoming occasion inside the existing notification scheduler.
   */
  router.post("/api/celebrations/remind", async (req: any, res: any) => {
    const caller = await requireAuthenticatedCaller(req, res, authAdmin);
    if (!caller) return;
    try {
      const body = req.body || {};
      const occasionId = sanitizeShortString(body.occasionId, 100);
      const occasionName = sanitizeShortString(body.occasionName, 100);
      const dateKey = sanitizeShortString(body.date, 20);
      const safeTz = isValidTimezone(body.timezone) ? String(body.timezone) : "Asia/Kolkata";
      const daysBefore = Math.min(Math.max(Math.round(Number(body.daysBefore) || 0), 0), 7);

      if (!occasionName || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
        return res.status(400).json({ error: "Valid occasion name and date (YYYY-MM-DD) are required." });
      }

      const targetDateKey = addDaysToDateKey(dateKey, -daysBefore);
      const [y, m, d] = targetDateKey.split("-").map((n) => parseInt(n, 10));
      const prefs = await getUserGreetingPreferences(caller.userId, safeTz);
      const [hh, mm] = String(prefs.preferredNotificationTime || "08:00")
        .split(":")
        .map((n) => parseInt(n, 10));

      // Compute UTC timestamp matching desired local date/time (IST fallback offset when non-exact)
      let scheduledFor = Date.UTC(y, (m || 1) - 1, d || 1, Number.isFinite(hh) ? hh : 8, Number.isFinite(mm) ? mm : 0);
      try {
        const probe = new Date(scheduledFor);
        const tzParts = getLocalDateParts(safeTz, probe);
        const desiredMin = (Number.isFinite(hh) ? hh : 8) * 60 + (Number.isFinite(mm) ? mm : 0);
        const actualMin = tzParts.hour * 60 + tzParts.minute;
        const deltaMin = desiredMin - actualMin;
        scheduledFor += deltaMin * 60_000;
      } catch {}

      if (scheduledFor < Date.now() + 60_000) {
        scheduledFor = Date.now() + 2 * 60_000;
      }

      const item = await scheduleUserNotification({
        userId: caller.userId,
        eventId: `celebration_remind:${occasionId || occasionName}:${targetDateKey}`,
        category: "celebrations",
        eventType: "upcoming_reminders",
        title: daysBefore > 0 ? `Upcoming: ${occasionName} in ${daysBefore} day${daysBefore === 1 ? "" : "s"}` : `Today is ${occasionName}!`,
        body:
          daysBefore > 0
            ? `${occasionName} is on ${dateKey}. Open Adi AI to create a personalized greeting.`
            : `Celebrate ${occasionName} today — open Adi AI for wishes and conversation.`,
        deepLink: sanitizeNotificationDeepLink("/"),
        scheduledFor,
        timezone: safeTz,
        metadata: { occasionId, occasionName, dateKey, daysBefore },
      });

      return res.json({ success: true, reminder: item });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Unable to schedule reminder." });
    }
  });

  /**
   * GET /api/celebrations/scheduler-status
   */
  router.get("/api/celebrations/scheduler-status", (_req, res) => {
    return res.json({
      success: true,
      ...getCelebrationSchedulerStatus(),
    });
  });

  return router;
}
