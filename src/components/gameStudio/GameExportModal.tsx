import React, { useState } from "react";
import {
  X,
  Download,
  FileCode,
  FolderArchive,
  Smartphone,
  CheckCircle2,
  AlertCircle,
  Info,
} from "lucide-react";
import type { CodexProject } from "../../types/codex";
import { GAME_ENGINES, type GameExportRecord } from "../../types/gameStudio";
import {
  exportGameProjectZip,
  exportSingleHtmlGame,
} from "../../services/gameStudioExport";

interface GameExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: CodexProject;
  onExportComplete: (record: GameExportRecord) => void;
  isDarkMode: boolean;
}

export const GameExportModal: React.FC<GameExportModalProps> = ({
  isOpen,
  onClose,
  project,
  onExportComplete,
  isDarkMode,
}) => {
  const [busyFormat, setBusyFormat] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  if (!isOpen) return null;

  const engine = project.gameStudio?.engine || "threejs";
  const engineSpec = GAME_ENGINES[engine];
  const hasHtmlEntry = Object.keys(project.files || {}).some((k) => /\.html?$/i.test(k));
  const apkActuallyBuilt = Boolean(project.lastBuild?.apkAvailable);

  const runExport = async (
    format: "single_html" | "zip_project" | "unity_project" | "godot_project"
  ) => {
    setBusyFormat(format);
    setStatusMsg(null);
    try {
      const record =
        format === "single_html"
          ? exportSingleHtmlGame(project)
          : await exportGameProjectZip(project, format);
      onExportComplete(record);
      setStatusMsg({
        tone: "ok",
        text: `Downloaded ${record.filename} (${(record.sizeBytes / 1024).toFixed(1)} KB).`,
      });
    } catch (err: any) {
      setStatusMsg({
        tone: "err",
        text: err?.message || "Export failed.",
      });
    } finally {
      setBusyFormat(null);
    }
  };

  const borderCls = isDarkMode ? "border-slate-800" : "border-slate-200";
  const surfaceCls = isDarkMode ? "bg-slate-900 text-slate-100" : "bg-white text-slate-900";
  const cardCls = isDarkMode ? "bg-slate-950/70 border-slate-800" : "bg-slate-50 border-slate-200";
  const mutedCls = isDarkMode ? "text-slate-400" : "text-slate-600";

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-xl rounded-2xl border ${borderCls} ${surfaceCls} shadow-2xl overflow-hidden flex flex-col max-h-[88vh]`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`flex items-center justify-between px-5 py-4 border-b ${borderCls}`}>
          <div>
            <h3 className="text-base font-bold">Export Game Project</h3>
            <p className={`text-xs ${mutedCls}`}>
              {project.name} · {engineSpec.name} · {Object.keys(project.files || {}).length} files
            </p>
          </div>
          <button type="button" onClick={onClose} className={`p-1.5 rounded-lg hover:bg-slate-500/15 cursor-pointer ${mutedCls}`}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3">
          {statusMsg && (
            <div
              className={`flex items-start gap-2 p-3 rounded-xl text-xs border ${
                statusMsg.tone === "ok"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : "border-red-500/30 bg-red-500/10 text-red-500"
              }`}
            >
              {statusMsg.tone === "ok" ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}

          <div className={`p-4 rounded-xl border ${cardCls} flex items-center justify-between gap-3`}>
            <div className="flex items-start gap-3">
              <FileCode className="w-5 h-5 text-blue-500 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold">Single-File HTML</div>
                <p className={`text-xs ${mutedCls}`}>
                  {hasHtmlEntry
                    ? "Self-contained playable .html bundling CSS, JS, and small uploaded assets."
                    : "Available for browser games with an index.html entry file."}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={!hasHtmlEntry || Boolean(busyFormat)}
              onClick={() => runExport("single_html")}
              className="px-3 py-1.5 rounded-lg bg-blue-600 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{busyFormat === "single_html" ? "Exporting..." : "Export HTML"}</span>
            </button>
          </div>

          <div className={`p-4 rounded-xl border ${cardCls} flex items-center justify-between gap-3`}>
            <div className="flex items-start gap-3">
              <FolderArchive className="w-5 h-5 text-purple-500 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold">Complete Source ZIP</div>
                <p className={`text-xs ${mutedCls}`}>
                  Includes all source code, scripts, README, and uploaded binary assets.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={Boolean(busyFormat)}
              onClick={() => runExport("zip_project")}
              className="px-3 py-1.5 rounded-lg bg-purple-600 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{busyFormat === "zip_project" ? "Packing..." : "Download ZIP"}</span>
            </button>
          </div>

          <div className={`p-4 rounded-xl border ${cardCls} flex items-center justify-between gap-3`}>
            <div className="flex items-start gap-3">
              <FolderArchive className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold">Unity Project Package</div>
                <p className={`text-xs ${mutedCls}`}>
                  Packages C# scripts, assets, ProjectVersion.txt &amp; UNITY_BUILD_GUIDE.md for Unity Hub.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={Boolean(busyFormat)}
              onClick={() => runExport("unity_project")}
              className={`px-3 py-1.5 rounded-lg border ${borderCls} text-xs font-semibold shrink-0 cursor-pointer whitespace-nowrap hover:bg-slate-500/10`}
            >
              {busyFormat === "unity_project" ? "Packing..." : "Unity ZIP"}
            </button>
          </div>

          <div className={`p-4 rounded-xl border ${cardCls} flex items-center justify-between gap-3`}>
            <div className="flex items-start gap-3">
              <FolderArchive className="w-5 h-5 text-sky-500 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold">Godot 4 Project Package</div>
                <p className={`text-xs ${mutedCls}`}>
                  Packages project.godot, scenes, GDScript files &amp; HTML5/Android export instructions.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={Boolean(busyFormat)}
              onClick={() => runExport("godot_project")}
              className={`px-3 py-1.5 rounded-lg border ${borderCls} text-xs font-semibold shrink-0 cursor-pointer whitespace-nowrap hover:bg-slate-500/10`}
            >
              {busyFormat === "godot_project" ? "Packing..." : "Godot ZIP"}
            </button>
          </div>

          <div className={`p-4 rounded-xl border ${cardCls} space-y-1.5`}>
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Smartphone className="w-4 h-4 text-emerald-500" />
              <span>Android APK / AAB Build</span>
            </div>
            <div className={`flex items-start gap-2 text-xs ${mutedCls}`}>
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {apkActuallyBuilt
                  ? "A compiled APK artifact is available in your project's Codex build outputs."
                  : "Direct cloud APK/AAB compilation is not active in this browser runtime. Export your source ZIP (or Unity/Godot project) and build the APK/AAB locally using Unity Hub, Godot 4 Export Templates, or Android Studio + Capacitor."}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
