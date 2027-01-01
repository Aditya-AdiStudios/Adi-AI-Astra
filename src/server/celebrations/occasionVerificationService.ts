import type { OccasionConfidence, OccasionSourceRef } from "../../shared/celebrations.js";

const OFFICIAL_DOMAIN_PATTERNS = [
  /\.gov\.in$/i,
  /\.nic\.in$/i,
  /\.gov$/i,
  /\.gov\.uk$/i,
  /un\.org$/i,
  /unesco\.org$/i,
  /who\.int$/i,
  /india\.gov\.in$/i,
  /tourism\.gov\.in$/i,
  /state\.bihar\.gov\.in$/i,
  /tn\.gov\.in$/i,
  /bihartourism\.gov\.in$/i,
  /tamilnadutourism\.tn\.gov\.in$/i,
];

const CULTURAL_DOMAIN_PATTERNS = [
  /incredibleindia\.org$/i,
  /britannica\.com$/i,
  /wikipedia\.org$/i,
  /keralatourism\.org$/i,
];

const CALENDAR_DOMAIN_PATTERNS = [
  /timeanddate\.com$/i,
  /drikpanchang\.com$/i,
  /publicholidays\./i,
  /officeholidays\.com$/i,
  /calendarlabs\.com$/i,
  /islamicfinder\.org$/i,
];

const NEWS_DOMAIN_PATTERNS = [
  /timesofindia\.indiatimes\.com$/i,
  /hindustantimes\.com$/i,
  /indianexpress\.com$/i,
  /thehindu\.com$/i,
  /ndtv\.com$/i,
  /bbc\.(com|co\.uk)$/i,
  /reuters\.com$/i,
  /apnews\.com$/i,
];

export function classifySourceTrustTier(rawUrlOrDomain: string): OccasionSourceRef["trustTier"] {
  let host = rawUrlOrDomain.toLowerCase().trim();
  try {
    if (host.startsWith("http")) {
      host = new URL(host).hostname.replace(/^www\./, "").toLowerCase();
    } else {
      host = host.replace(/^www\./, "").split("/")[0];
    }
  } catch {}

  if (OFFICIAL_DOMAIN_PATTERNS.some((re) => re.test(host))) return "official";
  if (CULTURAL_DOMAIN_PATTERNS.some((re) => re.test(host))) return "cultural";
  if (CALENDAR_DOMAIN_PATTERNS.some((re) => re.test(host))) return "calendar";
  if (NEWS_DOMAIN_PATTERNS.some((re) => re.test(host))) return "news";
  return "news";
}

export function isValidIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map((n) => parseInt(n, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function evaluateOccasionConfidence(params: {
  sources: OccasionSourceRef[];
  isMoonDependent?: boolean;
  explicitlyTentative?: boolean;
  sourceTexts?: string[];
}): OccasionConfidence {
  const combinedText = (params.sourceTexts || []).join(" ").toLowerCase();
  const mentionsTentative = /\b(tentative|subject to moon|moon sighting|depending on moon|expected|may vary)\b/i.test(
    combinedText
  );
  const hasOfficial = params.sources.some((s) => s.trustTier === "official");
  const hasCalendar = params.sources.some((s) => s.trustTier === "calendar");

  if (params.isMoonDependent) {
    // Moon-dependent festivals remain tentative unless officially confirmed without tentative wording
    if (hasOfficial && !mentionsTentative && !params.explicitlyTentative) {
      return "confirmed";
    }
    return "tentative";
  }

  if (params.explicitlyTentative || (mentionsTentative && !hasOfficial)) {
    return "tentative";
  }
  if (hasOfficial || hasCalendar || params.sources.length >= 2) {
    return "confirmed";
  }
  return "community_observed";
}

export function rankSourcesByAuthority(sources: OccasionSourceRef[]): OccasionSourceRef[] {
  const score = (t: OccasionSourceRef["trustTier"]) => {
    switch (t) {
      case "official":
        return 4;
      case "cultural":
        return 3;
      case "calendar":
        return 2;
      case "news":
        return 1;
      default:
        return 0;
    }
  };
  const seen = new Set<string>();
  return sources
    .filter((s) => {
      if (!s?.url || seen.has(s.url)) return false;
      seen.add(s.url);
      return true;
    })
    .sort((a, b) => score(b.trustTier) - score(a.trustTier))
    .slice(0, 5);
}
