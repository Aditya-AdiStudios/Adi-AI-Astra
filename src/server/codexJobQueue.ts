import crypto from "crypto";
import {
  CODEX_JOB_HEARTBEAT_INTERVAL_MS,
  CODEX_JOB_QUEUE_STALE_MS,
  CODEX_JOB_STALE_MS,
  CODEX_RUN_EVENT_BUFFER_CAP,
  CODEX_RUN_STORE_TTL_MS,
} from "./config/limits.js";
import {
  kvDelete,
  kvGet,
  kvSet,
  kvListByPrefix,
} from "./storage/persistentStore.js";
import type {
  CodexAgentRunResult,
  CodexFramework,
  CodexMessage,
  CodexModeType,
  CodexModelName,
  CodexStreamChunk,
} from "../types/codex.js";

export type CodexJobStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type CodexWorkerMode =
  | "remote_worker"
  | "embedded_node"
  | "serverless_unbacked";

export interface CodexJobFallbackRecord {
  fromModel: string;
  toModel: string;
  reason: string;
  timestamp: number;
}

export interface CodexJobPayload {
  projectId: string;
  userId: string;
  prompt: string;
  model: CodexModelName;
  mode: CodexModeType;
  framework: CodexFramework;
  files: Record<string, string>;
  history: CodexMessage[];
  attachments: any[];
  secrets: Record<string, string>;
  userGeminiKeys: string[];
  projectName: string;
  approvedPlan?: any;
  isGameStudio?: boolean;
}

export interface CodexJobRecord {
  runId: string;
  projectId: string;
  userId: string;
  status: CodexJobStatus;
  stage: string;
  stageIndex: number;
  progressPct: number;
  isGameStudio: boolean;
  workerMode: CodexWorkerMode;
  workerId: string | null;
  cancelRequested: boolean;
  events: CodexStreamChunk[];
  baseEventSeq: number;
  nextSeq: number;
  result: CodexAgentRunResult | null;
  error: string | null;
  warning: string | null;
  fallbackHistory: CodexJobFallbackRecord[];
  createdAt: number;
  startedAt: number | null;
  heartbeatAt: number;
  updatedAt: number;
  finishedAt: number | null;
  payload?: CodexJobPayload | null;
}

export interface CodexJobView {
  runId: string;
  projectId: string;
  status: CodexJobStatus;
  stage: string;
  stageIndex: number;
  progressPct: number;
  isGameStudio: boolean;
  workerMode: CodexWorkerMode;
  workerHealthy: boolean;
  heartbeatAt: number;
  heartbeatAgeMs: number;
  events: CodexStreamChunk[];
  baseEventSeq: number;
  nextIndex: number;
  result: CodexAgentRunResult | null;
  error: string | null;
  warning: string | null;
  fallbackHistory: CodexJobFallbackRecord[];
  createdAt: number;
  startedAt: number | null;
  updatedAt: number;
  finishedAt: number | null;
}

export const CODEX_JOB_KV_NAMESPACE = "codex_agent_jobs";
const CODEX_JOB_LEASE_NAMESPACE = "codex_job_leases";
const PROCESS_WORKER_ID = `codex-worker-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;

const memoryJobs = new Map<string, CodexJobRecord>();
const localJobLeases = new Map<string, { owner: string; expiresAt: number }>();
const eventSubscribers = new Map<string, Set<(chunk: CodexStreamChunk) => void>>();
const activeControllers = new Map<string, AbortController>();
const activeHeartbeats = new Map<string, ReturnType<typeof setInterval>>();
const cancelProjectHooks = new Map<string, () => void>();
const persistTimers = new Map<string, ReturnType<typeof setTimeout>>();

async function acquireCodexJobLease(
  runId: string,
  ttlMs: number,
  workerId: string
): Promise<boolean> {
  const now = Date.now();
  const expiresAt = now + Math.max(5_000, ttlMs);
  const existingLocal = localJobLeases.get(runId);
  if (existingLocal && existingLocal.expiresAt > now && existingLocal.owner !== workerId) {
    return false;
  }

  // Reserve synchronously in-process before any await so concurrent ticks cannot double-claim
  localJobLeases.set(runId, { owner: workerId, expiresAt });

  try {
    const existingRemote = await kvGet<{ owner: string; expiresAt: number }>(
      CODEX_JOB_LEASE_NAMESPACE,
      runId
    );
    if (existingRemote && existingRemote.expiresAt > now && existingRemote.owner !== workerId) {
      localJobLeases.delete(runId);
      return false;
    }
    await kvSet(CODEX_JOB_LEASE_NAMESPACE, runId, { owner: workerId, expiresAt });
    const verify = await kvGet<{ owner: string; expiresAt: number }>(
      CODEX_JOB_LEASE_NAMESPACE,
      runId
    );
    if (verify && verify.expiresAt > now && verify.owner !== workerId) {
      localJobLeases.delete(runId);
      return false;
    }
    return true;
  } catch (err: any) {
    // Keep the in-process lease on transient KV failures so single-node execution still runs
    console.warn(`[CodexJobQueue] Lease KV sync warning for ${runId}:`, err?.message || err);
    return true;
  }
}

async function renewCodexJobLease(
  runId: string,
  ttlMs: number,
  workerId: string
): Promise<void> {
  const expiresAt = Date.now() + Math.max(5_000, ttlMs);
  localJobLeases.set(runId, { owner: workerId, expiresAt });
  await kvSet(CODEX_JOB_LEASE_NAMESPACE, runId, { owner: workerId, expiresAt }).catch(() => {});
}

async function releaseCodexJobLease(runId: string, workerId: string): Promise<void> {
  const existingLocal = localJobLeases.get(runId);
  if (!existingLocal || existingLocal.owner === workerId) {
    localJobLeases.delete(runId);
  }
  try {
    const existingRemote = await kvGet<{ owner: string }>(CODEX_JOB_LEASE_NAMESPACE, runId);
    if (!existingRemote || existingRemote.owner === workerId) {
      await kvDelete(CODEX_JOB_LEASE_NAMESPACE, runId);
    }
  } catch {}
}

export function getWorkerInstanceId(): string {
  return PROCESS_WORKER_ID;
}

export function detectServerlessRuntime(): boolean {
  return Boolean(
    process.env.VERCEL === "1" ||
      process.env.VERCEL_ENV ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.NETLIFY === "true"
  );
}

export function getConfiguredRemoteWorkerUrl(): string {
  const raw = String(process.env.CODEX_WORKER_URL || "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    const host = parsed.hostname.toLowerCase();
    // Block cloud metadata endpoints and link-local addresses (SSRF protection)
    if (
      host === "169.254.169.254" ||
      host === "metadata.google.internal" ||
      host === "metadata.goog" ||
      host.startsWith("169.254.") ||
      host === "0.0.0.0"
    ) {
      return "";
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

export function getWorkerMode(): CodexWorkerMode {
  if (getConfiguredRemoteWorkerUrl() && process.env.CODEX_WORKER_SECRET) {
    return "remote_worker";
  }
  if (detectServerlessRuntime()) {
    return "serverless_unbacked";
  }
  return "embedded_node";
}

function getStageMapping(chunk: CodexStreamChunk): { stage: string; stageIndex: number; progressPct: number } | null {
  if (chunk.type === "status" && typeof chunk.status === "string") {
    const s = chunk.status.toLowerCase();
    if (/analy/.test(s)) return { stage: "Analyzing request...", stageIndex: 1, progressPct: 12 };
    if (/plan|architect/.test(s)) return { stage: "Planning game architecture...", stageIndex: 2, progressPct: 24 };
    if (/creating game files|creating files|reading files/.test(s))
      return { stage: "Creating game files...", stageIndex: 3, progressPct: 38 };
    if (/3d assets|importing/.test(s))
      return { stage: "Creating or importing 3D assets...", stageIndex: 4, progressPct: 50 };
    if (/gameplay|editing|implement|working|thinking/.test(s))
      return { stage: "Implementing gameplay...", stageIndex: 5, progressPct: 62 };
    if (/testing/.test(s)) return { stage: "Testing game...", stageIndex: 6, progressPct: 74 };
    if (/build|preview|lint|typecheck|starting/.test(s))
      return { stage: "Building preview...", stageIndex: 7, progressPct: 86 };
    if (/fix|repair/.test(s)) return { stage: "Fixing errors...", stageIndex: 8, progressPct: 90 };
    if (/completed/.test(s)) return { stage: "Completed", stageIndex: 9, progressPct: 100 };
  }
  if (chunk.type === "plan") {
    return { stage: "Planning game architecture...", stageIndex: 2, progressPct: 28 };
  }
  if (chunk.type === "files") {
    const count = Object.keys(chunk.files || {}).length;
    return {
      stage: count > 1 ? "Creating game files..." : "Implementing gameplay...",
      stageIndex: count > 1 ? 3 : 5,
      progressPct: count > 1 ? 45 : 64,
    };
  }
  if (chunk.type === "build") {
    return { stage: "Building preview...", stageIndex: 7, progressPct: 88 };
  }
  if (chunk.type === "done") {
    return { stage: "Completed", stageIndex: 9, progressPct: 100 };
  }
  return null;
}

function serializeJob(job: CodexJobRecord, includePayload = true): CodexJobRecord {
  return {
    ...job,
    events: job.events.slice(-CODEX_RUN_EVENT_BUFFER_CAP),
    fallbackHistory: job.fallbackHistory.slice(-20),
    payload: includePayload ? job.payload : null,
  };
}

function schedulePersist(job: CodexJobRecord, immediate = false): void {
  const existing = persistTimers.get(job.runId);
  if (immediate) {
    if (existing) {
      clearTimeout(existing);
      persistTimers.delete(job.runId);
    }
    const includePayload = job.status === "queued" || job.status === "running";
    void kvSet(CODEX_JOB_KV_NAMESPACE, job.runId, serializeJob(job, includePayload)).catch(() => {});
    return;
  }
  if (existing) return;
  const timer = setTimeout(() => {
    persistTimers.delete(job.runId);
    const current = memoryJobs.get(job.runId);
    if (!current) return;
    const includePayload = current.status === "queued" || current.status === "running";
    void kvSet(CODEX_JOB_KV_NAMESPACE, current.runId, serializeJob(current, includePayload)).catch(() => {});
  }, 450);
  persistTimers.set(job.runId, timer);
}

function notifySubscribers(runId: string, chunk: CodexStreamChunk): void {
  const subs = eventSubscribers.get(runId);
  if (!subs || subs.size === 0) return;
  for (const listener of subs) {
    try {
      listener(chunk);
    } catch {}
  }
}

export function subscribeToJobEvents(
  runId: string,
  listener: (chunk: CodexStreamChunk) => void
): () => void {
  let subs = eventSubscribers.get(runId);
  if (!subs) {
    subs = new Set();
    eventSubscribers.set(runId, subs);
  }
  subs.add(listener);
  return () => {
    const current = eventSubscribers.get(runId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      eventSubscribers.delete(runId);
    }
  };
}

export function registerJobAbortController(
  runId: string,
  controller: AbortController,
  onCancelProject?: () => void
): void {
  activeControllers.set(runId, controller);
  if (onCancelProject) {
    cancelProjectHooks.set(runId, onCancelProject);
  }
}

export function unregisterJobAbortController(runId: string): void {
  activeControllers.delete(runId);
  cancelProjectHooks.delete(runId);
}

export function startJobHeartbeat(runId: string): void {
  stopJobHeartbeat(runId);
  const timer = setInterval(() => {
    const job = memoryJobs.get(runId);
    if (!job || (job.status !== "running" && job.status !== "queued")) {
      stopJobHeartbeat(runId);
      return;
    }
    const now = Date.now();
    job.heartbeatAt = now;
    job.updatedAt = now;
    void renewCodexJobLease(runId, CODEX_JOB_STALE_MS, PROCESS_WORKER_ID);
    schedulePersist(job, true);
  }, CODEX_JOB_HEARTBEAT_INTERVAL_MS);
  if (typeof timer.unref === "function") timer.unref();
  activeHeartbeats.set(runId, timer);
}

export function stopJobHeartbeat(runId: string): void {
  const timer = activeHeartbeats.get(runId);
  if (timer) {
    clearInterval(timer);
    activeHeartbeats.delete(runId);
  }
}

export async function createCodexJob(params: {
  runId?: string;
  payload: CodexJobPayload;
}): Promise<CodexJobRecord> {
  const runId = params.runId || `run_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
  const now = Date.now();
  const workerMode = getWorkerMode();
  const warning =
    workerMode === "serverless_unbacked"
      ? "Running in serverless mode (60s execution limit). Configure CODEX_WORKER_URL and CODEX_WORKER_SECRET on a persistent Node worker for long 3D game generations."
      : null;

  const job: CodexJobRecord = {
    runId,
    projectId: params.payload.projectId,
    userId: params.payload.userId,
    status: "queued",
    stage: "Queued...",
    stageIndex: 0,
    progressPct: 4,
    isGameStudio: Boolean(params.payload.isGameStudio),
    workerMode,
    workerId: null,
    cancelRequested: false,
    events: [],
    baseEventSeq: 0,
    nextSeq: 0,
    result: null,
    error: null,
    warning,
    fallbackHistory: [],
    createdAt: now,
    startedAt: null,
    heartbeatAt: now,
    updatedAt: now,
    finishedAt: null,
    payload: params.payload,
  };

  memoryJobs.set(runId, job);
  await kvSet(CODEX_JOB_KV_NAMESPACE, runId, serializeJob(job, true)).catch(() => {});
  return job;
}

export async function getCodexJob(runId: string): Promise<CodexJobRecord | null> {
  let job = memoryJobs.get(runId) || null;
  const persisted = await kvGet<CodexJobRecord>(CODEX_JOB_KV_NAMESPACE, runId).catch(() => null);
  if (persisted) {
    if (!job || persisted.updatedAt > job.updatedAt) {
      job = persisted;
      memoryJobs.set(runId, persisted);
    } else if (persisted.cancelRequested && !job.cancelRequested) {
      job.cancelRequested = true;
    }
  }
  if (!job) return null;

  // Reap stale jobs if heartbeat stopped updating
  if (reapSingleJobIfStale(job)) {
    schedulePersist(job, true);
  }
  return job;
}

export function buildCodexJobView(job: CodexJobRecord, sinceSeq = 0): CodexJobView {
  const now = Date.now();
  const safeSince = Number.isFinite(sinceSeq) && sinceSeq > 0 ? Math.floor(sinceSeq) : 0;
  const effectiveSince = Math.max(safeSince, job.baseEventSeq);
  const events = job.events.filter((ev) => {
    const seq = typeof ev.seq === "number" ? ev.seq : 0;
    return seq >= effectiveSince;
  });
  const heartbeatAgeMs = Math.max(0, now - (job.heartbeatAt || job.updatedAt || now));
  const workerHealthy =
    job.status === "completed" || job.status === "cancelled"
      ? true
      : job.status === "failed"
        ? false
        : job.status === "queued"
          ? heartbeatAgeMs < CODEX_JOB_QUEUE_STALE_MS
          : heartbeatAgeMs < CODEX_JOB_STALE_MS;

  return {
    runId: job.runId,
    projectId: job.projectId,
    status: job.status,
    stage: job.stage,
    stageIndex: job.stageIndex,
    progressPct: job.progressPct,
    isGameStudio: job.isGameStudio,
    workerMode: job.workerMode,
    workerHealthy,
    heartbeatAt: job.heartbeatAt,
    heartbeatAgeMs,
    events,
    baseEventSeq: job.baseEventSeq,
    nextIndex: job.nextSeq,
    result: job.result,
    error: job.error,
    warning: job.warning,
    fallbackHistory: job.fallbackHistory,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
  };
}

export async function claimJobForExecution(runId: string): Promise<CodexJobRecord | null> {
  const preCheck = await getCodexJob(runId);
  if (!preCheck || preCheck.status !== "queued" || preCheck.cancelRequested) {
    return null;
  }

  const acquired = await acquireCodexJobLease(runId, CODEX_JOB_STALE_MS, PROCESS_WORKER_ID);
  if (!acquired) return null;

  const job = await getCodexJob(runId);
  if (!job || job.status !== "queued" || job.cancelRequested) {
    await releaseCodexJobLease(runId, PROCESS_WORKER_ID).catch(() => {});
    return null;
  }

  const now = Date.now();
  job.status = "running";
  job.workerId = PROCESS_WORKER_ID;
  job.startedAt = job.startedAt || now;
  job.heartbeatAt = now;
  job.updatedAt = now;
  job.stage = job.isGameStudio ? "Analyzing request..." : "Analysing...";
  job.stageIndex = 1;
  job.progressPct = 10;
  memoryJobs.set(runId, job);
  schedulePersist(job, true);
  startJobHeartbeat(runId);
  return job;
}

export async function releaseJobLease(runId: string): Promise<void> {
  stopJobHeartbeat(runId);
  await releaseCodexJobLease(runId, PROCESS_WORKER_ID).catch(() => {});
}

export function appendJobEvent(runId: string, rawChunk: CodexStreamChunk): CodexStreamChunk | null {
  const job = memoryJobs.get(runId);
  if (!job) return null;

  const now = Date.now();
  const stageInfo = getStageMapping(rawChunk);
  if (stageInfo && (stageInfo.stageIndex >= job.stageIndex || rawChunk.type === "status")) {
    job.stage = stageInfo.stage;
    job.stageIndex = Math.max(job.stageIndex, stageInfo.stageIndex);
    job.progressPct = Math.max(job.progressPct, stageInfo.progressPct);
  }

  const seq = job.nextSeq++;
  const chunk: CodexStreamChunk = {
    ...rawChunk,
    seq,
    ts: now,
    stage: job.stage,
    stageIndex: job.stageIndex,
    progressPct: job.progressPct,
  };

  if (chunk.type === "fallback") {
    job.fallbackHistory.push({
      fromModel: chunk.fromModel,
      toModel: chunk.toModel,
      reason: chunk.reason,
      timestamp: now,
    });
  }

  job.events.push(chunk);
  if (job.events.length > CODEX_RUN_EVENT_BUFFER_CAP) {
    const excess = job.events.length - CODEX_RUN_EVENT_BUFFER_CAP;
    job.events.splice(0, excess);
    job.baseEventSeq = Math.max(
      job.baseEventSeq,
      typeof job.events[0]?.seq === "number" ? job.events[0].seq : job.nextSeq - job.events.length
    );
  }

  job.heartbeatAt = now;
  job.updatedAt = now;

  notifySubscribers(runId, chunk);
  const immediate = chunk.type === "done" || chunk.type === "error" || chunk.type === "fallback" || chunk.type === "plan";
  schedulePersist(job, immediate);
  return chunk;
}

export function completeCodexJob(runId: string, result: CodexAgentRunResult): void {
  const job = memoryJobs.get(runId);
  if (!job) return;
  stopJobHeartbeat(runId);

  const fileCount = Object.keys(result.files || {}).length;
  if (job.isGameStudio && fileCount === 0 && !result.cancelled) {
    failCodexJob(
      runId,
      "Game generation finished without creating any playable files. Please retry with a more specific prompt or switch models."
    );
    return;
  }

  const now = Date.now();
  job.status = result.cancelled || job.cancelRequested ? "cancelled" : "completed";
  job.result = result;
  job.stage = job.status === "cancelled" ? "Cancelled" : "Completed";
  job.stageIndex = 9;
  job.progressPct = job.status === "cancelled" ? job.progressPct : 100;
  job.heartbeatAt = now;
  job.updatedAt = now;
  job.finishedAt = now;
  job.payload = null;
  appendJobEvent(runId, { type: "done", result });
  schedulePersist(job, true);
}

export function failCodexJob(runId: string, errorMessage: string): void {
  const job = memoryJobs.get(runId);
  if (!job) return;
  stopJobHeartbeat(runId);

  const now = Date.now();
  const safeMsg = String(errorMessage || "Generation failed.").slice(0, 1200);
  job.status = job.cancelRequested ? "cancelled" : "failed";
  job.error = job.cancelRequested ? "Generation cancelled by user." : safeMsg;
  job.stage = job.cancelRequested ? "Cancelled" : "Failed";
  job.heartbeatAt = now;
  job.updatedAt = now;
  job.finishedAt = now;
  job.payload = null;
  appendJobEvent(runId, { type: "error", error: job.error });
  schedulePersist(job, true);
}

export async function cancelCodexJob(
  runId: string,
  userId: string
): Promise<{ ok: boolean; status: number; message: string; job?: CodexJobView }> {
  const job = await getCodexJob(runId);
  if (!job) {
    return { ok: false, status: 404, message: "Job not found." };
  }
  if (job.userId && job.userId !== userId) {
    return { ok: false, status: 403, message: "Forbidden." };
  }

  if (job.status === "completed" || job.status === "failed" || job.status === "cancelled") {
    return { ok: true, status: 200, message: `Job already ${job.status}.`, job: buildCodexJobView(job) };
  }

  const now = Date.now();
  job.cancelRequested = true;
  job.status = "cancelled";
  job.stage = "Cancelled";
  job.error = "Generation cancelled by user.";
  job.heartbeatAt = now;
  job.updatedAt = now;
  job.finishedAt = now;
  job.payload = null;
  memoryJobs.set(runId, job);

  const controller = activeControllers.get(runId);
  if (controller) {
    try {
      controller.abort();
    } catch {}
  }
  const hook = cancelProjectHooks.get(runId);
  if (hook) {
    try {
      hook();
    } catch {}
  }
  stopJobHeartbeat(runId);
  appendJobEvent(runId, { type: "error", error: "Generation cancelled by user." });
  await kvSet(CODEX_JOB_KV_NAMESPACE, runId, serializeJob(job, false)).catch(() => {});

  return { ok: true, status: 200, message: "Job cancelled.", job: buildCodexJobView(job) };
}

export async function isJobCancellationRequested(runId: string): Promise<boolean> {
  const local = memoryJobs.get(runId);
  if (local?.cancelRequested) return true;
  const persisted = await kvGet<CodexJobRecord>(CODEX_JOB_KV_NAMESPACE, runId).catch(() => null);
  if (persisted?.cancelRequested) {
    if (local) local.cancelRequested = true;
    return true;
  }
  return false;
}

function reapSingleJobIfStale(job: CodexJobRecord): boolean {
  const now = Date.now();
  const age = now - (job.heartbeatAt || job.updatedAt || job.createdAt);
  if (job.status === "running" && age > CODEX_JOB_STALE_MS) {
    job.status = "failed";
    job.error =
      "Worker heartbeat timed out while generating this project. The server may have restarted or hit a serverless time limit.";
    job.stage = "Timed out";
    job.updatedAt = now;
    job.finishedAt = now;
    job.payload = null;
    stopJobHeartbeat(job.runId);
    const seq = job.nextSeq++;
    const errChunk: CodexStreamChunk = {
      type: "error",
      error: job.error,
      seq,
      ts: now,
      stage: job.stage,
      stageIndex: job.stageIndex,
      progressPct: job.progressPct,
    };
    job.events.push(errChunk);
    notifySubscribers(job.runId, errChunk);
    return true;
  }
  if (job.status === "queued" && age > CODEX_JOB_QUEUE_STALE_MS) {
    job.status = "failed";
    job.error = "Job remained queued without an available worker. Please retry or check worker health.";
    job.stage = "Worker unavailable";
    job.updatedAt = now;
    job.finishedAt = now;
    job.payload = null;
    return true;
  }
  return false;
}

export async function sweepStaleCodexJobs(): Promise<{ reaped: number; queuedIds: string[]; expired: number }> {
  const now = Date.now();
  const queuedIds: string[] = [];
  let reaped = 0;
  let expired = 0;

  const persisted = await kvListByPrefix<CodexJobRecord>(CODEX_JOB_KV_NAMESPACE, "").catch(() => []);
  const seenIds = new Set<string>();

  for (const item of persisted) {
    const job = item.value;
    if (!job?.runId) continue;
    seenIds.add(job.runId);
    if (!memoryJobs.has(job.runId) || (memoryJobs.get(job.runId)!.updatedAt || 0) < job.updatedAt) {
      memoryJobs.set(job.runId, job);
    }
  }

  for (const [runId, job] of memoryJobs.entries()) {
    if (now - (job.updatedAt || job.createdAt) > CODEX_RUN_STORE_TTL_MS && job.status !== "running" && job.status !== "queued") {
      memoryJobs.delete(runId);
      localJobLeases.delete(runId);
      await kvDelete(CODEX_JOB_KV_NAMESPACE, runId).catch(() => {});
      await kvDelete(CODEX_JOB_LEASE_NAMESPACE, runId).catch(() => {});
      expired++;
      continue;
    }
    if (reapSingleJobIfStale(job)) {
      reaped++;
      await kvSet(CODEX_JOB_KV_NAMESPACE, runId, serializeJob(job, false)).catch(() => {});
      continue;
    }
    if (job.status === "queued" && !job.cancelRequested && job.payload) {
      queuedIds.push(runId);
    }
  }

  return { reaped, queuedIds, expired };
}

export async function dispatchJobToRemoteWorker(runId: string): Promise<{ ok: boolean; error?: string }> {
  const workerUrl = getConfiguredRemoteWorkerUrl();
  const secret = String(process.env.CODEX_WORKER_SECRET || "").trim();
  if (!workerUrl || !secret) {
    return { ok: false, error: "Remote worker is not configured." };
  }
  const job = await getCodexJob(runId);
  if (!job?.payload) {
    return { ok: false, error: "Job payload missing." };
  }

  const endpoint = `${workerUrl}/internal/codex/jobs/execute`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify({ runId, payload: job.payload }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: `Worker returned HTTP ${res.status}: ${text.slice(0, 180)}` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Failed to reach remote Codex worker." };
  } finally {
    clearTimeout(timer);
  }
}

export function getHealthSnapshot(): {
  workerMode: CodexWorkerMode;
  workerId: string;
  remoteWorkerConfigured: boolean;
  serverless: boolean;
  activeRuns: number;
  queuedRuns: number;
  trackedRuns: number;
} {
  let activeRuns = 0;
  let queuedRuns = 0;
  for (const job of memoryJobs.values()) {
    if (job.status === "running") activeRuns++;
    else if (job.status === "queued") queuedRuns++;
  }
  return {
    workerMode: getWorkerMode(),
    workerId: PROCESS_WORKER_ID,
    remoteWorkerConfigured: Boolean(getConfiguredRemoteWorkerUrl() && process.env.CODEX_WORKER_SECRET),
    serverless: detectServerlessRuntime(),
    activeRuns,
    queuedRuns,
    trackedRuns: memoryJobs.size,
  };
}

export async function hydrateJobPayloadForRemote(
  runId: string,
  payload: CodexJobPayload
): Promise<CodexJobRecord> {
  const existing = await getCodexJob(runId);
  if (existing) {
    if (!existing.payload) {
      existing.payload = payload;
      memoryJobs.set(runId, existing);
    }
    return existing;
  }
  return createCodexJob({ runId, payload });
}
