import React, { useEffect, useState } from "react";
import {
  Check,
  ExternalLink,
  KeyRound,
  Music,
  RefreshCw,
  AlertCircle,
  Sparkles,
} from "lucide-react";
import {
  fetchMusicProviders,
  getPreferredMusicProvider,
  setPreferredMusicProvider,
  testMusicProvider,
  type MusicProviderId,
  type MusicProviderPublicStatus,
} from "../services/musicClient";
import { auth } from "../services/firebase";

interface MusicGenerationPanelProps {
  onOpenEnvironment: () => void;
  onOpenMusicStudio: () => void;
}

export const MusicGenerationPanel: React.FC<MusicGenerationPanelProps> = ({
  onOpenEnvironment,
  onOpenMusicStudio,
}) => {
  const [providers, setProviders] = useState<MusicProviderPublicStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preferred, setPreferred] = useState<"auto" | MusicProviderId>(() => getPreferredMusicProvider());
  const [testingId, setTestingId] = useState<MusicProviderId | null>(null);
  const [testMessages, setTestMessages] = useState<
    Partial<Record<MusicProviderId, { ok: boolean; text: string }>>
  >({});

  const load = async () => {
    setLoading(true);
    setError(null);
    if (!auth.currentUser) {
      setProviders([]);
      setError("Sign in to inspect music providers, check credit balances, and generate songs.");
      setLoading(false);
      return;
    }
    try {
      const list = await fetchMusicProviders(true);
      setProviders(list);
    } catch (err: any) {
      setError(err?.message || "Failed to load music providers.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleSelect = (id: "auto" | MusicProviderId) => {
    setPreferred(id);
    setPreferredMusicProvider(id);
  };

  const handleTest = async (id: MusicProviderId) => {
    setTestingId(id);
    try {
      const res = await testMusicProvider(id);
      setTestMessages((prev) => ({ ...prev, [id]: { ok: res.ok, text: res.message } }));
      if (res.usage) {
        setProviders((prev) =>
          prev.map((p) => (p.id === id ? { ...p, usage: res.usage } : p))
        );
      }
    } catch (err: any) {
      setTestMessages((prev) => ({
        ...prev,
        [id]: { ok: false, text: err?.message || "Connection test failed." },
      }));
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-black/[0.06] dark:border-white/[0.07]">
        <div>
          <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
            Adi Music Studio
          </div>
          <p className="text-[12px] text-slate-500 dark:text-zinc-400">
            Generate full songs, instrumentals, and multilingual lyrics across 22 Indian languages.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-[12px] font-medium border border-black/[0.09] dark:border-white/[0.12] hover:bg-black/[0.03] dark:hover:bg-white/[0.05] text-slate-700 dark:text-zinc-200 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={onOpenMusicStudio}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-950 text-[12px] font-semibold whitespace-nowrap cursor-pointer hover:opacity-90"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Open Studio</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-[12px] text-amber-800 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="rounded-2xl border border-black/[0.07] dark:border-white/[0.08] divide-y divide-black/[0.06] dark:divide-white/[0.07] overflow-hidden">
        {/* Auto Select */}
        <button
          type="button"
          onClick={() => handleSelect("auto")}
          className={`w-full p-4 flex items-start justify-between gap-3 text-left transition-colors cursor-pointer ${
            preferred === "auto"
              ? "bg-slate-900/[0.04] dark:bg-white/[0.06]"
              : "hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
          }`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-4 h-4 mt-0.5 rounded-full border flex items-center justify-center shrink-0 ${
                preferred === "auto"
                  ? "bg-slate-900 border-slate-900 text-white dark:bg-white dark:border-white dark:text-slate-950"
                  : "border-black/[0.2] dark:border-white/[0.22]"
              }`}
            >
              {preferred === "auto" && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
                Auto Select
                <span className="ml-2 text-[11px] font-normal text-slate-400 dark:text-zinc-500">
                  · Smart fallback
                </span>
              </div>
              <p className="text-[12px] text-slate-500 dark:text-zinc-400 mt-0.5">
                Automatically routes to your ready music provider and skips unverified or low-credit providers.
              </p>
            </div>
          </div>
        </button>

        {/* Individual Providers */}
        {providers.map((p) => {
          const selected = preferred === p.id;
          const testMsg = testMessages[p.id];
          const isWebsiteOnly = p.integrationMode === "website_only";
          const isUnavailable = p.integrationMode === "unavailable";

          return (
            <div
              key={p.id}
              role="button"
              tabIndex={0}
              onClick={() => handleSelect(p.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handleSelect(p.id);
                }
              }}
              className={`p-4 flex flex-col gap-2 transition-colors cursor-pointer ${
                selected
                  ? "bg-slate-900/[0.04] dark:bg-white/[0.06]"
                  : "hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-4 h-4 mt-0.5 rounded-full border flex items-center justify-center shrink-0 ${
                      selected
                        ? "bg-slate-900 border-slate-900 text-white dark:bg-white dark:border-white dark:text-slate-950"
                        : "border-black/[0.2] dark:border-white/[0.22]"
                    }`}
                  >
                    {selected && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5">
                      <span className="text-[13px] font-semibold text-slate-900 dark:text-white">
                        {p.id === "ace-step-1.5-xl" && !p.available
                          ? "ACE-Step 1.5 XL — Free Open-Source Model"
                          : p.name}
                      </span>
                      <span
                        className={`text-[11px] font-medium ${
                          p.available
                            ? "text-emerald-600 dark:text-emerald-400"
                            : isWebsiteOnly
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-slate-400 dark:text-zinc-500"
                        }`}
                      >
                        · {p.statusLabel}
                      </span>
                      {p.usage?.available && typeof p.usage.remainingCredits === "number" && (
                        <span className="text-[11px] font-medium text-slate-600 dark:text-zinc-300 tabular-nums">
                          · {p.usage.remainingCredits} {p.usage.creditUnit || "credits"}
                        </span>
                      )}
                    </div>
                    <p className="text-[12px] text-slate-500 dark:text-zinc-400 mt-0.5">
                      {isWebsiteOnly
                        ? "Website generation available; direct API integration unavailable."
                        : p.message || p.shortDescription}
                    </p>
                    {p.freeLimits && (
                      <p className="text-[11px] text-slate-400 dark:text-zinc-500 mt-1">
                        {p.freeLimits}
                      </p>
                    )}
                  </div>
                </div>
                <Music className="w-4 h-4 text-slate-400 dark:text-zinc-500 shrink-0 mt-0.5" />
              </div>

              <div
                className="pl-7 flex items-center flex-wrap gap-2"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
              >
                {!isUnavailable && (
                  <button
                    type="button"
                    onClick={() => handleTest(p.id)}
                    disabled={testingId === p.id}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-medium border border-black/[0.1] dark:border-white/[0.12] hover:bg-black/[0.03] dark:hover:bg-white/[0.06] text-slate-700 dark:text-zinc-200 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {testingId === p.id ? "Testing…" : "Test Connection"}
                  </button>
                )}
                {!p.available && !isUnavailable && (
                  <button
                    type="button"
                    onClick={onOpenEnvironment}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-black/[0.1] dark:border-white/[0.12] hover:bg-black/[0.03] dark:hover:bg-white/[0.06] text-slate-700 dark:text-zinc-200 whitespace-nowrap cursor-pointer"
                  >
                    <KeyRound className="w-3 h-3" />
                    <span>Add Key / URL</span>
                  </button>
                )}
                {p.officialUrl && (
                  <a
                    href={p.officialUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white"
                  >
                    <span>Official Site</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {p.repoUrl && (
                  <a
                    href={p.repoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white"
                  >
                    <span>GitHub (MIT)</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              {testMsg && (
                <div
                  className={`pl-7 text-[11px] ${
                    testMsg.ok
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-amber-600 dark:text-amber-400"
                  }`}
                >
                  {testMsg.text}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
