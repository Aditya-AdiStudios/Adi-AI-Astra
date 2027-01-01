import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Coins,
  ExternalLink,
  History,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Unplug,
} from "lucide-react";
import { auth } from "../services/firebase";
import {
  disconnectTripoMcp,
  getTripoMcpStatus,
  isTrustedTripoOAuthOrigin,
  refreshTripoMcpOAuth,
  startTripoMcpOAuth,
  updateTripoMcpSettings,
  verifyTripoMcpConnection,
  type TripoMcpStatusResponse,
} from "../services/tripoMcpService";

function TripoStudioLogo({ className = "w-7 h-7" }: { className?: string }) {
  return (
    <div
      className={`${className} rounded-xl bg-gradient-to-br from-emerald-500 via-teal-500 to-cyan-500 flex items-center justify-center shadow-sm text-white shrink-0`}
      aria-hidden="true"
    >
      <Box className="w-4 h-4" />
    </div>
  );
}

const CAPABILITY_LABELS: Array<{ key: keyof TripoMcpStatusResponse["capabilities"]; label: string }> = [
  { key: "textTo3D", label: "Text to 3D" },
  { key: "imageTo3D", label: "Image to 3D" },
  { key: "hdModel", label: "HD Model" },
  { key: "smartMesh", label: "Smart Mesh" },
  { key: "smartUv", label: "Smart UV" },
  { key: "aiTexturing", label: "AI Texturing" },
  { key: "meshRefinement", label: "Mesh Refinement" },
  { key: "segmentation", label: "Segmentation" },
  { key: "rigging", label: "Rigging" },
  { key: "animation", label: "Animation" },
  { key: "assetList", label: "Asset List" },
  { key: "taskMonitoring", label: "Task Monitor" },
  { key: "export", label: "Export" },
  { key: "download", label: "Download" },
];

export default function TripoStudioSettingsCard() {
  const [status, setStatus] = useState<TripoMcpStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<
    null | "connect" | "verify" | "refresh" | "disconnect" | "save_settings"
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [autoApproveEnabled, setAutoApproveEnabled] = useState(false);
  const [autoApproveMaxCredits, setAutoApproveMaxCredits] = useState(30);
  const [preferHdForRealistic, setPreferHdForRealistic] = useState(true);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadStatus = useCallback(async () => {
    if (!auth?.currentUser) {
      setStatus(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await getTripoMcpStatus();
      setStatus(data);
      setAutoApproveEnabled(Boolean(data.settings?.autoApproveEnabled));
      setAutoApproveMaxCredits(Number(data.settings?.autoApproveMaxCredits ?? 30));
      setPreferHdForRealistic(data.settings?.preferHdForRealistic !== false);
    } catch (err: any) {
      setError(err?.message || "Unable to load Tripo Studio connection status.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isTrustedTripoOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      const data = event.data;
      if (!data || data.provider !== "tripo-mcp") return;

      stopPolling();
      popupRef.current = null;
      setBusyAction(null);

      if (data.type === "OAUTH_AUTH_SUCCESS") {
        setError(null);
        setNotice("Tripo Studio account connected. Discovering tools and capabilities...");
        void loadStatus();
      } else if (data.type === "OAUTH_AUTH_ERROR") {
        setNotice(null);
        setError(data.error || "Tripo Studio authorization was cancelled or failed.");
      }
    };

    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      stopPolling();
    };
  }, [loadStatus, stopPolling]);

  const handleConnect = async () => {
    if (!auth?.currentUser) {
      setError("Please sign in to Adi AI first so your Tripo Studio account stays privately linked to your profile.");
      return;
    }
    setError(null);
    setNotice(null);
    setBusyAction("connect");
    try {
      const { url } = await startTripoMcpOAuth();
      const popup = window.open(url, "tripo_studio_oauth", "width=620,height=740");
      if (!popup) {
        setBusyAction(null);
        setError("Popups were blocked by your browser. Please allow popups for this site and click Connect again.");
        return;
      }
      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setBusyAction(null);
        await loadStatus();
      }, 600);
    } catch (err: any) {
      setBusyAction(null);
      setError(err?.message || "Could not start Tripo Studio OAuth authorization.");
    }
  };

  const handleVerify = async () => {
    setError(null);
    setNotice(null);
    setBusyAction("verify");
    try {
      const updated = await verifyTripoMcpConnection();
      setStatus(updated);
      setNotice(`Connection verified — discovered ${updated.toolsCount} tool(s). Zero credits spent.`);
    } catch (err: any) {
      setError(err?.message || "Verification failed.");
      await loadStatus();
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefresh = async () => {
    setError(null);
    setNotice(null);
    setBusyAction("refresh");
    try {
      const updated = await refreshTripoMcpOAuth();
      setStatus(updated);
      setNotice("Authorization renewed successfully.");
    } catch (err: any) {
      setError(err?.message || "Token renewal failed. Please reauthorize.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async () => {
    setError(null);
    setNotice(null);
    setBusyAction("disconnect");
    try {
      await disconnectTripoMcp();
      setNotice("Tripo Studio account disconnected and encrypted tokens removed.");
      await loadStatus();
    } catch (err: any) {
      setError(err?.message || "Failed to disconnect Tripo Studio.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSettings = async () => {
    setError(null);
    setNotice(null);
    setBusyAction("save_settings");
    try {
      const updated = await updateTripoMcpSettings({
        autoApproveEnabled,
        autoApproveMaxCredits,
        preferHdForRealistic,
      });
      setStatus(updated);
      setNotice("Spending protection preferences saved.");
    } catch (err: any) {
      setError(err?.message || "Could not save preferences.");
    } finally {
      setBusyAction(null);
    }
  };

  const isSignedIn = Boolean(auth?.currentUser);
  const isConnected = Boolean(status?.connected);
  const verifiedAllowance =
    status?.balance?.verified && status?.balance?.monthlyAllowance
      ? status.balance.monthlyAllowance
      : null;
  const usedEstimate = status?.monthlyUsedEstimate || 0;
  const usagePercent = verifiedAllowance
    ? Math.min(100, Math.round((usedEstimate / Math.max(1, verifiedAllowance)) * 100))
    : 0;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-slate-50/70 dark:bg-[#111521] p-4 space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <TripoStudioLogo className="w-10 h-10" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Tripo Studio</h3>
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                    isConnected
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : status?.requiresReauth
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : "bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {isConnected
                    ? "Connected"
                    : status?.requiresReauth
                    ? "Reauthorization Needed"
                    : "Disconnected"}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Generate professional 3D models using your own Tripo Studio account — including Free accounts (up to 200/mo on Free plans; check live balance below).
              </p>
            </div>
          </div>
          <a
            href="https://www.tripo3d.ai/product-doc/studio/mcp/mcp-guide"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] font-medium text-teal-600 dark:text-teal-400 inline-flex items-center gap-1 hover:underline shrink-0"
          >
            Docs <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        {/* Alerts */}
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-200 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{notice}</span>
          </div>
        )}

        {loading ? (
          <div className="flex items-center gap-2 text-xs text-slate-500 py-3">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Checking Tripo Studio connection...</span>
          </div>
        ) : !isSignedIn ? (
          <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
            Sign in to Adi AI first to connect your personal Tripo Studio account securely. Connections are strictly isolated per user.
          </div>
        ) : !isConnected ? (
          <div className="space-y-3">
            <div className="rounded-xl bg-white dark:bg-[#0d111a] border border-black/[0.06] dark:border-white/[0.07] p-3 text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                <span>Official OAuth 2.1 + Dynamic Client Registration</span>
              </div>
              <p>
                Clicking below opens Tripo&apos;s official authorization page. Adi AI never asks for your Tripo password and never stores unencrypted tokens in your browser.
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Server: <span className="font-mono">https://msapi.tripo3d.ai/mcp</span> (Streamable HTTP)
              </p>
              {typeof window !== "undefined" && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 break-all">
                  Callback: <span className="font-mono">{window.location.origin}/api/3d/tripo-mcp/oauth/callback</span>
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleConnect}
                disabled={busyAction === "connect"}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:brightness-110 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {busyAction === "connect" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>
                  {status?.requiresReauth ? "Reauthorize Tripo Studio" : "Connect Tripo Studio"}
                </span>
              </button>
              {status?.requiresReauth && (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  disabled={busyAction === "disconnect"}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Disconnect</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Credits & Renewal Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-white dark:bg-[#0d111a] border border-black/[0.06] dark:border-white/[0.07] p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <Coins className="w-3.5 h-3.5 text-amber-500" />
                  <span>Available Credits</span>
                </div>
                <div className="text-lg font-bold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                  {status.balance.verified && status.balance.availableCredits !== null
                    ? `${status.balance.availableCredits}`
                    : "Check in Studio"}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {status.balance.verified
                    ? verifiedAllowance
                      ? `Verified via MCP · ${verifiedAllowance}/mo allowance`
                      : "Verified via Tripo MCP"
                    : "Unverified balance — check directly in Tripo Studio"}
                </div>
              </div>

              <div className="rounded-xl bg-white dark:bg-[#0d111a] border border-black/[0.06] dark:border-white/[0.07] p-3">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <span>Monthly Usage Estimate</span>
                  <span className="tabular-nums">
                    {verifiedAllowance ? `${usedEstimate} / ${verifiedAllowance}` : `${usedEstimate} est.`}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden mt-2">
                  <div
                    className={`h-full rounded-full transition-all ${
                      usagePercent > 85 ? "bg-rose-500" : "bg-gradient-to-r from-emerald-500 to-teal-400"
                    }`}
                    style={{ width: `${verifiedAllowance ? usagePercent : 0}%` }}
                  />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
                  {status.expiresInDays !== undefined
                    ? `Authorization renewal due in ${status.expiresInDays} day(s) (30-day policy)`
                    : "Active OAuth 2.1 session"}
                </div>
              </div>
            </div>

            {/* Discovered Capabilities */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Discovered Account Capabilities ({status.toolsCount} tools)
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CAPABILITY_LABELS.filter((c) => status.capabilities[c.key]).map((c) => (
                  <span
                    key={String(c.key)}
                    className="px-2 py-0.5 rounded-lg text-[10px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20"
                  >
                    {c.label}
                  </span>
                ))}
                {status.toolsCount === 0 && (
                  <span className="text-[11px] text-slate-500">
                    Click Verify Connection to refresh available MCP tools.
                  </span>
                )}
              </div>
              {status.capabilities.exposedModels.length > 0 && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Exposed models: {status.capabilities.exposedModels.join(", ")}
                </p>
              )}
            </div>

            {/* Credit Protection Settings */}
            <div className="rounded-xl bg-white dark:bg-[#0d111a] border border-black/[0.06] dark:border-white/[0.07] p-3 space-y-2.5">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Free Credit Protection
              </div>
              <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                <span className="text-slate-600 dark:text-slate-300">
                  Prefer HD detail models for realistic objects
                </span>
                <input
                  type="checkbox"
                  checked={preferHdForRealistic}
                  onChange={(e) => setPreferHdForRealistic(e.target.checked)}
                  className="accent-teal-500 w-4 h-4"
                />
              </label>
              <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                <span className="text-slate-600 dark:text-slate-300">
                  Auto-approve generation within credit limit
                </span>
                <input
                  type="checkbox"
                  checked={autoApproveEnabled}
                  onChange={(e) => setAutoApproveEnabled(e.target.checked)}
                  className="accent-teal-500 w-4 h-4"
                />
              </label>
              {autoApproveEnabled && (
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="text-slate-600 dark:text-slate-300">Max credits per job</span>
                  <input
                    type="number"
                    min={0}
                    max={200}
                    value={autoApproveMaxCredits}
                    onChange={(e) => setAutoApproveMaxCredits(Math.max(0, Number(e.target.value) || 0))}
                    className="w-20 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-right"
                  />
                </div>
              )}
              <button
                type="button"
                onClick={handleSaveSettings}
                disabled={busyAction === "save_settings"}
                className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
              >
                {busyAction === "save_settings" ? "Saving..." : "Save Protection Settings"}
              </button>
            </div>

            {/* Recent Tasks */}
            {status.recentTasks.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <History className="w-3.5 h-3.5" />
                  <span>Recent Tripo Studio Tasks</span>
                </div>
                <div className="max-h-40 overflow-y-auto space-y-1">
                  {status.recentTasks.slice(0, 6).map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#0d111a] border border-black/[0.05] dark:border-white/[0.06] text-[11px]"
                    >
                      <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                        {t.prompt}
                      </span>
                      <span className="shrink-0 text-slate-500 dark:text-slate-400 tabular-nums">
                        {t.status} · ~{t.actualCredits ?? t.estimatedCredits}cr
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleVerify}
                disabled={busyAction === "verify"}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {busyAction === "verify" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>Verify Connection</span>
              </button>
              <button
                type="button"
                onClick={handleRefresh}
                disabled={busyAction === "refresh"}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
              >
                {busyAction === "refresh" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Reauthorize</span>
              </button>
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={busyAction === "disconnect"}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-500/30 text-rose-600 dark:text-rose-300 hover:bg-rose-500/10 text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                {busyAction === "disconnect" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Unplug className="w-3.5 h-3.5" />
                )}
                <span>Disconnect Account</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
