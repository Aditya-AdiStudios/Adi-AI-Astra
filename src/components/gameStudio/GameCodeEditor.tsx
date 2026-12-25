import React, { useMemo, useState } from "react";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark, oneLight } from "react-syntax-highlighter/dist/esm/styles/prism";
import {
  FileCode,
  FilePlus,
  Trash2,
  Search,
  Replace,
  Save,
  History,
  RotateCcw,
  Terminal,
  Sparkles,
  PanelLeftClose,
  PanelLeftOpen,
  Code2,
  Eye,
  X,
} from "lucide-react";
import type { CodexProject, CodexVersion } from "../../types/codex";
import type { GameRuntimeMessage } from "../../types/gameStudio";

interface GameCodeEditorProps {
  project: CodexProject;
  activeFile: string;
  onSelectFile: (path: string) => void;
  onChangeFileContent: (path: string, content: string) => void;
  onCreateFile: (path: string) => void;
  onDeleteFile: (path: string) => void;
  onRestoreVersion: (version: CodexVersion) => void;
  onSaveProject: () => void;
  onAiModify: (instruction: string) => void;
  consoleEntries: GameRuntimeMessage[];
  onClearConsole: () => void;
  errorLines: number[];
  isDarkMode: boolean;
  isGenerating: boolean;
}

function detectLanguage(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  if (ext === "html" || ext === "htm") return "markup";
  if (ext === "js" || ext === "mjs") return "javascript";
  if (ext === "ts" || ext === "tsx") return "typescript";
  if (ext === "css") return "css";
  if (ext === "json") return "json";
  if (ext === "cs") return "csharp";
  if (ext === "gd") return "python";
  if (ext === "md") return "markdown";
  return "javascript";
}

export const GameCodeEditor: React.FC<GameCodeEditorProps> = ({
  project,
  activeFile,
  onSelectFile,
  onChangeFileContent,
  onCreateFile,
  onDeleteFile,
  onRestoreVersion,
  onSaveProject,
  onAiModify,
  consoleEntries,
  onClearConsole,
  errorLines,
  isDarkMode,
  isGenerating,
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [viewMode, setViewMode] = useState<"edit" | "highlight">("edit");
  const [showFind, setShowFind] = useState(false);
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [showConsole, setShowConsole] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const [showNewFile, setShowNewFile] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [savedFlash, setSavedFlash] = useState(false);

  const filePaths = useMemo(
    () => Object.keys(project.files || {}).sort((a, b) => a.localeCompare(b)),
    [project.files]
  );

  const currentContent = project.files?.[activeFile] ?? "";
  const lines = useMemo(() => currentContent.split("\n"), [currentContent]);
  const errorLineSet = useMemo(() => new Set(errorLines), [errorLines]);

  const matchCount = useMemo(() => {
    if (!findText) return 0;
    try {
      const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return (currentContent.match(new RegExp(escaped, "gi")) || []).length;
    } catch {
      return 0;
    }
  }, [currentContent, findText]);

  const handleReplaceAll = () => {
    if (!findText) return;
    const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const updated = currentContent.replace(new RegExp(escaped, "g"), replaceText);
    onChangeFileContent(activeFile, updated);
  };

  const handleCreate = () => {
    const clean = newFileName.trim().replace(/^\/+/, "");
    if (!clean) return;
    onCreateFile(clean);
    setNewFileName("");
    setShowNewFile(false);
  };

  const handleSaveClick = () => {
    onSaveProject();
    setSavedFlash(true);
    setTimeout(() => setSavedFlash(false), 1600);
  };

  const handleQuickAi = (e: React.FormEvent) => {
    e.preventDefault();
    const q = aiPrompt.trim();
    if (!q || isGenerating) return;
    onAiModify(`In ${activeFile || "the project"}: ${q}`);
    setAiPrompt("");
  };

  const borderCls = isDarkMode ? "border-slate-800" : "border-slate-200";
  const surfaceCls = isDarkMode ? "bg-slate-950 text-slate-100" : "bg-white text-slate-900";
  const subtleCls = isDarkMode ? "bg-slate-900/70" : "bg-slate-50";
  const mutedCls = isDarkMode ? "text-slate-400" : "text-slate-500";
  const errCount = consoleEntries.filter((c) => c.type === "error").length;

  return (
    <div className={`flex flex-col h-full min-h-0 ${surfaceCls}`}>
      <div className={`flex items-center justify-between gap-2 px-3 py-2 border-b ${borderCls} ${subtleCls} shrink-0 overflow-x-auto`}>
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className={`p-1.5 rounded-lg border ${borderCls} ${mutedCls} hover:opacity-100 cursor-pointer shrink-0`}
            title={sidebarOpen ? "Hide files" : "Show files"}
          >
            {sidebarOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
          </button>
          <span className="text-xs font-mono truncate max-w-[160px] sm:max-w-[260px]" title={activeFile}>
            {activeFile || "No file selected"}
          </span>
          <span className={`text-[11px] tabular-nums ${mutedCls} shrink-0`}>
            · {lines.length} lines
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className={`flex items-center p-0.5 rounded-lg border ${borderCls}`}>
            <button
              type="button"
              onClick={() => setViewMode("edit")}
              className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                viewMode === "edit"
                  ? isDarkMode
                    ? "bg-slate-800 text-white"
                    : "bg-slate-900 text-white"
                  : mutedCls
              }`}
            >
              <Code2 className="w-3 h-3" />
              <span>Edit</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("highlight")}
              className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                viewMode === "highlight"
                  ? isDarkMode
                    ? "bg-slate-800 text-white"
                    : "bg-slate-900 text-white"
                  : mutedCls
              }`}
            >
              <Eye className="w-3 h-3" />
              <span>Syntax</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowFind((v) => !v)}
            className={`p-1.5 rounded-lg border ${borderCls} cursor-pointer ${showFind ? "text-blue-500 border-blue-500/40" : mutedCls}`}
            title="Search & Replace"
          >
            <Search className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className={`px-2 py-1 rounded-lg border ${borderCls} text-[11px] font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap ${showHistory ? "text-purple-500 border-purple-500/40" : mutedCls}`}
            title="Version History"
          >
            <History className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Versions</span>
            <span className="tabular-nums">({project.versions?.length || 0})</span>
          </button>
          <button
            type="button"
            onClick={() => setShowConsole((v) => !v)}
            className={`px-2 py-1 rounded-lg border ${borderCls} text-[11px] font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap ${errCount > 0 ? "text-red-500 border-red-500/40" : showConsole ? "text-emerald-500 border-emerald-500/40" : mutedCls}`}
            title="Console Output"
          >
            <Terminal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Console</span>
            {errCount > 0 && <span className="tabular-nums">({errCount})</span>}
          </button>
          <button
            type="button"
            onClick={handleSaveClick}
            className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-blue-600 to-purple-600 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{savedFlash ? "Saved" : "Save"}</span>
          </button>
        </div>
      </div>

      {showFind && (
        <div className={`flex flex-wrap items-center gap-2 px-3 py-2 border-b ${borderCls} ${subtleCls} shrink-0 text-xs`}>
          <input
            type="text"
            value={findText}
            onChange={(e) => setFindText(e.target.value)}
            placeholder="Find in file..."
            className={`px-2.5 py-1.5 rounded-lg border ${borderCls} ${surfaceCls} outline-none text-xs w-44`}
          />
          <input
            type="text"
            value={replaceText}
            onChange={(e) => setReplaceText(e.target.value)}
            placeholder="Replace with..."
            className={`px-2.5 py-1.5 rounded-lg border ${borderCls} ${surfaceCls} outline-none text-xs w-44`}
          />
          <span className={`text-[11px] tabular-nums ${mutedCls}`}>{matchCount} matches</span>
          <button
            type="button"
            onClick={handleReplaceAll}
            disabled={!findText || matchCount === 0}
            className="px-2.5 py-1.5 rounded-lg bg-blue-600 disabled:opacity-40 text-white font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Replace className="w-3 h-3" />
            <span>Replace All</span>
          </button>
          <button type="button" onClick={() => setShowFind(false)} className={`p-1 ml-auto ${mutedCls} cursor-pointer`}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {sidebarOpen && (
          <aside className={`w-48 sm:w-56 border-r ${borderCls} ${subtleCls} flex flex-col shrink-0 overflow-hidden`}>
            <div className={`flex items-center justify-between px-3 py-2 border-b ${borderCls}`}>
              <span className={`text-[11px] font-semibold ${mutedCls}`}>
                Project Files ({filePaths.length})
              </span>
              <button
                type="button"
                onClick={() => setShowNewFile((v) => !v)}
                className={`p-1 rounded hover:bg-slate-500/15 cursor-pointer ${mutedCls}`}
                title="New file"
              >
                <FilePlus className="w-3.5 h-3.5" />
              </button>
            </div>
            {showNewFile && (
              <div className={`p-2 border-b ${borderCls} flex items-center gap-1`}>
                <input
                  type="text"
                  value={newFileName}
                  onChange={(e) => setNewFileName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                  placeholder="scripts/enemy.js"
                  className={`flex-1 min-w-0 px-2 py-1 text-[11px] font-mono rounded border ${borderCls} ${surfaceCls} outline-none`}
                />
                <button
                  type="button"
                  onClick={handleCreate}
                  className="px-2 py-1 rounded bg-blue-600 text-white text-[11px] font-semibold cursor-pointer"
                >
                  Add
                </button>
              </div>
            )}
            <div className="flex-1 overflow-y-auto py-1">
              {filePaths.map((fp) => {
                const isActive = fp === activeFile;
                return (
                  <div
                    key={fp}
                    className={`group flex items-center justify-between gap-1 px-2.5 py-1.5 cursor-pointer text-xs ${
                      isActive
                        ? isDarkMode
                          ? "bg-blue-500/15 text-blue-300 font-semibold"
                          : "bg-blue-50 text-blue-700 font-semibold"
                        : `${mutedCls} hover:bg-slate-500/10`
                    }`}
                    onClick={() => onSelectFile(fp)}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <FileCode className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate font-mono text-[11px]" title={fp}>
                        {fp}
                      </span>
                    </div>
                    {filePaths.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteFile(fp);
                        }}
                        className="opacity-0 group-hover:opacity-100 p-0.5 hover:text-red-500 cursor-pointer shrink-0"
                        title="Delete file"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>
        )}

        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {!activeFile ? (
            <div className={`flex-1 flex items-center justify-center text-xs ${mutedCls}`}>
              Select a file from the explorer to inspect or edit.
            </div>
          ) : viewMode === "highlight" ? (
            <div className="flex-1 overflow-auto text-xs">
              <SyntaxHighlighter
                language={detectLanguage(activeFile)}
                style={isDarkMode ? oneDark : oneLight}
                showLineNumbers
                wrapLines
                lineProps={(lineNum) => ({
                  style: errorLineSet.has(lineNum)
                    ? { backgroundColor: "rgba(239, 68, 68, 0.22)", display: "block" }
                    : { display: "block" },
                })}
                customStyle={{
                  margin: 0,
                  minHeight: "100%",
                  fontSize: "12px",
                  lineHeight: "1.6",
                  background: isDarkMode ? "#020617" : "#ffffff",
                }}
              >
                {currentContent}
              </SyntaxHighlighter>
            </div>
          ) : (
            <div className="flex-1 flex min-h-0 overflow-auto relative font-mono text-xs leading-6">
              <div
                aria-hidden="true"
                className={`select-none py-3 px-2.5 text-right border-r ${borderCls} ${subtleCls} ${mutedCls} tabular-nums shrink-0`}
              >
                {lines.map((_, idx) => (
                  <div
                    key={idx}
                    className={
                      errorLineSet.has(idx + 1)
                        ? "text-red-500 font-bold bg-red-500/15 -mx-2.5 px-2.5"
                        : ""
                    }
                  >
                    {idx + 1}
                  </div>
                ))}
              </div>
              <textarea
                value={currentContent}
                onChange={(e) => onChangeFileContent(activeFile, e.target.value)}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                autoCorrect="off"
                aria-label={`Code editor for ${activeFile}`}
                className={`flex-1 min-w-0 p-3 resize-none outline-none whitespace-pre overflow-auto ${surfaceCls}`}
                style={{ minHeight: `${Math.max(320, lines.length * 24 + 32)}px` }}
              />
            </div>
          )}

          {showConsole && (
            <div className={`h-36 border-t ${borderCls} ${subtleCls} flex flex-col shrink-0`}>
              <div className={`flex items-center justify-between px-3 py-1.5 border-b ${borderCls} text-[11px]`}>
                <span className="font-semibold">Runtime Console ({consoleEntries.length})</span>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={onClearConsole} className={`${mutedCls} hover:opacity-100 cursor-pointer`}>
                    Clear
                  </button>
                  <button type="button" onClick={() => setShowConsole(false)} className={`${mutedCls} cursor-pointer`}>
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px] space-y-1">
                {consoleEntries.length === 0 ? (
                  <div className={mutedCls}>No runtime logs yet.</div>
                ) : (
                  consoleEntries.slice(-60).map((entry, idx) => (
                    <div
                      key={idx}
                      className={
                        entry.type === "error"
                          ? "text-red-500"
                          : entry.type === "warn"
                            ? "text-amber-500"
                            : mutedCls
                      }
                    >
                      {entry.line ? `[line ${entry.line}] ` : ""}
                      {entry.message || entry.type}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {showHistory && (
          <aside className={`w-64 border-l ${borderCls} ${subtleCls} flex flex-col shrink-0 overflow-hidden`}>
            <div className={`flex items-center justify-between px-3 py-2 border-b ${borderCls}`}>
              <span className="text-xs font-semibold">Version History</span>
              <button type="button" onClick={() => setShowHistory(false)} className={`${mutedCls} cursor-pointer`}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-2">
              {(!project.versions || project.versions.length === 0) ? (
                <p className={`text-xs p-2 ${mutedCls}`}>Snapshots save automatically before AI edits.</p>
              ) : (
                project.versions.map((ver, idx) => (
                  <div key={ver.id} className={`p-2.5 rounded-xl border ${borderCls} ${surfaceCls} space-y-1.5`}>
                    <div className="text-xs font-medium leading-snug">{ver.summary || `Snapshot ${idx + 1}`}</div>
                    <div className={`text-[11px] tabular-nums ${mutedCls}`}>
                      {new Date(ver.timestamp).toLocaleString()} · {Object.keys(ver.files || {}).length} files
                    </div>
                    <button
                      type="button"
                      onClick={() => onRestoreVersion(ver)}
                      className="text-[11px] font-semibold text-blue-500 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Rollback to this version</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </div>

      <form
        onSubmit={handleQuickAi}
        className={`flex items-center gap-2 px-3 py-2 border-t ${borderCls} ${subtleCls} shrink-0`}
      >
        <Sparkles className="w-4 h-4 text-purple-500 shrink-0" />
        <input
          type="text"
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          placeholder="Ask Adi AI to edit this file (e.g. add jump boost, optimize lighting)..."
          className={`flex-1 min-w-0 bg-transparent text-xs outline-none ${isDarkMode ? "text-white placeholder:text-slate-500" : "text-slate-900 placeholder:text-slate-400"}`}
        />
        <button
          type="submit"
          disabled={!aiPrompt.trim() || isGenerating}
          className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-purple-600 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          {isGenerating ? "Updating..." : "Apply with AI"}
        </button>
      </form>
    </div>
  );
};
