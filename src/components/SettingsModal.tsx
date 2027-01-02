import React, { useState } from "react";
import {
  X,
  Palette,
  Type,
  Globe,
  Mic,
  Brain,
  MessageSquare,
  Image as ImageIcon,
  Info,
  HelpCircle,
  ChevronDown, Search, Check,
  ArrowLeft, ChevronRight,
  Plug,
  Cpu,
  Zap,
  Database,
  Copy,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Maximize2,
  Minimize2,
  HardDrive,
  Cloud,
  Key,
  LogIn,
  LogOut,
  ExternalLink,
  Sun,
  Moon,
  Monitor,
  Lock,
  Bell,
  AudioLines,
  Music,
  Film,
  KeyRound,
  Settings as SettingsIcon,
} from "lucide-react";
import { NotificationsSettingsPage } from "./NotificationsSettingsPage";
import { VoiceSettingsPanel } from "./VoiceSettingsPanel";
import { EnvironmentSecretsPanel } from "./EnvironmentSecretsPanel";
import { MusicGenerationPanel } from "./MusicGenerationPanel";
import { MusicStudioModal } from "./MusicStudioModal";
import { getBrowserNotificationPermissionState } from "../services/notificationsClient";
import { motion, AnimatePresence } from "motion/react";
import { apiFetch } from "../config/api";
import { puterProvider } from "../providers/puterProvider";
import TripoStudioSettingsCard from "./TripoStudioSettingsCard";
import { AdiLogo } from "./AdiLogo";
import { RELEASE_METADATA, RELEASE_CHANGELOG, type ReleaseChangelogEntry } from "../shared/releaseInfo";
import { PollinationsImagePanel } from "./PollinationsImagePanel";
import {
  AUTO_LANGUAGE,
  ENGLISH_LANGUAGE,
  INDIAN_LANGUAGES,
  OTHER_LANGUAGES,
  matchesLanguageSearch,
  formatLanguageDisplay,
} from "../config/languages";
import { VOICE_OPTIONS, normalizeVoiceId } from "../utils/voice";

import { PuterModelSelector } from "./PuterModelSelector";
import { PWAInstallButton } from "./PWAInstallButton";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  userEmail: string;
  currentTheme: "dark" | "light" | "system";
  onThemeChange: (theme: "dark" | "light" | "system") => void;
  currentAccent: string;
  onAccentChange: (accent: string) => void;
  selectedModel: "auto" | "flash" | "standard" | "pro";
  onModelChange: (model: "auto" | "flash" | "standard" | "pro") => void;
  puterModel?: string;
  onPuterModelChange?: (model: string) => void;
  thinkingLevel?: "auto" | "deep";
  onThinkingLevelChange?: (level: "auto" | "deep") => void;
  textColor: string;
  onTextColorChange: (color: string) => void;
  language: string;
  onLanguageChange: (lang: string) => void;
  voice: string;
  onVoiceChange: (voice: string) => void;
  adiType: string;
  onAdiTypeChange: (type: string) => void;
  imageApiModel: string;
  onImageApiModelChange: (model: string) => void;
  videoApiModel: string;
  onVideoApiModelChange: (model: string) => void;
  threeDGenerationEngine: string;
  onThreeDGenerationEngineChange: (model: string) => void;
  allowThreeDFallback: boolean;
  onAllowThreeDFallbackChange: (allow: boolean) => void;
  adiEngine?: "adi_ai" | "gemini" | "puter";
  onAdiEngineChange?: (engine: "adi_ai" | "gemini" | "puter") => void;
  adiAstraModel?: "auto" | "lite" | "flux" | "pro";
  onAdiAstraModelChange?: (model: "auto" | "lite" | "flux" | "pro") => void;
  onOpenPlugins?: () => void;
  onOpenImageStudio?: () => void;
  initialSection?: string | null;
}


const PuterAccountButton = ({ inline = false, mode = 'image' }: { inline?: boolean; mode?: 'image' | 'video' }) => {
  const [user, setUser] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(false);
  const [tokenInput, setTokenInput] = React.useState(() => {
    return typeof localStorage !== 'undefined' ? (localStorage.getItem("adi_puter_token") || "") : "";
  });
  const [showTokenInput, setShowTokenInput] = React.useState(false);
  const [testStatus, setTestStatus] = React.useState<string | null>(null);
  const [authError, setAuthError] = React.useState<string | null>(null);

  React.useEffect(() => {
    puterProvider.getUser().then(u => setUser(u)).catch(() => {});
    const handleAuthChange = (e: any) => {
      if (e.detail?.user !== undefined) {
        setUser(e.detail.user);
      } else {
        puterProvider.getUser().then(u => setUser(u)).catch(() => {});
      }
    };
    window.addEventListener("puter-auth-changed", handleAuthChange);
    return () => window.removeEventListener("puter-auth-changed", handleAuthChange);
  }, []);

  const handleSignIn = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setAuthError(null);
    try {
      setLoading(true);

      // Start auto-polling so if user signs in in any tab/popup, it auto-detects
      const pollCheck = setInterval(async () => {
        try {
          const u = await puterProvider.getUser();
          if (u?.username) {
            setUser(u);
            clearInterval(pollCheck);
          }
        } catch {}
      }, 1500);
      setTimeout(() => clearInterval(pollCheck), 30000);

      const u = await puterProvider.signIn();
      setUser(u);
      clearInterval(pollCheck);
    } catch (err: any) {
      console.warn("Puter auth notice:", err.message);
      setAuthError(err.message || "Sign-in cancelled or pop-up was blocked");
      setShowTokenInput(true);
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      await puterProvider.signOut();
      setUser(null);
      setTokenInput("");
      setTestStatus(null);
    } catch {}
  };

  const handleSaveToken = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (typeof localStorage !== 'undefined') {
      if (tokenInput.trim()) {
        localStorage.setItem("adi_puter_token", tokenInput.trim());
        if (typeof window !== 'undefined' && window.puter?.setAuthToken) {
          try { window.puter.setAuthToken(tokenInput.trim()); } catch {}
        }
      } else {
        localStorage.removeItem("adi_puter_token");
      }
    }
    // Test the token
    if (tokenInput.trim()) {
      setTestStatus("Testing...");
      try {
        const res = await apiFetch("/api/puter/test", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-puter-auth-token": tokenInput.trim() },
          body: JSON.stringify({ token: tokenInput.trim() })
        });
        const data = await res.json();
        if (data.success) {
          setTestStatus("✅ Valid Token Connected");
          const u = await puterProvider.getUser();
          setUser(u || { username: "Token User" });
          window.dispatchEvent(new CustomEvent('puter-auth-changed', { detail: { user: u } }));
        } else {
          setTestStatus("❌ " + (data.error || "Failed"));
        }
      } catch {
        setTestStatus("❌ Connection error");
      }
    } else {
      setTestStatus(null);
      setUser(null);
    }
  };

  const hasToken = typeof localStorage !== 'undefined' && !!localStorage.getItem("adi_puter_token");

  if (inline) {
    if (user?.username) {
      return (
        <span className="inline-flex items-center gap-1.5 text-[11px] text-green-500 font-medium">
          <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
          <span>@{user.username}</span>
        </span>
      );
    }
    return (
      <button
        onClick={handleSignIn}
        disabled={loading}
        className="inline-flex items-center gap-1 text-[11px] font-bold text-premium-blue hover:text-blue-400 bg-premium-blue/15 hover:bg-premium-blue/25 px-2.5 py-1 rounded-md transition-colors shadow-sm cursor-pointer"
      >
        {loading ? (
          <>
            <span className="w-2.5 h-2.5 border-2 border-premium-blue/40 border-t-premium-blue rounded-full animate-spin" />
            <span>Opening portal...</span>
          </>
        ) : (
          <>
            <LogIn className="w-3 h-3" />
            <span>Sign In with Puter</span>
          </>
        )}
      </button>
    );
  }

  return (
    <div className="mt-1 flex flex-col gap-2.5" onClick={(e) => e.stopPropagation()}>
      {user?.username ? (
        <div className="flex items-center justify-between flex-wrap gap-2 p-3 rounded-xl bg-green-500/10 border border-green-500/25 text-xs">
          <div className="flex items-center gap-2.5">
            <span className="flex h-2.5 w-2.5 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-green-500"></span>
            </span>
            <div className="flex flex-col">
              <span className="font-semibold text-green-600 dark:text-green-400 flex items-center gap-1.5">
                Signed in as @{user.username}
                <span className="text-[10px] bg-green-500/20 text-green-400 px-1.5 py-0.2 rounded font-medium">Ready</span>
              </span>
              <span className="text-[11px] text-premium-text/60">
                {mode === 'video'
                  ? 'Puter account active for AI video & music generation'
                  : 'Puter account active for Flux Schnell, Flux Dev & SDXL image generation'}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 ml-auto">
            <button
              onClick={handleSignIn}
              disabled={loading}
              className="text-[11px] text-premium-text/70 hover:text-premium-text bg-black/10 dark:bg-white/10 hover:bg-black/20 dark:hover:bg-white/20 px-2.5 py-1 rounded-md transition-colors cursor-pointer"
            >
              Switch
            </button>
            <button
              onClick={handleSignOut}
              className="text-[11px] text-red-500 hover:text-red-400 bg-red-500/10 hover:bg-red-500/20 px-2.5 py-1 rounded-md transition-colors font-medium cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={handleSignIn}
              disabled={loading}
              className="px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 shadow-md shadow-blue-500/20 active:scale-95 transition-all flex items-center gap-2 cursor-pointer"
            >
              {loading ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                  <span>Connecting to Puter Portal...</span>
                </>
              ) : (
                <>
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign In with Puter</span>
                </>
              )}
            </button>

            <a
              href="https://puter.com/login"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] text-blue-400 hover:text-blue-300 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 px-3 py-2 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
              title="Open official Puter portal in a new tab"
            >
              <ExternalLink className="w-3 h-3" />
              <span>Open Puter.com</span>
            </a>

            <button
              onClick={() => setShowTokenInput(!showTokenInput)}
              className="text-[11px] text-premium-text/70 hover:text-premium-text bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-premium-border/60 px-3 py-2 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Key className="w-3 h-3 text-amber-500" />
              <span>{hasToken ? "🔑 Token Configured" : "🔑 Add Token"}</span>
            </button>
          </div>

          {authError && (
            <div className="text-[11px] text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 p-2.5 rounded-xl flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
              <span>{authError} — You can also use 'Open Puter.com' or enter your Puter token below.</span>
            </div>
          )}
        </div>
      )}

      {(showTokenInput || hasToken) && (
        <div className="flex flex-col gap-2 p-3 bg-black/5 dark:bg-white/5 rounded-xl border border-premium-border/60 text-xs">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-medium text-premium-text flex items-center gap-1.5">
              <Key className="w-3 h-3 text-amber-500" />
              <span>Puter Auth Token (puter.com/dashboard)</span>
            </label>
            {testStatus && <span className="font-semibold text-[10px]">{testStatus}</span>}
          </div>
          <div className="flex gap-2 items-center">
            <input
              type="password"
              placeholder="Paste your Puter auth token..."
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              className="flex-1 bg-white dark:bg-black/40 border border-premium-border/80 rounded-lg px-2.5 py-1.5 text-xs text-premium-text focus:outline-none focus:border-premium-blue"
            />
            <button
              onClick={handleSaveToken}
              className="text-xs bg-premium-blue hover:bg-blue-600 text-white px-3 py-1.5 rounded-lg font-semibold transition-colors flex items-center gap-1 cursor-pointer"
            >
              Save & Test
            </button>
            {hasToken && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setTokenInput("");
                  if (typeof localStorage !== 'undefined') localStorage.removeItem("adi_puter_token");
                  setTestStatus(null);
                  setUser(null);
                }}
                className="text-xs text-red-500 hover:text-red-400 px-1.5 py-1 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          <div className="flex items-center justify-between text-[10px] text-premium-text/60">
            <span>
              {mode === 'video'
                ? 'Powered by official @heyputer/puter.js for video & music generation'
                : 'Powered by official @heyputer/puter.js for image generation'}
            </span>
            <a
              href="https://puter.com/app/account"
              target="_blank"
              rel="noopener noreferrer"
              className="text-premium-blue hover:underline flex items-center gap-0.5"
            >
              <span>puter.com/app/account</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          </div>
        </div>
      )}
    </div>
  );
};

const PollinationsVideoKeyConfig = ({ inline = false }: { inline?: boolean }) => {
  const [keyInput, setKeyInput] = React.useState(() => {
    return typeof localStorage !== 'undefined' ? (localStorage.getItem('adi_pollinations_token') || '') : '';
  });
  const [hasSavedKey, setHasSavedKey] = React.useState(() => {
    return typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('adi_pollinations_token')?.trim());
  });
  const [showKeyBox, setShowKeyBox] = React.useState(false);
  const [statusMsg, setStatusMsg] = React.useState<string | null>(null);

  const handleSave = (e: React.MouseEvent) => {
    e.stopPropagation();
    const trimmed = keyInput.trim();
    if (typeof localStorage !== 'undefined') {
      if (trimmed) {
        localStorage.setItem('adi_pollinations_token', trimmed);
        setHasSavedKey(true);
        setStatusMsg('Saved');
      } else {
        localStorage.removeItem('adi_pollinations_token');
        setHasSavedKey(false);
        setStatusMsg('Cleared');
      }
    }
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    setKeyInput('');
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('adi_pollinations_token');
    }
    setHasSavedKey(false);
    setStatusMsg('Cleared');
  };

  if (inline) {
    return (
      <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${hasSavedKey ? 'text-green-500' : 'text-purple-400'}`}>
        <Key className="w-3 h-3" />
        <span>{hasSavedKey ? 'Pollinations Key Configured' : 'Click to add Pollinations API Key'}</span>
      </span>
    );
  }

  return (
    <div className="flex flex-col gap-2 pt-2 mt-1 border-t border-premium-border/40" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <button
          onClick={() => setShowKeyBox(!showKeyBox)}
          className="text-[11px] text-premium-text/75 hover:text-premium-text bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-premium-border/60 px-3 py-1.5 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
        >
          <Key className="w-3 h-3 text-purple-400" />
          <span>{hasSavedKey ? 'Pollinations API Key Configured' : 'Add Pollinations API Key'}</span>
        </button>
        <a
          href="https://enter.pollinations.ai/keys"
          target="_blank"
          rel="noopener noreferrer"
          className="text-[11px] text-premium-blue hover:underline flex items-center gap-1"
        >
          <span>Get key at enter.pollinations.ai</span>
          <ExternalLink className="w-2.5 h-2.5" />
        </a>
      </div>

      {(showKeyBox || hasSavedKey || !hasSavedKey) && (
        <div className="flex flex-col gap-2 p-3 bg-black/5 dark:bg-white/5 rounded-xl border border-premium-border/60 text-xs">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-medium text-premium-text flex items-center gap-1.5">
              <Key className="w-3 h-3 text-purple-400" />
              <span>Pollinations API Key (Wan / Veo Video & Lyria / Music)</span>
            </label>
            {statusMsg && <span className="font-semibold text-[10px] text-green-400">{statusMsg}</span>}
          </div>
          <div className="flex gap-2 items-center">
            <input
              type="password"
              placeholder="Paste your Pollinations API key..."
              value={keyInput}
              onChange={(e) => {
                setKeyInput(e.target.value);
                setStatusMsg(null);
              }}
              className="flex-1 bg-white dark:bg-black/40 border border-premium-border/80 rounded-lg px-2.5 py-1.5 text-xs text-premium-text focus:outline-none focus:border-premium-blue"
            />
            <button
              onClick={handleSave}
              className="text-xs bg-premium-blue hover:bg-blue-600 text-white px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer"
            >
              Save
            </button>
            {hasSavedKey && (
              <button
                onClick={handleClear}
                className="text-xs text-red-500 hover:text-red-400 px-1.5 py-1 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const ProviderStatusBadge = ({ providerId }: { providerId: string }) => {
   const [status, setStatus] = React.useState<any>(null);
   const [creativeStatus, setCreativeStatus] = React.useState<any>(null);
   const [cfStatus, setCfStatus] = React.useState<any>(null);

   React.useEffect(() => {
      if (providerId === "cloudflare-flux" || providerId === "cloudflare-flux-2-klein-4b") {
        apiFetch("/api/image/cloudflare/status")
          .then(r => r.json())
          .then(d => {
            if (providerId === "cloudflare-flux-2-klein-4b") {
              setCfStatus(d?.klein4b || d?.models?.["cloudflare-flux-2-klein-4b"] || d);
            } else {
              setCfStatus(d?.schnell || d?.models?.["cloudflare-flux"] || d);
            }
          })
          .catch(() => setCfStatus({ error: true }));
        return;
      }

      apiFetch("/api/image/providers/status")
      .then(r => r.json())
      .then(d => setStatus(d))
      .catch(() => setStatus({ error: true }));

      apiFetch("/api/creative/providers/status")
      .then(r => r.json())
      .then(d => setCreativeStatus(d))
      .catch(() => {});
   }, [providerId]);

   if (providerId === "cloudflare-flux" || providerId === "cloudflare-flux-2-klein-4b") {
      if (!cfStatus) {
        return <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-zinc-400 bg-zinc-500/10">Checking...</span>;
      }
      if (cfStatus.error) {
        return <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-red-500 bg-red-500/10">🔴 Offline</span>;
      }
      const usageLabel =
        cfStatus.usage && typeof cfStatus.usage.remaining === "number"
          ? typeof cfStatus.usage.limit === "number"
            ? `${cfStatus.usage.remaining}/${cfStatus.usage.limit} left`
            : `${cfStatus.usage.remaining} left`
          : null;

      if (!cfStatus.configured) {
        return <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-amber-500 bg-amber-500/10">⚠️ Missing Credentials</span>;
      }
      if (cfStatus.quotaExhausted) {
        return <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-red-500 bg-red-500/10">⏳ Quota Exhausted</span>;
      }
      return (
        <span className="inline-flex items-center gap-1.5">
          {usageLabel && (
            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full text-blue-400 bg-blue-500/10">
              {usageLabel}
            </span>
          )}
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-green-500 bg-green-500/10">🟢 Connected</span>
        </span>
      );
   }
   
   if (providerId === "flux-2") {
      if (creativeStatus?.flux2?.available) {
         return <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-green-500 bg-green-500/10">🟢 Available</span>;
      }
      return <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-green-500 bg-green-500/10">🟢 Connected</span>;
   }

   if (providerId === "flux-3-video") {
      if (creativeStatus?.flux3Video?.available) {
         return <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-green-500 bg-green-500/10">🟢 Available</span>;
      }
      return <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-zinc-400 bg-zinc-500/10">⚪ Not Configured</span>;
   }

   if (providerId === "pollinations-video") {
      const hasLocalPollinations = typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('adi_pollinations_token')?.trim());
      if (creativeStatus?.pollinationsVideo?.available || hasLocalPollinations) {
         return <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-green-500 bg-green-500/10">🟢 Connected</span>;
      }
      return <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-amber-500 bg-amber-500/10">🔑 Key Needed</span>;
   }

   if (providerId === "puter-video") {
      const hasLocalPuter = typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('adi_puter_token')?.trim());
      if (creativeStatus?.puterVideo?.available || hasLocalPuter || (typeof window !== 'undefined' && (window as any).puter?.auth?.isSignedIn?.())) {
         return <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-green-500 bg-green-500/10">🟢 Connected</span>;
      }
      return <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-amber-500 bg-amber-500/10">👤 Sign In</span>;
   }

   if (
      providerId === "auto" ||
      providerId === "adi_imagen_1" ||
      providerId === "pollinations" ||
      providerId === "pollinations-sana" ||
      providerId === "pollinations-3.5-nano" ||
      providerId === "puter" ||
      providerId.startsWith("puter-")
   ) {
      return <span className="text-[10px] font-bold px-2 py-0.5 rounded-full text-green-500 bg-green-500/10">🟢 Connected</span>;
   }

   if (!status) return null;
   
   let state = "🟢 Connected";
   let css = "text-green-500 bg-green-500/10";

   if (status.error) {
      state = "🔴 Offline";
      css = "text-red-500 bg-red-500/10";
   } else if (typeof status[providerId] === 'string') {
      state = status[providerId];
      if (state.includes("✅")) {
          css = "text-green-500 bg-green-500/10";
      } else if (state.includes("⚠️")) {
          css = "text-yellow-500 bg-yellow-500/10";
      } else {
          css = "text-red-500 bg-red-500/10";
      }
   } else if (status[providerId]) {
      state = "✅ Working";
   } else {
      state = "❌ Missing API Key";
      css = "text-red-500 bg-red-500/10";
   }
   
   return <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${css}`}>{state}</span>;
};

export const SupabaseStatusCard = () => {
  const [data, setData] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  const checkStatus = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch("/api/supabase/status");
      const json = await res.json();
      setData(json);
    } catch {
      setData({ configured: false, error: "Failed to connect to backend check" });
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    checkStatus();
  }, [checkStatus]);

  const copySchema = async () => {
    try {
      const res = await apiFetch("/api/supabase/schema");
      const sql = await res.text();
      await navigator.clipboard.writeText(sql);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      alert("Could not copy SQL schema.");
    }
  };

  if (!data && loading) {
    return (
      <div className="flex items-center gap-2 text-xs text-zinc-400 py-3">
        <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400" />
        <span>Testing Supabase connection...</span>
      </div>
    );
  }

  const isConfigured = data?.configured;
  const isAuthOk = data?.authConnected;
  const allTablesOk = data?.allTablesReady;
  const storageOk = data?.storageReady;

  return (
    <div className="flex flex-col gap-3 p-4 rounded-xl bg-zinc-900/60 border border-zinc-800 text-xs">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-emerald-400" />
          <span className="font-bold text-sm text-zinc-200">Supabase Cloud Backend</span>
        </div>
        <button
          onClick={checkStatus}
          disabled={loading}
          className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px] font-medium transition-colors"
          title="Refresh connection status"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin text-emerald-400" : ""}`} />
          <span>{loading ? "Checking..." : "Re-test"}</span>
        </button>
      </div>

      {/* Main Connection Status */}
      <div className="p-3 rounded-lg bg-black/40 border border-zinc-800/80 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-zinc-400">Connection & Credentials:</span>
          {isConfigured && isAuthOk ? (
            <span className="text-emerald-400 font-semibold flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> Connected ({data?.keyType || "Active"})
            </span>
          ) : isConfigured ? (
            <span className="text-red-400 font-semibold flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" /> Auth Failed
            </span>
          ) : (
            <span className="text-zinc-500 font-semibold">Not Configured</span>
          )}
        </div>

        {data?.projectUrl && (
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-zinc-500">Project Endpoint:</span>
            <code className="text-zinc-300 bg-zinc-800/80 px-1.5 py-0.5 rounded text-[10px]">
              {data.projectUrl}
            </code>
          </div>
        )}
      </div>

      {/* Database Tables Status */}
      <div className="flex flex-col gap-1.5">
        <span className="text-zinc-400 font-semibold text-[11px] uppercase tracking-wider">
          Database Tables (PostgreSQL):
        </span>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {["chat_sessions", "messages", "media_assets", "profiles", "user_settings", "user_memories"].map((tbl) => {
            const ok = data?.tablesStatus?.[tbl];
            return (
              <div
                key={tbl}
                className={`flex items-center justify-between px-2 py-1 rounded border text-[11px] ${
                  ok
                    ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-300"
                    : "bg-amber-500/10 border-amber-500/20 text-amber-300"
                }`}
              >
                <span className="truncate">{tbl}</span>
                <span>{ok ? "✓ Ready" : "Missing"}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Storage Bucket Status */}
      <div className="flex items-center justify-between p-2.5 rounded-lg bg-black/30 border border-zinc-800">
        <span className="text-zinc-400">Storage Bucket ('adi-media'):</span>
        <span
          className={`font-semibold flex items-center gap-1 text-[11px] ${
            storageOk ? "text-emerald-400" : "text-amber-400"
          }`}
        >
          {storageOk ? "✓ Active & Ready" : "⚠️ Needs Creation"}
        </span>
      </div>

      {/* Action / Instructions if tables missing */}
      {!allTablesOk && (
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200/90 flex flex-col gap-2">
          <div className="flex items-center gap-1.5 font-bold text-amber-300">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            <span>Tables Need Creation in Supabase</span>
          </div>
          <p className="text-[11px] leading-relaxed text-zinc-300">
            Your Supabase API key is <strong>working and connected</strong>, but the database tables and storage bucket have not been created yet in PostgreSQL.
          </p>
          <div className="bg-black/50 p-2.5 rounded text-[11px] text-zinc-300 flex flex-col gap-1 font-mono">
            <div>1. Click the button below to copy the SQL schema.</div>
            <div>2. Open your <strong>Supabase Dashboard → SQL Editor</strong>.</div>
            <div>3. Paste and click <strong className="text-emerald-400">Run</strong>.</div>
          </div>
          <button
            onClick={copySchema}
            className="mt-1 flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition-colors shadow cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-white" />
                <span>Copied to Clipboard!</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                <span>Copy SQL Migration Script (1-Click)</span>
              </>
            )}
          </button>
        </div>
      )}

      {allTablesOk && storageOk && (
        <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-[11px]">
            Supabase is 100% operational! Conversations, profiles, memories, and media assets persist seamlessly.
          </span>
        </div>
      )}

      {/* 4 Storage Engineering Tips & Quota Management */}
      <div className="p-3 rounded-xl bg-zinc-950/80 border border-zinc-800/80 flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-zinc-300 font-bold text-[12px]">
            <Zap className="w-4 h-4 text-pink-400" />
            <span>Storage Optimization Engine (Active)</span>
          </div>
          <span className="text-[10px] font-mono text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
            Free Tier Guard Active
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
          <div className="p-2 rounded-lg bg-zinc-900 border border-zinc-800">
            <span className="text-zinc-400 block text-[10px] mb-0.5">PostgreSQL Database (Text):</span>
            <div className="font-bold text-zinc-200">500 MB Free</div>
            <span className="text-[10px] text-emerald-400">Holds ~1,000,000 text messages</span>
          </div>
          <div className="p-2 rounded-lg bg-zinc-900 border border-zinc-800">
            <span className="text-zinc-400 block text-[10px] mb-0.5">Media Bucket ('adi-media'):</span>
            <div className="font-bold text-zinc-200">1,000 MB (1 GB) Free</div>
            <span className="text-[10px] text-pink-400">Target 15 MB / user quota</span>
          </div>
        </div>

        <div className="space-y-1.5 text-[10px] text-zinc-400 bg-black/40 p-2.5 rounded-lg border border-zinc-800/60">
          <div className="flex items-center gap-1.5 text-zinc-300 font-semibold">
            <Check className="w-3.5 h-3.5 text-pink-400" />
            <span>1. Client-Side WebP Compression (cuts image sizes by ~85%)</span>
          </div>
          <div className="flex items-center gap-1.5 text-zinc-300 font-semibold">
            <Check className="w-3.5 h-3.5 text-blue-400" />
            <span>2. Text & Code Database Isolation (0 MB storage bucket used)</span>
          </div>
          <div className="flex items-center gap-1.5 text-zinc-300 font-semibold">
            <Check className="w-3.5 h-3.5 text-emerald-400" />
            <span>3. IndexedDB Local Cache (shields 2 GB/mo egress bandwidth)</span>
          </div>
          <div className="flex items-center gap-1.5 text-zinc-300 font-semibold">
            <Check className="w-3.5 h-3.5 text-amber-400" />
            <span>4. Active Quota Metering & Automated Ephemeral Pruning</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default function SettingsModal({
  isOpen,
  userEmail,
  onClose,
  currentTheme,
  onThemeChange,
  currentAccent,
  onAccentChange,
  selectedModel,
  onModelChange,
  puterModel,
  onPuterModelChange,
  thinkingLevel = "auto",
  onThinkingLevelChange,
  textColor,
  onTextColorChange,
  language,
  onLanguageChange,
  voice,
  onVoiceChange,
  adiType,
  onAdiTypeChange,
  imageApiModel,
  onImageApiModelChange,
  videoApiModel,
  onVideoApiModelChange,
  threeDGenerationEngine,
  onThreeDGenerationEngineChange,
  allowThreeDFallback,
  onAllowThreeDFallbackChange,
  adiEngine = "adi_ai",
  onAdiEngineChange,
  adiAstraModel = "auto",
  onAdiAstraModelChange,
  onOpenPlugins,
  onOpenImageStudio,
  initialSection = null,
}: SettingsModalProps) {
  const [expandedSection, setExpandedSection] = useState<string | null>(() => {
    if (initialSection === "imageapi" || initialSection === "videoapi") return "engine";
    return initialSection || null;
  });
  const [generalSubSection, setGeneralSubSection] = useState<
    null | "engines" | "images" | "songs" | "videos" | "environment"
  >(() => {
    if (initialSection === "imageapi") return "images";
    if (initialSection === "videoapi") return "videos";
    return null;
  });
  const [isMusicStudioOpen, setIsMusicStudioOpen] = useState(false);

  React.useEffect(() => {
    if (isOpen && initialSection) {
      if (initialSection === "imageapi") {
        setExpandedSection("engine");
        setGeneralSubSection("images");
      } else if (initialSection === "videoapi") {
        setExpandedSection("engine");
        setGeneralSubSection("videos");
      } else if (initialSection === "musicapi" || initialSection === "songapi") {
        setExpandedSection("engine");
        setGeneralSubSection("songs");
      } else if (initialSection === "environment" || initialSection === "env") {
        setExpandedSection("engine");
        setGeneralSubSection("environment");
      } else {
        setExpandedSection(initialSection);
        setGeneralSubSection(null);
      }
      setIsFullScreen(true);
    } else if (!isOpen) {
      setExpandedSection(null);
      setGeneralSubSection(null);
    }
  }, [isOpen, initialSection]);
  const [showNextGenInfo, setShowNextGenInfo] = useState(false);
  const [showAboutTechnicalInfo, setShowAboutTechnicalInfo] = useState(false);
  const [showAboutReleaseHistory, setShowAboutReleaseHistory] = useState(false);
  const [langSearch, setLangSearch] = useState("");
  const [inIndianSubmenu, setInIndianSubmenu] = useState(false);
  const [indianLangSearch, setIndianLangSearch] = useState("");
  const [settingsSearch, setSettingsSearch] = useState("");

  const [isFullScreen, setIsFullScreen] = useState(false);

  const isDarkResolved =
    currentTheme === "dark" ||
    (currentTheme === "system" &&
      typeof window !== "undefined" &&
      (document.documentElement.classList.contains("dark") ||
        window.matchMedia?.("(prefers-color-scheme: dark)").matches));
  const [memoryEnabled, setMemoryEnabled] = useState<boolean>(() => {
    try {
      return (
        localStorage.getItem("adi_reference_memories") !== "false" &&
        localStorage.getItem("adi_memory_enabled") !== "false"
      );
    } catch {
      return true;
    }
  });

  React.useEffect(() => {
    if (!isOpen) return;
    import("../services/auteClient")
      .then(({ fetchMemorySettings }) => fetchMemorySettings())
      .then((res) => {
        if (typeof res?.memoryEnabled === "boolean") {
          setMemoryEnabled(res.memoryEnabled);
          try {
            localStorage.setItem("adi_reference_memories", String(res.memoryEnabled));
            localStorage.setItem("adi_memory_enabled", String(res.memoryEnabled));
          } catch {}
        }
      })
      .catch(() => {});
  }, [isOpen]);

  const handleToggleMemoryEnabled = async () => {
    const next = !memoryEnabled;
    setMemoryEnabled(next);
    try {
      localStorage.setItem("adi_reference_memories", String(next));
      localStorage.setItem("adi_memory_enabled", String(next));
    } catch {}
    try {
      const { updateMemorySettings } = await import("../services/auteClient");
      await updateMemorySettings(next);
    } catch {}
  };

  const nonAdiModelBadge =
    selectedModel === "flash" ? "lite" : selectedModel === "standard" ? "flux" : selectedModel;

  const SETTINGS_NAV: Array<{
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
    keywords: string;
    action?: () => void;
  }> = [
    {
      id: "engine",
      label: "General",
      icon: SettingsIcon,
      badge: adiEngine === "puter" ? "Puter" : adiEngine === "adi_ai" ? "Adi AI" : "Gemini",
      keywords:
        "general engine engines adi astra gemini puter api key environment secret keys image song music video generation provider cloudflare supabase pollinations musicapi acestep",
    },
    {
      id: "appearance",
      label: "Appearance",
      icon: currentTheme === "light" ? Sun : currentTheme === "dark" ? Moon : Monitor,
      badge: currentTheme === "system" ? "System" : currentTheme === "dark" ? "Dark" : "Light",
      keywords: "appearance theme light dark system text color mode",
    },
    {
      id: "accent",
      label: "Accent color",
      icon: Palette,
      badge: currentAccent,
      keywords: "accent color palette tint theme",
    },
    {
      id: "lang",
      label: "Language",
      icon: Globe,
      badge: (language || "Auto").slice(0, 14),
      keywords: "language hindi tamil telugu bengali marathi english auto detect indian",
    },
    {
      id: "voice",
      label: "Voice",
      icon: AudioLines,
      badge: normalizeVoiceId(voice),
      keywords: "voice voices orb live call speech tts nova luna sol zypher kairo iris",
    },
    {
      id: "model",
      label: "Models and thinking",
      icon: Brain,
      badge: adiEngine === "adi_ai" ? (adiAstraModel || "Auto") : nonAdiModelBadge,
      keywords: "model models thinking reasoning lite flux pro astra puter",
    },
    {
      id: "notifications",
      label: "Notifications",
      icon: Bell,
      badge: (() => {
        const s = getBrowserNotificationPermissionState();
        return s === "enabled" ? "On" : s === "denied" ? "Blocked" : s === "unsupported" ? "N/A" : "Off";
      })(),
      keywords: "notifications push alerts bell permissions",
    },
    {
      id: "supabase",
      label: "Storage and data",
      icon: Database,
      badge: "Cloud",
      keywords: "storage data database backend cloud firebase memory privacy sync",
    },
    {
      id: "connected_services",
      label: "Connected Services",
      icon: Plug,
      badge: "Tripo MCP",
      keywords: "tripo studio mcp oauth connected services 3d credits free account",
    },
    ...(onOpenPlugins
      ? [
          {
            id: "plugins",
            label: "Connectors and plugins",
            icon: Plug,
            keywords: "connectors plugins integrations tools extensions",
            action: () => {
              onClose();
              onOpenPlugins();
            },
          },
        ]
      : []),
    {
      id: "about",
      label: "About Adi AI",
      icon: Info,
      keywords: "about adi ai studios version release changelog astra",
    },
    {
      id: "help",
      label: "Help and instructions",
      icon: HelpCircle,
      keywords: "help faq instructions support guide how to use",
    },
  ];

  const normalizedSearch = settingsSearch.trim().toLowerCase();
  const filteredSettingsNav = normalizedSearch
    ? SETTINGS_NAV.filter(
        (item) =>
          item.label.toLowerCase().includes(normalizedSearch) ||
          item.keywords.includes(normalizedSearch) ||
          (item.badge || "").toLowerCase().includes(normalizedSearch)
      )
    : SETTINGS_NAV;

  const getSectionTitle = (sec: string | null) => {
    if (sec === "engine" && generalSubSection) {
      const subTitles: Record<Exclude<typeof generalSubSection, null>, string> = {
        engines: "Engines",
        images: "Image Generations",
        songs: "Song Generations",
        videos: "Video Generations",
        environment: "Environment",
      };
      return subTitles[generalSubSection];
    }
    const found = SETTINGS_NAV.find((n) => n.id === sec);
    return found ? found.label : "Settings";
  };

  const toggleSection = (section: string) => {
    if (expandedSection === section) {
      setExpandedSection(null);
      setGeneralSubSection(null);
    } else {
      setExpandedSection(section);
      if (section !== "engine") {
        setGeneralSubSection(null);
      }
      setIsFullScreen(true);
    }
  };

  const isEffectiveFullScreen = isFullScreen || expandedSection !== null;

  return (
    <>
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-0 md:p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/55 md:backdrop-blur-md"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.985, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.985, y: 10 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className={`relative w-full ${
              isEffectiveFullScreen
                ? "h-full max-w-none max-h-none rounded-none border-0"
                : "h-full md:h-[min(86vh,760px)] md:max-w-[520px] md:rounded-[32px] md:border md:border-black/[0.08] md:dark:border-white/[0.09]"
            } bg-[#f4f4f6] dark:bg-[#0d0e12] text-slate-900 dark:text-zinc-100 shadow-2xl flex flex-col overflow-hidden`}
          >
            {/* ChatGPT-style top header with circular Back and Info/Close controls */}
            <div className="relative shrink-0 px-4 sm:px-5 pt-4 pb-3 flex items-center justify-between bg-[#f4f4f6]/90 dark:bg-[#0d0e12]/90 backdrop-blur-md z-10">
              <button
                type="button"
                onClick={() => {
                  if (expandedSection === "engine" && generalSubSection !== null) {
                    setGeneralSubSection(null);
                  } else if (expandedSection !== null) {
                    setExpandedSection(null);
                    setGeneralSubSection(null);
                  } else {
                    onClose();
                  }
                }}
                className="w-11 h-11 rounded-full bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.09] shadow-[0_2px_10px_rgba(0,0,0,0.05)] hover:bg-slate-50 dark:hover:bg-[#1f222b] flex items-center justify-center text-slate-900 dark:text-zinc-100 transition-colors cursor-pointer shrink-0"
                title={
                  expandedSection === "engine" && generalSubSection !== null
                    ? "Back to General"
                    : expandedSection !== null
                    ? "Back to Settings"
                    : "Close Settings"
                }
                aria-label={
                  expandedSection === "engine" && generalSubSection !== null
                    ? "Back to General"
                    : expandedSection !== null
                    ? "Back to Settings"
                    : "Close Settings"
                }
              >
                <ArrowLeft className="w-[19px] h-[19px]" strokeWidth={2} />
              </button>

              <h2 className="text-[17px] sm:text-[18px] font-semibold tracking-tight text-slate-900 dark:text-white truncate px-3 text-center">
                {expandedSection ? getSectionTitle(expandedSection) : "Settings"}
              </h2>

              <div className="flex items-center gap-2 shrink-0">
                {expandedSection === null ? (
                  <button
                    type="button"
                    onClick={() => toggleSection("about")}
                    className="w-11 h-11 rounded-full bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.09] shadow-[0_2px_10px_rgba(0,0,0,0.05)] hover:bg-slate-50 dark:hover:bg-[#1f222b] flex items-center justify-center text-slate-900 dark:text-zinc-100 transition-colors cursor-pointer"
                    title="About Adi AI"
                    aria-label="About Adi AI"
                  >
                    <Info className="w-[19px] h-[19px]" strokeWidth={1.9} />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-11 h-11 rounded-full bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.09] shadow-[0_2px_10px_rgba(0,0,0,0.05)] hover:bg-slate-50 dark:hover:bg-[#1f222b] flex items-center justify-center text-slate-900 dark:text-zinc-100 transition-colors cursor-pointer"
                    title="Close Settings"
                    aria-label="Close Settings"
                  >
                    <X className="w-[19px] h-[19px]" strokeWidth={1.9} />
                  </button>
                )}
              </div>
            </div>

            {/* Split layout: sleek left sidebar on desktop when a sub-page is open */}
            <div className="flex-1 flex overflow-hidden w-full">
              {expandedSection !== null && (
                <div className="hidden md:flex w-[264px] shrink-0 border-r border-black/[0.06] dark:border-white/[0.07] flex-col p-3.5 gap-1 overflow-y-auto chat-scroll bg-white/50 dark:bg-[#12141a]/70">
                  {SETTINGS_NAV.map((nav) => {
                    const IconComp = nav.icon;
                    const isActive = expandedSection === nav.id;
                    return (
                      <button
                        key={nav.id}
                        type="button"
                        onClick={() => {
                          if (nav.action) {
                            nav.action();
                          } else {
                            setExpandedSection(nav.id);
                            setGeneralSubSection(null);
                          }
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2.5 rounded-2xl text-left transition-all cursor-pointer ${
                          isActive
                            ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950 font-semibold shadow-sm"
                            : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06] text-slate-700 dark:text-zinc-300"
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <IconComp
                            className={`w-[18px] h-[18px] shrink-0 ${
                              isActive ? "text-white dark:text-slate-950" : "text-slate-600 dark:text-zinc-400"
                            }`}
                          />
                          <span className="text-[14px] truncate">{nav.label}</span>
                        </div>
                        {nav.badge && (
                          <span
                            className={`text-[11px] truncate max-w-[74px] capitalize shrink-0 ml-2 ${
                              isActive ? "text-white/75 dark:text-slate-950/70" : "text-slate-400 dark:text-zinc-500"
                            }`}
                          >
                            {nav.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="flex-1 overflow-y-auto chat-scroll px-4 sm:px-5 pt-2 pb-24 w-full">
                <div className={`${expandedSection !== null ? "max-w-2xl" : "max-w-xl"} mx-auto w-full space-y-4`}>
                  {/* Main ChatGPT-style grouped settings card */}
                  {expandedSection === null && (
                    <>
                      <div className="rounded-[28px] bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.08] overflow-hidden shadow-[0_2px_18px_rgba(0,0,0,0.04)] divide-y divide-black/[0.055] dark:divide-white/[0.06]">
                        {filteredSettingsNav.length > 0 ? (
                          filteredSettingsNav.map((nav) => {
                            const IconComp = nav.icon;
                            return (
                              <button
                                key={nav.id}
                                type="button"
                                onClick={() => {
                                  if (nav.action) {
                                    nav.action();
                                  } else {
                                    toggleSection(nav.id);
                                  }
                                }}
                                className="w-full flex items-center justify-between px-5 py-[16px] hover:bg-black/[0.025] dark:hover:bg-white/[0.04] active:bg-black/[0.045] dark:active:bg-white/[0.07] transition-colors cursor-pointer text-left"
                              >
                                <div className="flex items-center gap-4 min-w-0">
                                  <IconComp className="w-[21px] h-[21px] text-slate-900 dark:text-zinc-100 shrink-0" />
                                  <span className="text-[16px] font-normal text-slate-900 dark:text-zinc-100 truncate">
                                    {nav.label}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 shrink-0 ml-3">
                                  {nav.badge && (
                                    <span className="text-[13px] text-slate-400 dark:text-zinc-500 capitalize max-w-[110px] truncate hidden sm:inline">
                                      {nav.badge}
                                    </span>
                                  )}
                                  <ChevronRight className="w-[18px] h-[18px] text-slate-400/80 dark:text-zinc-500" />
                                </div>
                              </button>
                            );
                          })
                        ) : (
                          <div className="px-5 py-10 text-center text-[14px] text-slate-500 dark:text-zinc-400">
                            No settings found for "{settingsSearch}"
                          </div>
                        )}
                      </div>

                      <PWAInstallButton variant="settings" />
                    </>
                  )}

                  {/* General Hub & Sub-sections */}
                  <div className={`rounded-[24px] bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.08] overflow-hidden shadow-[0_2px_18px_rgba(0,0,0,0.04)] ${expandedSection === 'engine' ? 'block' : 'hidden'}`}>
                    {expandedSection === 'engine' && generalSubSection === null && (
                      <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                        {(
                          [
                            {
                              id: "engines" as const,
                              title: "Engines",
                              description: "Choose Adi AI, Gemini, or Puter",
                              icon: Cpu,
                              value: adiEngine === "puter" ? "Puter" : adiEngine === "adi_ai" ? "Adi AI" : "Gemini",
                            },
                            {
                              id: "images" as const,
                              title: "Image Generations",
                              description: "Select image generation providers",
                              icon: ImageIcon,
                              value: imageApiModel,
                            },
                            {
                              id: "songs" as const,
                              title: "Song Generations",
                              description: "Manage music and song providers",
                              icon: Music,
                              value: "Studio",
                            },
                            {
                              id: "videos" as const,
                              title: "Video Generations",
                              description: "Select video generation providers",
                              icon: Film,
                              value: videoApiModel,
                            },
                            {
                              id: "environment" as const,
                              title: "Environment",
                              description: "Secret API keys and service endpoints",
                              icon: KeyRound,
                              value: "Encrypted",
                            },
                          ] as const
                        ).map((row) => {
                          const RowIcon = row.icon;
                          return (
                            <button
                              key={row.id}
                              type="button"
                              onClick={() => setGeneralSubSection(row.id)}
                              className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.03] transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-3.5 min-w-0">
                                <div className="w-9 h-9 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] flex items-center justify-center text-slate-700 dark:text-zinc-200 shrink-0">
                                  <RowIcon className="w-[18px] h-[18px]" strokeWidth={1.9} />
                                </div>
                                <div className="min-w-0">
                                  <div className="text-[15px] font-medium text-slate-900 dark:text-white truncate">
                                    {row.title}
                                  </div>
                                  <div className="text-[12px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                                    {row.description}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[12px] text-slate-400 dark:text-zinc-500 truncate max-w-[96px] hidden sm:inline">
                                  {row.value}
                                </span>
                                <ChevronRight className="w-4 h-4 text-slate-400 dark:text-zinc-500" />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* General → Engines */}
                    {expandedSection === 'engine' && generalSubSection === 'engines' && (
                      <div className="p-4 sm:p-5 flex flex-col gap-3">
                        <p className="text-[12px] text-slate-500 dark:text-zinc-400">
                          Choose the primary AI engine for chat and media generation.
                        </p>
                        <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07] rounded-2xl border border-black/[0.07] dark:border-white/[0.08] overflow-hidden">
                          {(
                            [
                              {
                                id: "adi_ai" as const,
                                letter: "A",
                                name: "Adi AI",
                                description: "Adi Astra models with automatic routing and fallback.",
                              },
                              {
                                id: "gemini" as const,
                                letter: "G",
                                name: "Gemini",
                                description: "Google Gemini models for chat, vision, code, and live voice.",
                              },
                              {
                                id: "puter" as const,
                                letter: "P",
                                name: "Puter",
                                description: "Puter.js universal API for chat, images, video, and music.",
                              },
                            ] as const
                          ).map((eng) => {
                            const selected = adiEngine === eng.id;
                            return (
                              <button
                                key={eng.id}
                                type="button"
                                onClick={() => onAdiEngineChange?.(eng.id)}
                                className={`w-full p-4 flex items-start justify-between gap-3 text-left transition-colors cursor-pointer ${
                                  selected
                                    ? "bg-slate-900/[0.04] dark:bg-white/[0.06]"
                                    : "hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                                }`}
                              >
                                <div className="flex items-start gap-3 min-w-0">
                                  <div
                                    className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 mt-0.5 ${
                                      selected
                                        ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                                        : "bg-black/[0.05] text-slate-600 dark:bg-white/[0.08] dark:text-zinc-300"
                                    }`}
                                  >
                                    {eng.letter}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-[14px] font-semibold text-slate-900 dark:text-white">
                                      {eng.name}
                                    </div>
                                    <div className="text-[12px] text-slate-500 dark:text-zinc-400 mt-0.5">
                                      {eng.description}
                                    </div>
                                  </div>
                                </div>
                                <div
                                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-1 border transition-colors ${
                                    selected
                                      ? "bg-slate-900 border-slate-900 text-white dark:bg-white dark:border-white dark:text-slate-950"
                                      : "border-black/[0.18] dark:border-white/[0.2]"
                                  }`}
                                >
                                  {selected && <Check className="w-3 h-3" strokeWidth={2.5} />}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          onClick={() => setGeneralSubSection("environment")}
                          className="self-start inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer pt-1"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          <span>Manage API keys in Environment</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {/* General → Image Generations */}
                    {expandedSection === 'engine' && generalSubSection === 'images' && (
                      <div className="p-4 sm:p-5 flex flex-col gap-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-black/[0.06] dark:border-white/[0.07]">
                          <div>
                            <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
                              Adi Image Studio
                            </div>
                            <div className="text-[12px] text-slate-500 dark:text-zinc-400">
                              Custom aspect ratios, 256–1920px dimensions, and reference editing.
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              if (onOpenImageStudio) onOpenImageStudio();
                              else window.dispatchEvent(new CustomEvent("adi-open-image-studio"));
                            }}
                            className="px-3.5 py-2 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-950 text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:opacity-90 transition-opacity"
                          >
                            Open Studio
                          </button>
                        </div>

                        <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07] rounded-2xl border border-black/[0.07] dark:border-white/[0.08] overflow-hidden">
                          {[
                            { id: 'auto', name: 'Auto Smart Routing', meta: 'Recommended', subtitle: 'Automatically picks the fastest ready image provider.' },
                            { id: 'cloudflare-flux', name: 'Cloudflare FLUX.1 Schnell', meta: 'Workers AI', subtitle: 'Fast 1:1 text-to-image generation with daily free Neurons.' },
                            { id: 'cloudflare-flux-2-klein-4b', name: 'Cloudflare FLUX.2 Klein 4B', meta: 'Workers AI', subtitle: '13 ratios, custom 256–1920px, and up to 4 reference images.' },
                            { id: 'puter', name: 'Puter AI · Flux Schnell', meta: 'Puter.js', subtitle: 'Fast generation through your connected Puter account.' },
                            { id: 'puter-dalle-3', name: 'Puter AI · DALL-E 3 / GPT Image', meta: 'Puter.js', subtitle: 'High-precision prompt comprehension via Puter.' },
                            { id: 'puter-flux-dev', name: 'Puter AI · Flux Dev', meta: 'Puter.js', subtitle: 'Detailed photorealistic renders via Puter.' },
                            { id: 'puter-sdxl', name: 'Puter AI · Stable Diffusion XL', meta: 'Puter.js', subtitle: 'Atmospheric lighting and cinematic compositions via Puter.' },
                            { id: 'adi_imagen_1', name: 'Adi Imagen 1', meta: 'SVG / Code', subtitle: 'Crisp vector graphics and logos rendered directly.' },
                            { id: 'pollinations', name: 'Pollinations AI · Free Flux', meta: 'No key needed', subtitle: 'Instant text-to-image without requiring an API key.' },
                            { id: 'pollinations-sana', name: 'Pollinations AI · Sana', meta: 'Classic · 768px', subtitle: 'No-key classic endpoint with live model discovery.' },
                          ].map((p) => {
                            const selected = imageApiModel === p.id;
                            return (
                              <div
                                key={p.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => onImageApiModelChange(p.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    onImageApiModelChange(p.id);
                                  }
                                }}
                                className={`p-3.5 flex flex-col gap-1.5 transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-slate-900/[0.04] dark:bg-white/[0.06]'
                                    : 'hover:bg-black/[0.02] dark:hover:bg-white/[0.03]'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <div
                                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                        selected
                                          ? 'bg-slate-900 border-slate-900 text-white dark:bg-white dark:border-white dark:text-slate-950'
                                          : 'border-black/[0.2] dark:border-white/[0.22]'
                                      }`}
                                    >
                                      {selected && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
                                    </div>
                                    <div className="min-w-0">
                                      <div className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                                        {p.name}
                                        <span className="ml-2 text-[11px] font-normal text-slate-400 dark:text-zinc-500">
                                          · {p.meta}
                                        </span>
                                      </div>
                                      <div className="text-[12px] text-slate-500 dark:text-zinc-400 mt-0.5">
                                        {p.subtitle}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="shrink-0">
                                    <ProviderStatusBadge providerId={p.id} />
                                  </div>
                                </div>
                                {(p.id === 'puter' || p.id === 'puter-flux-dev' || p.id === 'puter-sdxl' || p.id === 'puter-dalle-3') && (
                                  <div className="pl-6.5 pt-1" onClick={(e) => e.stopPropagation()}>
                                    <PuterAccountButton inline={true} />
                                  </div>
                                )}
                                {p.id === 'pollinations-sana' && selected && (
                                  <div className="pl-0 sm:pl-6.5 pt-1" onClick={(e) => e.stopPropagation()}>
                                    <PollinationsImagePanel />
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* General → Song Generations */}
                    {expandedSection === 'engine' && generalSubSection === 'songs' && (
                      <div className="p-4 sm:p-5">
                        <MusicGenerationPanel
                          onOpenEnvironment={() => setGeneralSubSection("environment")}
                          onOpenMusicStudio={() => setIsMusicStudioOpen(true)}
                        />
                      </div>
                    )}

                    {/* General → Video Generations */}
                    {expandedSection === 'engine' && generalSubSection === 'videos' && (
                      <div className="p-4 sm:p-5 flex flex-col gap-3">
                        <p className="text-[12px] text-slate-500 dark:text-zinc-400">
                          Choose a provider for AI video clips (5–8s) and synced audio.
                        </p>
                        <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07] rounded-2xl border border-black/[0.07] dark:border-white/[0.08] overflow-hidden">
                          {[
                            {
                              id: "auto",
                              name: "Auto Smart Routing",
                              meta: "Recommended",
                              subtitle: "Automatically picks your ready Puter, Pollinations, or FLUX 3 video engine.",
                              badgeId: "auto",
                            },
                            {
                              id: "flux-3-video",
                              name: "FLUX 3 Video & Audio",
                              meta: "5–8s",
                              subtitle: "Dedicated FLUX 3 short-clip video and audio generation engine.",
                              badgeId: "flux-3-video",
                            },
                            {
                              id: "puter",
                              name: "Puter AI · Video & Music",
                              meta: "Puter.js",
                              subtitle: "Generates 5–8s video via your connected Puter account.",
                              badgeId: "puter-video",
                            },
                            {
                              id: "pollinations",
                              name: "Pollinations AI · Wan / Veo / Seedance",
                              meta: "API key optional",
                              subtitle: "Generates 5–8s clips using Pollinations video models.",
                              badgeId: "pollinations-video",
                            },
                          ].map((v) => {
                            const selected = videoApiModel === v.id;
                            return (
                              <div
                                key={v.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => onVideoApiModelChange(v.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    onVideoApiModelChange(v.id);
                                  }
                                }}
                                className={`p-3.5 flex flex-col gap-1.5 transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-slate-900/[0.04] dark:bg-white/[0.06]'
                                    : 'hover:bg-black/[0.02] dark:hover:bg-white/[0.03]'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <div
                                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                        selected
                                          ? 'bg-slate-900 border-slate-900 text-white dark:bg-white dark:border-white dark:text-slate-950'
                                          : 'border-black/[0.2] dark:border-white/[0.22]'
                                      }`}
                                    >
                                      {selected && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
                                    </div>
                                    <div className="min-w-0">
                                      <div className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                                        {v.name}
                                        <span className="ml-2 text-[11px] font-normal text-slate-400 dark:text-zinc-500">
                                          · {v.meta}
                                        </span>
                                      </div>
                                      <div className="text-[12px] text-slate-500 dark:text-zinc-400 mt-0.5">
                                        {v.subtitle}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="shrink-0">
                                    <ProviderStatusBadge providerId={v.badgeId} />
                                  </div>
                                </div>
                                {v.id === 'puter' && (
                                  <div className="pl-6.5 pt-1" onClick={(e) => e.stopPropagation()}>
                                    <PuterAccountButton inline={!selected} mode="video" />
                                  </div>
                                )}
                                {v.id === 'pollinations' && (
                                  <div className="pl-6.5 pt-1" onClick={(e) => e.stopPropagation()}>
                                    <PollinationsVideoKeyConfig inline={!selected} />
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* General → Environment (Secret API keys) */}
                    {expandedSection === 'engine' && generalSubSection === 'environment' && (
                      <div className="p-4 sm:p-5">
                        <EnvironmentSecretsPanel />
                      </div>
                    )}
                  </div>

              {/* 1. Accent Color */}
              <div className={`rounded-[28px] bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.08] overflow-hidden shadow-[0_2px_18px_rgba(0,0,0,0.04)] p-2 ${expandedSection === 'accent' ? 'block' : 'hidden'}`}>
                <button onClick={() => toggleSection('accent')} className="hidden">
                  <div className="flex items-center gap-3">
                    <Palette className="w-5 h-5 text-premium-blue" />
                    <span className="font-medium text-[15px]">1. Accent Color</span>
                  </div>
                  <ChevronDown className={`w-5 h-5 transition-transform ${expandedSection === 'accent' ? 'rotate-180' : ''}`} />
                </button>
                {expandedSection === 'accent' && (
                  <div className="p-4 pt-0 flex flex-wrap gap-3">
                    {(
                      ["blue", "purple", "green", "orange", "rose", "cyan", "yellow", "rgb"] as const
                    ).map((color) => (
                      <button
                        key={color}
                        onClick={() => onAccentChange(color)}
                        className={`w-10 h-10 rounded-full border-2 transition-all cursor-pointer ${currentAccent === color ? "scale-110 border-white ring-4 ring-white/10" : "border-transparent opacity-60 hover:opacity-100"}`}
                        style={{
                          backgroundColor:
                            color === "blue" ? "#3b82f6" :
                            color === "purple" ? "#a855f7" :
                            color === "green" ? "#10b981" :
                            color === "orange" ? "#f97316" :
                            color === "rose" ? "#f43f5e" :
                            color === "cyan" ? "#06b6d4" :
                            color === "yellow" ? "#eab308" : "transparent",
                          backgroundImage: color === "rgb" ? "linear-gradient(to right, #1e3a8a, #ec4899, #eab308)" : undefined
                        }}
                      />
                    ))}

                    <div className="pt-2">
                      <h4 className="text-xs font-semibold text-premium-text-dim uppercase tracking-wider mb-1">Adi Astra 3D Ultra Engine</h4>
                      <p className="text-[10px] text-premium-text-dim mb-2 leading-relaxed">Engine ID: <code className="text-premium-blue">adi-astra-3d-ultra</code> · Multi-tool Gemini 3D pipeline (Planner, Procedural, Geometry Builder, Blender bpy, Texture Studio, Mesh Inspector &amp; Repair, Cloud AI).</p>

                      <button onClick={() => onThreeDGenerationEngineChange('auto')} className={`w-full text-left px-3 py-3 rounded-lg flex flex-col gap-1 transition-colors relative overflow-hidden ${threeDGenerationEngine === 'auto' ? 'bg-premium-blue/10 border border-premium-blue' : 'hover:bg-premium-border/50 border border-transparent'}`}>
                        <div className="flex items-center justify-between">
                          <span className={`font-bold ${threeDGenerationEngine === 'auto' ? 'text-premium-blue' : 'text-premium-text'}`}>Automatic 3D (Gemini Multi-Tool Router)</span>
                          {threeDGenerationEngine === 'auto' && <span className="text-[10px] font-bold text-green-500 bg-green-500/10 px-2 py-0.5 rounded-full">Active</span>}
                        </div>
                        <span className="text-[10px] text-premium-text-dim">Selects $0 local Gemini multi-tool synthesis when viable or routes to cloud AI when needed.</span>
                      </button>

                      <button onClick={() => onThreeDGenerationEngineChange('gemini-procedural')} className={`w-full text-left px-3 py-3 rounded-lg flex flex-col gap-1 transition-colors relative overflow-hidden mt-2 ${threeDGenerationEngine === 'gemini-procedural' ? 'bg-premium-blue/10 border border-premium-blue' : 'hover:bg-premium-border/50 border border-transparent'}`}>
                        <div className="flex items-center justify-between">
                          <span className={`font-bold ${threeDGenerationEngine === 'gemini-procedural' ? 'text-premium-blue' : 'text-premium-text'}`}>Gemini Procedural 3D ($0 Local Multi-Tool)</span>
                          {threeDGenerationEngine === 'gemini-procedural' && <span className="text-[10px] font-bold text-green-500 bg-green-500/10 px-2 py-0.5 rounded-full">Active</span>}
                        </div>
                        <span className="text-[10px] text-premium-text-dim">Planner + Geometry Builder + Procedural PBR + Mesh Inspector &amp; Auto-Repair.</span>
                      </button>

                      <button onClick={() => onThreeDGenerationEngineChange('gemini-blender')} className={`w-full text-left px-3 py-3 rounded-lg flex flex-col gap-1 transition-colors relative overflow-hidden mt-2 ${threeDGenerationEngine === 'gemini-blender' ? 'bg-premium-blue/10 border border-premium-blue' : 'hover:bg-premium-border/50 border border-transparent'}`}>
                        <div className="flex items-center justify-between">
                          <span className={`font-bold ${threeDGenerationEngine === 'gemini-blender' ? 'text-premium-blue' : 'text-premium-text'}`}>Gemini + Blender 3D ($0 bpy Script + Mesh)</span>
                          {threeDGenerationEngine === 'gemini-blender' && <span className="text-[10px] font-bold text-green-500 bg-green-500/10 px-2 py-0.5 rounded-full">Active</span>}
                        </div>
                        <span className="text-[10px] text-premium-text-dim">Generates AST-validated Blender Python script + multi-part validated GLB mesh.</span>
                      </button>

                      <button onClick={() => onThreeDGenerationEngineChange('gemini-fal')} className={`w-full text-left px-3 py-3 rounded-lg flex flex-col gap-1 transition-colors relative overflow-hidden mt-2 ${threeDGenerationEngine === 'gemini-fal' || threeDGenerationEngine === 'fal' || threeDGenerationEngine === 'adi3d' ? 'bg-premium-blue/10 border border-premium-blue' : 'hover:bg-premium-border/50 border border-transparent'}`}>
                        <div className="flex items-center justify-between">
                          <span className={`font-bold ${threeDGenerationEngine === 'gemini-fal' || threeDGenerationEngine === 'fal' || threeDGenerationEngine === 'adi3d' ? 'text-premium-blue' : 'text-premium-text'}`}>Gemini + fal.ai 3D (Meshy v6 / Hunyuan3D / Trellis)</span>
                          {(threeDGenerationEngine === 'gemini-fal' || threeDGenerationEngine === 'fal' || threeDGenerationEngine === 'adi3d') && <span className="text-[10px] font-bold text-green-500 bg-green-500/10 px-2 py-0.5 rounded-full">Active</span>}
                        </div>
                        <span className="text-[10px] text-premium-text-dim">Cloud organic &amp; photo-realistic 3D synthesis with Gemini planning.</span>
                      </button>

                      <button onClick={() => onThreeDGenerationEngineChange('gemini-tripo')} className={`w-full text-left px-3 py-3 rounded-lg flex flex-col gap-1 transition-colors relative overflow-hidden mt-2 ${threeDGenerationEngine === 'gemini-tripo' || threeDGenerationEngine === 'tripo' ? 'bg-premium-blue/10 border border-premium-blue' : 'hover:bg-premium-border/50 border border-transparent'}`}>
                        <div className="flex items-center justify-between">
                          <span className={`font-bold ${threeDGenerationEngine === 'gemini-tripo' || threeDGenerationEngine === 'tripo' ? 'text-premium-blue' : 'text-premium-text'}`}>Gemini + Tripo 3D (Tripo V3.1 PBR Cloud)</span>
                          {(threeDGenerationEngine === 'gemini-tripo' || threeDGenerationEngine === 'tripo') && <span className="text-[10px] font-bold text-green-500 bg-green-500/10 px-2 py-0.5 rounded-full">Active</span>}
                        </div>
                        <span className="text-[10px] text-premium-text-dim">Cloud Tripo V3.1 PBR mesh engine + multi-view &amp; remesh enhancement.</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Appearance (Light, Dark, System Default + Text Color) */}
              <div className={`rounded-[28px] bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.08] overflow-hidden shadow-[0_2px_18px_rgba(0,0,0,0.04)] p-2 ${expandedSection === 'appearance' ? 'block' : 'hidden'}`}>
                <button
                  type="button"
                  onClick={() => toggleSection('appearance')}
                  className="hidden"
                >
                  <div className="flex items-center gap-3">
                    {currentTheme === "light" ? (
                      <Sun className="w-5 h-5 text-premium-blue" />
                    ) : currentTheme === "dark" ? (
                      <Moon className="w-5 h-5 text-premium-blue" />
                    ) : (
                      <Monitor className="w-5 h-5 text-premium-blue" />
                    )}
                    <span className="font-medium text-[15px]">2. Appearance</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-premium-blue font-semibold px-2 py-0.5 rounded-full bg-premium-blue/10 border border-premium-blue/20 capitalize">
                      {currentTheme === "system" ? "System Default" : currentTheme}
                    </span>
                    <ChevronDown className={`w-5 h-5 transition-transform ${expandedSection === 'appearance' ? 'rotate-180' : ''}`} />
                  </div>
                </button>
                {expandedSection === 'appearance' && (
                  <div className="p-4 pt-0 flex flex-col gap-5 border-t border-premium-border/40 mt-1">
                    {/* Theme Mode */}
                    <div className="pt-3">
                      <h4 className="text-xs font-semibold text-premium-text-dim uppercase tracking-wider mb-2.5">
                        Theme Mode
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {([
                          { id: "light" as const, label: "Light", desc: "Bright & clean surface", Icon: Sun },
                          { id: "dark" as const, label: "Dark", desc: "Low-glare dark interface", Icon: Moon },
                          { id: "system" as const, label: "System Default", desc: "Matches device setting", Icon: Monitor },
                        ]).map((mode) => {
                          const isActive = currentTheme === mode.id;
                          const ModeIcon = mode.Icon;
                          return (
                            <button
                              key={mode.id}
                              type="button"
                              onClick={() => onThemeChange(mode.id)}
                              className={`text-left p-3 rounded-xl border transition-all cursor-pointer flex items-center sm:flex-col sm:items-start gap-3 sm:gap-2 ${
                                isActive
                                  ? "bg-premium-blue/15 border-premium-blue text-premium-blue shadow-sm"
                                  : "bg-premium-dark/30 border-premium-border/60 hover:bg-premium-border/40 text-premium-text"
                              }`}
                            >
                              <div className="flex items-center justify-between w-auto sm:w-full">
                                <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                                  isActive ? "bg-premium-blue text-white" : "bg-premium-surface border border-premium-border/60 text-premium-text-dim"
                                }`}>
                                  <ModeIcon className="w-4 h-4" />
                                </div>
                                {isActive && <Check className="w-4 h-4 text-premium-blue hidden sm:block" />}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className={`text-sm font-semibold ${isActive ? "text-premium-blue" : "text-premium-text"}`}>
                                  {mode.label}
                                </div>
                                <div className="text-[11px] text-premium-text-dim leading-snug">
                                  {mode.desc}
                                </div>
                              </div>
                              {isActive && <Check className="w-4 h-4 text-premium-blue sm:hidden shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Text Color Option */}
                    <div className="pt-3 border-t border-premium-border/40">
                      <div className="flex items-center gap-2 mb-2.5">
                        <Type className="w-4 h-4 text-premium-blue" />
                        <h4 className="text-xs font-semibold text-premium-text-dim uppercase tracking-wider">
                          Text Color
                        </h4>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {["White", "Light Gray", "Silver", "Soft Blue", "Soft Green"].map((tColor) => (
                          <button
                            key={tColor}
                            type="button"
                            onClick={() => onTextColorChange(tColor)}
                            className={`px-3 py-1.5 rounded-lg text-sm transition-colors border cursor-pointer ${
                              textColor === tColor
                                ? "bg-premium-blue/20 border-premium-blue text-premium-blue font-semibold"
                                : "bg-transparent border-premium-border/50 hover:border-premium-border text-premium-text"
                            }`}
                          >
                            {tColor}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Language */}
              <div className={`rounded-[28px] bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.08] overflow-hidden shadow-[0_2px_18px_rgba(0,0,0,0.04)] p-2 ${expandedSection === 'lang' ? 'block' : 'hidden'}`}>
                <button
                  type="button"
                  onClick={() => toggleSection('lang')}
                  className="hidden"
                >
                  <div className="flex items-center gap-3">
                    <Globe className="w-5 h-5 text-premium-blue" />
                    <span className="font-medium text-[15px]">3. Language</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-premium-blue font-semibold px-2 py-0.5 rounded-full bg-premium-blue/10 border border-premium-blue/20">
                      {formatLanguageDisplay(language)}
                    </span>
                    <ChevronDown className={`w-5 h-5 transition-transform duration-200 ${expandedSection === 'lang' ? 'rotate-180' : ''}`} />
                  </div>
                </button>
                {expandedSection === 'lang' && (
                  <div className="p-4 pt-0 flex flex-col gap-2">
                    <AnimatePresence mode="wait">
                      {inIndianSubmenu ? (
                        <motion.div
                          key="indian-submenu"
                          initial={{ opacity: 0, x: 20 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -20 }}
                          transition={{ duration: 0.18 }}
                          className="flex flex-col gap-2"
                        >
                          {/* Submenu Header with Back Button */}
                          <div className="flex items-center justify-between pb-2 mb-1 border-b border-premium-border/40">
                            <button
                              type="button"
                              onClick={() => {
                                setInIndianSubmenu(false);
                                setIndianLangSearch('');
                              }}
                              className="flex items-center gap-2 text-sm font-semibold text-premium-text hover:text-premium-blue transition-colors group p-1 -ml-1 rounded-md"
                            >
                              <ArrowLeft className="w-4 h-4 text-premium-text-dim group-hover:text-premium-blue transition-colors" />
                              <span>Indian Languages</span>
                            </button>
                            <span className="text-[11px] font-medium text-premium-text-dim px-2 py-0.5 rounded-full bg-black/20 border border-premium-border/30">
                              22 Official Languages
                            </span>
                          </div>

                          {/* Indian Languages Search */}
                          <div className="relative mb-1">
                            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-premium-text-dim" />
                            <input
                              type="text"
                              placeholder="Search languages..."
                              value={indianLangSearch}
                              onChange={(e) => setIndianLangSearch(e.target.value)}
                              className="w-full bg-black/20 border border-premium-border/50 rounded-lg py-2 pl-9 pr-3 text-sm text-premium-text placeholder:text-premium-text-dim focus:outline-none focus:border-premium-blue transition-colors"
                              autoFocus
                            />
                          </div>

                          {/* Indian Languages List */}
                          <div className="flex flex-col gap-1 max-h-64 overflow-y-auto custom-scrollbar pr-1">
                            {INDIAN_LANGUAGES
                              .filter(l => matchesLanguageSearch(l, indianLangSearch))
                              .map((l) => {
                                const isActive = language === l.id || language === l.name;
                                return (
                                  <button
                                    key={l.id}
                                    onClick={() => onLanguageChange(l.id)}
                                    className={`text-left px-3 py-2.5 rounded-lg text-sm flex items-center justify-between transition-colors ${
                                      isActive
                                        ? 'bg-premium-blue/20 text-premium-blue font-bold border border-premium-blue/30'
                                        : 'hover:bg-premium-border/50 text-premium-text border border-transparent'
                                    }`}
                                  >
                                    <div className="flex items-center gap-3">
                                      <span className="font-medium text-base tracking-wide min-w-[5.5rem]">
                                        {l.native}
                                      </span>
                                      <span className={`text-sm ${isActive ? 'text-premium-blue font-semibold' : 'text-premium-text'}`}>
                                        {l.name}
                                      </span>
                                    </div>
                                    {isActive && <Check className="w-4 h-4 text-premium-blue flex-shrink-0 ml-2" />}
                                  </button>
                                );
                              })}
                            {INDIAN_LANGUAGES.filter(l => matchesLanguageSearch(l, indianLangSearch)).length === 0 && (
                              <div className="p-4 text-center text-xs text-premium-text-dim">
                                No Indian languages matching "{indianLangSearch}"
                              </div>
                            )}
                          </div>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="main-languages"
                          initial={{ opacity: 0, x: -20 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: 20 }}
                          transition={{ duration: 0.18 }}
                          className="flex flex-col gap-2"
                        >
                          {/* Search Input for Main Menu */}
                          <div className="relative mb-1">
                            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-premium-text-dim" />
                            <input
                              type="text"
                              placeholder="Search languages..."
                              value={langSearch}
                              onChange={(e) => setLangSearch(e.target.value)}
                              className="w-full bg-black/20 border border-premium-border/50 rounded-lg py-2 pl-9 pr-3 text-sm text-premium-text placeholder:text-premium-text-dim focus:outline-none focus:border-premium-blue transition-colors"
                            />
                          </div>

                          <div className="flex flex-col gap-1 max-h-64 overflow-y-auto custom-scrollbar pr-1">
                            {/* 1. Auto */}
                            {(!langSearch || matchesLanguageSearch(AUTO_LANGUAGE, langSearch)) && (
                              (() => {
                                const isActive = language === "Auto Detect" || language === "Auto detect option" || language === "Auto";
                                return (
                                  <button
                                    onClick={() => onLanguageChange("Auto Detect")}
                                    className={`text-left px-3 py-2.5 rounded-lg text-sm flex items-center justify-between transition-colors ${
                                      isActive
                                        ? 'bg-premium-blue/20 text-premium-blue font-bold border border-premium-blue/30'
                                        : 'hover:bg-premium-border/50 text-premium-text border border-transparent'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2.5">
                                      <span className="text-base">{AUTO_LANGUAGE.emoji}</span>
                                      <span className="font-semibold">{AUTO_LANGUAGE.name}</span>
                                      <span className={`text-xs ${isActive ? 'text-premium-blue/80' : 'text-premium-text-dim'}`}>
                                        ({AUTO_LANGUAGE.native})
                                      </span>
                                    </div>
                                    {isActive && <Check className="w-4 h-4 text-premium-blue flex-shrink-0" />}
                                  </button>
                                );
                              })()
                            )}

                            {/* 2. Indian Languages Category / Submenu */}
                            {(!langSearch || 'indian languages'.includes(langSearch.toLowerCase()) || INDIAN_LANGUAGES.some(l => matchesLanguageSearch(l, langSearch))) && (
                              (() => {
                                const activeIndianLang = INDIAN_LANGUAGES.find(l => l.id === language || l.name === language);
                                return (
                                  <button
                                    onClick={() => {
                                      setInIndianSubmenu(true);
                                      if (langSearch && !'indian languages'.includes(langSearch.toLowerCase())) {
                                        setIndianLangSearch(langSearch);
                                      }
                                    }}
                                    className={`text-left px-3 py-2.5 rounded-lg text-sm flex items-center justify-between transition-colors group ${
                                      activeIndianLang
                                        ? 'bg-premium-blue/10 text-premium-text border border-premium-blue/30 hover:bg-premium-blue/15'
                                        : 'hover:bg-premium-border/50 text-premium-text border border-transparent'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2.5">
                                      <span className="text-base">🇮🇳</span>
                                      <div className="flex flex-col">
                                        <span className="font-semibold">Indian Languages</span>
                                        <span className="text-[11px] text-premium-text-dim">
                                          22 official languages (हिन्दी, தமிழ், বাংলা, etc.)
                                        </span>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                      {activeIndianLang && (
                                        <span className="text-xs bg-premium-blue/20 text-premium-blue font-bold px-2 py-0.5 rounded-full">
                                          {activeIndianLang.native}
                                        </span>
                                      )}
                                      <ChevronRight className="w-4 h-4 text-premium-text-dim group-hover:text-premium-blue group-hover:translate-x-0.5 transition-all" />
                                    </div>
                                  </button>
                                );
                              })()
                            )}

                            {/* 3. English */}
                            {(!langSearch || matchesLanguageSearch(ENGLISH_LANGUAGE, langSearch)) && (
                              (() => {
                                const isActive = language === "English";
                                return (
                                  <button
                                    onClick={() => onLanguageChange("English")}
                                    className={`text-left px-3 py-2.5 rounded-lg text-sm flex items-center justify-between transition-colors ${
                                      isActive
                                        ? 'bg-premium-blue/20 text-premium-blue font-bold border border-premium-blue/30'
                                        : 'hover:bg-premium-border/50 text-premium-text border border-transparent'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2">
                                      <span className="font-semibold">{ENGLISH_LANGUAGE.name}</span>
                                      <span className={`text-xs ${isActive ? 'text-premium-blue/80' : 'text-premium-text-dim'}`}>
                                        ({ENGLISH_LANGUAGE.native})
                                      </span>
                                    </div>
                                    {isActive && <Check className="w-4 h-4 text-premium-blue flex-shrink-0" />}
                                  </button>
                                );
                              })()
                            )}

                            {/* 4. Other Existing Languages */}
                            <div className="my-1 border-t border-premium-border/40" />
                            {OTHER_LANGUAGES
                              .filter(l => matchesLanguageSearch(l, langSearch))
                              .map((l) => {
                                const isActive = language === l.id;
                                return (
                                  <button
                                    key={l.id}
                                    onClick={() => onLanguageChange(l.id)}
                                    className={`text-left px-3 py-2.5 rounded-lg text-sm flex items-center justify-between transition-colors ${
                                      isActive
                                        ? 'bg-premium-blue/20 text-premium-blue font-bold border border-premium-blue/30'
                                        : 'hover:bg-premium-border/50 text-premium-text border border-transparent'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2">
                                      <span>{l.name}</span>
                                      <span className={`text-xs ${isActive ? 'text-premium-blue/80' : 'text-premium-text-dim'}`}>
                                        ({l.native})
                                      </span>
                                    </div>
                                    {isActive && <Check className="w-4 h-4 text-premium-blue flex-shrink-0" />}
                                  </button>
                                );
                              })}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </div>

              {/* 4. Voice — ChatGPT-style Live Orb Voice Picker */}
              {expandedSection === 'voice' && (
                <VoiceSettingsPanel
                  voice={voice}
                  language={language}
                  isDarkMode={isDarkResolved}
                  onVoiceChange={onVoiceChange}
                />
              )}

              {/* 5. Adi AI Models */}
              <div className={`rounded-[28px] bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.08] overflow-hidden shadow-[0_2px_18px_rgba(0,0,0,0.04)] p-2 ${expandedSection === 'model' ? 'block' : 'hidden'}`}>
                <button onClick={() => toggleSection('model')} className="hidden">
                  <div className="flex items-center gap-3">
                    <Brain className="w-5 h-5 text-premium-blue" />
                    <span className="font-medium text-[15px]">5. Adi AI Models</span>
                  </div>
                  <ChevronDown className={`w-5 h-5 transition-transform ${expandedSection === 'model' ? 'rotate-180' : ''}`} />
                </button>
                {expandedSection === 'model' && (
                  <div className="p-4 pt-0 flex flex-col gap-2">
                    {adiEngine === 'adi_ai' ? (
                      <>
                        <button onClick={() => onAdiAstraModelChange?.('auto')} className={`text-left px-3 py-3 rounded-lg flex flex-col gap-1 transition-colors cursor-pointer ${(adiAstraModel || 'auto') === 'auto' ? 'bg-premium-blue/20 border border-premium-blue' : 'hover:bg-premium-border/50 border border-transparent'}`}>
                          <span className={`font-bold ${(adiAstraModel || 'auto') === 'auto' ? 'text-premium-blue' : 'text-premium-text'}`}>Auto</span>
                          <span className="text-xs text-premium-text-dim">Automatically chooses the best Adi Astra model (Lite, Flux, or Pro) for your task.</span>
                        </button>
                        <button onClick={() => onAdiAstraModelChange?.('lite')} className={`text-left px-3 py-3 rounded-lg flex flex-col gap-1 transition-colors cursor-pointer ${adiAstraModel === 'lite' ? 'bg-premium-blue/20 border border-premium-blue' : 'hover:bg-premium-border/50 border border-transparent'}`}>
                          <span className={`font-bold ${adiAstraModel === 'lite' ? 'text-premium-blue' : 'text-premium-text'}`}>Adi Lite</span>
                          <span className="text-xs text-premium-text-dim">Very fast and efficient — ideal for instant answers, summaries, and everyday chat.</span>
                        </button>
                        <button onClick={() => onAdiAstraModelChange?.('flux')} className={`text-left px-3 py-3 rounded-lg flex flex-col gap-1 transition-colors cursor-pointer ${adiAstraModel === 'flux' ? 'bg-premium-blue/20 border border-premium-blue' : 'hover:bg-premium-border/50 border border-transparent'}`}>
                          <span className={`font-bold ${adiAstraModel === 'flux' ? 'text-premium-blue' : 'text-premium-text'}`}>Adi Flux</span>
                          <span className="text-xs text-premium-text-dim">Smart and balanced reasoning — great for general intelligence, coding, web research, and documents.</span>
                        </button>
                        <button onClick={() => onAdiAstraModelChange?.('pro')} className={`text-left px-3 py-3 rounded-lg flex flex-col gap-1 transition-colors cursor-pointer ${adiAstraModel === 'pro' ? 'bg-premium-blue/20 border border-premium-blue' : 'hover:bg-premium-border/50 border border-transparent'}`}>
                          <span className={`font-bold ${adiAstraModel === 'pro' ? 'text-premium-blue' : 'text-premium-text'}`}>Adi Pro</span>
                          <span className="text-xs text-premium-text-dim">Deep reasoning — engineered for complex STEM, mathematics, architecture, and verification.</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <button onClick={() => onModelChange('auto')} className={`text-left px-3 py-3 rounded-lg flex flex-col gap-1 transition-colors cursor-pointer ${selectedModel === 'auto' ? 'bg-premium-blue/20 border border-premium-blue' : 'hover:bg-premium-border/50 border border-transparent'}`}>
                          <span className={`font-bold ${selectedModel === 'auto' ? 'text-premium-blue' : 'text-premium-text'}`}>Auto</span>
                          <span className="text-xs text-premium-text-dim">Automatically chooses the best {adiEngine === 'puter' ? 'Puter' : 'Gemini'} model tier for your task.</span>
                        </button>
                        <button onClick={() => onModelChange('flash')} className={`text-left px-3 py-3 rounded-lg flex flex-col gap-1 transition-colors cursor-pointer ${selectedModel === 'flash' ? 'bg-premium-blue/20 border border-premium-blue' : 'hover:bg-premium-border/50 border border-transparent'}`}>
                          <span className={`font-bold ${selectedModel === 'flash' ? 'text-premium-blue' : 'text-premium-text'}`}>Lite</span>
                          <span className="text-xs text-premium-text-dim">Very fast and efficient for everyday questions, quick answers, and instant creativity.</span>
                        </button>
                        <button onClick={() => onModelChange('standard')} className={`text-left px-3 py-3 rounded-lg flex flex-col gap-1 transition-colors cursor-pointer ${selectedModel === 'standard' ? 'bg-premium-blue/20 border border-premium-blue' : 'hover:bg-premium-border/50 border border-transparent'}`}>
                          <span className={`font-bold ${selectedModel === 'standard' ? 'text-premium-blue' : 'text-premium-text'}`}>Flux</span>
                          <span className="text-xs text-premium-text-dim">Smart and balanced reasoning for deeper understanding, coding, and detailed responses.</span>
                        </button>
                        <button onClick={() => onModelChange('pro')} className={`text-left px-3 py-3 rounded-lg flex flex-col gap-1 transition-colors cursor-pointer ${selectedModel === 'pro' ? 'bg-premium-blue/20 border border-premium-blue' : 'hover:bg-premium-border/50 border border-transparent'}`}>
                          <span className={`font-bold ${selectedModel === 'pro' ? 'text-premium-blue' : 'text-premium-text'}`}>Pro</span>
                          <span className="text-xs text-premium-text-dim">Deep reasoning for complex analysis, expert-level problem-solving, and high-quality results.</span>
                        </button>
                      </>
                    )}

                    <div className="pt-2 border-t border-premium-border/40 mt-1">
                      <button
                        type="button"
                        onClick={() => onThinkingLevelChange?.(thinkingLevel === 'deep' ? 'auto' : 'deep')}
                        className={`w-full text-left p-3 rounded-xl border transition-all flex items-center justify-between gap-3 cursor-pointer ${
                          thinkingLevel === 'deep'
                            ? 'bg-premium-blue/15 border-premium-blue text-premium-blue'
                            : 'bg-premium-dark/40 hover:bg-premium-border/40 border-premium-border/60 text-premium-text'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <Brain className={`w-4 h-4 ${thinkingLevel === 'deep' ? 'text-premium-blue' : 'text-purple-400'}`} />
                          <div>
                            <div className="text-xs font-bold">Deep Thinking</div>
                            <div className="text-[11px] text-premium-text-dim">
                              Uses the highest supported reasoning effort of the selected model
                            </div>
                          </div>
                        </div>
                        <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full shrink-0 ${
                          thinkingLevel === 'deep' ? 'bg-premium-blue text-white' : 'bg-premium-border/60 text-premium-text-dim'
                        }`}>
                          {thinkingLevel === 'deep' ? 'ON' : 'OFF'}
                        </span>
                      </button>
                    </div>

                    <div className="pt-2 border-t border-premium-border/40 mt-1">
                      <button
                        type="button"
                        onClick={handleToggleMemoryEnabled}
                        className={`w-full text-left p-3 rounded-xl border transition-all flex items-center justify-between gap-3 cursor-pointer ${
                          memoryEnabled
                            ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
                            : 'bg-premium-dark/40 hover:bg-premium-border/40 border-premium-border/60 text-premium-text'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <Lock className={`w-4 h-4 ${memoryEnabled ? 'text-emerald-400' : 'text-slate-400'}`} />
                          <div>
                            <div className="text-xs font-bold text-premium-text">Persistent Memory</div>
                            <div className="text-[11px] text-premium-text-dim">
                              Remember preferences & project context across sessions (blocked in Temporary Chat)
                            </div>
                          </div>
                        </div>
                        <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full shrink-0 ${
                          memoryEnabled ? 'bg-emerald-600 text-white' : 'bg-premium-border/60 text-premium-text-dim'
                        }`}>
                          {memoryEnabled ? 'ON' : 'OFF'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Image & Video provider settings now live under General → Image Generations / Video Generations */}
              {/* Notifications & Web Push */}
              <div className={`rounded-[28px] bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.08] overflow-hidden shadow-[0_2px_18px_rgba(0,0,0,0.04)] p-2 ${expandedSection === 'notifications' ? 'block' : 'hidden'}`}>
                <button onClick={() => toggleSection('notifications')} className="hidden">
                  <div className="flex items-center gap-3">
                    <Bell className="w-5 h-5 text-premium-blue" />
                    <span className="font-medium text-[15px]">Notifications</span>
                  </div>
                  <ChevronDown className={`w-5 h-5 transition-transform ${expandedSection === 'notifications' ? 'rotate-180' : ''}`} />
                </button>
                {expandedSection === 'notifications' && (
                  <div className="p-4 pt-0">
                    <NotificationsSettingsPage />
                  </div>
                )}
              </div>

              {/* Supabase Cloud Backend & Storage */}
              <div className={`rounded-[28px] bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.08] overflow-hidden shadow-[0_2px_18px_rgba(0,0,0,0.04)] p-2 ${expandedSection === 'supabase' ? 'block' : 'hidden'}`}>
                <button onClick={() => toggleSection('supabase')} className="hidden">
                  <div className="flex items-center gap-3">
                    <Database className="w-5 h-5 text-emerald-400" />
                    <span className="font-medium text-[15px]">Supabase Backend & Storage</span>
                  </div>
                  <ChevronDown className={`w-5 h-5 transition-transform ${expandedSection === 'supabase' ? 'rotate-180' : ''}`} />
                </button>
                {expandedSection === 'supabase' && (
                  <div className="p-4 pt-0">
                    <SupabaseStatusCard />
                  </div>
                )}
              </div>

              {/* Connected Services — Tripo Studio MCP OAuth */}
              <div className={`rounded-[28px] bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.08] overflow-hidden shadow-[0_2px_18px_rgba(0,0,0,0.04)] p-2 ${expandedSection === 'connected_services' ? 'block' : 'hidden'}`}>
                <button onClick={() => toggleSection('connected_services')} className="hidden">
                  <div className="flex items-center gap-3">
                    <Plug className="w-5 h-5 text-emerald-400" />
                    <span className="font-medium text-[15px]">Connected Services</span>
                  </div>
                  <ChevronDown className={`w-5 h-5 transition-transform ${expandedSection === 'connected_services' ? 'rotate-180' : ''}`} />
                </button>
                {expandedSection === 'connected_services' && (
                  <div className="p-4 pt-0">
                    <TripoStudioSettingsCard />
                  </div>
                )}
              </div>
              <div className={`rounded-[28px] bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.08] overflow-hidden shadow-[0_2px_18px_rgba(0,0,0,0.04)] p-2 ${expandedSection === 'about' ? 'block' : 'hidden'}`}>
                <button onClick={() => toggleSection('about')} className="hidden">
                  <div className="flex items-center gap-3">
                    <Info className="w-5 h-5 text-premium-blue" />
                    <span className="font-medium text-[15px]">8. About</span>
                  </div>
                  <ChevronDown className={`w-5 h-5 transition-transform ${expandedSection === 'about' ? 'rotate-180' : ''}`} />
                </button>
                {expandedSection === 'about' && (
                  <div className="p-4 pt-0 flex flex-col gap-3 text-sm text-premium-text-dim">
                    <div className="flex items-center gap-3 p-3 bg-premium-background/50 rounded-xl border border-premium-border/40 mb-1">
                      <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-blue-500/10 via-purple-500/10 to-pink-500/10 border border-premium-border/60 flex items-center justify-center shrink-0">
                        <AdiLogo state="full" className="w-9 h-9 object-contain drop-shadow" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-bold text-base text-premium-text">{RELEASE_METADATA.appName}</h4>
                          <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-premium-blue/15 text-premium-blue border border-premium-blue/30">v{RELEASE_METADATA.version}</span>
                        </div>
                        <p className="text-xs text-premium-blue font-medium">Advanced Digital Intelligence by {RELEASE_METADATA.publisher}</p>
                      </div>
                    </div>
                    <p className="leading-relaxed">
                      Adi AI is an advanced multimodal artificial intelligence designed to help people with learning, creativity, coding, writing, research, and problem-solving. It provides high-speed conversations, deep reasoning, Interactive Canvas web apps, Adi Codex IDE, image and video generation, web search grounding, real-time live voice &amp; camera interaction, and 3D modeling.
                    </p>
                    <div className="p-3 bg-premium-background/40 rounded-xl border border-premium-border/40 text-xs space-y-1.5">
                      <div className="font-semibold text-premium-text flex items-center gap-1.5">
                        <span>🇮🇳</span> Native Support for All 22 Official Indian Languages:
                      </div>
                      <p className="text-premium-text-dim leading-relaxed">
                        Assamese, Bengali, Bodo, Dogri, Gujarati, Hindi, Kannada, Kashmiri, Konkani, Maithili, Malayalam, Manipuri (Meitei), Marathi, Nepali, Odia, Punjabi, Sanskrit, Santali, Sindhi, Tamil, Telugu, and Urdu — along with Hinglish and Romanized transliteration.
                      </p>
                    </div>
                    <div className="border-t border-premium-border/40 pt-2 text-xs text-premium-text-dim space-y-1">
                      <p><strong className="text-premium-text">Created & Developed by:</strong></p>
                      <div className="flex items-center gap-3 my-2 p-2 rounded-xl bg-premium-background/50 border border-premium-border/40">
                        <img 
                          src="/Adi Studios logo.png" 
                          alt="Adi Studios Logo" 
                          className="w-12 h-12 object-cover rounded-lg shadow-md border border-premium-border/50 flex-shrink-0" 
                        />
                        <div>
                          <p className="text-sm font-semibold text-premium-blue">{RELEASE_METADATA.publisher}</p>
                          <p className="text-xs text-premium-text-dim">{RELEASE_METADATA.company} • Advanced Digital Innovation Studios</p>
                          <p className="text-[11px] font-medium text-pink-400">Imagine • Innovate • Inspire</p>
                        </div>
                      </div>
                      <p className="text-[11px] text-premium-text-dim">Contact: adistudios.ai.1010@gmail.com</p>
                    </div>

                    {/* Collapsible Technical Information (hidden by default) */}
                    <div className="rounded-xl border border-premium-border/50 bg-premium-background/40 overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={showAboutTechnicalInfo}
                        onClick={() => setShowAboutTechnicalInfo((prev) => !prev)}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-premium-text hover:bg-premium-border/30 transition-colors cursor-pointer"
                      >
                        <span>Technical Information</span>
                        <ChevronDown className={`w-4 h-4 transition-transform ${showAboutTechnicalInfo ? 'rotate-180' : ''}`} />
                      </button>
                      {showAboutTechnicalInfo && (
                        <div className="px-3.5 pb-3 pt-2 border-t border-premium-border/40 space-y-1.5 text-xs">
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-premium-text-dim">Application Version</span>
                            <span className="font-mono text-premium-text">{RELEASE_METADATA.version}</span>
                          </div>
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-premium-text-dim">Full Version</span>
                            <span className="font-mono text-premium-text">{RELEASE_METADATA.fullVersion}</span>
                          </div>
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-premium-text-dim">Build Number</span>
                            <span className="font-mono text-premium-text">{RELEASE_METADATA.buildNumber}</span>
                          </div>
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-premium-text-dim">Release ID</span>
                            <span className="font-mono text-[11px] text-premium-text truncate">{RELEASE_METADATA.releaseId}</span>
                          </div>
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-premium-text-dim">Release Channel</span>
                            <span className="text-premium-text">{RELEASE_METADATA.releaseChannel}</span>
                          </div>
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-premium-text-dim">Release Date</span>
                            <span className="font-mono text-premium-text">{RELEASE_METADATA.releaseDate}</span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Collapsible Release History & Changelog */}
                    <div className="rounded-xl border border-premium-border/50 bg-premium-background/40 overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={showAboutReleaseHistory}
                        onClick={() => setShowAboutReleaseHistory((prev) => !prev)}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-premium-text hover:bg-premium-border/30 transition-colors cursor-pointer"
                      >
                        <span>Release History &amp; Changelog</span>
                        <ChevronDown className={`w-4 h-4 transition-transform ${showAboutReleaseHistory ? 'rotate-180' : ''}`} />
                      </button>
                      {showAboutReleaseHistory && (
                        <div className="px-3.5 pb-3 pt-2 border-t border-premium-border/40 divide-y divide-premium-border/40 text-xs">
                          {RELEASE_CHANGELOG.map((entry: ReleaseChangelogEntry) => {
                            const cat = entry.categories;
                            const categoryRows = [
                              { title: 'New features', items: cat?.features },
                              { title: 'Improvements', items: cat?.improvements },
                              { title: 'Bug fixes', items: cat?.bugFixes },
                              { title: 'Security updates', items: cat?.securityUpdates },
                              { title: 'Performance improvements', items: cat?.performanceImprovements },
                            ].filter((group) => group.items && group.items.length > 0);

                            return (
                              <div key={entry.version} className="py-1.5 first:pt-0 last:pb-0">
                                <div className="flex items-center justify-between gap-2">
                                  <div>
                                    <span className={`font-mono font-semibold ${entry.isCurrent ? 'text-premium-blue' : 'text-premium-text'}`}>v{entry.version}</span>
                                    <span className="text-premium-text-dim"> — {entry.label}</span>
                                  </div>
                                  {entry.releaseDate && (
                                    <span className="font-mono text-[11px] text-premium-text-dim">{entry.releaseDate}</span>
                                  )}
                                </div>
                                {categoryRows.length > 0 && (
                                  <div className="mt-1.5 pl-2.5 border-l border-premium-border/50 space-y-1">
                                    {categoryRows.map((group) => (
                                      <div key={group.title}>
                                        <p className="text-[11px] font-semibold text-premium-text">{group.title}</p>
                                        <ul className="space-y-0.5 text-[11px] text-premium-text-dim">
                                          {group.items!.map((item, idx) => (
                                            <li key={idx}>• {item}</li>
                                          ))}
                                        </ul>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <a href="#" onClick={(e) => { e.preventDefault(); setShowNextGenInfo(true); }} className="text-premium-blue hover:underline text-xs mt-1">learn more about next Generations</a>
                  </div>
                )}
              </div>

              {/* 9. Help */}
              <div className={`rounded-[28px] bg-white dark:bg-[#171920] border border-black/[0.06] dark:border-white/[0.08] overflow-hidden shadow-[0_2px_18px_rgba(0,0,0,0.04)] p-2 ${expandedSection === 'help' ? 'block' : 'hidden'}`}>
                <button onClick={() => toggleSection('help')} className="hidden">
                  <div className="flex items-center gap-3">
                    <HelpCircle className="w-5 h-5 text-premium-blue" />
                    <span className="font-medium text-[15px]">9. Help Option</span>
                  </div>
                  <ChevronDown className={`w-5 h-5 transition-transform ${expandedSection === 'help' ? 'rotate-180' : ''}`} />
                </button>
                {expandedSection === 'help' && (
                  <div className="p-4 pt-0 flex flex-col gap-2 text-sm text-premium-text-dim">
                    <p><strong>Instructions for use:</strong></p>
                    <p>• Type your questions in the bottom chat bar.</p>
                    <p>• Use the Plus option to start a new chat session.</p>
                    <p>• Choose the appropriate AI model (Flux, Plus, Pro) depending on the complexity of your task in these settings.</p>
                    <p>• Go to Appearance in Settings or the sidebar to switch between Light, Dark, and System Default mode.</p>
                  </div>
                )}
              </div>

                </div>
              </div>
            </div>

            {/* Bottom pinned ChatGPT-style Search settings pill */}
            {expandedSection === null && (
              <div className="shrink-0 px-4 sm:px-6 pt-2 pb-4 bg-gradient-to-t from-[#f4f4f6] via-[#f4f4f6]/95 to-transparent dark:from-[#0d0e12] dark:via-[#0d0e12]/95 pointer-events-none">
                <div className="max-w-xl mx-auto pointer-events-auto">
                  <div className="relative flex items-center">
                    <Search className="w-[18px] h-[18px] text-slate-400 dark:text-zinc-500 absolute left-4 pointer-events-none" />
                    <input
                      type="search"
                      value={settingsSearch}
                      onChange={(e) => setSettingsSearch(e.target.value)}
                      placeholder="Search settings"
                      aria-label="Search settings"
                      className="w-full h-12 pl-11 pr-4 rounded-full bg-white dark:bg-[#171920] border border-black/[0.07] dark:border-white/10 shadow-[0_4px_20px_rgba(0,0,0,0.06)] text-[15px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 outline-none focus:border-slate-400 dark:focus:border-white/25 transition-colors"
                    />
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}

      {showNextGenInfo && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="w-full max-w-lg bg-premium-surface border border-premium-border/60 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
          >
            <div className="flex items-center justify-between p-4 border-b border-premium-border/60">
              <h2 className="text-lg font-bold text-premium-text">The Next Generation</h2>
              <button onClick={() => setShowNextGenInfo(false)} className="p-1 hover:bg-premium-border/50 rounded-lg transition-colors text-premium-text">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto custom-scrollbar text-sm text-premium-text-dim flex flex-col gap-4">
              <h3 className="font-bold text-premium-text text-base">Adi AI – Advanced Digital Intelligence</h3>
              <p>Welcome to Adi AI (Advanced Digital Intelligence, powered by Artificial Intelligence), a next-generation platform built to redefine the way people create, learn, and innovate. Powered by advanced AI technologies, Adi AI delivers intelligent conversations, powerful coding assistance, creative content generation, image creation, document analysis, language translation, research support, and much more—all in one seamless experience.</p>
              <p>Designed for students, developers, professionals, businesses, and creators, Adi AI combines speed, accuracy, and a modern user experience to help users accomplish more in less time. Whether you're solving complex problems, writing code, designing ideas, or exploring new knowledge, Adi AI adapts to your needs with smart, context-aware assistance.</p>
              <p>With a focus on innovation, reliability, and continuous improvement, Adi AI is built by ADI Studios (Advanced Digital Innovation Studios) to make advanced artificial intelligence accessible to everyone. From everyday tasks to ambitious projects, Adi AI empowers users to think bigger, create faster, and achieve more—making it a trusted companion for the future of AI-powered productivity.</p>
              <p className="font-semibold text-premium-blue">Co powered by Adi 3.5 pro.</p>
            </div>
          </motion.div>
        </div>
      )}

    </AnimatePresence>

    <MusicStudioModal
      isOpen={isMusicStudioOpen}
      onClose={() => setIsMusicStudioOpen(false)}
      onOpenSettings={() => {
        setExpandedSection("engine");
        setGeneralSubSection("environment");
      }}
    />
    </>
  );
}
