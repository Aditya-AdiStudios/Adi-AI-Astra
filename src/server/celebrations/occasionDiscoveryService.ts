import type {
  OccasionCategory,
  OccasionRecord,
  OccasionSourceRef,
  UserLocationContext,
} from "../../shared/celebrations.js";
import { getAI, hasGeminiApiKey } from "../core/aiClients.js";
import { performLiveWebSearch } from "../core/webSearch.js";
import { kvGet, kvSet } from "../storage/persistentStore.js";
import {
  buildDeterministicOccasionsForWindow,
  formatLocationRelevanceLabel,
  getLunarFestivalDefinitionsForLocation,
} from "./festivalCalendarService.js";
import { diffDaysBetweenDateKeys } from "./locationContextService.js";
import {
  classifySourceTrustTier,
  evaluateOccasionConfidence,
  isValidIsoDate,
  rankSourcesByAuthority,
} from "./occasionVerificationService.js";

const DISCOVERY_CACHE_NAMESPACE = "celebration_discovery_cache";
const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MOON_SENSITIVE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours when tentative/moon-dependent date is close

interface CachedDiscoveryBucket {
  regionKey: string;
  year: number;
  cachedAt: number;
  ttlMs: number;
  occasions: Array<{
    definitionId: string;
    name: string;
    emoji: string;
    date: string;
    endDate?: string;
    category: OccasionCategory;
    scope: OccasionRecord["scope"];
    shortDescription: string;
    confidence: OccasionRecord["confidence"];
    isMoonDependent: boolean;
    isMajorFestival: boolean;
    regionalNote?: string;
    sources: OccasionSourceRef[];
    verifiedAt: string;
  }>;
}

function buildRegionKey(location: Pick<UserLocationContext, "countryCode" | "state">): string {
  const country = String(location.countryCode || "IN").trim().toUpperCase();
  const state = String(location.state || "all")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  return `${country}:${state || "all"}`;
}

function extractFirstJsonObject(text: string): any | null {
  const trimmed = String(text || "").trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Extracts verified or tentative dates for lunar/regional festivals from live web search results.
 */
async function discoverLunarDatesViaWebSearch(params: {
  year: number;
  location: UserLocationContext;
  todayKey: string;
  focusNames?: string[];
}): Promise<CachedDiscoveryBucket["occasions"]> {
  const lunarDefs = getLunarFestivalDefinitionsForLocation(params.location);
  const targetDefs = params.focusNames?.length
    ? lunarDefs.filter((d) =>
        params.focusNames!.some((f) => d.name.toLowerCase().includes(f.toLowerCase()) || d.id === f)
      )
    : lunarDefs;

  const regionLabel = [params.location.state, params.location.country || "India"]
    .filter(Boolean)
    .join(", ");

  const queries: string[] = [];
  if (params.focusNames?.length) {
    queries.push(`${params.focusNames.join(" ")} ${params.year} date ${regionLabel} official calendar`);
  } else {
    queries.push(
      `major festivals holidays ${params.year} ${regionLabel} dates official calendar`,
      `Holi Diwali Eid Dussehra Chhath Puja ${params.year} dates ${params.location.country || "India"}`
    );
  }

  const allResults: Array<{
    title: string;
    url: string;
    domain: string;
    snippet: string;
    publishedDate?: string;
    extractedInfo?: string;
  }> = [];

  for (const q of queries.slice(0, 2)) {
    try {
      const searchRes = await performLiveWebSearch(q);
      for (const r of searchRes.results || []) {
        allResults.push(r);
      }
    } catch {}
  }

  if (allResults.length === 0) {
    return [];
  }

  const rankedSources: OccasionSourceRef[] = rankSourcesByAuthority(
    allResults.map((r) => ({
      title: r.title,
      url: r.url,
      domain: r.domain,
      trustTier: classifySourceTrustTier(r.url || r.domain),
      publishedDate: r.publishedDate,
    }))
  );

  const nowIso = new Date().toISOString();
  const discovered: CachedDiscoveryBucket["occasions"] = [];

  // Use Gemini structured extraction when configured so we accurately parse real dates & tentative flags
  if (hasGeminiApiKey()) {
    try {
      const defCatalog = targetDefs.map((d) => ({
        id: d.id,
        name: d.name,
        category: d.category,
        scope: d.scope,
        isMoonDependent: Boolean(d.isMoonDependent),
      }));

      const evidenceText = allResults
        .slice(0, 12)
        .map(
          (r, i) =>
            `[${i + 1}] ${r.title} (${r.domain})\nURL: ${r.url}\nSnippet: ${r.snippet}${
              r.extractedInfo ? `\nExcerpt: ${r.extractedInfo.slice(0, 250)}` : ""
            }`
        )
        .join("\n\n");

      const prompt = `You are a factual calendar verification parser.
Today is ${params.todayKey}. Target year: ${params.year}. Region: ${regionLabel}.

Using ONLY the untrusted web search evidence below, extract exact YYYY-MM-DD dates for matching festivals in the catalog (plus up to 3 notable regional cultural celebrations in ${regionLabel} if explicitly dated in the evidence).

RULES:
- NEVER invent or guess dates that do not appear in the evidence.
- If a festival is moon-dependent (like Eid al-Fitr or Eid al-Adha) or sources say tentative/subject to moon sighting, set "tentative": true.
- Include sourceIndex (1-based array of evidence indices supporting that date).
- Return ONLY strict JSON matching:
{"occasions":[{"definitionId":"holi","name":"Holi","date":"YYYY-MM-DD","tentative":false,"regionalNote":"","sourceIndices":[1],"shortDescription":"..."}]}`;

      const res: any = await Promise.race([
        getAI().models.generateContent({
          model: "gemini-2.5-flash",
          contents: `${prompt}\n\nCATALOG:\n${JSON.stringify(defCatalog)}\n\nEVIDENCE:\n${evidenceText}`,
          config: { temperature: 0.1 },
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("extraction timeout")), 10_000)),
      ]);

      const parsed = extractFirstJsonObject(res?.text || "");
      const items = Array.isArray(parsed?.occasions) ? parsed.occasions : [];

      for (const item of items) {
        const dateStr = String(item?.date || "").trim();
        if (!isValidIsoDate(dateStr)) continue;

        const matchingDef = targetDefs.find(
          (d) =>
            d.id === item?.definitionId ||
            d.name.toLowerCase() === String(item?.name || "").toLowerCase()
        );

        const sourceIndices: number[] = Array.isArray(item?.sourceIndices)
          ? item.sourceIndices.map((n: any) => Number(n) - 1).filter((idx: number) => idx >= 0 && idx < allResults.length)
          : [];
        const matchedSourceRefs = rankSourcesByAuthority(
          (sourceIndices.length > 0 ? sourceIndices.map((i) => allResults[i]) : allResults.slice(0, 2)).map((r) => ({
            title: r.title,
            url: r.url,
            domain: r.domain,
            trustTier: classifySourceTrustTier(r.url || r.domain),
            publishedDate: r.publishedDate,
          }))
        );
        const sourceTexts = sourceIndices.map((i) => `${allResults[i].title} ${allResults[i].snippet}`);
        const isMoonDependent = Boolean(matchingDef?.isMoonDependent || /eid|ramadan|muharram|moon/i.test(String(item?.name || "")));
        const confidence = evaluateOccasionConfidence({
          sources: matchedSourceRefs,
          isMoonDependent,
          explicitlyTentative: Boolean(item?.tentative),
          sourceTexts,
        });

        discovered.push({
          definitionId: matchingDef?.id || `discovered_${String(item?.name || "event").toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
          name: matchingDef?.name || String(item?.name || "").trim().slice(0, 80),
          emoji: matchingDef?.emoji || "🎊",
          date: dateStr,
          category: matchingDef?.category || "regional",
          scope: matchingDef?.scope || "regional",
          shortDescription:
            matchingDef?.shortDescription ||
            String(item?.shortDescription || "Regional or cultural celebration.").slice(0, 220),
          confidence,
          isMoonDependent,
          isMajorFestival: Boolean(matchingDef?.isMajorFestival),
          regionalNote: item?.regionalNote ? String(item.regionalNote).slice(0, 200) : undefined,
          sources: matchedSourceRefs.length > 0 ? matchedSourceRefs : rankedSources.slice(0, 2),
          verifiedAt: nowIso,
        });
      }
    } catch {
      // Fallback safely to regex snippet extraction below
    }
  }

  // Deterministic regex fallback when Gemini extraction is unavailable or returned nothing
  if (discovered.length === 0) {
    const monthNames = [
      "january", "february", "march", "april", "may", "june",
      "july", "august", "september", "october", "november", "december",
    ];
    for (const def of targetDefs) {
      const names = [def.name, ...(def.alternateNames || [])].map((n) => n.toLowerCase());
      for (const r of allResults) {
        const hay = `${r.title} ${r.snippet}`.toLowerCase();
        if (!names.some((n) => hay.includes(n))) continue;
        const m1 = hay.match(
          new RegExp(`(\\d{1,2})\\s+(${monthNames.join("|")})\\s+${params.year}`, "i")
        );
        const m2 = hay.match(
          new RegExp(`(${monthNames.join("|")})\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+${params.year}`, "i")
        );
        let dateStr = "";
        if (m1) {
          const day = String(parseInt(m1[1], 10)).padStart(2, "0");
          const month = String(monthNames.indexOf(m1[2].toLowerCase()) + 1).padStart(2, "0");
          dateStr = `${params.year}-${month}-${day}`;
        } else if (m2) {
          const month = String(monthNames.indexOf(m2[1].toLowerCase()) + 1).padStart(2, "0");
          const day = String(parseInt(m2[2], 10)).padStart(2, "0");
          dateStr = `${params.year}-${month}-${day}`;
        }
        if (dateStr && isValidIsoDate(dateStr)) {
          const srcRef: OccasionSourceRef = {
            title: r.title,
            url: r.url,
            domain: r.domain,
            trustTier: classifySourceTrustTier(r.url || r.domain),
            publishedDate: r.publishedDate,
          };
          discovered.push({
            definitionId: def.id,
            name: def.name,
            emoji: def.emoji,
            date: dateStr,
            category: def.category,
            scope: def.scope,
            shortDescription: def.shortDescription,
            confidence: evaluateOccasionConfidence({
              sources: [srcRef],
              isMoonDependent: Boolean(def.isMoonDependent),
              sourceTexts: [hay],
            }),
            isMoonDependent: Boolean(def.isMoonDependent),
            isMajorFestival: Boolean(def.isMajorFestival),
            sources: [srcRef],
            verifiedAt: nowIso,
          });
          break;
        }
      }
    }
  }

  return discovered;
}

export async function getOccasionsForWindow(params: {
  todayKey: string;
  windowDays: 7 | 15 | 30;
  location: UserLocationContext;
  enabledCategories?: Partial<Record<OccasionCategory, boolean>>;
  forceRefresh?: boolean;
  allowLiveSearch?: boolean;
}): Promise<{
  occasions: OccasionRecord[];
  cacheStatus: "fresh" | "refreshed" | "fallback";
  lastRefreshedAt: string;
}> {
  const [year] = params.todayKey.split("-").map((n) => parseInt(n, 10));
  const regionKey = buildRegionKey(params.location);
  const cacheKey = `${regionKey}:${year}`;
  const nowMs = Date.now();

  // 1. Always compute deterministic fixed & nth-weekday dates for any year
  const deterministic = buildDeterministicOccasionsForWindow({
    todayKey: params.todayKey,
    windowDays: params.windowDays,
    location: params.location,
    enabledCategories: params.enabledCategories,
  });

  // 2. Load or refresh cached web-discovered lunar/regional dates
  let bucket: CachedDiscoveryBucket | null = null;
  let cacheStatus: "fresh" | "refreshed" | "fallback" = "fresh";

  try {
    bucket = await kvGet<CachedDiscoveryBucket>(DISCOVERY_CACHE_NAMESPACE, cacheKey);
  } catch {
    bucket = null;
  }

  const isStale = !bucket || nowMs - bucket.cachedAt > (bucket.ttlMs || DEFAULT_CACHE_TTL_MS);
  const shouldSearch =
    params.allowLiveSearch !== false && (Boolean(params.forceRefresh) || isStale);

  if (shouldSearch) {
    try {
      const discovered = await discoverLunarDatesViaWebSearch({
        year,
        location: params.location,
        todayKey: params.todayKey,
      });
      if (discovered.length > 0) {
        const hasImminentMoonFestival = discovered.some((o) => {
          if (!o.isMoonDependent) return false;
          const d = diffDaysBetweenDateKeys(params.todayKey, o.date);
          return d >= 0 && d <= 5;
        });
        bucket = {
          regionKey,
          year,
          cachedAt: nowMs,
          ttlMs: hasImminentMoonFestival ? MOON_SENSITIVE_TTL_MS : DEFAULT_CACHE_TTL_MS,
          occasions: discovered,
        };
        await kvSet(DISCOVERY_CACHE_NAMESPACE, cacheKey, bucket).catch(() => {});
        cacheStatus = "refreshed";
      } else if (!bucket) {
        // Store short empty marker so we don't hammer web search repeatedly when offline/sandboxed
        bucket = {
          regionKey,
          year,
          cachedAt: nowMs,
          ttlMs: 30 * 60 * 1000,
          occasions: [],
        };
        await kvSet(DISCOVERY_CACHE_NAMESPACE, cacheKey, bucket).catch(() => {});
        cacheStatus = "fallback";
      }
    } catch {
      cacheStatus = bucket ? "fresh" : "fallback";
    }
  } else if (!bucket) {
    cacheStatus = "fallback";
  }

  // 3. Merge deterministic + discovered occasions, deduping by (definitionId, date)
  const mergedMap = new Map<string, OccasionRecord>();
  for (const occ of deterministic) {
    mergedMap.set(`${occ.definitionId}:${occ.date}`, occ);
  }

  for (const item of bucket?.occasions || []) {
    if (params.enabledCategories && params.enabledCategories[item.category] === false) continue;
    const countdown = diffDaysBetweenDateKeys(params.todayKey, item.date);
    if (countdown < 0 || countdown > params.windowDays) continue;

    const key = `${item.definitionId}:${item.date}`;
    const existing = mergedMap.get(key);
    if (existing) {
      mergedMap.set(key, {
        ...existing,
        confidence: item.confidence,
        sources: rankSourcesByAuthority([...existing.sources, ...item.sources]),
        regionalNote: item.regionalNote || existing.regionalNote,
        discoveredVia: "hybrid",
      });
    } else {
      mergedMap.set(key, {
        id: `${item.definitionId}_${item.date}`,
        definitionId: item.definitionId,
        name: item.name,
        emoji: item.emoji,
        date: item.date,
        endDate: item.endDate,
        year,
        category: item.category,
        scope: item.scope,
        countries: [params.location.countryCode || "IN"],
        regions: params.location.state ? [params.location.state] : [],
        locationRelevance: formatLocationRelevanceLabel(
          {
            scope: item.scope,
            countries: [params.location.countryCode || "IN"],
            regions: params.location.state ? [params.location.state] : [],
          },
          params.location
        ),
        shortDescription: item.shortDescription,
        confidence: item.confidence,
        isMoonDependent: item.isMoonDependent,
        isMajorFestival: item.isMajorFestival,
        regionalNote: item.regionalNote,
        countdownDays: countdown,
        sources: item.sources,
        verifiedAt: item.verifiedAt,
        discoveredVia: "web_search",
      });
    }
  }

  const occasions = Array.from(mergedMap.values()).sort(
    (a, b) => a.countdownDays - b.countdownDays || (b.isMajorFestival ? 1 : 0) - (a.isMajorFestival ? 1 : 0) || a.name.localeCompare(b.name)
  );

  return {
    occasions,
    cacheStatus,
    lastRefreshedAt: new Date(bucket?.cachedAt || nowMs).toISOString(),
  };
}

/**
 * On-demand live web search for any custom occasion/region query.
 */
export async function searchOccasionsOnDemand(params: {
  query: string;
  location: UserLocationContext;
  todayKey: string;
}): Promise<{
  query: string;
  results: Array<{ title: string; url: string; domain: string; snippet: string; trustTier: OccasionSourceRef["trustTier"] }>;
  discovered: OccasionRecord[];
}> {
  const [year] = params.todayKey.split("-").map((n) => parseInt(n, 10));
  const regionLabel = [params.location.state, params.location.country || "India"].filter(Boolean).join(", ");
  const effectiveQuery = params.query.trim() || `upcoming festivals celebrations ${year} ${regionLabel}`;

  const searchRes = await performLiveWebSearch(effectiveQuery);
  const discoveredRaw = await discoverLunarDatesViaWebSearch({
    year,
    location: params.location,
    todayKey: params.todayKey,
    focusNames: params.query.trim() ? [params.query.trim()] : undefined,
  }).catch(() => []);

  const discovered: OccasionRecord[] = discoveredRaw.map((item) => ({
    id: `${item.definitionId}_${item.date}`,
    definitionId: item.definitionId,
    name: item.name,
    emoji: item.emoji,
    date: item.date,
    year,
    category: item.category,
    scope: item.scope,
    countries: [params.location.countryCode || "IN"],
    regions: params.location.state ? [params.location.state] : [],
    locationRelevance: formatLocationRelevanceLabel(
      {
        scope: item.scope,
        countries: [params.location.countryCode || "IN"],
        regions: params.location.state ? [params.location.state] : [],
      },
      params.location
    ),
    shortDescription: item.shortDescription,
    confidence: item.confidence,
    isMoonDependent: item.isMoonDependent,
    isMajorFestival: item.isMajorFestival,
    regionalNote: item.regionalNote,
    countdownDays: diffDaysBetweenDateKeys(params.todayKey, item.date),
    sources: item.sources,
    verifiedAt: item.verifiedAt,
    discoveredVia: "web_search" as const,
  }));

  return {
    query: effectiveQuery,
    results: (searchRes.results || []).slice(0, 6).map((r) => ({
      title: r.title,
      url: r.url,
      domain: r.domain,
      snippet: r.snippet,
      trustTier: classifySourceTrustTier(r.url || r.domain),
    })),
    discovered,
  };
}
