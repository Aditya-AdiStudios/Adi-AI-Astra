import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileArchive,
  FileCode2,
  ShieldAlert,
  Upload,
  XCircle,
} from "lucide-react";
import {
  SKILL_LIMITS,
  SKILL_TOOL_LABELS,
  type SkillImportValidationResult,
  type SkillToolPermission,
} from "../types/skills";
import {
  buildSampleSkillTemplate,
  parseAndValidateSkillMarkdown,
  parseAndValidateSkillZip,
} from "../skills/skillImporter";
import { loadCustomSkills, saveCustomSkill } from "../services/skillStorage";

interface SkillImportDialogProps {
  userId?: string | null;
  isDarkMode?: boolean;
  onImported?: () => void;
}

export const SkillImportDialog: React.FC<SkillImportDialogProps> = ({
  userId,
  isDarkMode = true,
  onImported,
}) => {
  const [importText, setImportText] = useState("");
  const [zipValidation, setZipValidation] = useState<SkillImportValidationResult | null>(null);
  const [zipFileName, setZipFileName] = useState<string>("");
  const [isParsingZip, setIsParsingZip] = useState(false);
  const [approvedTools, setApprovedTools] = useState<SkillToolPermission[]>([]);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(
    null
  );

  const mdValidation = useMemo(() => {
    if (zipValidation || !importText.trim()) return null;
    return parseAndValidateSkillMarkdown(importText, {
      source: "imported",
      approvedToolPermissions: approvedTools,
      existingCustomSkills: loadCustomSkills(userId),
    });
  }, [importText, approvedTools, zipValidation, userId]);

  const activeValidation: SkillImportValidationResult | null = useMemo(() => {
    if (!zipValidation) return mdValidation;
    if (!zipValidation.valid || !zipValidation.parsedSkill) return zipValidation;
    const approvedSet = new Set(approvedTools);
    return {
      ...zipValidation,
      parsedSkill: {
        ...zipValidation.parsedSkill,
        approvedToolPermissions: zipValidation.requiresApprovalFor.filter((t) => approvedSet.has(t)),
      },
    };
  }, [zipValidation, mdValidation, approvedTools]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setFeedback(null);
    setApprovedTools([]);

    if (/\.zip$/i.test(file.name) || file.type === "application/zip") {
      setIsParsingZip(true);
      setZipFileName(file.name);
      setImportText("");
      try {
        const res = await parseAndValidateSkillZip(file, {
          source: "imported",
          approvedToolPermissions: [],
          existingCustomSkills: loadCustomSkills(userId),
        });
        setZipValidation(res);
      } catch {
        setZipValidation({
          valid: false,
          errors: ["Could not inspect the uploaded .zip package."],
          warnings: [],
          requiresApprovalFor: [],
          sourceType: "zip",
        });
      } finally {
        setIsParsingZip(false);
      }
      return;
    }

    if (file.size > SKILL_LIMITS.MAX_IMPORTED_INSTRUCTION_CHARS * 2) {
      setFeedback({
        type: "error",
        message: "Selected SKILL.md file is too large.",
      });
      return;
    }
    setZipValidation(null);
    setZipFileName("");
    const reader = new FileReader();
    reader.onload = () => {
      setImportText(typeof reader.result === "string" ? reader.result : "");
    };
    reader.readAsText(file);
  };

  const handleInstall = () => {
    if (!activeValidation?.valid || !activeValidation.parsedSkill) {
      setFeedback({
        type: "error",
        message: activeValidation?.errors?.[0] || "Fix validation errors before installing.",
      });
      return;
    }
    try {
      saveCustomSkill(activeValidation.parsedSkill, userId);
      setFeedback({
        type: "success",
        message: `Installed "${activeValidation.parsedSkill.name}" as an isolated custom skill.`,
      });
      setImportText("");
      setZipValidation(null);
      setZipFileName("");
      setApprovedTools([]);
      onImported?.();
    } catch (err: any) {
      setFeedback({
        type: "error",
        message: err?.message || "Failed to install custom skill.",
      });
    }
  };

  const subSurface = isDarkMode
    ? "bg-white/[0.03] border-white/10"
    : "bg-slate-50 border-slate-200";
  const titleText = isDarkMode ? "text-zinc-100" : "text-slate-900";
  const mutedText = isDarkMode ? "text-zinc-400" : "text-slate-600";
  const inputBg = isDarkMode
    ? "bg-zinc-950/70 border-white/10 text-zinc-100 placeholder-zinc-500"
    : "bg-white border-slate-300 text-slate-900 placeholder-slate-400";

  return (
    <div className="space-y-4">
      <div className={`rounded-2xl border p-3.5 text-xs ${subSurface} ${mutedText}`}>
        <div className={`flex items-center gap-1.5 font-semibold mb-1 ${titleText}`}>
          <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
          Safe Custom Skill Importer (.md &amp; .zip)
        </div>
        Upload a <code className="text-[11px]">SKILL.md</code> file or a{" "}
        <code className="text-[11px]">.zip</code> package with a root{" "}
        <code className="text-[11px]">SKILL.md</code>. Scripts and binaries are never executed,
        unsafe HTML is stripped, built-in IDs cannot be overwritten, and sensitive tools require
        your explicit approval.
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
            isDarkMode
              ? "border-white/15 bg-white/5 hover:bg-white/10 text-zinc-200"
              : "border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-800"
          }`}
        >
          <Upload className="w-3.5 h-3.5" />
          Upload SKILL.md or .zip
          <input
            type="file"
            accept=".md,.txt,.zip,text/markdown,text/plain,application/zip"
            onChange={handleFileChange}
            className="hidden"
          />
        </label>

        <button
          type="button"
          onClick={() => {
            setZipValidation(null);
            setZipFileName("");
            setImportText(buildSampleSkillTemplate());
            setApprovedTools([]);
            setFeedback(null);
          }}
          className={`px-3 py-2 rounded-xl border text-xs font-medium cursor-pointer ${
            isDarkMode
              ? "border-white/10 text-zinc-300 hover:bg-white/5"
              : "border-slate-300 text-slate-700 hover:bg-slate-100"
          }`}
        >
          Load sample template
        </button>

        {zipFileName && (
          <span
            className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg border ${
              isDarkMode
                ? "border-blue-400/25 bg-blue-500/10 text-blue-300"
                : "border-blue-200 bg-blue-50 text-blue-800"
            }`}
          >
            <FileArchive className="w-3.5 h-3.5" />
            {zipFileName}
            <button
              type="button"
              className="ml-1 underline cursor-pointer"
              onClick={() => {
                setZipValidation(null);
                setZipFileName("");
              }}
            >
              clear
            </button>
          </span>
        )}
      </div>

      {!zipValidation && (
        <textarea
          value={importText}
          onChange={(e) => {
            setImportText(e.target.value);
            setFeedback(null);
          }}
          rows={8}
          placeholder="Or paste SKILL.md content with YAML frontmatter (name, description, keywords, tools)..."
          className={`w-full rounded-2xl border p-3 font-mono text-[11px] focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${inputBg}`}
        />
      )}

      {isParsingZip && (
        <div className={`rounded-2xl border p-3 text-xs ${subSurface} ${mutedText}`}>
          Inspecting .zip package safely...
        </div>
      )}

      {activeValidation && (
        <div className={`rounded-2xl border p-3.5 space-y-2.5 text-xs ${subSurface}`}>
          {activeValidation.errors.length > 0 && (
            <div className="space-y-1 text-rose-400">
              {activeValidation.errors.map((err, idx) => (
                <div key={idx} className="flex items-start gap-1.5">
                  <XCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>{err}</span>
                </div>
              ))}
            </div>
          )}

          {activeValidation.warnings.length > 0 && (
            <div className="space-y-1 text-amber-400">
              {activeValidation.warnings.map((warn, idx) => (
                <div key={idx} className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>{warn}</span>
                </div>
              ))}
            </div>
          )}

          {activeValidation.blockedFiles && activeValidation.blockedFiles.length > 0 && (
            <div
              className={`rounded-xl border p-2.5 text-[11px] ${
                isDarkMode
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
                  : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              <strong>Blocked unsafe files:</strong> {activeValidation.blockedFiles.join(", ")}
            </div>
          )}

          {activeValidation.packageFiles && activeValidation.packageFiles.length > 0 && (
            <div className={`text-[11px] ${mutedText}`}>
              <div className="flex items-center gap-1 font-semibold mb-1">
                <FileCode2 className="w-3.5 h-3.5" />
                Package files ({activeValidation.packageFiles.length})
              </div>
              <div className="flex flex-wrap gap-1">
                {activeValidation.packageFiles.slice(0, 10).map((f) => (
                  <span
                    key={f}
                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                      isDarkMode ? "bg-white/5 text-zinc-300" : "bg-slate-200 text-slate-700"
                    }`}
                  >
                    {f}
                  </span>
                ))}
              </div>
            </div>
          )}

          {activeValidation.requiresApprovalFor.length > 0 && (
            <div className={`pt-2 border-t ${isDarkMode ? "border-white/10" : "border-slate-200"}`}>
              <div className={`font-semibold text-[11px] mb-1.5 ${titleText}`}>
                Approve requested sensitive tool permissions:
              </div>
              <div className="flex flex-wrap gap-3">
                {activeValidation.requiresApprovalFor.map((tool) => {
                  const checked = approvedTools.includes(tool);
                  return (
                    <label
                      key={tool}
                      className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setApprovedTools((prev) =>
                            e.target.checked ? [...prev, tool] : prev.filter((t) => t !== tool)
                          );
                        }}
                        className="rounded accent-blue-600"
                      />
                      <span className={titleText}>{SKILL_TOOL_LABELS[tool]}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {activeValidation.referenceFiles && activeValidation.referenceFiles.length > 0 && (
            <div className={`text-[11px] ${mutedText}`}>
              <div className="font-semibold mb-1">
                Safe reference files ({activeValidation.referenceFiles.length})
              </div>
              <div className="flex flex-wrap gap-1">
                {activeValidation.referenceFiles.map((ref) => (
                  <span
                    key={ref.path}
                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                      isDarkMode ? "bg-emerald-500/10 text-emerald-300" : "bg-emerald-50 text-emerald-800"
                    }`}
                  >
                    {ref.path}
                  </span>
                ))}
              </div>
            </div>
          )}

          {activeValidation.missingDependencies && activeValidation.missingDependencies.length > 0 && (
            <div
              className={`rounded-xl border p-2 text-[11px] ${
                isDarkMode
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
                  : "border-amber-200 bg-amber-50 text-amber-800"
              }`}
            >
              <strong>Missing dependencies:</strong> {activeValidation.missingDependencies.join(", ")}
            </div>
          )}

          {activeValidation.valid && activeValidation.parsedSkill && (
            <div className={`pt-2 border-t space-y-1 ${isDarkMode ? "border-white/10" : "border-slate-200"}`}>
              <div className="flex items-center gap-1.5 text-emerald-400 text-[11px] font-semibold">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                Preview ready: {activeValidation.parsedSkill.name} ({activeValidation.parsedSkill.id})
                {activeValidation.duplicateOfSkillId && (
                  <span className="text-[10px] font-normal text-amber-400">
                    (replaces existing {activeValidation.duplicateOfSkillId})
                  </span>
                )}
              </div>
              <p className={`text-[11px] ${mutedText}`}>
                {activeValidation.parsedSkill.description}
              </p>
            </div>
          )}
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-xl border px-3 py-2 text-xs ${
            feedback.type === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
              : "border-rose-500/30 bg-rose-500/10 text-rose-400"
          }`}
        >
          {feedback.message}
        </div>
      )}

      <button
        type="button"
        disabled={!activeValidation?.valid || isParsingZip}
        onClick={handleInstall}
        className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-pink-500 hover:opacity-95 disabled:opacity-40 text-white text-xs font-semibold transition-opacity cursor-pointer"
      >
        Install Custom Skill
      </button>
    </div>
  );
};
