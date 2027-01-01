import {
  BASE_OCCASION_DEFINITIONS,
  type OccasionCategory,
  type OccasionDefinition,
  type OccasionRecord,
  type UserLocationContext,
} from "../../shared/celebrations.js";
import { diffDaysBetweenDateKeys } from "./locationContextService.js";

const customOccasionRegistry = new Map<string, OccasionDefinition>();

export function registerOccasionDefinition(def: OccasionDefinition): void {
  if (!def?.id || !def?.name) return;
  customOccasionRegistry.set(def.id, def);
}

export function getAllOccasionDefinitions(): OccasionDefinition[] {
  const map = new Map<string, OccasionDefinition>();
  for (const def of BASE_OCCASION_DEFINITIONS) {
    map.set(def.id, def);
  }
  for (const [id, def] of customOccasionRegistry.entries()) {
    map.set(id, def);
  }
  return Array.from(map.values());
}

function formatDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function computeNthWeekdayDateKey(
  year: number,
  month: number,
  weekday: number,
  nth: number
): string | null {
  if (nth === -1) {
    const lastDay = new Date(Date.UTC(year, month, 0));
    const diff = (lastDay.getUTCDay() - weekday + 7) % 7;
    return formatDateKey(year, month, lastDay.getUTCDate() - diff);
  }
  const firstDay = new Date(Date.UTC(year, month - 1, 1));
  const firstOffset = (weekday - firstDay.getUTCDay() + 7) % 7;
  const day = 1 + firstOffset + (nth - 1) * 7;
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (candidate.getUTCMonth() !== month - 1) return null;
  return formatDateKey(year, month, day);
}

export function isOccasionRelevantToLocation(
  def: { countries: string[]; regions?: string[] },
  location: Pick<UserLocationContext, "countryCode" | "state">
): boolean {
  const countries = Array.isArray(def.countries) && def.countries.length > 0 ? def.countries : ["*"];
  const countryMatch =
    countries.includes("*") ||
    countries.includes("GLOBAL") ||
    (location.countryCode && countries.some((c) => c.toUpperCase() === location.countryCode.toUpperCase()));

  if (!countryMatch) return false;

  if (Array.isArray(def.regions) && def.regions.length > 0) {
    // Show regional festivals specifically matching the user's state/region.
    // If user hasn't picked a state in India, include major pan-India regional festivals only when requested?
    // Better: keep Bihar Diwas in Bihar, Pongal in Tamil Nadu, etc.!
    if (!location.state || !location.state.trim()) {
      return false;
    }
    const target = location.state.trim().toLowerCase();
    return def.regions.some((r) => r.trim().toLowerCase() === target);
  }

  return true;
}

export function formatLocationRelevanceLabel(
  def: { scope: OccasionRecord["scope"]; countries: string[]; regions?: string[] },
  location: Pick<UserLocationContext, "country" | "state">
): string {
  if (def.scope === "international" || def.countries.includes("*")) return "Worldwide";
  if (Array.isArray(def.regions) && def.regions.length > 0) {
    const matched = location.state
      ? def.regions.find((r) => r.toLowerCase() === location.state.toLowerCase())
      : undefined;
    if (matched) return `${matched}, ${location.country || "India"}`;
    return `${def.regions.slice(0, 2).join(", ")}`;
  }
  return location.country || def.countries[0] || "National";
}

export function buildDeterministicOccasionsForWindow(params: {
  todayKey: string;
  windowDays: number;
  location: UserLocationContext;
  enabledCategories?: Partial<Record<OccasionCategory, boolean>>;
}): OccasionRecord[] {
  const [startYear] = params.todayKey.split("-").map((n) => parseInt(n, 10));
  const yearsToCheck = [startYear, startYear + 1];
  const defs = getAllOccasionDefinitions();
  const out: OccasionRecord[] = [];
  const nowIso = new Date().toISOString();

  for (const def of defs) {
    if (def.dateMode === "lunar_discovery") continue;
    if (params.enabledCategories && params.enabledCategories[def.category] === false) continue;
    if (!isOccasionRelevantToLocation(def, params.location)) continue;

    for (const year of yearsToCheck) {
      let dateKey: string | null = null;
      if (def.dateMode === "fixed" && def.month && def.day) {
        dateKey = formatDateKey(year, def.month, def.day);
      } else if (def.dateMode === "nth_weekday" && def.month && def.weekday !== undefined && def.nth !== undefined) {
        dateKey = computeNthWeekdayDateKey(year, def.month, def.weekday, def.nth);
      }
      if (!dateKey) continue;

      const countdown = diffDaysBetweenDateKeys(params.todayKey, dateKey);
      if (countdown < 0 || countdown > params.windowDays) continue;

      const regionalNote =
        params.location.state && def.regionalDateNotes
          ? Object.entries(def.regionalDateNotes).find(
              ([k]) => k.toLowerCase() === params.location.state.toLowerCase()
            )?.[1]
          : undefined;

      out.push({
        id: `${def.id}_${dateKey}`,
        definitionId: def.id,
        name: def.name,
        emoji: def.emoji,
        date: dateKey,
        year,
        category: def.category,
        scope: def.scope,
        countries: def.countries,
        regions: def.regions || [],
        locationRelevance: formatLocationRelevanceLabel(def, params.location),
        shortDescription: def.shortDescription,
        confidence: "confirmed",
        isMoonDependent: Boolean(def.isMoonDependent),
        isMajorFestival: Boolean(def.isMajorFestival),
        regionalNote,
        countdownDays: countdown,
        sources: [
          {
            title: "Adi AI Standard Calendar Rules",
            url: "",
            domain: "calendar-rule",
            trustTier: "builtin",
          },
        ],
        verifiedAt: nowIso,
        discoveredVia: "calendar_rule",
      });
    }
  }

  return out.sort((a, b) => a.countdownDays - b.countdownDays || a.name.localeCompare(b.name));
}

export function getLunarFestivalDefinitionsForLocation(location: UserLocationContext): OccasionDefinition[] {
  return getAllOccasionDefinitions().filter(
    (def) => def.dateMode === "lunar_discovery" && isOccasionRelevantToLocation(def, location)
  );
}
