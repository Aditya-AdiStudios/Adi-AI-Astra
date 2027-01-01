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

  return (
    <div className="fixed inset-0 z-[140] flex items-center justify-center p-4 bg-black/65">
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Brain className="w-4 h-4 text-teal-500" />
            <div>
              <div className="text-sm font-bold">Tripo Studio Generation Confirmation</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Planned with {plan.blueprint.reasoningModel} · 0 credits spent so far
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
            <button
              type="button"
              onClick={() => setShowStages((v) => !v)}
              className="text-[11px] font-semibold text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
            >
              {showStages ? "Hide 12-stage reasoning log" : "Show 12-stage reasoning log"}
            </button>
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
              <span className="font-semibold text-right tabular-nums">~{estimatedCost} credits (estimate)</span>
              <span className="text-slate-600 dark:text-slate-300">Available balance:</span>
              <span className="font-semibold text-right tabular-nums">
                {plan.verifiedBalance !== null
                  ? `${plan.verifiedBalance} credits (verified)`
                  : `Unverified (${plan.monthlyAllowance}/mo Free baseline)`}
              </span>
              <span className="text-slate-600 dark:text-slate-300">Expected remaining:</span>
              <span className="font-semibold text-right tabular-nums">
                {remainingAfter !== null
                  ? `${remainingAfter} credits`
                  : `~${Math.max(0, plan.monthlyAllowance - plan.monthlyUsedEstimate - estimatedCost)} credits`}
              </span>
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
