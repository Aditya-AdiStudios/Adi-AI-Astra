import crypto from "crypto";
import {
  isInsideQuietHours,
  sanitizeNotificationDeepLink,
  type NotificationCategory,
  type NotificationStatus,
} from "../../shared/notifications.js";
import { getMessagingAdmin, hasServiceAccountKeyConfigured } from "../core/firebaseAdmin.js";
import {
  areNotificationTablesReady,
  decryptDeviceToken,
  findHistoryByEventId,
  getUserNotificationPreferences,
  LIFECYCLE_KV_NAMESPACE,
  listDueScheduledNotifications,
  listNotificationEnabledUserIds,
  listTrackedLastActiveUsers,
  listUserNotificationDevices,
  markDeviceDeliveryFailure,
  upsertNotificationHistory,
  upsertScheduledNotification,
  type StoredNotificationHistory,
  type StoredScheduledNotification,
} from "./notificationStore.js";
import { kvGet, kvSet } from "../storage/persistentStore.js";
import {
  buildBroadcastEmail,
  sanitizeHttpUrl,
  sendEmail,
  signUnsubscribeToken,
} from "../email/emailService.js";

export interface DispatchNotificationInput {
  userId: string;
  eventId: string;
  category: NotificationCategory;
  eventType: string;
  title: string;
  body: string;
  deepLink?: string;
  icon?: string;
  metadata?: Record<string, any>;
  ttlSeconds?: number;
  forcePush?: boolean; // Used strictly by user-triggered Test Push
  respectQuietHours?: boolean;
}

export interface DispatchNotificationResult {
  deduplicated: boolean;
  historyId: string;
  status: NotificationStatus;
  devicesTargeted: number;
  pushSentCount: number;
  pushFailedCount: number;
  invalidTokensCleaned: number;
  suppressedReason?: string;
  fcmConfigured: boolean;
  error?: string;
}

const PERMANENT_INVALID_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/mismatched-credential",
]);

const TRANSIENT_RETRYABLE_CODES = new Set([
  "messaging/internal-error",
  "messaging/server-unavailable",
  "messaging/message-rate-exceeded",
  "messaging/device-message-rate-exceeded",
  "messaging/unknown-error",
]);

export function getPublicVapidKey(): string {
  return String(
    process.env.FIREBASE_VAPID_PUBLIC_KEY || process.env.VITE_FIREBASE_VAPID_KEY || ""
  ).trim();
}

export async function getNotificationSystemStatus() {
  const messaging = getMessagingAdmin();
  const hasServiceAccount = hasServiceAccountKeyConfigured();
  const vapidPublicKey = getPublicVapidKey();
  const tablesReady = await areNotificationTablesReady();
  return {
    fcmAdminInitialized: Boolean(messaging),
    serviceAccountConfigured: hasServiceAccount,
    vapidConfigured: Boolean(vapidPublicKey),
    vapidPublicKey,
    dedicatedTablesReady: tablesReady,
  };
}

function buildAbsoluteDeepLink(relativeLink: string): string {
  const safePath = sanitizeNotificationDeepLink(relativeLink);
  const appUrl = String(
    process.env.APP_URL ||
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
      "https://adi-ai-astra.vercel.app"
  )
    .trim()
    .replace(/\/+$/, "");
  return `${appUrl}${safePath}`;
}

export async function dispatchNotificationToUser(
  input: DispatchNotificationInput
): Promise<DispatchNotificationResult> {
  const userId = String(input.userId || "").trim();
  const eventId = String(input.eventId || "").trim();
  if (!userId || !eventId) {
    return {
      deduplicated: false,
      historyId: "",
      status: "failed",
      devicesTargeted: 0,
      pushSentCount: 0,
      pushFailedCount: 0,
      invalidTokensCleaned: 0,
      fcmConfigured: hasServiceAccountKeyConfigured(),
      error: "Missing userId or eventId",
    };
  }

  const now = Date.now();
  const ttlSec = Math.min(Math.max(Number(input.ttlSeconds) || 7 * 24 * 3600, 60), 30 * 24 * 3600);
  const expiresAt = now + ttlSec * 1000;
  const safeDeepLink = sanitizeNotificationDeepLink(input.deepLink || "/");
  const safeIcon = input.icon && input.icon.startsWith("/") ? input.icon : "/astra-icon-192.png";
  const safeTitle = String(input.title || "Adi AI").slice(0, 120);
  const safeBody = String(input.body || "").slice(0, 400);

  // 1. Deduplication check via unique (userId, eventId)
  const existing = await findHistoryByEventId(userId, eventId);
  if (existing) {
    return {
      deduplicated: true,
      historyId: existing.id,
      status: existing.status,
      devicesTargeted: 0,
      pushSentCount: 0,
      pushFailedCount: 0,
      invalidTokensCleaned: 0,
      fcmConfigured: hasServiceAccountKeyConfigured(),
    };
  }

  // 2. Load user preferences & evaluate master, category, event, DND, and quiet hours
  const prefs = await getUserNotificationPreferences(userId);
  const catPref = prefs.categories[input.category];
  let suppressedReason: string | undefined;

  if (!input.forcePush) {
    if (!prefs.enabled) {
      suppressedReason = "All notifications disabled by user.";
    } else if (prefs.dndEnabled) {
      suppressedReason = "Do Not Disturb is active.";
    } else if (catPref && !catPref.enabled) {
      suppressedReason = `Category '${input.category}' is disabled.`;
    } else if (
      catPref &&
      typeof catPref.events?.[input.eventType] === "boolean" &&
      !catPref.events[input.eventType]
    ) {
      suppressedReason = `Event '${input.eventType}' in '${input.category}' is disabled.`;
    } else if (input.respectQuietHours !== false && isInsideQuietHours(prefs, now)) {
      suppressedReason = `Suppressed during quiet hours (${prefs.quietHoursStart}–${prefs.quietHoursEnd} ${prefs.timezone}).`;
    }
  }

  const historyId = `ntf_${crypto.createHash("sha256").update(`${userId}:${eventId}`).digest("hex").slice(0, 24)}`;
  const historyRecord: StoredNotificationHistory = {
    id: historyId,
    userId,
    eventId,
    category: input.category,
    eventType: String(input.eventType || "general").slice(0, 64),
    title: safeTitle,
    body: safeBody,
    deepLink: safeDeepLink,
    icon: safeIcon,
    status: suppressedReason ? "suppressed" : "queued",
    readAt: null,
    deliveryAttempts: 0,
    deliveryError: suppressedReason || null,
    metadata: input.metadata || {},
    expiresAt,
    createdAt: now,
    updatedAt: now,
  };

  if (suppressedReason) {
    // Store in-app history only if user didn't completely turn off in-app for that category
    if (catPref?.inApp !== false && prefs.enabled) {
      await upsertNotificationHistory(historyRecord);
    }
    return {
      deduplicated: false,
      historyId,
      status: "suppressed",
      devicesTargeted: 0,
      pushSentCount: 0,
      pushFailedCount: 0,
      invalidTokensCleaned: 0,
      suppressedReason,
      fcmConfigured: hasServiceAccountKeyConfigured(),
    };
  }

  // Record history entry immediately so in-app Notification Center stays synced even if push fails
  await upsertNotificationHistory(historyRecord);

  // Skip Web Push if user disabled push specifically for this category
  if (!input.forcePush && catPref && !catPref.push) {
    historyRecord.status = "delivered";
    historyRecord.updatedAt = Date.now();
    await upsertNotificationHistory(historyRecord);
    return {
      deduplicated: false,
      historyId,
      status: "delivered",
      devicesTargeted: 0,
      pushSentCount: 0,
      pushFailedCount: 0,
      invalidTokensCleaned: 0,
      suppressedReason: "In-app only (push disabled for category).",
      fcmConfigured: hasServiceAccountKeyConfigured(),
    };
  }

  // 3. Deliver via FCM Web Push to all active devices
  const devices = await listUserNotificationDevices(userId, false);
  const messaging = getMessagingAdmin();
  const fcmReady = Boolean(messaging) && hasServiceAccountKeyConfigured();

  if (devices.length === 0) {
    historyRecord.status = "delivered";
    historyRecord.deliveryError = "Saved to Notification Center (no active push devices registered).";
    historyRecord.updatedAt = Date.now();
    await upsertNotificationHistory(historyRecord);
    return {
      deduplicated: false,
      historyId,
      status: "delivered",
      devicesTargeted: 0,
      pushSentCount: 0,
      pushFailedCount: 0,
      invalidTokensCleaned: 0,
      fcmConfigured: fcmReady,
    };
  }

  if (!messaging || !fcmReady) {
    historyRecord.status = "queued";
    historyRecord.deliveryError =
      "Saved in Notification Center; set FIREBASE_SERVICE_ACCOUNT_KEY on server for real Web Push delivery.";
    historyRecord.updatedAt = Date.now();
    await upsertNotificationHistory(historyRecord);
    return {
      deduplicated: false,
      historyId,
      status: "queued",
      devicesTargeted: devices.length,
      pushSentCount: 0,
      pushFailedCount: 0,
      invalidTokensCleaned: 0,
      fcmConfigured: false,
      error: historyRecord.deliveryError,
    };
  }

  const resolvedTokens = devices
    .map((device) => ({ device, token: decryptDeviceToken(device) }))
    .filter((entry) => entry.token.length > 0);

  if (resolvedTokens.length === 0) {
    historyRecord.status = "failed";
    historyRecord.deliveryError = "Stored device tokens could not be decrypted.";
    historyRecord.updatedAt = Date.now();
    await upsertNotificationHistory(historyRecord);
    return {
      deduplicated: false,
      historyId,
      status: "failed",
      devicesTargeted: 0,
      pushSentCount: 0,
      pushFailedCount: devices.length,
      invalidTokensCleaned: 0,
      fcmConfigured: true,
      error: historyRecord.deliveryError,
    };
  }

  const wantSound = prefs.soundEnabled && (catPref?.sound !== false);
  const wantVibration = prefs.vibrationEnabled && (catPref?.vibration !== false);
  const absoluteLink = buildAbsoluteDeepLink(safeDeepLink);

  let pushSentCount = 0;
  let pushFailedCount = 0;
  let invalidTokensCleaned = 0;
  let lastDeliveryError: string | null = null;
  let attempts = 0;

  const sendWithRetry = async (batchTokens: typeof resolvedTokens, attempt = 1): Promise<void> => {
    attempts = attempt;
    const response = await messaging.sendEachForMulticast({
      tokens: batchTokens.map((b) => b.token),
      notification: {
        title: safeTitle,
        body: safeBody,
      },
      data: {
        notificationId: historyId,
        eventId,
        category: input.category,
        eventType: input.eventType,
        title: safeTitle,
        body: safeBody,
        deepLink: safeDeepLink,
        icon: safeIcon,
        timestamp: String(now),
        silent: wantSound ? "false" : "true",
        vibrate: wantVibration ? "true" : "false",
      },
      webpush: {
        headers: {
          TTL: String(Math.min(ttlSec, 2419200)),
          Urgency: "high",
        },
        notification: {
          title: safeTitle,
          body: safeBody,
          icon: safeIcon,
          badge: "/astra-icon-192.png",
          tag: `${input.category}:${eventId}`,
          renotify: true,
          silent: !wantSound,
          vibrate: wantVibration ? [120, 60, 120] : [],
          timestamp: now,
          data: {
            notificationId: historyId,
            deepLink: safeDeepLink,
            category: input.category,
          },
        },
        fcmOptions: {
          link: absoluteLink,
        },
      },
    });

    const retryBatch: typeof resolvedTokens = [];
    for (let i = 0; i < response.responses.length; i++) {
      const resp = response.responses[i];
      const target = batchTokens[i];
      if (resp.success) {
        pushSentCount++;
        continue;
      }
      const errCode = String((resp.error as any)?.code || "");
      const errMsg = String((resp.error as any)?.message || "FCM delivery failed");
      lastDeliveryError = errCode ? `${errCode}: ${errMsg}` : errMsg;

      if (PERMANENT_INVALID_TOKEN_CODES.has(errCode)) {
        invalidTokensCleaned++;
        await markDeviceDeliveryFailure(userId, target.device, lastDeliveryError, true);
      } else if (TRANSIENT_RETRYABLE_CODES.has(errCode) && attempt < 3) {
        retryBatch.push(target);
      } else {
        pushFailedCount++;
        await markDeviceDeliveryFailure(userId, target.device, lastDeliveryError, false);
      }
    }

    if (retryBatch.length > 0 && attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 250 * Math.pow(2, attempt - 1)));
      await sendWithRetry(retryBatch, attempt + 1);
    } else if (retryBatch.length > 0) {
      pushFailedCount += retryBatch.length;
    }
  };

  try {
    await sendWithRetry(resolvedTokens, 1);
  } catch (err: any) {
    pushFailedCount = resolvedTokens.length - pushSentCount;
    lastDeliveryError = String(err?.message || "Unexpected FCM multicast failure");
  }

  historyRecord.deliveryAttempts = attempts;
  historyRecord.status = pushSentCount > 0 ? "sent" : "failed";
  historyRecord.deliveryError = pushSentCount > 0 ? null : lastDeliveryError;
  historyRecord.updatedAt = Date.now();
  await upsertNotificationHistory(historyRecord);

  return {
    deduplicated: false,
    historyId,
    status: historyRecord.status,
    devicesTargeted: resolvedTokens.length,
    pushSentCount,
    pushFailedCount,
    invalidTokensCleaned,
    fcmConfigured: true,
    error: historyRecord.deliveryError || undefined,
  };
}

/**
 * Convenience helper for backend tasks (Codex, Automations, Library) to emit real events
 * without throwing or interrupting the caller's workflow.
 */
export function emitBackendNotificationSafe(input: DispatchNotificationInput): void {
  if (!input.userId || input.userId === "anonymous" || input.userId.startsWith("guest_")) {
    return;
  }
  dispatchNotificationToUser(input).catch((err) => {
    console.warn("[Notifications] Background dispatch skipped:", err?.message || err);
  });
}

export async function scheduleUserNotification(params: {
  userId: string;
  eventId?: string;
  category: NotificationCategory;
  eventType: string;
  title: string;
  body: string;
  deepLink?: string;
  scheduledFor: number;
  timezone?: string;
  metadata?: Record<string, any>;
}): Promise<StoredScheduledNotification> {
  const now = Date.now();
  const eventId =
    params.eventId || `sched_${crypto.randomBytes(8).toString("hex")}_${Math.floor(params.scheduledFor / 1000)}`;
  const id = `sch_${crypto.createHash("sha256").update(`${params.userId}:${eventId}`).digest("hex").slice(0, 24)}`;
  const item: StoredScheduledNotification = {
    id,
    userId: params.userId,
    eventId,
    category: params.category,
    eventType: params.eventType,
    title: String(params.title || "Adi AI Reminder").slice(0, 120),
    body: String(params.body || "").slice(0, 400),
    deepLink: sanitizeNotificationDeepLink(params.deepLink || "/"),
    scheduledFor: Number(params.scheduledFor),
    timezone: params.timezone || "UTC",
    status: "scheduled",
    retryCount: 0,
    maxRetries: 3,
    nextRetryAt: null,
    lastError: null,
    metadata: params.metadata || {},
    createdAt: now,
    updatedAt: now,
  };
  await upsertScheduledNotification(item);
  return item;
}

let isProcessingScheduled = false;

export async function processDueScheduledNotifications(): Promise<{
  checked: number;
  sent: number;
  failed: number;
}> {
  if (isProcessingScheduled) return { checked: 0, sent: 0, failed: 0 };
  isProcessingScheduled = true;
  let sent = 0;
  let failed = 0;
  let checked = 0;

  try {
    const due = await listDueScheduledNotifications(Date.now(), 25);
    checked = due.length;
    for (const item of due) {
      const now = Date.now();
      // Expire items older than 24h past scheduled time
      if (now - item.scheduledFor > 24 * 60 * 60 * 1000) {
        await upsertScheduledNotification({ ...item, status: "expired", updatedAt: now });
        continue;
      }

      const result = await dispatchNotificationToUser({
        userId: item.userId,
        eventId: item.eventId,
        category: item.category,
        eventType: item.eventType,
        title: item.title,
        body: item.body,
        deepLink: item.deepLink,
        metadata: item.metadata,
        respectQuietHours: true,
      });

      if (result.status === "sent" || result.status === "delivered" || result.status === "suppressed" || result.deduplicated) {
        await upsertScheduledNotification({
          ...item,
          status: "sent",
          lastError: null,
          updatedAt: Date.now(),
        });
        sent++;
      } else {
        const nextRetry = item.retryCount + 1;
        if (nextRetry >= item.maxRetries) {
          await upsertScheduledNotification({
            ...item,
            status: "failed",
            retryCount: nextRetry,
            lastError: result.error || "Max retries exceeded",
            updatedAt: Date.now(),
          });
          failed++;
        } else {
          const backoffMs = Math.min(60_000 * Math.pow(2, nextRetry), 30 * 60_000);
          await upsertScheduledNotification({
            ...item,
            retryCount: nextRetry,
            nextRetryAt: Date.now() + backoffMs,
            lastError: result.error || "Temporary failure; retrying",
            updatedAt: Date.now(),
          });
        }
      }
    }
  } finally {
    isProcessingScheduled = false;
  }

  return { checked, sent, failed };
}

let schedulerInterval: NodeJS.Timeout | null = null;

/**
 * Starts the lightweight durable reminder dispatcher on long-running Node hosts (server.ts).
 * Never relies on Vercel Hobby cron jobs.
 */
export function startNotificationScheduler(): void {
  if (schedulerInterval) return;
  schedulerInterval = setInterval(() => {
    processDueScheduledNotifications().catch(() => {});
  }, 60_000);
  if (typeof schedulerInterval.unref === "function") {
    schedulerInterval.unref();
  }
}

// ============================================================================
// LIFECYCLE SCHEDULER (Limits Reset Push + Re-engagement Email)
// ============================================================================

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const REENGAGE_COOLDOWN_MS = 14 * ONE_DAY_MS;
const LIFECYCLE_BOOT_DELAY_MS = 2 * 60 * 1000; // ~2 minutes after boot
const LIFECYCLE_LAST_RUN_KEY = "last_run_date";

let lifecycleBootTimer: NodeJS.Timeout | null = null;
let lifecycleInterval: NodeJS.Timeout | null = null;
let lifecycleSchedulerRunning = false;
let lifecycleLastRunDate: string | null = null;
let lifecycleTickInFlight = false;

export interface LifecycleSchedulerStatus {
  schedulerRunning: boolean;
  lastRunDate: string | null;
}

export function getLifecycleSchedulerStatus(): LifecycleSchedulerStatus {
  return {
    schedulerRunning: lifecycleSchedulerRunning,
    lastRunDate: lifecycleLastRunDate,
  };
}

export function getIstDateParts(date: Date = new Date()): { dateKey: string; hour: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
    const year = get("year");
    const month = get("month");
    const day = get("day");
    const rawHour = parseInt(get("hour"), 10);
    const hour = Number.isFinite(rawHour) ? rawHour % 24 : 0;
    if (year && month && day) {
      return { dateKey: `${year}-${month}-${day}`, hour };
    }
  } catch {}
  return {
    dateKey: date.toISOString().slice(0, 10),
    hour: date.getUTCHours(),
  };
}

function getLimitsResetHour(): number {
  const raw = process.env.LIMITS_RESET_HOUR;
  if (raw === undefined || String(raw).trim() === "") return 0;
  const parsed = parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(23, Math.max(0, parsed));
}

function getReengageDays(): number {
  const raw = process.env.REENGAGE_DAYS;
  if (raw === undefined || String(raw).trim() === "") return 7;
  const parsed = parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 7;
  return parsed;
}

function getLifecycleAppUrl(): string {
  const raw = String(process.env.APP_URL || "").trim();
  const fallback = "https://adi-ai-astra.vercel.app";
  return sanitizeHttpUrl(raw || fallback, fallback).replace(/\/+$/, "");
}

export interface LimitsResetJobResult {
  ran: boolean;
  dateKey: string;
  reason?: string;
  targeted: number;
  sent: number;
  delivered: number;
  suppressed: number;
  failed: number;
}

export async function runLimitsResetJob(options: {
  force?: boolean;
  dateKey?: string;
  currentHour?: number;
} = {}): Promise<LimitsResetJobResult> {
  const ist = getIstDateParts(new Date());
  const dateKey = options.dateKey || ist.dateKey;
  const currentHour = typeof options.currentHour === "number" ? options.currentHour : ist.hour;
  const resetHour = getLimitsResetHour();
  const guardKey = `limits_reset:${dateKey}`;

  if (!options.force && currentHour < resetHour) {
    return {
      ran: false,
      dateKey,
      reason: "before_reset_hour",
      targeted: 0,
      sent: 0,
      delivered: 0,
      suppressed: 0,
      failed: 0,
    };
  }

  if (!options.force) {
    try {
      const existing = await kvGet<{ startedAt?: number }>(LIFECYCLE_KV_NAMESPACE, guardKey);
      if (existing) {
        return {
          ran: false,
          dateKey,
          reason: "already_ran_today",
          targeted: 0,
          sent: 0,
          delivered: 0,
          suppressed: 0,
          failed: 0,
        };
      }
    } catch {}
  }

  // Persist date-keyed guard before dispatching so crashes or restarts never double-send on the same day
  await kvSet(LIFECYCLE_KV_NAMESPACE, guardKey, {
    dateKey,
    startedAt: Date.now(),
    status: "running",
  }).catch(() => {});

  const userIds = await listNotificationEnabledUserIds();
  let sent = 0;
  let delivered = 0;
  let suppressed = 0;
  let failed = 0;

  for (const userId of userIds) {
    try {
      const result = await dispatchNotificationToUser({
        userId,
        eventId: `limits_reset:${dateKey}`,
        category: "usage",
        eventType: "quota_updates",
        title: "Your Adi AI limits have reset",
        body: "You're ready to go — start a new chat.",
        deepLink: "/",
        respectQuietHours: true,
        forcePush: false,
      });
      if (result.status === "delivered") {
        delivered++;
        sent++;
      } else if (result.status === "sent") {
        sent++;
      } else if (result.status === "suppressed" || result.deduplicated) {
        suppressed++;
      } else {
        failed++;
      }
    } catch {
      failed++;
    }
  }

  await kvSet(LIFECYCLE_KV_NAMESPACE, guardKey, {
    dateKey,
    completedAt: Date.now(),
    status: "completed",
    targeted: userIds.length,
    sent,
    delivered,
    suppressed,
    failed,
  }).catch(() => {});

  return {
    ran: true,
    dateKey,
    targeted: userIds.length,
    sent,
    delivered,
    suppressed,
    failed,
  };
}

export interface ReengagementJobResult {
  ran: boolean;
  dateKey: string;
  reason?: string;
  eligible: number;
  sent: number;
  skippedUnsubscribed: number;
  skippedCooldown: number;
  failed: number;
  skipped: number;
}

export async function runReengagementJob(
  deps: { authAdmin?: any; dbAdmin?: any } = {},
  options: { force?: boolean; dateKey?: string; nowMs?: number } = {}
): Promise<ReengagementJobResult> {
  const nowMs = typeof options.nowMs === "number" ? options.nowMs : Date.now();
  const ist = getIstDateParts(new Date(nowMs));
  const dateKey = options.dateKey || ist.dateKey;
  const guardKey = `reengage_run:${dateKey}`;

  if (!options.force) {
    try {
      const existing = await kvGet<{ startedAt?: number }>(LIFECYCLE_KV_NAMESPACE, guardKey);
      if (existing) {
        return {
          ran: false,
          dateKey,
          reason: "already_ran_today",
          eligible: 0,
          sent: 0,
          skippedUnsubscribed: 0,
          skippedCooldown: 0,
          failed: 0,
          skipped: 0,
        };
      }
    } catch {}
  }

  if (!String(process.env.EMAIL_ADMIN_SECRET || "").trim()) {
    console.warn("[lifecycle] EMAIL_ADMIN_SECRET is not configured; skipping re-engagement email job.");
    return {
      ran: false,
      dateKey,
      reason: "missing_email_admin_secret",
      eligible: 0,
      sent: 0,
      skippedUnsubscribed: 0,
      skippedCooldown: 0,
      failed: 0,
      skipped: 0,
    };
  }

  await kvSet(LIFECYCLE_KV_NAMESPACE, guardKey, {
    dateKey,
    startedAt: nowMs,
    status: "running",
  }).catch(() => {});

  const { collectAllKnownUsers, loadUnsubscribedUids } = await import("../routes/mailRoutes.js");
  const { getAuthAdmin, getDbAdmin } = await import("../core/firebaseAdmin.js");
  const authAdmin = deps.authAdmin || getAuthAdmin();
  const dbAdmin = deps.dbAdmin || getDbAdmin();

  const [knownUsers, unsubscribedUids, lastActiveMap] = await Promise.all([
    collectAllKnownUsers(authAdmin, dbAdmin),
    loadUnsubscribedUids(),
    listTrackedLastActiveUsers(),
  ]);

  const reengageCutoffMs = nowMs - getReengageDays() * ONE_DAY_MS;
  const appUrl = getLifecycleAppUrl();

  let eligible = 0;
  let sent = 0;
  let skippedUnsubscribed = 0;
  let skippedCooldown = 0;
  let failed = 0;
  let skipped = 0;

  for (const user of knownUsers) {
    const lastActiveAt = lastActiveMap.get(user.uid);
    if (typeof lastActiveAt !== "number" || lastActiveAt >= reengageCutoffMs) {
      continue;
    }

    if (unsubscribedUids.has(user.uid)) {
      skippedUnsubscribed++;
      continue;
    }

    const sentFlagKey = `reengage_sent:${user.uid}`;
    try {
      const prevSent = await kvGet<{ sentAt?: number }>(LIFECYCLE_KV_NAMESPACE, sentFlagKey);
      if (typeof prevSent?.sentAt === "number" && nowMs - prevSent.sentAt < REENGAGE_COOLDOWN_MS) {
        skippedCooldown++;
        continue;
      }
    } catch {}

    eligible++;
    let unsubscribeUrl: string;
    try {
      const token = signUnsubscribeToken(user.uid);
      unsubscribeUrl = `${appUrl}/api/email/unsubscribe?token=${encodeURIComponent(token)}`;
    } catch {
      skipped++;
      continue;
    }

    const rendered = buildBroadcastEmail({
      subject: "Continue creating with Adi AI",
      heading: "Your studio is still here",
      intro: "You haven't used Adi AI for a while. Pick up where you left off.",
      bullets: [
        "Create or edit images",
        "Try the most advanced Astra models",
        "Resume your last conversation",
      ],
      ctaLabel: "Open Adi AI",
      ctaUrl: appUrl,
      unsubscribeUrl,
    });

    const result = await sendEmail({ to: user.email, ...rendered });
    if (result.ok) {
      sent++;
      await kvSet(LIFECYCLE_KV_NAMESPACE, sentFlagKey, {
        sentAt: nowMs,
        email: user.email,
      }).catch(() => {});
    } else if (result.skipped) {
      skipped++;
    } else {
      failed++;
    }

    // Throttle to max ~10 emails/sec
    if (eligible < knownUsers.length) {
      await new Promise((r) => setTimeout(r, 110));
    }
  }

  await kvSet(LIFECYCLE_KV_NAMESPACE, guardKey, {
    dateKey,
    completedAt: Date.now(),
    status: "completed",
    eligible,
    sent,
    skippedUnsubscribed,
    skippedCooldown,
    failed,
    skipped,
  }).catch(() => {});

  return {
    ran: true,
    dateKey,
    eligible,
    sent,
    skippedUnsubscribed,
    skippedCooldown,
    failed,
    skipped,
  };
}

export async function runLifecycleTick(deps: { authAdmin?: any; dbAdmin?: any } = {}): Promise<{
  dateKey: string;
  limitsReset: LimitsResetJobResult;
  reengagement: ReengagementJobResult;
}> {
  const { dateKey } = getIstDateParts(new Date());
  const limitsReset = await runLimitsResetJob({ dateKey }).catch((err: any) => {
    console.warn("[lifecycle] limits-reset job failed:", err?.message || err);
    return {
      ran: false,
      dateKey,
      reason: "error",
      targeted: 0,
      sent: 0,
      delivered: 0,
      suppressed: 0,
      failed: 0,
    };
  });
  const reengagement = await runReengagementJob(deps, { dateKey }).catch((err: any) => {
    console.warn("[lifecycle] re-engagement job failed:", err?.message || err);
    return {
      ran: false,
      dateKey,
      reason: "error",
      eligible: 0,
      sent: 0,
      skippedUnsubscribed: 0,
      skippedCooldown: 0,
      failed: 0,
      skipped: 0,
    };
  });

  if (limitsReset.ran || reengagement.ran) {
    lifecycleLastRunDate = dateKey;
    await kvSet(LIFECYCLE_KV_NAMESPACE, LIFECYCLE_LAST_RUN_KEY, {
      dateKey,
      updatedAt: Date.now(),
    }).catch(() => {});
  } else if (!lifecycleLastRunDate) {
    try {
      const saved = await kvGet<{ dateKey?: string }>(LIFECYCLE_KV_NAMESPACE, LIFECYCLE_LAST_RUN_KEY);
      if (typeof saved?.dateKey === "string" && saved.dateKey) {
        lifecycleLastRunDate = saved.dateKey;
      }
    } catch {}
  }

  return { dateKey, limitsReset, reengagement };
}

/**
 * Starts the daily lifecycle scheduler on long-running Node hosts (server.ts).
 * Runs once ~2 minutes after boot, then every 24 hours.
 */
export function startLifecycleScheduler(deps: { authAdmin?: any; dbAdmin?: any } = {}): void {
  if (lifecycleSchedulerRunning) return;
  lifecycleSchedulerRunning = true;

  void kvGet<{ dateKey?: string }>(LIFECYCLE_KV_NAMESPACE, LIFECYCLE_LAST_RUN_KEY)
    .then((saved) => {
      if (!lifecycleLastRunDate && typeof saved?.dateKey === "string" && saved.dateKey) {
        lifecycleLastRunDate = saved.dateKey;
      }
    })
    .catch(() => {});

  const safeTick = () => {
    if (lifecycleTickInFlight) return;
    lifecycleTickInFlight = true;
    void runLifecycleTick(deps)
      .catch((err: any) => {
        console.warn("[lifecycle] tick error:", err?.message || err);
      })
      .finally(() => {
        lifecycleTickInFlight = false;
      });
  };

  lifecycleBootTimer = setTimeout(safeTick, LIFECYCLE_BOOT_DELAY_MS);
  if (typeof lifecycleBootTimer.unref === "function") {
    lifecycleBootTimer.unref();
  }

  lifecycleInterval = setInterval(safeTick, ONE_DAY_MS);
  if (typeof lifecycleInterval.unref === "function") {
    lifecycleInterval.unref();
  }
}

