import { runCodexAgentEngine } from "./codexAgentEngine.js";
import {
  appendJobEvent,
  claimJobForExecution,
  completeCodexJob,
  failCodexJob,
  getCodexJob,
  getWorkerMode,
  isJobCancellationRequested,
  registerJobAbortController,
  releaseJobLease,
  sweepStaleCodexJobs,
  unregisterJobAbortController,
  type CodexJobPayload,
} from "./codexJobQueue.js";

const SWEEP_INTERVAL_MS = 12_000;
let workerSweepTimer: ReturnType<typeof setInterval> | null = null;
const inFlightRuns = new Set<string>();

export async function runQueuedCodexJob(
  runId: string,
  payloadOverride?: CodexJobPayload
): Promise<void> {
  if (inFlightRuns.has(runId)) return;
  inFlightRuns.add(runId);

  const controller = new AbortController();
  let cancelledByUser = false;
  let cancelPollTimer: ReturnType<typeof setInterval> | null = null;

  try {
    const claimed = await claimJobForExecution(runId);
    if (!claimed) {
      const existing = await getCodexJob(runId).catch(() => null);
      if (existing && existing.status === "queued" && !existing.cancelRequested) {
        console.warn(`[CodexWorker] Could not claim queued job ${runId} (lease held or store unavailable).`);
      }
      return;
    }

    const payload = payloadOverride || claimed.payload;
    if (!payload) {
      failCodexJob(runId, "Missing job payload when starting worker.");
      return;
    }

    registerJobAbortController(runId, controller, () => {
      cancelledByUser = true;
    });

    // Periodically check persistent store for remote cancellation requests
    cancelPollTimer = setInterval(() => {
      void isJobCancellationRequested(runId).then((req) => {
        if (req && !controller.signal.aborted) {
          cancelledByUser = true;
          controller.abort();
        }
      });
    }, 2_500);
    if (typeof cancelPollTimer.unref === "function") cancelPollTimer.unref();

    appendJobEvent(runId, {
      type: "status",
      status: payload.isGameStudio ? "Analyzing request..." : "Analysing...",
    });

    const result = await runCodexAgentEngine({
      projectId: payload.projectId,
      ownerId: payload.userId,
      prompt: payload.prompt,
      projectName: payload.projectName || "Untitled Project",
      frameworkHint: payload.framework,
      existingFiles: payload.files || {},
      history: payload.history || [],
      attachments: payload.attachments || [],
      modelName: payload.model,
      mode: payload.mode,
      approvedPlan: payload.approvedPlan,
      secrets: payload.secrets || {},
      userGeminiKeys: payload.userGeminiKeys || [],
      signal: controller.signal,
      isGameStudio: payload.isGameStudio,
      onEvent: (chunk) => {
        if (chunk.type === "done" || chunk.type === "error") {
          // Final terminal event is emitted by completeCodexJob/failCodexJob
          return;
        }
        appendJobEvent(runId, chunk);
      },
    });

    if (cancelledByUser || controller.signal.aborted || result.cancelled) {
      const existing = await getCodexJob(runId);
      if (existing && existing.status !== "cancelled") {
        completeCodexJob(runId, { ...result, cancelled: true });
      }
      return;
    }

    completeCodexJob(runId, result);
  } catch (err: any) {
    const msg = String(err?.message || err || "Unknown Codex worker error");
    if (cancelledByUser || controller.signal.aborted || /cancel|abort/i.test(msg)) {
      const existing = await getCodexJob(runId);
      if (existing && existing.status !== "cancelled") {
        failCodexJob(runId, "Generation cancelled by user.");
      }
    } else {
      console.error(`[CodexWorker] Job ${runId} failed:`, msg);
      failCodexJob(runId, msg);
    }
  } finally {
    if (cancelPollTimer) clearInterval(cancelPollTimer);
    unregisterJobAbortController(runId);
    await releaseJobLease(runId).catch(() => {});
    inFlightRuns.delete(runId);
  }
}

export function startEmbeddedCodexWorker(): void {
  if (workerSweepTimer) return;
  if (getWorkerMode() === "serverless_unbacked") {
    return;
  }
  workerSweepTimer = setInterval(() => {
    void sweepStaleCodexJobs()
      .then(({ queuedIds }) => {
        for (const id of queuedIds) {
          if (!inFlightRuns.has(id)) {
            void runQueuedCodexJob(id);
          }
        }
      })
      .catch(() => {});
  }, SWEEP_INTERVAL_MS);
  if (typeof workerSweepTimer.unref === "function") workerSweepTimer.unref();
}

export function stopEmbeddedCodexWorker(): void {
  if (workerSweepTimer) {
    clearInterval(workerSweepTimer);
    workerSweepTimer = null;
  }
}
