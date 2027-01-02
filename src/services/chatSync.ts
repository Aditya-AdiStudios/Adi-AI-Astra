/**
 * Supabase-primary chat synchronization coordinator.
 *
 * Storage hierarchy:
 *  1. IndexedDB (`adi_ai_chat_cache_v2` → `sessions`) — canonical local/offline copy & recovery layer.
 *  2. Supabase PostgreSQL (`chat_sessions` + `messages`) — primary permanent cloud database.
 *  3. Firebase Firestore (`users/<uid>/sessions/<id>`) — safe fallback ONLY when Supabase is unavailable or fails,
 *     avoiding duplicate full conversation writes to both cloud databases on every turn.
 *
 * Per-session sync state (`pending` | `synced` | `failed`) is stored in a compact metadata map
 * (`adi_session_sync_state_v1`) so unsynced chats are never discarded and failed syncs retry safely.
 */

import type { ChatSession } from "../types";
import {
  saveSessionToIndexedDB,
  loadSessionsFromIndexedDB,
  deleteSessionFromIndexedDB,
  isSessionStarted,
} from "./indexedDBCache";
import type {
  SessionSyncBackend,
  SessionSyncRecord,
  SessionSyncStatus,
} from "./storageAuditCore";

const SYNC_STATE_KEY = "adi_session_sync_state_v1";

function readSyncMap(): Record<string, SessionSyncRecord> {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(SYNC_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeSyncMap(map: Record<string, SessionSyncRecord>): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(SYNC_STATE_KEY, JSON.stringify(map));
  } catch {}
}

export function getSessionSyncState(sessionId: string): SessionSyncRecord | null {
  if (!sessionId) return null;
  return readSyncMap()[sessionId] || null;
}

export function getAllSessionSyncStates(): Record<string, SessionSyncRecord> {
  return readSyncMap();
}

export function setSessionSyncState(
  sessionId: string,
  status: SessionSyncStatus,
  backend: SessionSyncBackend,
  lastError?: string
): SessionSyncRecord {
  const map = readSyncMap();
  const prev = map[sessionId];
  const now = Date.now();
  const next: SessionSyncRecord = {
    status,
    backend,
    updatedAt: now,
    lastSyncedAt: status === "synced" ? now : prev?.lastSyncedAt,
    lastError: status === "failed" ? lastError : undefined,
    attempts: status === "pending" ? (prev?.attempts || 0) + 1 : status === "synced" ? 0 : prev?.attempts || 1,
  };
  map[sessionId] = next;
  writeSyncMap(map);
  return next;
}

export function clearSessionSyncState(sessionId: string): void {
  const map = readSyncMap();
  if (sessionId in map) {
    delete map[sessionId];
    writeSyncMap(map);
  }
}

const inFlightSyncs = new Map<string, Promise<SessionSyncRecord>>();

export interface SyncSessionResult {
  record: SessionSyncRecord;
  syncedToSupabase: boolean;
  fellBackToFirestore: boolean;
}

/**
 * Persists a session canonically to IndexedDB first, then syncs to Supabase PostgreSQL
 * as primary cloud storage. Falls back to Firestore ONLY if Supabase fails or is unavailable.
 */
export async function syncSessionToCloud(
  session: ChatSession,
  userId: string,
  options?: { allowFirestoreFallback?: boolean; skipLocalWrite?: boolean }
): Promise<SyncSessionResult> {
  const allowFallback = options?.allowFirestoreFallback ?? true;

  if (!session?.id || session.isTemporary || !isSessionStarted(session)) {
    return {
      record: { status: "synced", backend: "local", updatedAt: Date.now(), attempts: 0 },
      syncedToSupabase: false,
      fellBackToFirestore: false,
    };
  }

  // Always persist canonical offline copy to IndexedDB first so unsynced data is never lost
  if (!options?.skipLocalWrite) {
    try {
      await saveSessionToIndexedDB(session, userId);
    } catch (err) {
      console.warn("[ChatSync] IndexedDB canonical write notice:", err);
    }
  }

  if (!userId) {
    const rec = setSessionSyncState(session.id, "pending", "local");
    return { record: rec, syncedToSupabase: false, fellBackToFirestore: false };
  }

  // Coalesce concurrent sync attempts for the same session ID
  const existingPromise = inFlightSyncs.get(session.id);
  if (existingPromise) {
    const rec = await existingPromise;
    return {
      record: rec,
      syncedToSupabase: rec.status === "synced" && rec.backend === "supabase",
      fellBackToFirestore: rec.status === "synced" && rec.backend === "firestore",
    };
  }

  setSessionSyncState(session.id, "pending", "local");

  let syncedToSupabase = false;
  let fellBackToFirestore = false;

  const task = (async (): Promise<SessionSyncRecord> => {
    try {
      const { saveSessionToSupabase } = await import("./supabase");
      const ok = await saveSessionToSupabase(session, userId);
      if (ok) {
        syncedToSupabase = true;
        return setSessionSyncState(session.id, "synced", "supabase");
      }
    } catch (sbErr: any) {
      console.warn("[ChatSync] Supabase primary sync failed:", sbErr?.message || sbErr);
    }

    // Safe fallback to Firestore only when Supabase is unavailable or rejected the write
    if (allowFallback) {
      try {
        const { saveSessionToFirebase } = await import("./firebase");
        const ok = await saveSessionToFirebase(userId, session, { skipIfSynced: false });
        if (ok) {
          fellBackToFirestore = true;
          return setSessionSyncState(session.id, "synced", "firestore");
        }
      } catch (fbErr: any) {
        return setSessionSyncState(
          session.id,
          "failed",
          "local",
          fbErr?.message || "Both Supabase and Firestore sync failed."
        );
      }
    }

    return setSessionSyncState(
      session.id,
      "failed",
      "local",
      "Supabase unavailable; session preserved safely in IndexedDB."
    );
  })();

  inFlightSyncs.set(session.id, task);
  try {
    const record = await task;
    return { record, syncedToSupabase, fellBackToFirestore };
  } finally {
    inFlightSyncs.delete(session.id);
  }
}

/**
 * Retries all sessions marked `pending` or `failed` (safe offline-to-online recovery).
 * Stops after a single pass and never deletes any local IndexedDB record.
 */
export async function flushPendingSessionSyncs(userId: string): Promise<{
  attempted: number;
  synced: number;
  failed: number;
}> {
  if (!userId || (typeof navigator !== "undefined" && navigator.onLine === false)) {
    return { attempted: 0, synced: 0, failed: 0 };
  }

  const stateMap = readSyncMap();
  const pendingIds = new Set(
    Object.entries(stateMap)
      .filter(([, rec]) => rec.status === "pending" || rec.status === "failed")
      .map(([id]) => id)
  );
  if (pendingIds.size === 0) {
    return { attempted: 0, synced: 0, failed: 0 };
  }

  const localSessions = await loadSessionsFromIndexedDB(userId);
  let attempted = 0;
  let synced = 0;
  let failed = 0;

  for (const session of localSessions) {
    if (!pendingIds.has(session.id) || !isSessionStarted(session) || session.isTemporary) continue;
    attempted++;
    const result = await syncSessionToCloud(session, userId, { skipLocalWrite: true });
    if (result.record.status === "synced") synced++;
    else failed++;
  }

  return { attempted, synced, failed };
}

/**
 * Deletes a session from IndexedDB, Supabase (primary), and any legacy Firestore copy.
 */
export async function deleteSessionFromCloud(sessionId: string, userId?: string): Promise<void> {
  if (!sessionId) return;
  clearSessionSyncState(sessionId);

  try {
    await deleteSessionFromIndexedDB(sessionId, userId);
  } catch (err) {
    console.warn("[ChatSync] IndexedDB delete notice:", err);
  }

  if (!userId) return;

  await Promise.allSettled([
    import("./supabase").then(({ deleteSessionFromSupabase }) =>
      deleteSessionFromSupabase(sessionId, userId)
    ),
    import("./firebase").then(({ deleteSessionFromFirebase }) =>
      deleteSessionFromFirebase(userId, sessionId)
    ),
  ]);
}
