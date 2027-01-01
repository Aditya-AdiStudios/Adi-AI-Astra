import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Coins,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";
import type {
  TripoModelOption,
  TripoPlanResponse,
  TripoVisualInspectionReport,
} from "../../services/tripoMcpService";

interface TripoMcpConfirmModalProps {
  open: boolean;
  plan: TripoPlanResponse | null;
  inspectionReport?: TripoVisualInspectionReport | null;
  submitting: boolean;
  onConfirm: (payload: {
    planToken?: string;
    selectedModel: string;
    optimizedPrompt: string;
    estimatedCredits: number;
    mode: "text-to-3d" | "image-to-3d" | "hd-model" | "smart-mesh";
  }) => void;
  onClose: () => void;
}

export function TripoMcpConfirmModal({
  open,
  plan,
  inspectionReport,
  submitting,
  onConfirm,
  onClose,
}: TripoMcpConfirmModalProps) {
  const [selectedModelId, setSelectedModelId] = useState("");
  const [editedPrompt, setEditedPrompt] = useState("");
  const [showStages, setShowStages] = useState(false);

  useEffect(() => {
    if (!plan) return;
    setSelectedModelId(plan.recommendedOption?.id || plan.options[0]?.id || "default-mcp-model");
    setEditedPrompt(plan.blueprint.optimizedPrompt);
  }, [plan]);

  if (!open) return null;

  // Inspection Report mode (when a Tripo model finished and was qualitatively inspected)
  if (!plan && inspectionReport) {
    return (
      <div className="fixed inset-0 z-[140] flex items-center justify-center p-4 bg-black/65">
        <div className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-2xl bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {inspectionReport.overallAssessment === "pass" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-500" />
              )}
              <span className="text-sm font-bold">Astra Visual Inspection Report</span>
            </div>
            <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-4 overflow-y-auto space-y-3 text-xs">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-3 border border-slate-200 dark:border-slate-800">
              <div className="font-semibold capitalize">
                Status: {inspectionReport.overallAssessment.replace(/_/g, " ")}
                {inspectionReport.visionModel ? ` · ${inspectionReport.visionModel}` : ""}
              </div>
              <p className="text-slate-600 dark:text-slate-300 mt-1">{inspectionReport.summary}</p>
            </div>
            {inspectionReport.meshStats && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Vertices</div>
                  <div className="mt-0.5 font-mono tabular-nums">
                    {inspectionReport.meshStats.vertexCount != null
                      ? inspectionReport.meshStats.vertexCount.toLocaleString()
                      : "—"}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Meshes</div>
                  <div className="mt-0.5 font-mono tabular-nums">
                    {inspectionReport.meshStats.meshCount != null
                      ? inspectionReport.meshStats.meshCount
                      : "—"}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Format</div>
                  <div className="mt-0.5 uppercase font-mono">
                    {inspectionReport.meshStats.format || "GLB"}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] font-semibold uppercase text-slate-400">Textures</div>
                  <div className="mt-0.5">
                    {inspectionReport.meshStats.hasTextures == null
                      ? "Unknown"
                      : inspectionReport.meshStats.hasTextures
                      ? "Included"
                      : "None"}
                  </div>
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900">
                <div className="text-[10px] font-semibold uppercase text-slate-400">Identity</div>
                <div className="mt-0.5">{inspectionReport.objectIdentity}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900">
                <div className="text-[10px] font-semibold uppercase text-slate-400">Silhouette</div>
                <div className="mt-0.5">{inspectionReport.silhouetteCheck}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900">
                <div className="text-[10px] font-semibold uppercase text-slate-400">Components</div>
                <div className="mt-0.5">{inspectionReport.componentPresence}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900">
                <div className="text-[10px] font-semibold uppercase text-slate-400">Materials</div>
                <div className="mt-0.5">{inspectionReport.surfaceAndMaterials}</div>
              </div>
            </div>
            {inspectionReport.defects.length > 0 && (
              <div>
                <div className="font-semibold text-amber-600 dark:text-amber-400 mb-1">Detected Defects</div>
                <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-300">
                  {inspectionReport.defects.map((d, i) => (
                    <li key={i}>{d}</li>
                  ))}
                </ul>
              </div>
            )}
            {inspectionReport.targetedImprovements.length > 0 && (
              <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 space-y-1.5">
                <div className="font-semibold text-amber-800 dark:text-amber-200">
                  Suggested Improvements (requires your permission & additional credits)
                </div>
                {inspectionReport.targetedImprovements.map((imp, i) => (
                  <div key={i} className="text-[11px]">
                    <strong>{imp.action}</strong> (~{imp.estimatedAdditionalCredits} credits) — {imp.reason}
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!plan) return null;

  const activeOption: TripoModelOption | undefined =
    plan.options.find((o) => o.id === selectedModelId) || plan.recommendedOption || plan.options[0];
  const estimatedCost = activeOption?.estimatedCredits ?? 30;
  const remainingAfter =
    plan.verifiedBalance !== null ? Math.max(0, plan.verifiedBalance - estimatedCost) : null;
  const isFallbackPlanner = plan.blueprint.executionMode === "deterministic_fallback";
  const formatEstimateDate = (ts?: string) => {
    if (!ts) return "";
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? ts : d.toISOString().slice(0, 10);
  };

  return (
    <div className="fixed inset-0 z-[140] flex items-center justify-center p-4 bg-black/65">
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Brain className="w-4 h-4 text-teal-500" />
            <div>
              <div className="text-sm font-bold">Tripo Studio Generation Confirmation</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                <span>
                  {isFallbackPlanner
                    ? "Deterministic local template · No AI call"
                    : `Planned with ${plan.blueprint.reasoningModel} · ${plan.blueprint.aiCallCount || 1} structured AI call · Thinking: ${plan.blueprint.thinkingLevelUsed.toUpperCase()}`}
                </span>
                <span>· 0 credits spent so far</span>
              </div>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-4 text-xs">
          {!plan.connected && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Connect your Tripo Studio account in <strong>Settings → Connected Services → Tripo Studio</strong> to execute this blueprint using your own Studio credits.
              </span>
            </div>
          )}

          {/* Blueprint summary */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-sm">{plan.blueprint.title}</span>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-teal-500/15 text-teal-700 dark:text-teal-300 capitalize">
                {plan.blueprint.domainType} · {plan.mode}
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-300">{plan.blueprint.overallProportions}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-400">Main Assembly</div>
                <div className="text-[11px] text-slate-700 dark:text-slate-300">
                  {plan.blueprint.mainAssembly.join(" · ")}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-400">Surface Materials</div>
                <div className="text-[11px] text-slate-700 dark:text-slate-300">
                  {plan.blueprint.surfaceMaterials.join(" · ")}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
              <button
                type="button"
                onClick={() => setShowStages((v) => !v)}
                className="text-[11px] font-semibold text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
              >
                {showStages ? "Hide structured analysis (12 sections)" : "Show structured analysis (12 sections)"}
              </button>
              <span
                className={`text-[10px] font-medium px-2 py-0.5 rounded ${
                  isFallbackPlanner
                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                }`}
              >
                {isFallbackPlanner
                  ? "Local fallback"
                  : `Single-pass AI · ${plan.blueprint.thinkingLevelUsed.toUpperCase()}`}
              </span>
            </div>
            {showStages && (
              <div className="mt-1 space-y-1 max-h-40 overflow-y-auto border-t border-slate-200 dark:border-slate-800 pt-2">
                {plan.blueprint.stages.map((s) => (
                  <div key={s.stage} className="text-[10px] text-slate-600 dark:text-slate-300">
                    <strong>{s.stage}. {s.name}:</strong> {s.output}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Editable optimized prompt */}
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              Optimized Tripo Generation Prompt
            </label>
            <textarea
              rows={3}
              value={editedPrompt}
              onChange={(e) => setEditedPrompt(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs outline-none focus:border-teal-500 resize-none"
            />
          </div>

          {/* Model selection */}
          {plan.options.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                Available Tripo Studio Model Option
              </div>
              <div className="space-y-1.5">
                {plan.options.map((opt) => {
                  const selected = activeOption?.id === opt.id;
                  const isLive = opt.costSource === "mcp_live_estimate";
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSelectedModelId(opt.id)}
                      className={`w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                        selected
                          ? "border-teal-500 bg-teal-500/10"
                          : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">
                          {opt.label}{" "}
                          {opt.recommended && (
                            <span className="text-[10px] text-teal-600 dark:text-teal-400">(Recommended)</span>
                          )}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums">
                          ~{opt.estimatedCredits} credits
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {opt.reason}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-1 flex items-center gap-1.5 flex-wrap">
                        <span>
                          {isLive
                            ? "Live MCP estimate"
                            : "Policy reference — not a guaranteed quote"}
                        </span>
                        {opt.estimateTimestamp && (
                          <span>· {formatEstimateDate(opt.estimateTimestamp)}</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Credit confirmation box */}
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-1">
            <div className="flex items-center gap-1.5 font-bold text-emerald-800 dark:text-emerald-200">
              <Coins className="w-4 h-4" />
              <span>Credit Authorization Summary</span>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] pt-1">
              <span className="text-slate-600 dark:text-slate-300">Selected model:</span>
              <span className="font-semibold text-right">{activeOption?.label || "Unavailable"}</span>
              <span className="text-slate-600 dark:text-slate-300">Estimated cost:</span>
              <span className="font-semibold text-right tabular-nums">
                ~{estimatedCost} credits (
                {activeOption?.costSource === "mcp_live_estimate"
                  ? activeOption?.isGuaranteedQuote
                    ? "live quote"
                    : "live MCP estimate"
                  : "policy ref"}
                )
              </span>
              <span className="text-slate-600 dark:text-slate-300">Cost source:</span>
              <span className="font-medium text-right text-[10px]">
                {activeOption?.costSource === "mcp_live_estimate"
                  ? `Live MCP estimate${activeOption?.estimateTimestamp ? ` · ${formatEstimateDate(activeOption.estimateTimestamp)}` : ""}`
                  : `Policy reference — not a guaranteed quote${activeOption?.estimateTimestamp ? ` · ${formatEstimateDate(activeOption.estimateTimestamp)}` : ""}`}
              </span>
              <span className="text-slate-600 dark:text-slate-300">Available balance:</span>
              <span className="font-semibold text-right tabular-nums">
                {plan.verifiedBalance !== null
                  ? `${plan.verifiedBalance} credits (verified)`
                  : "Unverified — check in Tripo Studio"}
              </span>
              <span className="text-slate-600 dark:text-slate-300">Expected remaining:</span>
              <span className="font-semibold text-right tabular-nums">
                {remainingAfter !== null
                  ? `${remainingAfter} credits`
                  : "Unverified (depends on current Tripo balance)"}
              </span>
              {plan.maxCreditsPerJob != null && (
                <>
                  <span className="text-slate-600 dark:text-slate-300">Per-job limit:</span>
                  <span className="font-medium text-right tabular-nums">
                    {plan.maxCreditsPerJob} credits max
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!plan.connected || !plan.toolFound || submitting}
            onClick={() =>
              onConfirm({
                planToken: plan.planToken,
                selectedModel: activeOption?.id || "default-mcp-model",
                optimizedPrompt: editedPrompt.trim() || plan.blueprint.optimizedPrompt,
                estimatedCredits: estimatedCost,
                mode: plan.mode,
              })
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:brightness-110 text-white text-xs font-semibold cursor-pointer disabled:opacity-45"
          >
            {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            <span>Generate</span>
          </button>
        </div>
      </div>
    </div>
  );
}
