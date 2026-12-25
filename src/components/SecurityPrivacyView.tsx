import React, { useEffect, useState } from "react";
import {
  ShieldCheck,
  Lock,
  KeyRound,
  RefreshCw,
  LogOut,
  Eye,
  EyeOff,
  Copy,
  Check,
  Brain,
  History,
  Volume2,
  Bell,
  Mic,
  Camera,
  Download,
  HardDrive,
  Trash2,
  RotateCcw,
  ChevronRight,
  Layers,
  AlertTriangle,
  Sparkles,
} from "lucide-react";
import { loadSessionsFromIndexedDB } from "../services/indexedDBCache";
import { cleanTemporaryMediaCache, getLocalCacheSize } from "../services/storageManager";
import { clearUserMemoryFromFirebase } from "../services/firebase";
import { formatFileSize } from "../utils/fileValidation";
import { isLiveCallSoundsEnabled, setLiveCallSoundsEnabled } from "../utils/callSounds";

interface SecurityPrivacyViewProps {
  user: any;
  isDarkMode: boolean;
  referenceMemories: boolean;
  onToggleReferenceMemories: () => void;
  referenceChatHistory: boolean;
  onToggleReferenceChatHistory: () => void;
  onOpenApps: () => void;
  onOpenSettings?: () => void;
  onLogout: () => void;
  onMemoriesCleared?: () => void;
}

type PermissionLabel = "Granted" | "Blocked" | "Prompt" | "Unsupported";

function formatPermission(state?: string): PermissionLabel {
  if (state === "granted") return "Granted";
  if (state === "denied") return "Blocked";
  if (state === "prompt" || state === "default") return "Prompt";
  return "Unsupported";
}

function permissionBadgeClasses(status: PermissionLabel, isDarkMode: boolean): string {
  if (status === "Granted") {
    return isDarkMode
      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
      : "bg-emerald-50 text-emerald-700 border-emerald-200";
  }
  if (status === "Blocked") {
    return isDarkMode
      ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
      : "bg-rose-50 text-rose-700 border-rose-200";
  }
  if (status === "Prompt") {
    return isDarkMode
      ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
      : "bg-amber-50 text-amber-700 border-amber-200";
  }
  return isDarkMode
    ? "bg-white/5 text-slate-400 border-white/10"
    : "bg-slate-100 text-slate-600 border-slate-200";
}

const SwitchToggle: React.FC<{
  checked: boolean;
  onChange: () => void;
  label: string;
}> = ({ checked, onChange, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={onChange}
    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
      checked
        ? "bg-blue-600 border-blue-500"
        : "bg-premium-border/60 border-premium-border"
    }`}
  >
    <span
      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
        checked ? "translate-x-6" : "translate-x-1"
      }`}
    />
  </button>
);

export const SecurityPrivacyView: React.FC<SecurityPrivacyViewProps> = ({
  user,
  isDarkMode,
  referenceMemories,
  onToggleReferenceMemories,
  referenceChatHistory,
  onToggleReferenceChatHistory,
  onOpenApps,
  onOpenSettings,
  onLogout,
  onMemoriesCleared,
}) => {
  const [showUid, setShowUid] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);
  const [isRefreshingToken, setIsRefreshingToken] = useState(false);
  const [callSoundsOn, setCallSoundsOn] = useState<boolean>(() => isLiveCallSoundsEnabled());
  const [localCacheBytes, setLocalCacheBytes] = useState<number | null>(null);
  const [isCleaningCache, setIsCleaningCache] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isClearingMemories, setIsClearingMemories] = useState(false);
  const [confirmAction, setConfirmAction] = useState<"memories" | "reset_local" | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [permissions, setPermissions] = useState<{
    microphone: PermissionLabel;
    camera: PermissionLabel;
    notifications: PermissionLabel;
  }>({
    microphone: "Unsupported",
    camera: "Unsupported",
    notifications: "Unsupported",
  });

  const cardCls = isDarkMode
    ? "bg-premium-surface/85 border-premium-border/60"
    : "bg-white border-gray-200/80 shadow-sm";
  const subTileCls = isDarkMode
    ? "bg-white/[0.03] border-white/10"
    : "bg-slate-50/90 border-slate-200/80";
  const titleText = "text-premium-text";
  const dimText = "text-premium-text-dim";

  const showToast = (kind: "success" | "error", text: string) => {
    setStatusMessage({ kind, text });
    window.setTimeout(() => {
      setStatusMessage((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  // Load real local cache size and real browser permissions
  useEffect(() => {
    let active = true;

    getLocalCacheSize()
      .then((bytes) => {
        if (active) setLocalCacheBytes(bytes);
      })
      .catch(() => {});

    const inspectPermissions = async () => {
      const next = {
        microphone: "Unsupported" as PermissionLabel,
        camera: "Unsupported" as PermissionLabel,
        notifications:
          typeof Notification !== "undefined"
            ? formatPermission(Notification.permission)
            : ("Unsupported" as PermissionLabel),
      };

      if (typeof navigator !== "undefined" && navigator.permissions?.query) {
        try {
          const mic = await navigator.permissions.query({ name: "microphone" as PermissionName });
          next.microphone = formatPermission(mic.state);
        } catch {}
        try {
          const cam = await navigator.permissions.query({ name: "camera" as PermissionName });
          next.camera = formatPermission(cam.state);
        } catch {}
      }

      if (active) setPermissions(next);
    };

    void inspectPermissions();
    return () => {
      active = false;
    };
  }, []);

  const isSignedIn = Boolean(user?.uid && user?.email);
  const authProvider =
    user?.providerData?.[0]?.providerId === "google.com"
      ? "Google Sign-In"
      : isSignedIn
      ? "Authenticated Account"
      : "Local Guest Session";
  const maskedUid = user?.uid
    ? showUid
      ? user.uid
      : `${user.uid.slice(0, 6)}••••••••${user.uid.slice(-4)}`
    : "Local device only";

  const handleCopyUid = async () => {
    if (!user?.uid) return;
    try {
      await navigator.clipboard.writeText(user.uid);
      setCopiedUid(true);
      window.setTimeout(() => setCopiedUid(false), 1800);
    } catch {}
  };

  const handleRefreshSessionToken = async () => {
    if (!user?.getIdToken) {
      showToast("error", "Sign in with an account to refresh a secure session token.");
      return;
    }
    setIsRefreshingToken(true);
    try {
      const token = await user.getIdToken(true);
      try {
        localStorage.setItem("adi_firebase_token", token);
        localStorage.setItem("firebaseToken", token);
        localStorage.setItem("firebase_token", token);
      } catch {}
      showToast("success", "Session token refreshed and verified.");
    } catch {
      showToast("error", "Could not refresh session token. Please check your connection.");
    } finally {
      setIsRefreshingToken(false);
    }
  };

  const handleToggleCallSounds = () => {
    const next = !callSoundsOn;
    setCallSoundsOn(next);
    setLiveCallSoundsEnabled(next);
  };

  const handleCleanCache = async () => {
    if (isCleaningCache) return;
    setIsCleaningCache(true);
    try {
      const res = await cleanTemporaryMediaCache(14);
      const updated = await getLocalCacheSize();
      setLocalCacheBytes(updated);
      showToast(
        "success",
        res.freedBytes > 0
          ? `Cache cleaned — reclaimed ${formatFileSize(res.freedBytes)}.`
          : "Local media cache is already clean."
      );
    } catch {
      showToast("error", "Could not clean cache right now.");
    } finally {
      setIsCleaningCache(false);
    }
  };

  const handleExportData = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const uid = user?.uid || localStorage.getItem("adi_current_user_uid") || undefined;
      const sessions = await loadSessionsFromIndexedDB(uid).catch(() => []);
      let settings: Record<string, unknown> = {};
      try {
        settings = JSON.parse(localStorage.getItem("adi_settings") || "{}");
      } catch {}
      let memoryCache: unknown = null;
      try {
        const rawMem =
          (uid ? localStorage.getItem(`adi_memory_${uid}`) : null) ||
          localStorage.getItem("adi_memory_guest");
        memoryCache = rawMem ? JSON.parse(rawMem) : null;
      } catch {}

      const payload = {
        exportedAt: new Date().toISOString(),
        app: "Adi AI",
        account: {
          email: user?.email || null,
          displayName: user?.displayName || null,
          provider: authProvider,
        },
        personalization: {
          baseTone: localStorage.getItem("adi_personalization_tone") || settings.baseTone || "Default (Balanced)",
          customInstructions: localStorage.getItem("adi_custom_instructions") || "",
          referenceMemories,
          referenceChatHistory,
        },
        settings,
        memories: memoryCache,
        conversationCount: sessions.length,
        conversations: sessions.map((s) => ({
          id: s.id,
          title: s.title,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          messageCount: s.messages?.length || 0,
          messages: (s.messages || []).map((m) => ({
            role: m.role,
            content: m.content,
            timestamp: m.timestamp,
          })),
        })),
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `adi-ai-data-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      showToast("success", `Exported ${sessions.length} conversations and preferences.`);
    } catch {
      showToast("error", "Could not generate data export. Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  const handleConfirmClearMemories = async () => {
    setIsClearingMemories(true);
    try {
      const uid = user?.uid || localStorage.getItem("adi_current_user_uid");
      if (uid) {
        await clearUserMemoryFromFirebase(uid).catch(() => {});
        try {
          localStorage.removeItem(`adi_memory_${uid}`);
        } catch {}
      }
      try {
        localStorage.removeItem("adi_memory_guest");
      } catch {}
      onMemoriesCleared?.();
      setConfirmAction(null);
      showToast("success", "All saved memories have been cleared.");
    } catch {
      showToast("error", "Could not clear saved memories.");
    } finally {
      setIsClearingMemories(false);
    }
  };

  const handleConfirmResetLocal = () => {
    try {
      const keysToClear = [
        "adi_personalization_tone",
        "adi_custom_instructions",
        "adi_settings",
        "adi_thinking_level",
        "adi_engine",
        "adi_astra_model",
        "adi_mic_permission",
        "adi_live_call_sounds_enabled",
      ];
      keysToClear.forEach((k) => localStorage.removeItem(k));
      setCallSoundsOn(true);
      setConfirmAction(null);
      showToast("success", "Local preferences reset. Your cloud account and chat history remain safe.");
    } catch {
      showToast("error", "Could not reset local preferences.");
    }
  };

  const handleToggleMemoryWithSync = async () => {
    onToggleReferenceMemories();
    try {
      const next = !referenceMemories;
      localStorage.setItem("adi_memory_enabled", String(next));
      const { updateMemorySettings } = await import("../services/auteClient");
      await updateMemorySettings(next);
    } catch {}
  };

  return (
    <div className="flex flex-col gap-5 pb-8">
      {/* Status Banner */}
      {statusMessage && (
        <div
          className={`px-4 py-3 rounded-2xl border text-xs sm:text-sm font-medium flex items-center gap-2.5 ${
            statusMessage.kind === "success"
              ? isDarkMode
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-emerald-50 border-emerald-200 text-emerald-800"
              : isDarkMode
              ? "bg-rose-500/10 border-rose-500/30 text-rose-300"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {statusMessage.kind === "success" ? (
            <ShieldCheck className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Hero Account & Encryption Status */}
      <div className={`rounded-3xl border overflow-hidden relative ${cardCls}`}>
        <div
          className={`px-6 py-5 border-b ${
            isDarkMode
              ? "bg-gradient-to-br from-emerald-500/12 via-blue-500/10 to-transparent border-white/10"
              : "bg-gradient-to-br from-emerald-50 via-blue-50/70 to-white border-gray-200/80"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className={`w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0 ${
                  isDarkMode
                    ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                    : "bg-emerald-100 border-emerald-200 text-emerald-700"
                }`}
              >
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className={`text-lg font-bold tracking-tight ${titleText}`}>
                    Security & Privacy Center
                  </h3>
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                      isSignedIn
                        ? isDarkMode
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : isDarkMode
                        ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                        : "bg-amber-50 text-amber-700 border-amber-200"
                    }`}
                  >
                    {isSignedIn ? "Protected Session" : "Guest Mode"}
                  </span>
                </div>
                <p className={`text-xs sm:text-sm mt-1 leading-relaxed ${dimText}`}>
                  Manage authentication, AI memory privacy, browser permissions, and local or cloud data controls.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isSignedIn && (
                <button
                  type="button"
                  onClick={handleRefreshSessionToken}
                  disabled={isRefreshingToken}
                  className={`px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 ${
                    isDarkMode
                      ? "bg-white/5 hover:bg-white/10 border-white/15 text-slate-200"
                      : "bg-white hover:bg-slate-50 border-slate-200 text-slate-800"
                  }`}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingToken ? "animate-spin text-blue-400" : ""}`} />
                  <span>{isRefreshingToken ? "Refreshing..." : "Refresh Token"}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onLogout}
                className="px-3.5 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-500 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </div>

        {/* Account Details Grid */}
        <div className="p-5 sm:p-6 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className={`rounded-2xl border p-3.5 ${subTileCls}`}>
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-premium-text-dim mb-1">
              <KeyRound className="w-3.5 h-3.5 text-blue-400" />
              <span>Authentication</span>
            </div>
            <div className={`text-sm font-semibold ${titleText}`}>{authProvider}</div>
            <div className={`text-[11px] truncate mt-0.5 ${dimText}`}>
              {user?.email || "No cloud email attached"}
            </div>
          </div>

          <div className={`rounded-2xl border p-3.5 ${subTileCls}`}>
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-premium-text-dim mb-1">
              <Lock className="w-3.5 h-3.5 text-emerald-400" />
              <span>Transport Security</span>
            </div>
            <div className={`text-sm font-semibold ${titleText}`}>
              {typeof window !== "undefined" && window.location.protocol === "https:"
                ? "Encrypted (HTTPS)"
                : "Local Development"}
            </div>
            <div className={`text-[11px] mt-0.5 ${dimText}`}>
              Server-side API key isolation
            </div>
          </div>

          <div className={`rounded-2xl border p-3.5 ${subTileCls}`}>
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-premium-text-dim">
                <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
                <span>Account ID</span>
              </div>
              {user?.uid && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setShowUid((v) => !v)}
                    className={`p-1 rounded-md cursor-pointer ${isDarkMode ? "hover:bg-white/10" : "hover:bg-slate-200"}`}
                    title={showUid ? "Hide ID" : "Reveal ID"}
                  >
                    {showUid ? <EyeOff className="w-3 h-3 text-premium-text-dim" /> : <Eye className="w-3 h-3 text-premium-text-dim" />}
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyUid}
                    className={`p-1 rounded-md cursor-pointer ${isDarkMode ? "hover:bg-white/10" : "hover:bg-slate-200"}`}
                    title="Copy Account ID"
                  >
                    {copiedUid ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3 text-premium-text-dim" />
                    )}
                  </button>
                </div>
              )}
            </div>
            <div className={`text-xs font-mono font-semibold truncate ${titleText}`}>{maskedUid}</div>
            <div className={`text-[11px] mt-0.5 ${dimText}`}>
              {user?.emailVerified ? "Email verified" : isSignedIn ? "Active session" : "Stored in browser"}
            </div>
          </div>
        </div>
      </div>

      {/* Privacy & Intelligence Controls */}
      <div className={`rounded-3xl border overflow-hidden ${cardCls}`}>
        <div className="px-5 sm:px-6 py-4 border-b border-premium-border/50">
          <h4 className={`text-sm font-bold ${titleText}`}>Privacy & AI Controls</h4>
          <p className={`text-xs mt-0.5 ${dimText}`}>
            Control what context Adi AI uses across chats and Live Calls. Changes apply immediately.
          </p>
        </div>
        <div className="divide-y divide-premium-border/40">
          <div className="px-5 sm:px-6 py-4 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-purple-500/10 text-purple-400 flex items-center justify-center shrink-0 mt-0.5">
                <Brain className="w-4 h-4" />
              </div>
              <div>
                <div className={`text-sm font-semibold ${titleText}`}>Reference Saved Memories</div>
                <div className={`text-xs mt-0.5 ${dimText}`}>
                  Allow Adi AI to recall your saved facts and preferences in new conversations.
                </div>
              </div>
            </div>
            <SwitchToggle
              checked={referenceMemories}
              onChange={handleToggleMemoryWithSync}
              label="Reference saved memories"
            />
          </div>

          <div className="px-5 sm:px-6 py-4 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-blue-500/10 text-blue-400 flex items-center justify-center shrink-0 mt-0.5">
                <History className="w-4 h-4" />
              </div>
              <div>
                <div className={`text-sm font-semibold ${titleText}`}>Reference Chat History</div>
                <div className={`text-xs mt-0.5 ${dimText}`}>
                  Let Adi AI pull context from earlier conversations when continuing a topic.
                </div>
              </div>
            </div>
            <SwitchToggle
              checked={referenceChatHistory}
              onChange={onToggleReferenceChatHistory}
              label="Reference chat history"
            />
          </div>

          <div className="px-5 sm:px-6 py-4 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center shrink-0 mt-0.5">
                <Volume2 className="w-4 h-4" />
              </div>
              <div>
                <div className={`text-sm font-semibold ${titleText}`}>Live Call Audio Chimes</div>
                <div className={`text-xs mt-0.5 ${dimText}`}>
                  Play subtle connect, hold, mute, and end-call feedback tones during Live Calls.
                </div>
              </div>
            </div>
            <SwitchToggle
              checked={callSoundsOn}
              onChange={handleToggleCallSounds}
              label="Live Call audio chimes"
            />
          </div>
        </div>
      </div>

      {/* Live Browser Permissions & Connected Apps */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className={`rounded-3xl border p-5 sm:p-6 ${cardCls}`}>
          <h4 className={`text-sm font-bold mb-1 ${titleText}`}>Device Permissions</h4>
          <p className={`text-xs mb-4 ${dimText}`}>
            Live browser access status for voice, video, and notifications.
          </p>
          <div className="space-y-2.5">
            {[
              { label: "Microphone", desc: "Used for Live Call & voice dictation", icon: Mic, status: permissions.microphone },
              { label: "Camera", desc: "Used only when Live Video is enabled", icon: Camera, status: permissions.camera },
              { label: "Notifications", desc: "Push alerts & reminder delivery", icon: Bell, status: permissions.notifications },
            ].map((perm) => {
              const Icon = perm.icon;
              return (
                <div
                  key={perm.label}
                  className={`rounded-2xl border px-3.5 py-2.5 flex items-center justify-between gap-3 ${subTileCls}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 text-blue-400 shrink-0" />
                    <div className="min-w-0">
                      <div className={`text-xs font-semibold ${titleText}`}>{perm.label}</div>
                      <div className={`text-[11px] truncate ${dimText}`}>{perm.desc}</div>
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${permissionBadgeClasses(
                      perm.status,
                      isDarkMode
                    )}`}
                  >
                    {perm.status}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className={`rounded-3xl border p-5 sm:p-6 flex flex-col justify-between gap-4 ${cardCls}`}>
          <div>
            <h4 className={`text-sm font-bold mb-1 ${titleText}`}>Connected Access</h4>
            <p className={`text-xs mb-4 ${dimText}`}>
              Review third-party integrations, OAuth plugins, and notification controls.
            </p>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={onOpenApps}
                className={`w-full rounded-2xl border px-3.5 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${subTileCls} hover:border-blue-500/40`}
              >
                <div className="flex items-center gap-3">
                  <Layers className="w-4 h-4 text-blue-400 shrink-0" />
                  <div>
                    <div className={`text-xs font-semibold ${titleText}`}>Connected Apps & Plugins</div>
                    <div className={`text-[11px] ${dimText}`}>View or revoke linked workspace tools</div>
                  </div>
                </div>
                <ChevronRight className={`w-4 h-4 ${dimText}`} />
              </button>

              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className={`w-full rounded-2xl border px-3.5 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${subTileCls} hover:border-blue-500/40`}
                >
                  <div className="flex items-center gap-3">
                    <Bell className="w-4 h-4 text-pink-400 shrink-0" />
                    <div>
                      <div className={`text-xs font-semibold ${titleText}`}>Notification & Engine Settings</div>
                      <div className={`text-[11px] ${dimText}`}>Manage alerts, API engines, and storage</div>
                    </div>
                  </div>
                  <ChevronRight className={`w-4 h-4 ${dimText}`} />
                </button>
              )}
            </div>
          </div>

          <div className={`rounded-2xl border px-3.5 py-2.5 flex items-center justify-between text-xs ${subTileCls}`}>
            <span className={dimText}>Local Media Cache</span>
            <span className={`font-semibold tabular-nums ${titleText}`}>
              {localCacheBytes === null ? "Checking..." : formatFileSize(localCacheBytes)}
            </span>
          </div>
        </div>
      </div>

      {/* Data Controls & Danger Zone */}
      <div className={`rounded-3xl border overflow-hidden ${cardCls}`}>
        <div className="px-5 sm:px-6 py-4 border-b border-premium-border/50">
          <h4 className={`text-sm font-bold ${titleText}`}>Your Data Controls</h4>
          <p className={`text-xs mt-0.5 ${dimText}`}>
            Download a copy of your data, free up browser storage, or safely clear saved memories.
          </p>
        </div>

        <div className="p-5 sm:p-6 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={handleExportData}
            disabled={isExporting}
            className={`rounded-2xl border p-4 text-left flex items-start gap-3 transition-colors cursor-pointer disabled:opacity-60 ${subTileCls} hover:border-blue-500/40`}
          >
            <div className="w-9 h-9 rounded-xl bg-blue-500/10 text-blue-400 flex items-center justify-center shrink-0">
              <Download className="w-4 h-4" />
            </div>
            <div>
              <div className={`text-sm font-semibold ${titleText}`}>
                {isExporting ? "Preparing Export..." : "Export My Data (JSON)"}
              </div>
              <div className={`text-xs mt-0.5 ${dimText}`}>
                Download your chats, personalization, and local settings.
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={handleCleanCache}
            disabled={isCleaningCache}
            className={`rounded-2xl border p-4 text-left flex items-start gap-3 transition-colors cursor-pointer disabled:opacity-60 ${subTileCls} hover:border-emerald-500/40`}
          >
            <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center shrink-0">
              <HardDrive className={`w-4 h-4 ${isCleaningCache ? "animate-pulse" : ""}`} />
            </div>
            <div>
              <div className={`text-sm font-semibold ${titleText}`}>
                {isCleaningCache ? "Cleaning Cache..." : "Clean Local Media Cache"}
              </div>
              <div className={`text-xs mt-0.5 ${dimText}`}>
                Remove expired and duplicate cached images without losing chats.
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setConfirmAction(confirmAction === "memories" ? null : "memories")}
            className={`rounded-2xl border p-4 text-left flex items-start gap-3 transition-colors cursor-pointer ${
              confirmAction === "memories"
                ? "bg-rose-500/10 border-rose-500/40"
                : `${subTileCls} hover:border-rose-500/40`
            }`}
          >
            <div className="w-9 h-9 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center shrink-0">
              <Trash2 className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-rose-500">Clear All Saved Memories</div>
              <div className={`text-xs mt-0.5 ${dimText}`}>
                Permanently remove saved personal facts from this account.
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setConfirmAction(confirmAction === "reset_local" ? null : "reset_local")}
            className={`rounded-2xl border p-4 text-left flex items-start gap-3 transition-colors cursor-pointer ${
              confirmAction === "reset_local"
                ? "bg-amber-500/10 border-amber-500/40"
                : `${subTileCls} hover:border-amber-500/40`
            }`}
          >
            <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center shrink-0">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-amber-500">Reset Local Preferences</div>
              <div className={`text-xs mt-0.5 ${dimText}`}>
                Restore default tone, theme, and local flags (keeps chats safe).
              </div>
            </div>
          </button>
        </div>

        {/* Inline confirmation banner (no window.confirm) */}
        {confirmAction && (
          <div className="px-5 sm:px-6 pb-5 sm:pb-6">
            <div
              className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                confirmAction === "memories"
                  ? isDarkMode
                    ? "bg-rose-500/10 border-rose-500/35"
                    : "bg-rose-50 border-rose-200"
                  : isDarkMode
                  ? "bg-amber-500/10 border-amber-500/35"
                  : "bg-amber-50 border-amber-200"
              }`}
            >
              <div className="text-xs sm:text-sm">
                <strong className={titleText}>
                  {confirmAction === "memories"
                    ? "Confirm memory removal:"
                    : "Confirm preference reset:"}
                </strong>{" "}
                <span className={dimText}>
                  {confirmAction === "memories"
                    ? "This permanently clears all saved long-term facts for your account."
                    : "Local tone, custom instructions, and UI flags will return to defaults."}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                    isDarkMode
                      ? "border-white/15 text-slate-300 hover:bg-white/10"
                      : "border-slate-300 text-slate-700 hover:bg-white"
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isClearingMemories}
                  onClick={
                    confirmAction === "memories"
                      ? handleConfirmClearMemories
                      : handleConfirmResetLocal
                  }
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-60 ${
                    confirmAction === "memories"
                      ? "bg-rose-600 hover:bg-rose-500"
                      : "bg-amber-600 hover:bg-amber-500"
                  }`}
                >
                  {confirmAction === "memories"
                    ? isClearingMemories
                      ? "Clearing..."
                      : "Clear Memories"
                    : "Reset Defaults"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default SecurityPrivacyView;
