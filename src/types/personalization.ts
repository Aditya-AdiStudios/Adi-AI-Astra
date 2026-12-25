export type PersonalizationPreferenceCategory =
  | "language"
  | "tone"
  | "length"
  | "style"
  | "formatting"
  | "study"
  | "technical"
  | "communication"
  | "feedback";

export type PersonalizationPreferenceSource =
  | "interaction"
  | "like"
  | "dislike"
  | "manual";

export type FeedbackCategory =
  | "accuracy"
  | "relevance"
  | "too_long"
  | "too_short"
  | "tone"
  | "formatting"
  | "instructions"
  | "clarity"
  | "other";

export interface LearnedPreferenceItem {
  id: string;
  key: string;
  category: PersonalizationPreferenceCategory;
  label: string;
  value: string;
  confidence: number; // 0..1
  evidenceCount: number;
  source: PersonalizationPreferenceSource;
  updatedAt: number;
  userEdited?: boolean;
}

export interface PersonalizationProfile {
  userId: string;
  modelTrainingEnabled: boolean;
  consentGivenAt: number | null;
  preferredLanguage: string | null;
  preferredTone: string | null;
  preferredResponseLength: string | null;
  preferredExplanationStyle: string | null;
  preferredFormatting: string | null;
  studyPreferences: string | null;
  technicalKnowledgeLevel: string | null;
  communicationStyle: string | null;
  frequentlyRequestedFormats: string[];
  positiveFeedbackPatterns: string[];
  negativeFeedbackPatterns: string[];
  learnedPreferences: LearnedPreferenceItem[];
  confidenceScores: Record<string, number>;
  signalCounters: Record<string, number>;
  totalInteractionsAnalyzed: number;
  totalLikesAnalyzed: number;
  totalDislikesAnalyzed: number;
  lastUpdated: number;
  version: number;
}

export interface ResponseFeedbackRecord {
  id: string;
  userId: string;
  sessionId?: string;
  messageId?: string;
  modelUsed?: string;
  rating: "like" | "dislike";
  reason?: string;
  categories: FeedbackCategory[];
  responseWordCount?: number;
  promptExcerpt?: string;
  createdAt: number;
}

export const PERSONALIZATION_LIMITS = {
  MAX_LEARNED_PREFERENCES: 40,
  MAX_FORMAT_ITEMS: 12,
  MAX_FEEDBACK_PATTERNS: 15,
  MAX_PREF_LABEL_LEN: 80,
  MAX_PREF_VALUE_LEN: 220,
  MAX_FIELD_LEN: 160,
  MAX_REASON_LEN: 400,
  MAX_PROMPT_EXCERPT_LEN: 240,
  MAX_MODEL_LEN: 120,
  MIN_CONFIDENCE_FOR_PROMPT: 0.52,
  MIN_EVIDENCE_FOR_PROMOTION: 2,
} as const;

export function createDefaultPersonalizationProfile(userId: string): PersonalizationProfile {
  return {
    userId: userId || "guest",
    modelTrainingEnabled: false,
    consentGivenAt: null,
    preferredLanguage: null,
    preferredTone: null,
    preferredResponseLength: null,
    preferredExplanationStyle: null,
    preferredFormatting: null,
    studyPreferences: null,
    technicalKnowledgeLevel: null,
    communicationStyle: null,
    frequentlyRequestedFormats: [],
    positiveFeedbackPatterns: [],
    negativeFeedbackPatterns: [],
    learnedPreferences: [],
    confidenceScores: {},
    signalCounters: {},
    totalInteractionsAnalyzed: 0,
    totalLikesAnalyzed: 0,
    totalDislikesAnalyzed: 0,
    lastUpdated: Date.now(),
    version: 1,
  };
}
