import React, { useEffect, useState } from "react";
import { Eye, EyeOff, KeyRound, Lock, RefreshCw, Trash2, Check, AlertCircle } from "lucide-react";
import {
  deleteSecretValue,
  fetchSecretsStatus,
  saveSecretValue,
  type SecretStatusView,
} from "../services/musicClient";
import { auth } from "../services/firebase";

const CATEGORY_ORDER: Array<{ id: SecretStatusView["category"]; title: string; subtitle: string }> = [
  { id: "gemini", title: "Gemini API Keys", subtitle: "Primary Adi AI, dedicated Codex, and failover fallback keys" },
  { id: "media", title: "Media Providers", subtitle: "Pollinations AI and Puter.js API credentials" },
  { id: "cloudflare", title: "Cloudflare Workers AI", subtitle: "Account ID, API token, and optional FLUX.2 model override" },
  { id: "supabase", title: "Supabase", subtitle: "Project HTTPS URL, anon key, and server-side service role key" },
  { id: "music", title: "Music Generation", subtitle: "Free.ai Music, MusicAPI.ai, and ACE-Step 1.5 XL configuration" },
];

export const EnvironmentSecretsPanel: React.FC = () => {
  const [secrets, setSecrets] = useState<SecretStatusView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, { ok: boolean; text: string }>>({});

  const load = async () => {
    setLoading(true);
    setError(null);
    if (!auth.currentUser) {
      setSecrets([]);
      setError("Sign in to manage your encrypted environment API keys.");
      setLoading(false);
      return;
    }
    try {
      const list = await fetchSecretsStatus();
      setSecrets(list);
    } catch (err: any) {
      setError(err?.message || "Could not load environment status.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleSave = async (item: SecretStatusView) => {
    const val = (drafts[item.key] || "").trim();
    if (!val) {
      setFeedback((prev) => ({
        ...prev,
        [item.key]: { ok: false, text: "Enter a value before saving." },
      }));
      return;
    }
    setSavingKey(item.key);
    setFeedback((prev) => {
      const next = { ...prev };
      delete next[item.key];
      return next;
    });
    try {
      const updated = await saveSecretValue(item.key, val);
      setSecrets((prev) => prev.map((s) => (s.key === item.key ? updated : s)));
      setDrafts((prev) => ({ ...prev, [item.key]: "" }));
      setRevealed((prev) => ({ ...prev, [item.key]: false }));
      setFeedback((prev) => ({
        ...prev,
        [item.key]: { ok: true, text: "Encrypted & saved on server." },
      }));
    } catch (err: any) {
      setFeedback((prev) => ({
        ...prev,
        [item.key]: { ok: false, text: err?.message || "Failed to save key." },
      }));
    } finally {
      setSavingKey(null);
    }
  };

  const handleDelete = async (key: string) => {
    setDeletingKey(key);
    try {
      const updatedList = await deleteSecretValue(key);
      setSecrets(updatedList);
      setFeedback((prev) => ({
        ...prev,
        [key]: { ok: true, text: "Removed saved key." },
      }));
    } catch (err: any) {
      setFeedback((prev) => ({
        ...prev,
        [key]: { ok: false, text: err?.message || "Failed to remove key." },
      }));
    } finally {
      setDeletingKey(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-3 pb-3 border-b border-black/[0.06] dark:border-white/[0.07]">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-slate-900 dark:text-white">
            <Lock className="w-4 h-4 text-slate-600 dark:text-zinc-300" />
            <span>Encrypted Server Storage</span>
          </div>
          <p className="text-[12px] text-slate-500 dark:text-zinc-400 leading-relaxed">
            Keys are encrypted with AES-256-GCM on the server and never stored in browser storage or returned in full.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-medium border border-black/[0.09] dark:border-white/[0.12] hover:bg-black/[0.03] dark:hover:bg-white/[0.05] text-slate-700 dark:text-zinc-200 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-[12px] text-amber-800 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && secrets.length === 0 ? (
        <div className="py-8 text-center text-[13px] text-slate-500 dark:text-zinc-400">
          Loading encrypted environment keys…
        </div>
      ) : (
        CATEGORY_ORDER.map((cat) => {
          const items = secrets.filter((s) => s.category === cat.id);
          if (items.length === 0) return null;
          return (
            <section key={cat.id} className="flex flex-col gap-2">
              <div className="px-0.5">
                <h3 className="text-[13px] font-semibold text-slate-900 dark:text-white">{cat.title}</h3>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">{cat.subtitle}</p>
              </div>
              <div className="rounded-2xl border border-black/[0.07] dark:border-white/[0.08] divide-y divide-black/[0.06] dark:divide-white/[0.07] overflow-hidden bg-black/[0.015] dark:bg-white/[0.02]">
                {items.map((item) => {
                  const draft = drafts[item.key] || "";
                  const showText = Boolean(revealed[item.key]);
                  const msg = feedback[item.key];
                  const statusText =
                    item.source === "user"
                      ? `Saved · ${item.maskedHint || "Configured"}`
                      : item.source === "env"
                      ? `Server env · ${item.maskedHint || "Active"}`
                      : "Not configured";

                  return (
                    <div key={item.key} className="p-3.5 flex flex-col gap-2">
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-[12px] font-mono font-semibold text-slate-900 dark:text-white">
                            <KeyRound className="w-3.5 h-3.5 text-slate-400 dark:text-zinc-500 shrink-0" />
                            <span className="break-all">{item.label}</span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                            {item.description}
                          </p>
                        </div>
                        <span
                          className={`text-[11px] font-medium tabular-nums shrink-0 ${
                            item.source === "user"
                              ? "text-emerald-600 dark:text-emerald-400"
                              : item.source === "env"
                              ? "text-sky-600 dark:text-sky-400"
                              : "text-slate-400 dark:text-zinc-500"
                          }`}
                        >
                          {statusText}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="relative flex-1 min-w-0">
                          <input
                            type={item.isSecret && !showText ? "password" : "text"}
                            value={draft}
                            onChange={(e) =>
                              setDrafts((prev) => ({ ...prev, [item.key]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleSave(item);
                              }
                            }}
                            placeholder={
                              item.source === "user"
                                ? "Enter new value to replace saved key"
                                : item.placeholder
                            }
                            autoComplete="off"
                            spellCheck={false}
                            className="w-full h-9 pl-3 pr-9 rounded-xl text-[12px] font-mono bg-white dark:bg-[#0f1116] border border-black/[0.1] dark:border-white/[0.12] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-slate-500 dark:focus:border-white/30"
                          />
                          {item.isSecret && (
                            <button
                              type="button"
                              onClick={() =>
                                setRevealed((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                              }
                              aria-label={showText ? "Hide draft value" : "Show draft value"}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 cursor-pointer"
                            >
                              {showText ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSave(item)}
                          disabled={savingKey === item.key}
                          className="h-9 px-3.5 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-950 text-[12px] font-semibold hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {savingKey === item.key ? "Saving…" : "Save"}
                        </button>
                        {item.source === "user" && (
                          <button
                            type="button"
                            onClick={() => handleDelete(item.key)}
                            disabled={deletingKey === item.key}
                            aria-label={`Remove ${item.label}`}
                            title={`Remove ${item.label}`}
                            className="h-9 w-9 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {msg && (
                        <div
                          className={`flex items-center gap-1.5 text-[11px] ${
                            msg.ok
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {msg.ok ? <Check className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
                          <span>{msg.text}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
};
