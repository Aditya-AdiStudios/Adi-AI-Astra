import { dispatchNotificationToUser } from "../notifications/notificationService.js";
import { listNotificationEnabledUserIds } from "../notifications/notificationStore.js";
import { kvGet, kvListByPrefix, kvSet } from "../storage/persistentStore.js";
import { buildDailyCompanionCards } from "./dailyConversationService.js";
import { generatePersonalizedGreeting } from "./greetingGenerationService.js";
import { hasGreetingBeenSent, recordGreetingHistory } from "./greetingHistoryService.js";
import { getLocalDateParts, resolveEffectiveLocationContext } from "./locationContextService.js";
import { getOccasionsForWindow } from "./occasionDiscoveryService.js";
import {
  getUserGreetingPreferences,
  listOptedInCelebrationUsers,
} from "./userGreetingPreferencesService.js";

const SCHEDULER_KV_NAMESPACE = "celebration_scheduler";
const LAST_DISCOVERY_KEY = "last_discovery_date";
const LAST_NOTIFICATION_KEY = "last_notification_date";
const DISCOVERY_BOOT_DELAY_MS = 90 * 1000;
const TICK_INTERVAL_MS = 30 * 60 * 1000; // Check every 30 min so each user's preferred HH:mm is honored

let bootTimer: NodeJS.Timeout | null = null;
let tickInterval: NodeJS.Timeout | null = null;
let schedulerRunning = false;
let lastDiscoveryDate: string | null = null;
let lastNotificationDate: string | null = null;
let tickInFlight = false;

export interface CelebrationSchedulerStatus {
  running: boolean;
  lastDiscoveryDate: string | null;
  lastNotificationDate: string | null;
}

export function getCelebrationSchedulerStatus(): CelebrationSchedulerStatus {
  return {
    running: schedulerRunning,
    lastDiscoveryDate,
    lastNotificationDate,
  };
}

function parseMinutes(hhmm: string): number {
  const [h, m] = String(hhmm || "08:00").split(":").map((n) => parseInt(n, 10));
  return (Number.isFinite(h) ? h : 8) * 60 + (Number.isFinite(m) ? m : 0);
}

async function getDailySentCount(userId: string, dateKey: string): Promise<number> {
  const stored = await kvGet<{ count?: number }>(SCHEDULER_KV_NAMESPACE, `sent_count:${userId}:${dateKey}`);
  return typeof stored?.count === "number" ? stored.count : 0;
}

async function incrementDailySentCount(userId: string, dateKey: string): Promise<void> {
  const current = await getDailySentCount(userId, dateKey);
  await kvSet(SCHEDULER_KV_NAMESPACE, `sent_count:${userId}:${dateKey}`, {
    count: current + 1,
    updatedAt: Date.now(),
  });
}

export async function runCelebrationNotificationTick(
  deps: { authAdmin?: any } = {}
): Promise<{ checked: number; notified: number; skipped: number }> {
  const explicitUsers = await listOptedInCelebrationUsers();
  const userMap = new Map<string, Awaited<ReturnType<typeof getUserGreetingPreferences>>>();
  for (const entry of explicitUsers) {
    userMap.set(entry.userId, entry.prefs);
  }

  // Also include users who enabled general app notifications so major celebrations
  // (New Year, Makar Sankranti, Holi, Diwali, Chhath Puja, etc.) reach them unless opted out.
  try {
    const enabledUids = await listNotificationEnabledUserIds();
    for (const uid of enabledUids) {
      if (userMap.has(uid)) continue;
      const prefs = await getUserGreetingPreferences(uid);
      if (prefs.enabled && prefs.notificationsEnabled) {
        userMap.set(uid, prefs);
      }
    }
  } catch {}

  const users = Array.from(userMap.entries()).map(([userId, prefs]) => ({ userId, prefs }));
  let notified = 0;
  let skipped = 0;

  for (const { userId, prefs } of users) {
    try {
      const parts = getLocalDateParts(prefs.timezone || "Asia/Kolkata");
      const currentMinutes = parts.hour * 60 + parts.minute;
      const targetMinutes = parseMinutes(prefs.preferredNotificationTime);

      // Only send once the user's preferred local notification time has arrived
      if (currentMinutes < targetMinutes) {
        skipped++;
        continue;
      }

      const sentToday = await getDailySentCount(userId, parts.dateKey);
      if (sentToday >= prefs.maxDailyNotifications) {
        skipped++;
        continue;
      }

      let userName = "";
      if (deps.authAdmin && typeof deps.authAdmin.getUser === "function") {
        try {
          const rec = await deps.authAdmin.getUser(userId);
          userName = rec?.displayName || "";
        } catch {}
      }

      const location = await resolveEffectiveLocationContext({ userId, prefs });
      const { occasions } = await getOccasionsForWindow({
        todayKey: parts.dateKey,
        windowDays: 7,
        location,
        enabledCategories: prefs.occasionCategories,
        allowLiveSearch: false, // Background discovery tick refreshes caches separately
      });

      const todayOccasions = occasions.filter((o) => o.countdownDays === 0);
      let remainingBudget = prefs.maxDailyNotifications - sentToday;

      // 1. Occasion notifications (respecting sub-category toggles & duplicate guard)
      for (const occ of todayOccasions) {
        if (remainingBudget <= 0) break;
        const eventType =
          occ.category === "national"
            ? "national_occasions"
            : occ.category === "international" || occ.category === "awareness"
            ? "international_days"
            : "festival_greetings";

        if (!prefs.notificationToggles[eventType]) continue;

        const already = await hasGreetingBeenSent({
          userId,
          occasionId: occ.id,
          dateKey: parts.dateKey,
          greetingType: "notification",
        });
        if (already) continue;

        const generated = await generatePersonalizedGreeting({
          userId,
          userName,
          occasion: occ,
          language: prefs.language,
          style: "short",
          saveToHistory: false,
        });

        const dispatchRes = await dispatchNotificationToUser({
          userId,
          eventId: `celebration:${occ.id}:${parts.dateKey}`,
          category: "celebrations",
          eventType,
          title: generated.shortTitle,
          body: generated.greetingText.slice(0, 180),
          deepLink: "/",
          respectQuietHours: true,
          forcePush: false,
        });

        await recordGreetingHistory({
          userId,
          occasionId: occ.id,
          occasionName: occ.name,
          dateKey: parts.dateKey,
          greetingType: "notification",
          language: prefs.language,
          style: "short",
          contentPreview: generated.greetingText,
          notificationStatus: dispatchRes.status === "delivered" ? "delivered" : dispatchRes.status === "sent" ? "sent" : dispatchRes.status === "suppressed" ? "suppressed" : "failed",
          deliveryStatus: dispatchRes.status === "sent" || dispatchRes.status === "delivered" ? "notified" : "skipped_duplicate",
        });

        if (dispatchRes.status === "sent" || dispatchRes.status === "delivered") {
          notified++;
          remainingBudget--;
          await incrementDailySentCount(userId, parts.dateKey);
        }
      }

      // 2. Daily morning / English practice / motivation companion nudges
      const companionCards = buildDailyCompanionCards({
        userName,
        timezone: prefs.timezone,
        language: prefs.language,
        enabledCategories: prefs.companionCategories,
      });

      const nudgeCandidates: Array<{
        cardCategory: "daily_greeting" | "english_learning" | "motivation";
        eventType: "daily_morning" | "english_practice" | "motivation";
      }> = [
        { cardCategory: "daily_greeting", eventType: "daily_morning" },
        { cardCategory: "english_learning", eventType: "english_practice" },
        { cardCategory: "motivation", eventType: "motivation" },
      ];

      for (const candidate of nudgeCandidates) {
        if (remainingBudget <= 0) break;
        if (!prefs.notificationToggles[candidate.eventType]) continue;
        const card = companionCards.find((c) => c.category === candidate.cardCategory);
        if (!card) continue;

        const already = await hasGreetingBeenSent({
          userId,
          occasionId: card.id,
          dateKey: parts.dateKey,
          greetingType: "notification",
        });
        if (already) continue;

        const dispatchRes = await dispatchNotificationToUser({
          userId,
          eventId: `companion:${candidate.eventType}:${parts.dateKey}`,
          category: "celebrations",
          eventType: candidate.eventType,
          title: card.title,
          body: card.subtitle.slice(0, 180),
          deepLink: "/",
          respectQuietHours: true,
          forcePush: false,
        });

        await recordGreetingHistory({
          userId,
          occasionId: card.id,
          occasionName: card.title,
          dateKey: parts.dateKey,
          greetingType: "notification",
          language: prefs.language,
          style: "short",
          contentPreview: card.subtitle,
          notificationStatus: dispatchRes.status === "delivered" ? "delivered" : dispatchRes.status === "sent" ? "sent" : dispatchRes.status === "suppressed" ? "suppressed" : "failed",
          deliveryStatus: dispatchRes.status === "sent" || dispatchRes.status === "delivered" ? "notified" : "skipped_duplicate",
        });

        if (dispatchRes.status === "sent" || dispatchRes.status === "delivered") {
          notified++;
          remainingBudget--;
          await incrementDailySentCount(userId, parts.dateKey);
        }
      }
    } catch {
      skipped++;
    }
  }

  const todayIst = getLocalDateParts("Asia/Kolkata").dateKey;
  lastNotificationDate = todayIst;
  await kvSet(SCHEDULER_KV_NAMESPACE, LAST_NOTIFICATION_KEY, {
    dateKey: todayIst,
    updatedAt: Date.now(),
  }).catch(() => {});

  return { checked: users.length, notified, skipped };
}

export async function runDailyCelebrationDiscoveryRefresh(): Promise<{ dateKey: string; refreshedRegions: number }> {
  const ist = getLocalDateParts("Asia/Kolkata");
  const guardKey = `discovery_done:${ist.dateKey}`;
  const already = await kvGet<{ done?: boolean }>(SCHEDULER_KV_NAMESPACE, guardKey);
  if (already?.done) {
    lastDiscoveryDate = ist.dateKey;
    return { dateKey: ist.dateKey, refreshedRegions: 0 };
  }

  // Refresh public India baseline + any active user states
  const targets = new Map<string, { countryCode: string; country: string; state: string; timezone: string }>();
  targets.set("IN:", { countryCode: "IN", country: "India", state: "", timezone: "Asia/Kolkata" });
  targets.set("IN:bihar", { countryCode: "IN", country: "India", state: "Bihar", timezone: "Asia/Kolkata" });
  targets.set("IN:tamil nadu", { countryCode: "IN", country: "India", state: "Tamil Nadu", timezone: "Asia/Kolkata" });

  try {
    const prefsRows = await kvListByPrefix<any>("celebration_prefs", "");
    for (const row of prefsRows.slice(0, 20)) {
      const cc = String(row.value?.manualCountryCode || "IN").toUpperCase();
      const st = String(row.value?.manualState || "").trim();
      const key = `${cc}:${st.toLowerCase()}`;
      if (!targets.has(key) && targets.size < 10) {
        targets.set(key, {
          countryCode: cc,
          country: String(row.value?.manualCountry || "India"),
          state: st,
          timezone: String(row.value?.timezone || "Asia/Kolkata"),
        });
      }
    }
  } catch {}

  let refreshedRegions = 0;
  for (const t of targets.values()) {
    try {
      await getOccasionsForWindow({
        todayKey: ist.dateKey,
        windowDays: 30,
        location: {
          permissionMode: "disabled",
          countryCode: t.countryCode,
          country: t.country,
          state: t.state,
          city: "",
          timezone: t.timezone,
          source: "profile_manual",
          updatedAt: Date.now(),
        },
        forceRefresh: true,
        allowLiveSearch: true,
      });
      refreshedRegions++;
    } catch {}
  }

  lastDiscoveryDate = ist.dateKey;
  await kvSet(SCHEDULER_KV_NAMESPACE, guardKey, { done: true, completedAt: Date.now(), refreshedRegions }).catch(() => {});
  await kvSet(SCHEDULER_KV_NAMESPACE, LAST_DISCOVERY_KEY, { dateKey: ist.dateKey, updatedAt: Date.now() }).catch(() => {});

  return { dateKey: ist.dateKey, refreshedRegions };
}

export function startCelebrationScheduler(deps: { authAdmin?: any } = {}): void {
  if (schedulerRunning) return;
  schedulerRunning = true;

  void Promise.all([
    kvGet<{ dateKey?: string }>(SCHEDULER_KV_NAMESPACE, LAST_DISCOVERY_KEY),
    kvGet<{ dateKey?: string }>(SCHEDULER_KV_NAMESPACE, LAST_NOTIFICATION_KEY),
  ])
    .then(([d, n]) => {
      if (!lastDiscoveryDate && d?.dateKey) lastDiscoveryDate = d.dateKey;
      if (!lastNotificationDate && n?.dateKey) lastNotificationDate = n.dateKey;
    })
    .catch(() => {});

  const safeTick = () => {
    if (tickInFlight) return;
    tickInFlight = true;
    void (async () => {
      try {
        await runDailyCelebrationDiscoveryRefresh();
        await runCelebrationNotificationTick(deps);
      } catch (err: any) {
        console.warn("[celebrations] scheduler tick warning:", err?.message || err);
      } finally {
        tickInFlight = false;
      }
    })();
  };

  bootTimer = setTimeout(safeTick, DISCOVERY_BOOT_DELAY_MS);
  if (typeof bootTimer.unref === "function") bootTimer.unref();

  tickInterval = setInterval(safeTick, TICK_INTERVAL_MS);
  if (typeof tickInterval.unref === "function") tickInterval.unref();
}
