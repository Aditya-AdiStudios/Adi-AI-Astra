import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import {
  BookOpen,
  CalendarHeart,
  Image as ImageIcon,
  MessageCircle,
  Share2,
  Smile,
  Sparkles,
  Sunrise,
  X,
  Check,
  ChevronRight,
} from "lucide-react";
import type {
  CelebrationDashboardPayload,
  DailyConversationCard,
  OccasionRecord,
  UserGreetingPreferences,
} from "../shared/celebrations";
import {
  dismissTodayCompanion,
  fetchCelebrationDashboard,
  formatReadableDate,
  isTodayCompanionDismissed,
} from "../services/celebrationsClient";

interface CelebrationCompanionCardProps {
  userName?: string;
  onStartPrompt: (prompt: string) => void;
  onOpenDashboard?: () => void;
}

function getOccasionHeadline(occ: OccasionRecord): string {
  const lower = occ.name.toLowerCase();
  if (lower.includes("new year")) return `Happy New Year! ${occ.emoji}`;
  if (lower.includes("christmas")) return `Merry Christmas! ${occ.emoji}`;
  if (lower.includes("eid")) return `Eid Mubarak! ${occ.emoji}`;
  if (occ.category === "indian_festival" || occ.category === "regional") {
    return `Happy ${occ.name}! ${occ.emoji}`;
  }
  return `${occ.name} ${occ.emoji}`;
}

function renderCompanionIcon(icon: DailyConversationCard["icon"]) {
  switch (icon) {
    case "chat":
      return <MessageCircle className="w-[18px] h-[18px]" />;
    case "sun":
      return <Sunrise className="w-[18px] h-[18px]" />;
    case "book":
      return <BookOpen className="w-[18px] h-[18px]" />;
    case "smile":
      return <Smile className="w-[18px] h-[18px]" />;
    default:
      return <Sparkles className="w-[18px] h-[18px]" />;
  }
}

export const CelebrationCompanionCard: React.FC<CelebrationCompanionCardProps> = ({
  userName,
  onStartPrompt,
  onOpenDashboard,
}) => {
  const [data, setData] = useState<(CelebrationDashboardPayload & { preferences: UserGreetingPreferences }) | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchCelebrationDashboard({ days: 7, userName })
      .then((res) => {
        if (!active) return;
        if (!res.preferences.enabled || !res.preferences.showHomeCompanionCard) {
          setDismissed(true);
          return;
        }
        if (isTodayCompanionDismissed(res.dateKey)) {
          setDismissed(true);
          return;
        }
        setData(res);
      })
      .catch(() => {
        // Silent fail so the chat welcome screen stays calm and uncluttered
      });
    return () => {
      active = false;
    };
  }, [userName]);

  if (dismissed || !data) return null;

  const primaryOccasion = data.todayOccasions[0] || null;
  const companionRows = data.companionCards.slice(0, 2);

  if (!primaryOccasion && companionRows.length === 0) return null;

  const firstName = String(userName || "").trim().split(/\s+/)[0] || "";

  const handleDismiss = () => {
    dismissTodayCompanion(data.dateKey);
    setDismissed(true);
  };

  const handleShareOccasion = async (occ: OccasionRecord) => {
    const shareText = `${getOccasionHeadline(occ)} Wishing you a wonderful ${occ.name} filled with happiness, peace, and new opportunities!`;
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({ title: occ.name, text: shareText });
        return;
      }
      await navigator.clipboard?.writeText(shareText);
      setCopiedId(occ.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === occ.id ? null : prev)), 2000);
    } catch {}
  };

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: "easeOut" }}
      aria-label="Adi AI Daily Companion"
      className="w-full max-w-xl mx-auto mt-4 rounded-3xl border border-zinc-200/80 dark:border-zinc-800/90 bg-white/85 dark:bg-zinc-900/75 backdrop-blur-sm p-4 sm:p-5 text-left shadow-sm"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 mb-3.5">
        <span className="text-sm font-semibold tracking-tight text-zinc-800 dark:text-zinc-100">
          Adi AI — Daily Companion
        </span>
        <div className="flex items-center gap-1">
          {onOpenDashboard && (
            <button
              type="button"
              onClick={onOpenDashboard}
              className="min-h-[36px] px-2.5 rounded-xl text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 transition-colors inline-flex items-center gap-0.5 cursor-pointer"
            >
              <span>Calendar</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Hide daily companion for today"
            title="Hide for today"
            className="w-9 h-9 rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Today's special occasion highlight */}
      {primaryOccasion && (
        <div className="rounded-2xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200/60 dark:border-zinc-700/50 p-4 mb-4">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-zinc-800 dark:text-zinc-100 mb-1.5">
            <CalendarHeart className="w-4 h-4 text-amber-500 shrink-0" />
            <span>Today&apos;s special occasion</span>
          </div>

          <h4 className="text-xl sm:text-2xl font-bold tracking-tight bg-gradient-to-r from-amber-600 via-amber-500 to-orange-500 dark:from-amber-300 dark:via-amber-400 dark:to-orange-400 bg-clip-text text-transparent leading-snug mb-1.5">
            {getOccasionHeadline(primaryOccasion)}
          </h4>

          <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
            {firstName
              ? `Wishing you a wonderful day, ${firstName}! ${primaryOccasion.shortDescription}`
              : primaryOccasion.shortDescription}
          </p>

          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-2.5">
            Personalized greeting · {formatReadableDate(primaryOccasion.date)} · {primaryOccasion.locationRelevance}
            {primaryOccasion.confidence === "tentative" ? " · Tentative (moon-dependent)" : ""}
          </p>

          <div className="flex flex-wrap items-center gap-2 mt-3.5 pt-3 border-t border-zinc-200/70 dark:border-zinc-700/50">
            <button
              type="button"
              onClick={() =>
                onStartPrompt(
                  `Happy ${primaryOccasion.name}! Let's celebrate together — write a warm personalized greeting for ${firstName || "me"} and suggest a thoughtful way to celebrate today.`
                )
              }
              className="min-h-[40px] px-3.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
            >
              Generate greeting
            </button>
            <button
              type="button"
              onClick={() =>
                onStartPrompt(
                  `Create a beautiful, tasteful, high-resolution ${primaryOccasion.name} greeting card image with warm festive lighting, authentic motifs, and crisp typography reading "${getOccasionHeadline(primaryOccasion).replace(/[^\w\s!'&.,-]/g, "").trim()}".`
                )
              }
              className="min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>Create image</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onStartPrompt(`Tell me about ${primaryOccasion.name}: its cultural significance, traditions, and how people celebrate it.`)
              }
              className="min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium transition-colors cursor-pointer"
            >
              Learn more
            </button>
            <button
              type="button"
              onClick={() => handleShareOccasion(primaryOccasion)}
              className="min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {copiedId === primaryOccasion.id ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Daily conversation starter rows */}
      {companionRows.length > 0 && (
        <div>
          <p className="text-xs sm:text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-2.5">
            Adi AI can also initiate conversations
          </p>
          <div className="flex flex-col gap-2">
            {companionRows.map((card) => (
              <button
                key={card.id}
                type="button"
                onClick={() => onStartPrompt(card.prompt)}
                className="w-full min-h-[56px] flex items-start gap-3 p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/55 hover:bg-zinc-100 dark:hover:bg-zinc-800 border border-transparent hover:border-zinc-200/80 dark:hover:border-zinc-700/70 transition-colors text-left cursor-pointer group"
              >
                <span className="w-9 h-9 rounded-full bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 flex items-center justify-center shrink-0 mt-0.5">
                  {renderCompanionIcon(card.icon)}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
                    {card.title}
                  </span>
                  <span className="block text-xs sm:text-sm text-zinc-600 dark:text-zinc-400 leading-snug mt-0.5 line-clamp-2">
                    {card.subtitle}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </motion.section>
  );
};
