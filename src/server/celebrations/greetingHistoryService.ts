import crypto from "crypto";
import type {
  GreetingHistoryEntry,
  GreetingLanguage,
  GreetingStyle,
} from "../../shared/celebrations.js";
import { kvDelete, kvGet, kvListByPrefix, kvSet } from "../storage/persistentStore.js";

const HISTORY_KV_NAMESPACE = "celebration_history";

function isValidUid(userId: string): boolean {
  const clean = String(userId || "").trim();
  return Boolean(clean && clean !== "anonymous" && !clean.startsWith("guest_"));
}

function buildEntryKey(userId: string, occasionId: string, dateKey: string, greetingType: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(`${occasionId}:${dateKey}:${greetingType}`)
    .digest("hex")
    .slice(0, 20);
  return `${userId}:${hash}`;
}

export async function hasGreetingBeenSent(params: {
  userId: string;
  occasionId: string;
  dateKey: string;
  greetingType: GreetingHistoryEntry["greetingType"];
}): Promise<GreetingHistoryEntry | null> {
  if (!isValidUid(params.userId)) return null;
  const key = buildEntryKey(params.userId, params.occasionId, params.dateKey, params.greetingType);
  try {
    return await kvGet<GreetingHistoryEntry>(HISTORY_KV_NAMESPACE, key);
  } catch {
    return null;
  }
}

export async function recordGreetingHistory(params: {
  userId: string;
  occasionId: string;
  occasionName: string;
  dateKey: string;
  greetingType: GreetingHistoryEntry["greetingType"];
  language: GreetingLanguage;
  style: GreetingStyle;
  contentPreview: string;
  notificationStatus?: GreetingHistoryEntry["notificationStatus"];
  deliveryStatus?: GreetingHistoryEntry["deliveryStatus"];
}): Promise<GreetingHistoryEntry | null> {
  if (!isValidUid(params.userId)) return null;
  const key = buildEntryKey(params.userId, params.occasionId, params.dateKey, params.greetingType);
  const entry: GreetingHistoryEntry = {
    id: key,
    userId: params.userId,
    occasionId: params.occasionId,
    occasionName: String(params.occasionName || "Special Day").slice(0, 120),
    dateKey: params.dateKey,
    greetingType: params.greetingType,
    language: params.language,
    style: params.style,
    contentPreview: String(params.contentPreview || "").slice(0, 400),
    notificationStatus: params.notificationStatus || "none",
    deliveryStatus: params.deliveryStatus || "generated",
    createdAt: Date.now(),
  };
  await kvSet(HISTORY_KV_NAMESPACE, key, entry);
  return entry;
}

export async function listUserGreetingHistory(
  userId: string,
  limit = 40
): Promise<GreetingHistoryEntry[]> {
  if (!isValidUid(userId)) return [];
  try {
    const rows = await kvListByPrefix<GreetingHistoryEntry>(HISTORY_KV_NAMESPACE, `${userId}:`);
    return rows
      .map((r) => r.value)
      .filter((v): v is GreetingHistoryEntry => Boolean(v && v.occasionId))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, Math.min(Math.max(limit, 1), 100));
  } catch {
    return [];
  }
}

export async function getRecentGreetingPreviewsForAvoidance(
  userId: string,
  occasionName?: string,
  limit = 5
): Promise<string[]> {
  const all = await listUserGreetingHistory(userId, 30);
  const filtered = occasionName
    ? all.filter((e) => e.occasionName.toLowerCase() === occasionName.toLowerCase())
    : all;
  return filtered.slice(0, limit).map((e) => e.contentPreview).filter(Boolean);
}

export async function clearUserGreetingHistory(userId: string): Promise<number> {
  if (!isValidUid(userId)) return 0;
  try {
    const rows = await kvListByPrefix<GreetingHistoryEntry>(HISTORY_KV_NAMESPACE, `${userId}:`);
    let count = 0;
    for (const row of rows) {
      await kvDelete(HISTORY_KV_NAMESPACE, row.key);
      count++;
    }
    return count;
  } catch {
    return 0;
  }
}
