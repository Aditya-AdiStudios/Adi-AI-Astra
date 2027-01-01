import React, { useEffect, useState } from "react";
import { Bell, CalendarHeart, MapPin, ShieldCheck, Trash2 } from "lucide-react";
import {
  INDIAN_STATES_AND_UTS,
  OCCASION_CATEGORY_LABELS,
  SUPPORTED_COUNTRIES,
  SUPPORTED_GREETING_LANGUAGES,
  createDefaultGreetingPreferences,
  type DailyConversationCategory,
  type GreetingLanguage,
  type GreetingStyle,
  type LocationPermissionMode,
  type OccasionCategory,
  type UserGreetingPreferences,
} from "../shared/celebrations";
import {
  clearGreetingHistory,
  fetchGreetingPreferences,
  getBrowserTimezone,
  saveGreetingPreferences,
  updateLocationFromBrowser,
  updateManualLocation,
} from "../services/celebrationsClient";

interface CelebrationPreferencesSectionProps {
  userId?: string;
  isDarkMode?: boolean;
}

const COMPANION_LABELS: Record<DailyConversationCategory, string> = {
  daily_greeting: "Morning / daily greetings",
  english_learning: "English conversation & Word of the Day",
  motivation: "Daily motivation",
  education: "Science & history facts / quizzes",
  friendly: "Friendly check-ins",
};

const NOTIF_EVENT_LABELS: Array<{
  key: keyof UserGreetingPreferences["notificationToggles"];
  label: string;
}> = [
  { key: "festival_greetings", label: "Major festival wishes" },
  { key: "national_occasions", label: "National occasions" },
  { key: "international_days", label: "International observances" },
  { key: "upcoming_reminders", label: "Upcoming occasion reminders" },
  { key: "daily_morning", label: "Daily morning greeting" },
  { key: "english_practice", label: "English conversation prompt" },
  { key: "motivation", label: "Daily motivation" },
];

export const CelebrationPreferencesSection: React.FC<CelebrationPreferencesSectionProps> = ({
  userId,
}) => {
  const [prefs, setPrefs] = useState<UserGreetingPreferences>(() =>
    createDefaultGreetingPreferences(getBrowserTimezone())
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [locLoading, setLocLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchGreetingPreferences()
      .then((res) => {
        if (!active) return;
        setPrefs(res.preferences);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [userId]);

  const showStatus = (msg: string) => {
    setErrorMessage(null);
    setStatusMessage(msg);
    window.setTimeout(() => setStatusMessage((prev) => (prev === msg ? null : prev)), 3500);
  };

  const handleSave = async () => {
    if (!userId) {
      setErrorMessage("Please sign in to save your celebration and location preferences.");
      return;
    }
    setSaving(true);
    setErrorMessage(null);
    try {
      const saved = await saveGreetingPreferences(prefs);
      setPrefs(saved.preferences);
      showStatus("Celebration & location preferences saved.");
    } catch (err: any) {
      setErrorMessage(err?.message || "Unable to save preferences.");
    } finally {
      setSaving(false);
    }
  };

  const handleBrowserLocation = async (mode: Exclude<LocationPermissionMode, "disabled">) => {
    if (!userId) {
      setErrorMessage("Please sign in to enable location-based experiences.");
      return;
    }
    setLocLoading(true);
    setErrorMessage(null);
    try {
      const res = await updateLocationFromBrowser(mode);
      setPrefs(res.preferences);
      const label = [res.location.city, res.location.state, res.location.country]
        .filter(Boolean)
        .join(", ");
      showStatus(`Location updated to ${label || res.location.country}. Precise GPS coordinates are never stored.`);
    } catch (err: any) {
      setErrorMessage(
        err?.code === 1
          ? "Location permission was denied. You can choose your country and state manually below."
          : err?.message || "Unable to detect location. Choose your region manually below."
      );
    } finally {
      setLocLoading(false);
    }
  };

  const handleManualLocationSave = async (nextMode: LocationPermissionMode) => {
    if (!userId) {
      setPrefs((p) => ({ ...p, locationMode: nextMode }));
      return;
    }
    setLocLoading(true);
    setErrorMessage(null);
    try {
      const countryObj = SUPPORTED_COUNTRIES.find((c) => c.code === prefs.manualCountryCode);
      const res = await updateManualLocation({
        mode: nextMode,
        countryCode: prefs.manualCountryCode || "IN",
        country: countryObj?.name || prefs.manualCountry || "India",
        state: prefs.manualState || "",
        city: nextMode === "precise" ? prefs.manualCity || "" : "",
      });
      setPrefs(res.preferences);
      showStatus(nextMode === "disabled" ? "Location-based detection disabled." : "Region saved.");
    } catch (err: any) {
      setErrorMessage(err?.message || "Unable to update region.");
    } finally {
      setLocLoading(false);
    }
  };

  const handleClearHistory = async () => {
    if (!userId) return;
    try {
      await clearGreetingHistory();
      showStatus("Greeting history cleared.");
    } catch (err: any) {
      setErrorMessage(err?.message || "Unable to clear greeting history.");
    }
  };

  if (loading) return null;

  return (
    <div className="rounded-3xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-6 sm:p-8 space-y-6">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center shrink-0">
          <CalendarHeart className="w-5 h-5" />
        </div>
        <div>
          <h3 className="text-base sm:text-lg font-bold text-zinc-900 dark:text-zinc-100">
            Location-based Experiences &amp; Daily Companion
          </h3>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1">
            Control regional festivals, daily conversation cards, greeting language, and optional reminders.
          </p>
        </div>
      </div>

      {/* Location mode */}
      <div className="space-y-3 pt-2 border-t border-zinc-200/70 dark:border-zinc-800">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-800 dark:text-zinc-100">
          <MapPin className="w-4 h-4 text-blue-500" />
          <span>Location permission</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {(
            [
              { mode: "disabled", title: "Disabled", desc: "Manual region only" },
              { mode: "approximate", title: "Approximate", desc: "Country & state" },
              { mode: "precise", title: "Precise", desc: "City-level context" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.mode}
              type="button"
              onClick={() => {
                setPrefs((p) => ({ ...p, locationMode: opt.mode }));
                if (opt.mode === "disabled") {
                  void handleManualLocationSave("disabled");
                }
              }}
              className={`min-h-[56px] p-3 rounded-2xl border text-left transition-colors cursor-pointer ${
                prefs.locationMode === opt.mode
                  ? "border-blue-500 bg-blue-500/10 text-zinc-900 dark:text-zinc-100"
                  : "border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 text-zinc-700 dark:text-zinc-300"
              }`}
            >
              <span className="block text-sm font-semibold">{opt.title}</span>
              <span className="block text-xs text-zinc-500 dark:text-zinc-400">{opt.desc}</span>
            </button>
          ))}
        </div>

        {prefs.locationMode !== "disabled" && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={locLoading}
              onClick={() => handleBrowserLocation(prefs.locationMode === "precise" ? "precise" : "approximate")}
              className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {locLoading ? "Detecting..." : "Use current device location"}
            </button>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              Raw GPS coordinates are never saved
            </span>
          </div>
        )}

        {/* Manual fallback region */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
          <label className="block">
            <span className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1">Country</span>
            <select
              value={prefs.manualCountryCode || "IN"}
              onChange={(e) => {
                const code = e.target.value;
                const found = SUPPORTED_COUNTRIES.find((c) => c.code === code);
                setPrefs((p) => ({
                  ...p,
                  manualCountryCode: code,
                  manualCountry: found?.name || code,
                  manualState: code === "IN" ? p.manualState : "",
                }));
              }}
              className="w-full min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs sm:text-sm text-zinc-900 dark:text-zinc-100"
            >
              {SUPPORTED_COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>{c.name}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1">State / Region</span>
            {prefs.manualCountryCode === "IN" ? (
              <select
                value={prefs.manualState || ""}
                onChange={(e) => setPrefs((p) => ({ ...p, manualState: e.target.value }))}
                className="w-full min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs sm:text-sm text-zinc-900 dark:text-zinc-100"
              >
                <option value="">All India</option>
                {INDIAN_STATES_AND_UTS.map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={prefs.manualState || ""}
                onChange={(e) => setPrefs((p) => ({ ...p, manualState: e.target.value }))}
                placeholder="State or province"
                className="w-full min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs sm:text-sm text-zinc-900 dark:text-zinc-100"
              />
            )}
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1">City (optional)</span>
            <input
              type="text"
              value={prefs.manualCity || ""}
              onChange={(e) => setPrefs((p) => ({ ...p, manualCity: e.target.value }))}
              placeholder="e.g. Patna, Chennai"
              className="w-full min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs sm:text-sm text-zinc-900 dark:text-zinc-100"
            />
          </label>
        </div>
      </div>

      {/* Greeting language & style */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-zinc-200/70 dark:border-zinc-800">
        <label className="block">
          <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">Greeting language</span>
          <select
            value={prefs.language}
            onChange={(e) => setPrefs((p) => ({ ...p, language: e.target.value as GreetingLanguage }))}
            className="w-full min-h-[42px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm text-zinc-900 dark:text-zinc-100"
          >
            {SUPPORTED_GREETING_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">Greeting style</span>
          <select
            value={prefs.style}
            onChange={(e) => setPrefs((p) => ({ ...p, style: e.target.value as GreetingStyle }))}
            className="w-full min-h-[42px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm text-zinc-900 dark:text-zinc-100"
          >
            <option value="friendly">Friendly</option>
            <option value="warm_long">Warm &amp; heartfelt</option>
            <option value="short">Short</option>
            <option value="professional">Professional</option>
            <option value="bilingual">Bilingual</option>
          </select>
        </label>
      </div>

      {/* Home card & Occasion categories */}
      <div className="space-y-3 pt-4 border-t border-zinc-200/70 dark:border-zinc-800">
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <span>
            <span className="block text-sm font-semibold text-zinc-800 dark:text-zinc-100">
              Show Daily Companion card on home screen
            </span>
            <span className="block text-xs text-zinc-500 dark:text-zinc-400">
              Displays today&apos;s occasion and friendly conversation starters
            </span>
          </span>
          <input
            type="checkbox"
            checked={prefs.showHomeCompanionCard}
            onChange={(e) => setPrefs((p) => ({ ...p, showHomeCompanionCard: e.target.checked }))}
            className="w-5 h-5 accent-blue-600 cursor-pointer"
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
          {(Object.keys(OCCASION_CATEGORY_LABELS) as OccasionCategory[]).map((cat) => (
            <label
              key={cat}
              className="flex items-center gap-2.5 min-h-[40px] px-3 rounded-xl border border-zinc-200/70 dark:border-zinc-800 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={prefs.occasionCategories[cat] !== false}
                onChange={(e) =>
                  setPrefs((p) => ({
                    ...p,
                    occasionCategories: { ...p.occasionCategories, [cat]: e.target.checked },
                  }))
                }
                className="w-4 h-4 accent-blue-600"
              />
              <span className="text-xs sm:text-sm text-zinc-700 dark:text-zinc-200">
                {OCCASION_CATEGORY_LABELS[cat]}
              </span>
            </label>
          ))}
        </div>

        <p className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 pt-2">
          Daily conversation topics
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {(Object.keys(COMPANION_LABELS) as DailyConversationCategory[]).map((cat) => (
            <label
              key={cat}
              className="flex items-center gap-2.5 min-h-[40px] px-3 rounded-xl border border-zinc-200/70 dark:border-zinc-800 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={prefs.companionCategories[cat] !== false}
                onChange={(e) =>
                  setPrefs((p) => ({
                    ...p,
                    companionCategories: { ...p.companionCategories, [cat]: e.target.checked },
                  }))
                }
                className="w-4 h-4 accent-blue-600"
              />
              <span className="text-xs sm:text-sm text-zinc-700 dark:text-zinc-200">
                {COMPANION_LABELS[cat]}
              </span>
            </label>
          ))}
        </div>
      </div>

      {/* Explicit opt-in notifications */}
      <div className="space-y-3 pt-4 border-t border-zinc-200/70 dark:border-zinc-800">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-800 dark:text-zinc-100">
          <Bell className="w-4 h-4 text-amber-500" />
          <span>Special Celebration Notifications</span>
        </div>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <span>
            <span className="block text-sm font-medium text-zinc-800 dark:text-zinc-100">
              Enable festival &amp; special occasion notifications
            </span>
            <span className="block text-xs text-zinc-500 dark:text-zinc-400">
              Sends wishes for New Year, Makar Sankranti, Holi, Diwali, Chhath Puja, and more (respects quiet hours &amp; DND)
            </span>
          </span>
          <input
            type="checkbox"
            checked={prefs.notificationsEnabled}
            onChange={(e) => setPrefs((p) => ({ ...p, notificationsEnabled: e.target.checked }))}
            className="w-5 h-5 accent-blue-600 cursor-pointer"
          />
        </label>

        {prefs.notificationsEnabled && (
          <div className="space-y-3 pt-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                  Preferred local time
                </span>
                <input
                  type="time"
                  value={prefs.preferredNotificationTime || "08:00"}
                  onChange={(e) =>
                    setPrefs((p) => ({ ...p, preferredNotificationTime: e.target.value }))
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm text-zinc-900 dark:text-zinc-100"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                  Max notifications per day
                </span>
                <select
                  value={prefs.maxDailyNotifications}
                  onChange={(e) =>
                    setPrefs((p) => ({ ...p, maxDailyNotifications: Number(e.target.value) || 2 }))
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm text-zinc-900 dark:text-zinc-100"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>{n} per day</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {NOTIF_EVENT_LABELS.map((item) => (
                <label
                  key={item.key}
                  className="flex items-center gap-2.5 min-h-[38px] px-3 rounded-xl border border-zinc-200/70 dark:border-zinc-800 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(prefs.notificationToggles[item.key])}
                    onChange={(e) =>
                      setPrefs((p) => ({
                        ...p,
                        notificationToggles: {
                          ...p.notificationToggles,
                          [item.key]: e.target.checked,
                        },
                      }))
                    }
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span className="text-xs sm:text-sm text-zinc-700 dark:text-zinc-200">
                    {item.label}
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>

      {statusMessage && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {statusMessage}
        </div>
      )}
      {errorMessage && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs font-medium text-red-700 dark:text-red-300">
          {errorMessage}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-200/70 dark:border-zinc-800">
        {userId ? (
          <button
            type="button"
            onClick={handleClearHistory}
            className="min-h-[40px] px-3.5 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear greeting history</span>
          </button>
        ) : (
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Sign in to save preferences</span>
        )}
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="min-h-[42px] px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50 cursor-pointer"
        >
          {saving ? "Saving..." : "Save Companion Settings"}
        </button>
      </div>
    </div>
  );
};
