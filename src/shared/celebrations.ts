export type OccasionCategory =
  | "indian_festival"
  | "international"
  | "national"
  | "regional"
  | "cultural"
  | "awareness";

export type OccasionScope = "international" | "national" | "regional" | "local";

export type OccasionConfidence = "confirmed" | "tentative" | "community_observed";

export type LocationPermissionMode = "disabled" | "approximate" | "precise";

export type GreetingStyle =
  | "short"
  | "warm_long"
  | "friendly"
  | "professional"
  | "bilingual";

export type GreetingLanguage =
  | "en"
  | "hi"
  | "bn"
  | "ta"
  | "te"
  | "mr"
  | "gu"
  | "kn"
  | "ml"
  | "pa"
  | "or"
  | "ur"
  | "bilingual_hi_en";

export type DailyConversationCategory =
  | "daily_greeting"
  | "english_learning"
  | "motivation"
  | "education"
  | "friendly";

export interface OccasionSourceRef {
  title: string;
  url: string;
  domain: string;
  trustTier: "official" | "cultural" | "calendar" | "news" | "builtin";
  publishedDate?: string;
}

export interface OccasionDefinition {
  id: string;
  name: string;
  alternateNames?: string[];
  emoji: string;
  category: OccasionCategory;
  scope: OccasionScope;
  countries: string[]; // ISO-2 codes or "*" for global
  regions?: string[]; // State/province names (case-insensitive match)
  shortDescription: string;
  dateMode: "fixed" | "nth_weekday" | "lunar_discovery";
  month?: number; // 1..12 (for fixed or nth_weekday)
  day?: number; // 1..31 (for fixed)
  weekday?: number; // 0=Sun..6=Sat (for nth_weekday)
  nth?: number; // 1..5 or -1 for last (for nth_weekday)
  isMoonDependent?: boolean;
  isMajorFestival?: boolean;
  regionalDateNotes?: Record<string, string>;
  searchQueryTemplate?: string;
  defaultGreetingPrompts?: {
    short?: string;
    hi?: string;
  };
}

export interface OccasionRecord {
  id: string;
  definitionId: string;
  name: string;
  emoji: string;
  date: string; // YYYY-MM-DD in user/target timezone
  endDate?: string;
  year: number;
  category: OccasionCategory;
  scope: OccasionScope;
  countries: string[];
  regions: string[];
  locationRelevance: string; // e.g., "Worldwide", "India", "Bihar, India", "Tamil Nadu, India"
  shortDescription: string;
  confidence: OccasionConfidence;
  isMoonDependent: boolean;
  isMajorFestival: boolean;
  regionalNote?: string;
  countdownDays: number; // 0 = today, 1 = tomorrow, >1 = upcoming
  sources: OccasionSourceRef[];
  verifiedAt: string; // ISO timestamp
  discoveredVia: "calendar_rule" | "web_search" | "hybrid";
}

export interface UserLocationContext {
  permissionMode: LocationPermissionMode;
  countryCode: string; // e.g. "IN", "US"
  country: string; // e.g. "India"
  state: string; // e.g. "Bihar"
  city: string; // e.g. "Patna" or "Siwan"
  timezone: string; // IANA timezone e.g. "Asia/Kolkata"
  source: "browser_approximate" | "browser_precise" | "profile_manual" | "default";
  updatedAt: number;
}

export interface GreetingNotificationToggles {
  festival_greetings: boolean;
  national_occasions: boolean;
  international_days: boolean;
  daily_morning: boolean;
  english_practice: boolean;
  motivation: boolean;
  upcoming_reminders: boolean;
}

export interface UserGreetingPreferences {
  enabled: boolean;
  showHomeCompanionCard: boolean;
  locationMode: LocationPermissionMode;
  manualCountryCode: string;
  manualCountry: string;
  manualState: string;
  manualCity: string;
  timezone: string;
  language: GreetingLanguage;
  style: GreetingStyle;
  occasionCategories: Record<OccasionCategory, boolean>;
  companionCategories: Record<DailyConversationCategory, boolean>;
  notificationsEnabled: boolean; // Explicit opt-in required!
  notificationToggles: GreetingNotificationToggles;
  preferredNotificationTime: string; // HH:mm 24h
  maxDailyNotifications: number; // 1..5
  updatedAt: number;
}

export interface DailyConversationCard {
  id: string;
  category: DailyConversationCategory;
  title: string;
  subtitle: string;
  prompt: string;
  icon: "chat" | "sun" | "book" | "sparkles" | "compass" | "smile";
  wordOfDay?: {
    word: string;
    meaning: string;
    example: string;
  };
  dateKey: string;
}

export interface GeneratedGreetingResult {
  id: string;
  occasionId: string;
  occasionName: string;
  dateKey: string;
  language: GreetingLanguage;
  style: GreetingStyle;
  greetingText: string;
  shortTitle: string;
  imagePromptSuggestion: string;
  generatedBy: "ai" | "template";
  cachedFromHistory?: boolean;
  createdAt: number;
}

export interface GreetingHistoryEntry {
  id: string;
  userId: string;
  occasionId: string;
  occasionName: string;
  dateKey: string;
  greetingType: "occasion" | "daily_companion" | "notification" | "manual";
  language: GreetingLanguage;
  style: GreetingStyle;
  contentPreview: string;
  notificationStatus: "none" | "sent" | "delivered" | "suppressed" | "failed";
  deliveryStatus: "shown" | "generated" | "notified" | "skipped_duplicate";
  createdAt: number;
}

export interface CelebrationDashboardPayload {
  dateKey: string;
  tomorrowKey: string;
  timezone: string;
  windowDays: 7 | 15 | 30;
  location: UserLocationContext;
  todayOccasions: OccasionRecord[];
  tomorrowOccasions: OccasionRecord[];
  upcomingOccasions: OccasionRecord[];
  featuredGreeting: GeneratedGreetingResult | null;
  companionCards: DailyConversationCard[];
  lastRefreshedAt: string;
  cacheStatus: "fresh" | "refreshed" | "fallback";
  scheduler: {
    running: boolean;
    lastDiscoveryDate: string | null;
    lastNotificationDate: string | null;
  };
}

export const SUPPORTED_GREETING_LANGUAGES: Array<{ code: GreetingLanguage; label: string; nativeLabel: string }> = [
  { code: "en", label: "English", nativeLabel: "English" },
  { code: "hi", label: "Hindi", nativeLabel: "हिन्दी" },
  { code: "bilingual_hi_en", label: "Hindi + English", nativeLabel: "हिन्दी / English" },
  { code: "bn", label: "Bengali", nativeLabel: "বাংলা" },
  { code: "ta", label: "Tamil", nativeLabel: "தமிழ்" },
  { code: "te", label: "Telugu", nativeLabel: "తెలుగు" },
  { code: "mr", label: "Marathi", nativeLabel: "मराठी" },
  { code: "gu", label: "Gujarati", nativeLabel: "ગુજરાતી" },
  { code: "kn", label: "Kannada", nativeLabel: "ಕನ್ನಡ" },
  { code: "ml", label: "Malayalam", nativeLabel: "മലയാളം" },
  { code: "pa", label: "Punjabi", nativeLabel: "ਪੰਜਾਬੀ" },
  { code: "or", label: "Odia", nativeLabel: "ଓଡ଼ିଆ" },
  { code: "ur", label: "Urdu", nativeLabel: "اردو" },
];

export const OCCASION_CATEGORY_LABELS: Record<OccasionCategory, string> = {
  indian_festival: "Indian festivals",
  international: "International observances",
  national: "National occasions",
  regional: "Regional celebrations",
  cultural: "Cultural events",
  awareness: "Awareness days",
};

export const INDIAN_STATES_AND_UTS = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jammu and Kashmir",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Ladakh",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Puducherry",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
];

export const SUPPORTED_COUNTRIES = [
  { code: "IN", name: "India" },
  { code: "US", name: "United States" },
  { code: "GB", name: "United Kingdom" },
  { code: "CA", name: "Canada" },
  { code: "AU", name: "Australia" },
  { code: "AE", name: "United Arab Emirates" },
  { code: "SG", name: "Singapore" },
  { code: "NP", name: "Nepal" },
  { code: "BD", name: "Bangladesh" },
  { code: "LK", name: "Sri Lanka" },
  { code: "DE", name: "Germany" },
  { code: "FR", name: "France" },
  { code: "JP", name: "Japan" },
  { code: "GLOBAL", name: "International / Worldwide" },
];

export function createDefaultGreetingPreferences(timezone = "Asia/Kolkata"): UserGreetingPreferences {
  return {
    enabled: true,
    showHomeCompanionCard: true,
    locationMode: "disabled",
    manualCountryCode: "IN",
    manualCountry: "India",
    manualState: "",
    manualCity: "",
    timezone: timezone || "Asia/Kolkata",
    language: "en",
    style: "friendly",
    occasionCategories: {
      indian_festival: true,
      international: true,
      national: true,
      regional: true,
      cultural: true,
      awareness: true,
    },
    companionCategories: {
      daily_greeting: true,
      english_learning: true,
      motivation: true,
      education: true,
      friendly: true,
    },
    // Send major special celebration notifications (New Year, Makar Sankranti, Holi, Diwali, Chhath Puja, etc.)
    // to users who have app notifications enabled; daily nudges remain opt-in.
    notificationsEnabled: true,
    notificationToggles: {
      festival_greetings: true,
      national_occasions: true,
      international_days: true,
      daily_morning: false,
      english_practice: false,
      motivation: false,
      upcoming_reminders: true,
    },
    preferredNotificationTime: "08:00",
    maxDailyNotifications: 2,
    updatedAt: Date.now(),
  };
}

export function normalizeGreetingPreferences(
  raw: Partial<UserGreetingPreferences> | null | undefined,
  fallbackTz = "Asia/Kolkata"
): UserGreetingPreferences {
  const base = createDefaultGreetingPreferences(fallbackTz);
  if (!raw || typeof raw !== "object") return base;

  const validLocModes: LocationPermissionMode[] = ["disabled", "approximate", "precise"];
  const validStyles: GreetingStyle[] = ["short", "warm_long", "friendly", "professional", "bilingual"];
  const validLangs = new Set(SUPPORTED_GREETING_LANGUAGES.map((l) => l.code));

  const timeStr =
    typeof raw.preferredNotificationTime === "string" &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.preferredNotificationTime.trim())
      ? raw.preferredNotificationTime.trim()
      : base.preferredNotificationTime;

  const rawMax = Number(raw.maxDailyNotifications);
  const maxDaily = Number.isFinite(rawMax) ? Math.min(5, Math.max(1, Math.round(rawMax))) : base.maxDailyNotifications;

  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : base.enabled,
    showHomeCompanionCard:
      typeof raw.showHomeCompanionCard === "boolean" ? raw.showHomeCompanionCard : base.showHomeCompanionCard,
    locationMode: validLocModes.includes(raw.locationMode as LocationPermissionMode)
      ? (raw.locationMode as LocationPermissionMode)
      : base.locationMode,
    manualCountryCode:
      typeof raw.manualCountryCode === "string" && raw.manualCountryCode.trim()
        ? raw.manualCountryCode.trim().toUpperCase().slice(0, 8)
        : base.manualCountryCode,
    manualCountry:
      typeof raw.manualCountry === "string" ? raw.manualCountry.trim().slice(0, 80) : base.manualCountry,
    manualState:
      typeof raw.manualState === "string" ? raw.manualState.trim().slice(0, 80) : base.manualState,
    manualCity:
      typeof raw.manualCity === "string" ? raw.manualCity.trim().slice(0, 80) : base.manualCity,
    timezone:
      typeof raw.timezone === "string" && raw.timezone.trim() ? raw.timezone.trim().slice(0, 64) : base.timezone,
    language: validLangs.has(raw.language as GreetingLanguage) ? (raw.language as GreetingLanguage) : base.language,
    style: validStyles.includes(raw.style as GreetingStyle) ? (raw.style as GreetingStyle) : base.style,
    occasionCategories: {
      indian_festival:
        typeof raw.occasionCategories?.indian_festival === "boolean"
          ? raw.occasionCategories.indian_festival
          : base.occasionCategories.indian_festival,
      international:
        typeof raw.occasionCategories?.international === "boolean"
          ? raw.occasionCategories.international
          : base.occasionCategories.international,
      national:
        typeof raw.occasionCategories?.national === "boolean"
          ? raw.occasionCategories.national
          : base.occasionCategories.national,
      regional:
        typeof raw.occasionCategories?.regional === "boolean"
          ? raw.occasionCategories.regional
          : base.occasionCategories.regional,
      cultural:
        typeof raw.occasionCategories?.cultural === "boolean"
          ? raw.occasionCategories.cultural
          : base.occasionCategories.cultural,
      awareness:
        typeof raw.occasionCategories?.awareness === "boolean"
          ? raw.occasionCategories.awareness
          : base.occasionCategories.awareness,
    },
    companionCategories: {
      daily_greeting:
        typeof raw.companionCategories?.daily_greeting === "boolean"
          ? raw.companionCategories.daily_greeting
          : base.companionCategories.daily_greeting,
      english_learning:
        typeof raw.companionCategories?.english_learning === "boolean"
          ? raw.companionCategories.english_learning
          : base.companionCategories.english_learning,
      motivation:
        typeof raw.companionCategories?.motivation === "boolean"
          ? raw.companionCategories.motivation
          : base.companionCategories.motivation,
      education:
        typeof raw.companionCategories?.education === "boolean"
          ? raw.companionCategories.education
          : base.companionCategories.education,
      friendly:
        typeof raw.companionCategories?.friendly === "boolean"
          ? raw.companionCategories.friendly
          : base.companionCategories.friendly,
    },
    notificationsEnabled:
      typeof raw.notificationsEnabled === "boolean" ? raw.notificationsEnabled : base.notificationsEnabled,
    notificationToggles: {
      festival_greetings:
        typeof raw.notificationToggles?.festival_greetings === "boolean"
          ? raw.notificationToggles.festival_greetings
          : base.notificationToggles.festival_greetings,
      national_occasions:
        typeof raw.notificationToggles?.national_occasions === "boolean"
          ? raw.notificationToggles.national_occasions
          : base.notificationToggles.national_occasions,
      international_days:
        typeof raw.notificationToggles?.international_days === "boolean"
          ? raw.notificationToggles.international_days
          : base.notificationToggles.international_days,
      daily_morning:
        typeof raw.notificationToggles?.daily_morning === "boolean"
          ? raw.notificationToggles.daily_morning
          : base.notificationToggles.daily_morning,
      english_practice:
        typeof raw.notificationToggles?.english_practice === "boolean"
          ? raw.notificationToggles.english_practice
          : base.notificationToggles.english_practice,
      motivation:
        typeof raw.notificationToggles?.motivation === "boolean"
          ? raw.notificationToggles.motivation
          : base.notificationToggles.motivation,
      upcoming_reminders:
        typeof raw.notificationToggles?.upcoming_reminders === "boolean"
          ? raw.notificationToggles.upcoming_reminders
          : base.notificationToggles.upcoming_reminders,
    },
    preferredNotificationTime: timeStr,
    maxDailyNotifications: maxDaily,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now(),
  };
}

/**
 * Extensible catalog of global, national, regional, and lunar festivals.
 * Lunar-calendar festivals carry NO hardcoded single-year dates; their dates
 * are resolved dynamically via OccasionDiscoveryService + live web search.
 */
export const BASE_OCCASION_DEFINITIONS: OccasionDefinition[] = [
  // ===== International Celebrations & Observances (fixed / weekday rules) =====
  {
    id: "new_years_day",
    name: "New Year's Day",
    emoji: "🎉",
    category: "international",
    scope: "international",
    countries: ["*"],
    shortDescription: "The first day of the Gregorian calendar year, celebrated worldwide with hopes for fresh beginnings.",
    dateMode: "fixed",
    month: 1,
    day: 1,
    isMajorFestival: true,
    defaultGreetingPrompts: {
      short: "A brand-new year, a brand-new beginning! May this year bring you new achievements, good health, and happiness.",
      hi: "नव वर्ष की हार्दिक शुभकामनाएँ! यह नया साल आपके जीवन में खुशियाँ, सफलता और उत्तम स्वास्थ्य लेकर आए।",
    },
  },
  {
    id: "international_education_day",
    name: "International Day of Education",
    emoji: "📚",
    category: "awareness",
    scope: "international",
    countries: ["*"],
    shortDescription: "UN observance celebrating the role of education in peace and sustainable development.",
    dateMode: "fixed",
    month: 1,
    day: 24,
  },
  {
    id: "valentines_day",
    name: "Valentine's Day",
    emoji: "❤️",
    category: "international",
    scope: "international",
    countries: ["*"],
    shortDescription: "A day celebrating love, friendship, and appreciation for the people who matter most.",
    dateMode: "fixed",
    month: 2,
    day: 14,
  },
  {
    id: "international_womens_day",
    name: "International Women's Day",
    emoji: "💜",
    category: "international",
    scope: "international",
    countries: ["*"],
    shortDescription: "Global day celebrating the social, economic, cultural, and political achievements of women.",
    dateMode: "fixed",
    month: 3,
    day: 8,
  },
  {
    id: "world_health_day",
    name: "World Health Day",
    emoji: "🩺",
    category: "awareness",
    scope: "international",
    countries: ["*"],
    shortDescription: "WHO global health awareness day highlighting well-being and accessible healthcare.",
    dateMode: "fixed",
    month: 4,
    day: 7,
  },
  {
    id: "earth_day",
    name: "Earth Day",
    emoji: "🌍",
    category: "awareness",
    scope: "international",
    countries: ["*"],
    shortDescription: "Annual global event demonstrating support for environmental protection.",
    dateMode: "fixed",
    month: 4,
    day: 22,
  },
  {
    id: "world_book_day",
    name: "World Book Day",
    emoji: "📖",
    category: "international",
    scope: "international",
    countries: ["*"],
    shortDescription: "UNESCO celebration promoting reading, publishing, and a love for books.",
    dateMode: "fixed",
    month: 4,
    day: 23,
  },
  {
    id: "world_environment_day",
    name: "World Environment Day",
    emoji: "🌱",
    category: "awareness",
    scope: "international",
    countries: ["*"],
    shortDescription: "United Nations day encouraging awareness and action for protecting the environment.",
    dateMode: "fixed",
    month: 6,
    day: 5,
  },
  {
    id: "international_yoga_day",
    name: "International Yoga Day",
    emoji: "🧘",
    category: "international",
    scope: "international",
    countries: ["*"],
    shortDescription: "Global celebration recognizing the physical and mental benefits of yoga.",
    dateMode: "fixed",
    month: 6,
    day: 21,
  },
  {
    id: "international_friendship_day",
    name: "International Friendship Day",
    emoji: "🤝",
    category: "international",
    scope: "international",
    countries: ["*"],
    shortDescription: "A day dedicated to appreciating close friends and the bonds that connect us.",
    dateMode: "nth_weekday",
    month: 8,
    weekday: 0,
    nth: 1, // First Sunday of August
  },
  {
    id: "world_teachers_day",
    name: "World Teachers' Day",
    emoji: "🍎",
    category: "international",
    scope: "international",
    countries: ["*"],
    shortDescription: "Global observance honoring educators and their vital role in shaping minds.",
    dateMode: "fixed",
    month: 10,
    day: 5,
  },
  {
    id: "halloween",
    name: "Halloween",
    emoji: "🎃",
    category: "cultural",
    scope: "international",
    countries: ["US", "GB", "CA", "AU", "GLOBAL"],
    shortDescription: "Autumn celebration known for costumes, lanterns, and festive traditions.",
    dateMode: "fixed",
    month: 10,
    day: 31,
  },
  {
    id: "international_mens_day",
    name: "International Men's Day",
    emoji: "💙",
    category: "awareness",
    scope: "international",
    countries: ["*"],
    shortDescription: "Global observance focusing on men's well-being and positive contributions to community.",
    dateMode: "fixed",
    month: 11,
    day: 19,
  },
  {
    id: "thanksgiving_us",
    name: "Thanksgiving",
    emoji: "🦃",
    category: "national",
    scope: "national",
    countries: ["US"],
    shortDescription: "National holiday celebrating gratitude, harvest, and gathering with loved ones.",
    dateMode: "nth_weekday",
    month: 11,
    weekday: 4, // Thursday
    nth: 4,
  },
  {
    id: "christmas",
    name: "Christmas",
    emoji: "🎄",
    category: "indian_festival",
    scope: "international",
    countries: ["*"],
    shortDescription: "Joyful celebration of warmth, peace, generosity, and togetherness with loved ones.",
    dateMode: "fixed",
    month: 12,
    day: 25,
    isMajorFestival: true,
    defaultGreetingPrompts: {
      short: "May your day be filled with warmth, peace, love, and beautiful moments with the people who matter most.",
      hi: "क्रिसमस की हार्दिक शुभकामनाएँ! आपका दिन शांति, प्रेम और खुशियों से भरा रहे।",
    },
  },

  // ===== National Occasions (India) =====
  {
    id: "republic_day_in",
    name: "Republic Day",
    emoji: "🇮🇳",
    category: "national",
    scope: "national",
    countries: ["IN"],
    shortDescription: "Commemorates the adoption of the Constitution of India on 26 January 1950.",
    dateMode: "fixed",
    month: 1,
    day: 26,
    isMajorFestival: true,
  },
  {
    id: "independence_day_in",
    name: "Independence Day",
    emoji: "🇮🇳",
    category: "national",
    scope: "national",
    countries: ["IN"],
    shortDescription: "Celebrates India's independence and honors the freedom movement.",
    dateMode: "fixed",
    month: 8,
    day: 15,
    isMajorFestival: true,
  },
  {
    id: "teachers_day_in",
    name: "Teachers' Day (India)",
    emoji: "🎓",
    category: "national",
    scope: "national",
    countries: ["IN"],
    shortDescription: "Celebrates Dr. Sarvepalli Radhakrishnan's birthday and honors teachers across India.",
    dateMode: "fixed",
    month: 9,
    day: 5,
  },
  {
    id: "gandhi_jayanti",
    name: "Gandhi Jayanti",
    emoji: "🕊️",
    category: "national",
    scope: "national",
    countries: ["IN"],
    shortDescription: "National observance honoring the birth anniversary of Mahatma Gandhi and non-violence.",
    dateMode: "fixed",
    month: 10,
    day: 2,
    isMajorFestival: true,
  },
  {
    id: "childrens_day_in",
    name: "Children's Day",
    emoji: "🎈",
    category: "national",
    scope: "national",
    countries: ["IN"],
    shortDescription: "Celebrated on Jawaharlal Nehru's birthday to honor children's joy, rights, and education.",
    dateMode: "fixed",
    month: 11,
    day: 14,
  },

  // ===== Solar & Regional Celebrations (India) =====
  {
    id: "makar_sankranti",
    name: "Makar Sankranti",
    alternateNames: ["Uttarayan", "Lohri season", "Magh Bihu"],
    emoji: "🪁",
    category: "indian_festival",
    scope: "national",
    countries: ["IN", "NP"],
    shortDescription: "Harvest festival marking the sun's transition into Capricorn, celebrated with kites and sweets.",
    dateMode: "fixed",
    month: 1,
    day: 14,
    isMajorFestival: true,
    regionalDateNotes: {
      Bihar: "Celebrated with dahi-chura, tilkut, and kite flying across Bihar.",
      Gujarat: "Observed as Uttarayan with vibrant sky-filling kite festivals.",
    },
  },
  {
    id: "pongal",
    name: "Pongal",
    alternateNames: ["Thai Pongal"],
    emoji: "🌾",
    category: "regional",
    scope: "regional",
    countries: ["IN"],
    regions: ["Tamil Nadu", "Puducherry"],
    shortDescription: "Four-day Tamil harvest festival expressing gratitude to the Sun, nature, and cattle.",
    dateMode: "fixed",
    month: 1,
    day: 15,
    isMajorFestival: true,
    regionalDateNotes: {
      "Tamil Nadu": "Thai Pongal is the centerpiece of the four-day Tamil harvest celebration.",
    },
  },
  {
    id: "bihar_diwas",
    name: "Bihar Diwas",
    emoji: "🏛️",
    category: "regional",
    scope: "regional",
    countries: ["IN"],
    regions: ["Bihar"],
    shortDescription: "Foundation day of Bihar celebrating its rich heritage, history, and culture.",
    dateMode: "fixed",
    month: 3,
    day: 22,
    isMajorFestival: true,
  },
  {
    id: "baisakhi",
    name: "Baisakhi",
    alternateNames: ["Vaisakhi"],
    emoji: "🌾",
    category: "indian_festival",
    scope: "national",
    countries: ["IN"],
    shortDescription: "Vibrant spring harvest festival marking the Punjabi New Year and founding of the Khalsa.",
    dateMode: "fixed",
    month: 4,
    day: 14,
    isMajorFestival: true,
  },
  {
    id: "puthandu",
    name: "Puthandu (Tamil New Year)",
    emoji: "🪔",
    category: "regional",
    scope: "regional",
    countries: ["IN"],
    regions: ["Tamil Nadu", "Puducherry"],
    shortDescription: "Traditional Tamil New Year celebrated with kolam, festive meals, and new beginnings.",
    dateMode: "fixed",
    month: 4,
    day: 14,
  },
  {
    id: "pohela_boishakh",
    name: "Pohela Boishakh",
    emoji: "🎨",
    category: "regional",
    scope: "regional",
    countries: ["IN", "BD"],
    regions: ["West Bengal", "Tripura", "Assam"],
    shortDescription: "Bengali New Year celebrated with music, art, traditional attire, and sweet treats.",
    dateMode: "fixed",
    month: 4,
    day: 15,
  },
  {
    id: "maharashtra_day",
    name: "Maharashtra Day",
    emoji: "🏛️",
    category: "regional",
    scope: "regional",
    countries: ["IN"],
    regions: ["Maharashtra"],
    shortDescription: "State foundation day celebrating the heritage and people of Maharashtra.",
    dateMode: "fixed",
    month: 5,
    day: 1,
  },
  {
    id: "tamil_nadu_day",
    name: "Tamil Nadu Day",
    emoji: "🏛️",
    category: "regional",
    scope: "regional",
    countries: ["IN"],
    regions: ["Tamil Nadu"],
    shortDescription: "State formation day honoring Tamil language, heritage, and culture.",
    dateMode: "fixed",
    month: 11,
    day: 1,
  },
  {
    id: "karnataka_rajyotsava",
    name: "Karnataka Rajyotsava",
    emoji: "🏛️",
    category: "regional",
    scope: "regional",
    countries: ["IN"],
    regions: ["Karnataka"],
    shortDescription: "Karnataka formation day celebrating Kannada culture and heritage.",
    dateMode: "fixed",
    month: 11,
    day: 1,
  },
  {
    id: "kerala_piravi",
    name: "Kerala Piravi",
    emoji: "🌴",
    category: "regional",
    scope: "regional",
    countries: ["IN"],
    regions: ["Kerala"],
    shortDescription: "Foundation day of the state of Kerala celebrated with cultural programs.",
    dateMode: "fixed",
    month: 11,
    day: 1,
  },

  // ===== Dynamic Lunar & Moon-Dependent Festivals (NO hardcoded single-year dates!) =====
  {
    id: "maha_shivratri",
    name: "Maha Shivratri",
    emoji: "🙏",
    category: "indian_festival",
    scope: "national",
    countries: ["IN", "NP"],
    shortDescription: "Sacred Hindu festival observed with prayer, reflection, and night-long devotion.",
    dateMode: "lunar_discovery",
    isMajorFestival: true,
    searchQueryTemplate: "Maha Shivratri {year} date India official",
  },
  {
    id: "holi",
    name: "Holi",
    alternateNames: ["Rangwali Holi", "Dol Purnima"],
    emoji: "🌈",
    category: "indian_festival",
    scope: "national",
    countries: ["IN", "NP"],
    shortDescription: "Festival of colours celebrating spring, joy, harmony, and the triumph of good over evil.",
    dateMode: "lunar_discovery",
    isMajorFestival: true,
    searchQueryTemplate: "Holi {year} date India official holiday",
    defaultGreetingPrompts: {
      short: "May your life be filled with beautiful colours, happiness, love, and endless opportunities.",
      hi: "होली की हार्दिक शुभकामनाएँ! आपका जीवन खुशियों और सुंदर रंगों से भरा रहे।",
    },
  },
  {
    id: "eid_al_fitr",
    name: "Eid al-Fitr",
    alternateNames: ["Eid-ul-Fitr", "Meethi Eid"],
    emoji: "🌙",
    category: "indian_festival",
    scope: "international",
    countries: ["*"],
    shortDescription: "Joyous celebration marking the end of Ramadan, observed with prayer, charity, and feasting.",
    dateMode: "lunar_discovery",
    isMoonDependent: true,
    isMajorFestival: true,
    searchQueryTemplate: "Eid al-Fitr {year} date India moon sighting",
    defaultGreetingPrompts: {
      short: "Eid Mubarak! May this special occasion bring peace, happiness, blessings, and prosperity to you and your loved ones.",
      hi: "ईद मुबारक! यह पावन अवसर आपके और आपके परिवार के जीवन में शांति, खुशियाँ और समृद्धि लेकर आए।",
    },
  },
  {
    id: "mahavir_jayanti",
    name: "Mahavir Jayanti",
    emoji: "🕊️",
    category: "indian_festival",
    scope: "national",
    countries: ["IN"],
    shortDescription: "Celebrates the birth anniversary of Lord Mahavira, teaching peace, truth, and non-violence.",
    dateMode: "lunar_discovery",
    searchQueryTemplate: "Mahavir Jayanti {year} date India official",
  },
  {
    id: "buddha_purnima",
    name: "Buddha Purnima",
    alternateNames: ["Vesak"],
    emoji: "🪷",
    category: "indian_festival",
    scope: "national",
    countries: ["IN", "NP", "LK"],
    shortDescription: "Honors the birth, enlightenment, and teachings of Gautama Buddha.",
    dateMode: "lunar_discovery",
    searchQueryTemplate: "Buddha Purnima {year} date India official",
  },
  {
    id: "eid_al_adha",
    name: "Eid al-Adha",
    alternateNames: ["Bakrid", "Eid-ul-Zuha"],
    emoji: "🌙",
    category: "indian_festival",
    scope: "international",
    countries: ["*"],
    shortDescription: "Festival of sacrifice celebrating devotion, generosity, community, and sharing.",
    dateMode: "lunar_discovery",
    isMoonDependent: true,
    isMajorFestival: true,
    searchQueryTemplate: "Eid al-Adha Bakrid {year} date India moon sighting",
  },
  {
    id: "raksha_bandhan",
    name: "Raksha Bandhan",
    emoji: "🧵",
    category: "indian_festival",
    scope: "national",
    countries: ["IN", "NP"],
    shortDescription: "Celebrates the enduring bond of love, trust, and protection between siblings.",
    dateMode: "lunar_discovery",
    isMajorFestival: true,
    searchQueryTemplate: "Raksha Bandhan {year} date India",
  },
  {
    id: "janmashtami",
    name: "Janmashtami",
    alternateNames: ["Krishna Janmashtami"],
    emoji: "🦚",
    category: "indian_festival",
    scope: "national",
    countries: ["IN"],
    shortDescription: "Celebrates the birth of Lord Krishna with songs, dances, and joyful traditions.",
    dateMode: "lunar_discovery",
    isMajorFestival: true,
    searchQueryTemplate: "Krishna Janmashtami {year} date India",
  },
  {
    id: "onam",
    name: "Onam",
    alternateNames: ["Thiruvonam"],
    emoji: "🌺",
    category: "regional",
    scope: "regional",
    countries: ["IN"],
    regions: ["Kerala"],
    shortDescription: "Kerala's harvest festival featuring floral pookalam, Onam Sadya, and cultural festivities.",
    dateMode: "lunar_discovery",
    isMajorFestival: true,
    searchQueryTemplate: "Onam Thiruvonam {year} date Kerala",
  },
  {
    id: "ganesh_chaturthi",
    name: "Ganesh Chaturthi",
    alternateNames: ["Vinayaka Chaturthi"],
    emoji: "🐘",
    category: "indian_festival",
    scope: "national",
    countries: ["IN"],
    shortDescription: "Celebrates Lord Ganesha, the symbol of wisdom, prosperity, and auspicious beginnings.",
    dateMode: "lunar_discovery",
    isMajorFestival: true,
    searchQueryTemplate: "Ganesh Chaturthi {year} date India",
  },
  {
    id: "navratri",
    name: "Sharad Navratri",
    emoji: "✨",
    category: "indian_festival",
    scope: "national",
    countries: ["IN"],
    shortDescription: "Nine-night autumn festival celebrating devotion, dance, music, and renewal.",
    dateMode: "lunar_discovery",
    isMajorFestival: true,
    searchQueryTemplate: "Sharad Navratri {year} start date India",
  },
  {
    id: "durga_puja",
    name: "Durga Puja",
    emoji: "🪔",
    category: "regional",
    scope: "regional",
    countries: ["IN", "BD"],
    regions: ["West Bengal", "Bihar", "Assam", "Odisha", "Tripura", "Jharkhand"],
    shortDescription: "Grand cultural celebration of art, community, devotion, and the triumph of good.",
    dateMode: "lunar_discovery",
    isMajorFestival: true,
    searchQueryTemplate: "Durga Puja Maha Saptami {year} date India",
  },
  {
    id: "dussehra",
    name: "Dussehra",
    alternateNames: ["Vijayadashami"],
    emoji: "🏹",
    category: "indian_festival",
    scope: "national",
    countries: ["IN", "NP"],
    shortDescription: "Vijayadashami marks the victory of righteousness and courage over evil.",
    dateMode: "lunar_discovery",
    isMajorFestival: true,
    searchQueryTemplate: "Dussehra Vijayadashami {year} date India official",
  },
  {
    id: "diwali",
    name: "Diwali",
    alternateNames: ["Deepavali"],
    emoji: "🪔",
    category: "indian_festival",
    scope: "national",
    countries: ["IN", "NP", "SG"],
    shortDescription: "Festival of lights celebrating hope, prosperity, warmth, and the triumph of light over darkness.",
    dateMode: "lunar_discovery",
    isMajorFestival: true,
    searchQueryTemplate: "Diwali Deepavali {year} date India official holiday",
    defaultGreetingPrompts: {
      short: "May the light of diyas brighten your life, remove every darkness, and bring happiness, prosperity, and success to your home.",
      hi: "दीपावली की हार्दिक शुभकामनाएँ! दीपों का यह पावन प्रकाश आपके जीवन में सुख, समृद्धि और सफलता लेकर आए।",
    },
  },
  {
    id: "chhath_puja",
    name: "Chhath Puja",
    emoji: "🌅",
    category: "indian_festival",
    scope: "national",
    countries: ["IN", "NP"],
    shortDescription: "Four-day festival dedicated to Surya Dev and Chhathi Maiya, honoring nature and gratitude.",
    dateMode: "lunar_discovery",
    isMajorFestival: true,
    searchQueryTemplate: "Chhath Puja {year} date India Bihar",
    regionalDateNotes: {
      Bihar: "One of Bihar's most cherished festivals with Nahay-Khay, Kharna, Sandhya Arghya, and Usha Arghya.",
    },
    defaultGreetingPrompts: {
      short: "Wishing you and your family blessed Chhath Puja filled with health, peace, and the warmth of Surya Dev.",
      hi: "छठ पूजा की हार्दिक शुभकामनाएँ! सूर्य देव और छठी मइया की कृपा आप और आपके परिवार पर सदा बनी रहे।",
    },
  },
  {
    id: "guru_nanak_jayanti",
    name: "Guru Nanak Jayanti",
    alternateNames: ["Gurpurab"],
    emoji: "🙏",
    category: "indian_festival",
    scope: "national",
    countries: ["IN"],
    shortDescription: "Celebrates the birth anniversary of Guru Nanak Dev Ji, founder of Sikhism.",
    dateMode: "lunar_discovery",
    isMajorFestival: true,
    searchQueryTemplate: "Guru Nanak Jayanti {year} date India official",
  },
];

export interface CelebrationQueryIntent {
  isCelebrationQuery: boolean;
  isDailyCompanionQuery: boolean;
  wantsGreeting: boolean;
  wantsUpcoming: boolean;
  wantsToday: boolean;
  mentionedRegion?: string;
}

export function detectCelebrationQueryIntent(rawText: string): CelebrationQueryIntent {
  const text = String(rawText || "").trim();
  if (!text) {
    return {
      isCelebrationQuery: false,
      isDailyCompanionQuery: false,
      wantsGreeting: false,
      wantsUpcoming: false,
      wantsToday: false,
    };
  }

  const lower = text.toLowerCase();
  const mentionsFestival =
    /\b(festival|festivals|occasion|occasions|celebration|celebrations|holiday|holidays|tyohar|tyohaar|parv|diwali|deepavali|holi|chhath|eid|christmas|new year|navratri|durga puja|dussehra|pongal|onam|baisakhi|raksha bandhan|janmashtami|shivratri|ganesh chaturthi|makar sankranti|bihar diwas|gandhi jayanti|republic day|independence day|women'?s day|yoga day|teachers'? day|environment day|earth day|world book day)\b/i.test(
      lower
    );

  const wantsToday = /\b(today|today's|aaj|current|this day)\b/i.test(lower);
  const wantsUpcoming = /\b(upcoming|coming|next|this month|this week|soon|calendar|remind|reminder|kab hai|when is)\b/i.test(
    lower
  );
  const wantsGreeting = /\b(wish|greeting|greetings|congratulat|shubhkamnay|shubhkamna|mubarak|happy )\b/i.test(
    lower
  );
  const isDailyCompanionQuery =
    /\b(english conversation|practice english|word of the day|learn five new|daily motivation|motivate me|interesting fact|daily quiz|good morning|good evening|good afternoon|good night)\b/i.test(
      lower
    );

  let mentionedRegion: string | undefined;
  for (const st of INDIAN_STATES_AND_UTS) {
    if (lower.includes(st.toLowerCase())) {
      mentionedRegion = st;
      break;
    }
  }

  const isCelebrationQuery =
    (mentionsFestival && (wantsToday || wantsUpcoming || wantsGreeting || Boolean(mentionedRegion) || /\b(which|what|tell me|about|create|write)\b/i.test(lower))) ||
    (wantsGreeting && /\b(friends?|family|everyone|today)\b/i.test(lower));

  return {
    isCelebrationQuery,
    isDailyCompanionQuery,
    wantsGreeting,
    wantsUpcoming,
    wantsToday,
    mentionedRegion,
  };
}
