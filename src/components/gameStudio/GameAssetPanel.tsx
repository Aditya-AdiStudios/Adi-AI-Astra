import React, { useRef, useState } from "react";
import {
  Upload,
  Box,
  Image as ImageIcon,
  Volume2,
  Trash2,
  Plus,
  ExternalLink,
  Sparkles,
  AlertCircle,
  Check,
} from "lucide-react";
import {
  CURATED_OPEN_ASSET_LIBRARIES,
  type GameAssetItem,
  type GameAssetManifestEntry,
  type GameEngineId,
} from "../../types/gameStudio";
import {
  PROCEDURAL_GAME_ASSETS,
  buildAssetIntegrationSnippet,
  validateGameAssetFile,
} from "../../services/gameStudioSandbox";

interface GameAssetPanelProps {
  engine: GameEngineId;
  assets: GameAssetItem[];
  manifest?: GameAssetManifestEntry[];
  onAddAsset: (asset: GameAssetItem) => void;
  onRemoveAsset: (assetId: string) => void;
  onInjectFile: (path: string, content: string, summary: string) => void;
  isDarkMode: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const GameAssetPanel: React.FC<GameAssetPanelProps> = ({
  engine,
  assets,
  manifest = [],
  onAddAsset,
  onRemoveAsset,
  onInjectFile,
  isDarkMode,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const borderCls = isDarkMode ? "border-slate-800" : "border-slate-200";
  const surfaceCls = isDarkMode ? "bg-slate-900/60" : "bg-slate-50";
  const mutedCls = isDarkMode ? "text-slate-400" : "text-slate-600";

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 2600);
  };

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);
    for (const file of Array.from(fileList)) {
      const check = validateGameAssetFile(file);
      if (!check.ok || !check.kind || !check.safeName || !check.virtualPath || !check.mimeType) {
        setUploadError(check.error || "Invalid asset file.");
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === "string" ? reader.result : undefined;
        const item: GameAssetItem = {
          id: `asset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: check.safeName!,
          kind: check.kind!,
          path: check.virtualPath!,
          mimeType: check.mimeType!,
          size: file.size,
          source: "uploaded",
          dataUrl,
          createdAt: Date.now(),
        };
        onAddAsset(item);
        flashNotice(`Added ${item.name} (${item.path})`);
      };
      reader.onerror = () => setUploadError(`Failed to read ${file.name}.`);
      reader.readAsDataURL(file);
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleInjectUploadedRef = (asset: GameAssetItem) => {
    const snippet = buildAssetIntegrationSnippet(asset, engine);
    onInjectFile(
      `${asset.path}.ref.txt`,
      snippet,
      `Added integration snippet for ${asset.name}`
    );
    flashNotice(`Snippet added for ${asset.name}`);
  };

  return (
    <div className={`h-full overflow-y-auto p-4 sm:p-6 space-y-6 ${isDarkMode ? "bg-slate-950 text-slate-100" : "bg-white text-slate-900"}`}>
      <section className={`p-5 rounded-2xl border border-dashed ${isDarkMode ? "border-slate-700 bg-slate-900/40" : "border-slate-300 bg-slate-50"} flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">Upload Project Assets</h3>
          <p className={`text-xs ${mutedCls}`}>
            Supports GLB, GLTF, PNG, JPG, WebP, MP3, WAV, OGG, and JSON animations (max 8 MB each). Files are validated before entering your workspace.
          </p>
        </div>
        <div className="shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".glb,.gltf,.png,.jpg,.jpeg,.webp,.mp3,.wav,.ogg,.json"
            onChange={(e) => handleFiles(e.target.files)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            <span>Upload Assets</span>
          </button>
        </div>
      </section>

      {uploadError && (
        <div className="flex items-start gap-2 p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-red-500 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{uploadError}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs">
          <Check className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {manifest.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold">Live Asset Manifest ({manifest.length})</h4>
            <span className={`text-[11px] tabular-nums ${mutedCls}`}>
              {manifest.filter((m) => m.status === "loaded").length} loaded ·{" "}
              {manifest.filter((m) => m.status === "fallback").length} fallback ·{" "}
              {manifest.filter((m) => m.status === "failed").length} failed
            </span>
          </div>
          <div className={`overflow-x-auto rounded-xl border ${borderCls}`}>
            <table className="w-full text-left text-xs">
              <thead className={isDarkMode ? "bg-slate-900/90 text-slate-300" : "bg-slate-100 text-slate-700"}>
                <tr>
                  <th className="py-2 px-3 font-semibold">Asset</th>
                  <th className="py-2 px-3 font-semibold">Type</th>
                  <th className="py-2 px-3 font-semibold">License</th>
                  <th className="py-2 px-3 font-semibold">Size</th>
                  <th className="py-2 px-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${isDarkMode ? "divide-slate-800" : "divide-slate-200"}`}>
                {manifest.map((item) => {
                  const statusColor =
                    item.status === "loaded"
                      ? "text-emerald-500"
                      : item.status === "fallback"
                        ? "text-amber-500"
                        : item.status === "failed"
                          ? "text-red-500"
                          : mutedCls;
                  return (
                    <tr key={item.id} className={surfaceCls}>
                      <td className="py-2 px-3">
                        <div className="font-semibold">{item.name}</div>
                        <div className={`text-[10px] font-mono truncate max-w-[220px] ${mutedCls}`}>{item.path}</div>
                      </td>
                      <td className="py-2 px-3 capitalize">{item.type}</td>
                      <td className={`py-2 px-3 ${mutedCls}`}>{item.license}</td>
                      <td className={`py-2 px-3 tabular-nums ${mutedCls}`}>
                        {item.sizeBytes > 0 ? formatBytes(item.sizeBytes) : "Procedural"}
                      </td>
                      <td className={`py-2 px-3 font-semibold capitalize ${statusColor}`}>{item.status}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-semibold">Project Assets ({assets.length})</h4>
        </div>
        {assets.length === 0 ? (
          <p className={`text-xs py-4 border-b ${borderCls} ${mutedCls}`}>
            No custom assets uploaded yet. Upload 3D models, textures, or audio above, or inject a built-in procedural pack below.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {assets.map((asset) => (
              <div key={asset.id} className={`p-3 rounded-xl border ${borderCls} ${surfaceCls} flex flex-col gap-2.5`}>
                <div className="flex items-center gap-3">
                  {asset.kind === "texture" && asset.dataUrl ? (
                    <img
                      src={asset.dataUrl}
                      alt={asset.name}
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-lg object-cover border border-slate-500/20 shrink-0"
                    />
                  ) : (
                    <div className={`w-12 h-12 rounded-lg flex items-center justify-center shrink-0 ${isDarkMode ? "bg-slate-800" : "bg-slate-200"}`}>
                      {asset.kind === "audio" ? (
                        <Volume2 className="w-5 h-5 text-amber-500" />
                      ) : asset.kind === "model" ? (
                        <Box className="w-5 h-5 text-blue-500" />
                      ) : (
                        <ImageIcon className="w-5 h-5 text-emerald-500" />
                      )}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold truncate">{asset.name}</div>
                    <div className={`text-[11px] tabular-nums ${mutedCls}`}>
                      {asset.kind} · {formatBytes(asset.size)} · {asset.source}
                    </div>
                    <div className={`text-[10px] font-mono truncate ${mutedCls}`}>{asset.path}</div>
                  </div>
                </div>
                {asset.kind === "audio" && asset.dataUrl && (
                  <audio controls src={asset.dataUrl} className="w-full h-8" />
                )}
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-500/15">
                  <button
                    type="button"
                    onClick={() => handleInjectUploadedRef(asset)}
                    className="text-[11px] font-semibold text-blue-500 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Loader Snippet</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveAsset(asset.id)}
                    className={`p-1 hover:text-red-500 cursor-pointer ${mutedCls}`}
                    title="Remove asset"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-purple-500" />
          <h4 className="text-sm font-semibold">Built-In Procedural Asset Packs</h4>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {PROCEDURAL_GAME_ASSETS.map((entry) => (
            <div key={entry.id} className={`p-3.5 rounded-xl border ${borderCls} ${surfaceCls} flex flex-col justify-between gap-2.5`}>
              <div className="space-y-1">
                <div className="text-xs font-semibold">{entry.name}</div>
                <div className={`text-[11px] ${mutedCls}`}>
                  {entry.kind} · {entry.license}
                </div>
                <p className={`text-xs leading-relaxed ${mutedCls}`}>{entry.description}</p>
              </div>
              {entry.injectSnippet && (
                <button
                  type="button"
                  onClick={() => {
                    const out = entry.injectSnippet!(engine);
                    onInjectFile(out.path, out.content, `Injected ${entry.name}`);
                    onAddAsset({
                      id: `proc_${entry.id}_${Date.now()}`,
                      name: entry.name,
                      kind: entry.kind,
                      path: out.path,
                      mimeType: "application/javascript",
                      size: out.content.length,
                      source: "procedural",
                      license: entry.license,
                      createdAt: Date.now(),
                    });
                    flashNotice(`Injected ${out.label}`);
                  }}
                  className="self-start px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  Add to Project
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h4 className="text-sm font-semibold">Verified Open-License Asset Libraries</h4>
        <div className={`divide-y ${isDarkMode ? "divide-slate-800" : "divide-slate-200"} border ${borderCls} rounded-xl overflow-hidden`}>
          {CURATED_OPEN_ASSET_LIBRARIES.map((lib) => (
            <div key={lib.name} className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${surfaceCls}`}>
              <div className="space-y-0.5 min-w-0">
                <div className="text-xs font-semibold">{lib.name}</div>
                <div className={`text-[11px] ${mutedCls}`}>
                  {lib.kind} · {lib.license}
                </div>
                <p className={`text-xs ${mutedCls}`}>{lib.description}</p>
              </div>
              <a
                href={lib.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-semibold text-blue-500 hover:underline flex items-center gap-1 shrink-0 whitespace-nowrap"
              >
                <span>Browse Library</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
