import crypto from "crypto";
import {
  SUPPORTED_GREETING_LANGUAGES,
  type GeneratedGreetingResult,
  type GreetingLanguage,
  type GreetingStyle,
  type OccasionRecord,
} from "../../shared/celebrations.js";
import { getAI, hasGeminiApiKey } from "../core/aiClients.js";
import {
  getRecentGreetingPreviewsForAvoidance,
  hasGreetingBeenSent,
  recordGreetingHistory,
} from "./greetingHistoryService.js";

function sanitizeDisplayName(raw?: string): string {
  const clean = String(raw || "").trim().replace(/[<>{}]/g, "").slice(0, 60);
  if (!clean) return "";
  return clean.split(/\s+/)[0];
}

function languageLabel(code: GreetingLanguage): string {
  return SUPPORTED_GREETING_LANGUAGES.find((l) => l.code === code)?.label || "English";
}

function buildFallbackGreeting(params: {
  occasionName: string;
  emoji: string;
  userName: string;
  language: GreetingLanguage;
  style: GreetingStyle;
  recipient?: string;
}): string {
  const nameSuffix = params.recipient
    ? ""
    : params.userName
    ? `, ${params.userName}`
    : "";
  const lower = params.occasionName.toLowerCase();

  if (params.language === "hi") {
    if (lower.includes("holi")) {
      return `होली की हार्दिक शुभकामनाएँ${nameSuffix}! ${params.emoji}\n\nआपका जीवन सुंदर रंगों, खुशियों, प्रेम और अनंत अवसरों से भरा रहे। आपको और आपके परिवार को रंगों के इस पावन पर्व की ढेर सारी बधाइयाँ!`;
    }
    if (lower.includes("diwali") || lower.includes("deepavali")) {
      return `दीपावली की हार्दिक शुभकामनाएँ${nameSuffix}! ${params.emoji}\n\nदीपों का यह पावन प्रकाश आपके जीवन को रोशन करे और आपके घर में सुख, शांति, समृद्धि व सफलता लेकर आए।`;
    }
    if (lower.includes("new year")) {
      return `नव वर्ष की हार्दिक शुभकामनाएँ${nameSuffix}! ${params.emoji}\n\nएक नया साल, एक नई शुरुआत! यह वर्ष आपके लिए नई उपलब्धियाँ, सुखद यादें, उत्तम स्वास्थ्य और अनगिनत खुशियाँ लेकर आए।`;
    }
    if (lower.includes("eid")) {
      return `ईद मुबारक${nameSuffix}! ${params.emoji}\n\nयह पावन अवसर आपके और आपके प्रियजनों के जीवन में शांति, खुशहाली, बरकत और समृद्धि लेकर आए।`;
    }
    if (lower.includes("christmas")) {
      return `क्रिसमस की हार्दिक शुभकामनाएँ${nameSuffix}! ${params.emoji}\n\nआपका यह दिन स्नेह, शांति, प्रेम और अपने प्रियजनों के साथ बिताए खूबसूरत पलों से भरा रहे।`;
    }
    return `${params.occasionName} की हार्दिक शुभकामनाएँ${nameSuffix}! ${params.emoji}\n\nयह विशेष अवसर आपके जीवन में नई ऊर्जा, खुशियाँ और सफलता लेकर आए।`;
  }

  if (params.language === "bilingual_hi_en") {
    const enLine = buildFallbackGreeting({ ...params, language: "en" }).split("\n\n")[1] || "";
    const hiLine = buildFallbackGreeting({ ...params, language: "hi" }).split("\n\n")[0] || "";
    return `${hiLine}\n\nHappy ${params.occasionName}${nameSuffix}! ${params.emoji} ${enLine}`;
  }

  if (lower.includes("holi")) {
    return `Happy Holi${nameSuffix}! ${params.emoji}\n\nMay your life be filled with beautiful colours, happiness, love, and endless opportunities. Wishing you and your family a joyful and colourful Holi!`;
  }
  if (lower.includes("diwali") || lower.includes("deepavali")) {
    return `Happy Diwali${nameSuffix}! ${params.emoji}\n\nMay the light of diyas brighten your life, remove every darkness, and bring happiness, prosperity, and success to your home.`;
  }
  if (lower.includes("new year")) {
    return `Happy New Year${nameSuffix}! ${params.emoji}\n\nA brand-new year, a brand-new beginning! May this year bring you new achievements, beautiful memories, good health, and unlimited happiness.`;
  }
  if (lower.includes("christmas")) {
    return `Merry Christmas${nameSuffix}! ${params.emoji}\n\nMay your day be filled with warmth, peace, love, and beautiful moments with the people who matter most.`;
  }
  if (lower.includes("eid")) {
    return `Eid Mubarak${nameSuffix}! ${params.emoji}\n\nMay this special occasion bring peace, happiness, blessings, and prosperity to you and your loved ones.`;
  }

  if (params.style === "professional") {
    return `Warm wishes on ${params.occasionName}${nameSuffix}. ${params.emoji}\n\nMay this occasion bring renewed inspiration, well-being, and continued success to you and your team.`;
  }
  if (params.style === "short") {
    return `Wishing you a joyful ${params.occasionName}${nameSuffix}! ${params.emoji} May today bring warmth, smiles, and positive energy.`;
  }
  return `Happy ${params.occasionName}${nameSuffix}! ${params.emoji}\n\nWishing you a wonderful day filled with joy, good health, meaningful moments, and countless new opportunities.`;
}

function buildShortTitle(occasionName: string, emoji: string, userName: string): string {
  const lower = occasionName.toLowerCase();
  const suffix = userName ? `, ${userName}` : "";
  if (lower.includes("christmas")) return `Merry Christmas${suffix}! ${emoji}`;
  if (lower.includes("eid")) return `Eid Mubarak${suffix}! ${emoji}`;
  if (lower.includes("new year")) return `Happy New Year${suffix}! ${emoji}`;
  return `Happy ${occasionName}${suffix}! ${emoji}`;
}

export async function generatePersonalizedGreeting(params: {
  userId?: string;
  userName?: string;
  occasion: Pick<OccasionRecord, "id" | "name" | "emoji" | "category" | "locationRelevance" | "shortDescription"> & {
    date: string;
  };
  language: GreetingLanguage;
  style: GreetingStyle;
  recipient?: string;
  forceRegenerate?: boolean;
  saveToHistory?: boolean;
  greetingType?: "occasion" | "manual";
}): Promise<GeneratedGreetingResult> {
  const userName = sanitizeDisplayName(params.userName);
  const gType = params.greetingType || "occasion";

  // Duplicate prevention when not explicitly regenerating
  if (!params.forceRegenerate && params.userId && gType === "occasion") {
    const existing = await hasGreetingBeenSent({
      userId: params.userId,
      occasionId: params.occasion.id,
      dateKey: params.occasion.date,
      greetingType: "occasion",
    });
    if (existing && existing.contentPreview) {
      return {
        id: existing.id,
        occasionId: existing.occasionId,
        occasionName: existing.occasionName,
        dateKey: existing.dateKey,
        language: existing.language,
        style: existing.style,
        greetingText: existing.contentPreview,
        shortTitle: buildShortTitle(params.occasion.name, params.occasion.emoji, userName),
        imagePromptSuggestion: `Create a warm, tasteful, high-resolution ${params.occasion.name} greeting card illustration celebrating ${params.occasion.locationRelevance} heritage, clean festive typography reading "${params.occasion.name}".`,
        generatedBy: "template",
        cachedFromHistory: true,
        createdAt: existing.createdAt,
      };
    }
  }

  const avoidPreviews =
    params.userId ? await getRecentGreetingPreviewsForAvoidance(params.userId, params.occasion.name, 4) : [];

  let greetingText = "";
  let generatedBy: "ai" | "template" = "template";

  if (hasGeminiApiKey()) {
    try {
      const styleInstruction =
        params.style === "short"
          ? "1–2 warm, memorable sentences."
          : params.style === "warm_long"
          ? "3–5 heartfelt, emotional sentences with a warm closing."
          : params.style === "professional"
          ? "Polite, polished, and respectful tone suitable for colleagues or clients."
          : params.style === "bilingual"
          ? "Combine one expressive line in Hindi (Devanagari) with a natural English message."
          : "Friendly, warm, joyful, natural 2–3 sentences.";

      const targetLang =
        params.language === "bilingual_hi_en" ? "Hindi (Devanagari) and English" : languageLabel(params.language);
      const audienceLine = params.recipient
        ? `Intended recipient: ${params.recipient.slice(0, 80)} (do not address it only to the sender).`
        : userName
        ? `Address the greeting personally to: ${userName}.`
        : `Write a warm personal greeting without assuming a name.`;

      const avoidBlock =
        avoidPreviews.length > 0
          ? `\nDo NOT repeat or closely paraphrase these previous greetings:\n${avoidPreviews.map((p) => `- ${p}`).join("\n")}`
          : "";

      const prompt = `Write an original, natural, respectful greeting for "${params.occasion.name}" ${params.occasion.emoji}.
Date: ${params.occasion.date}
Context: ${params.occasion.shortDescription} (${params.occasion.locationRelevance})
Language: ${targetLang}
Style: ${styleInstruction}
${audienceLine}
Avoid clichés, excessive exclamation marks, and do not assume the reader's religion.${avoidBlock}
Return ONLY the greeting message text itself (no quotes, no markdown headings).`;

      const res: any = await Promise.race([
        getAI().models.generateContent({
          model: "gemini-2.5-flash",
          contents: prompt,
          config: { temperature: 0.85 },
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("greeting timeout")), 8_000)),
      ]);

      const candidate = String(res?.text || "").trim().replace(/^["']|["']$/g, "");
      if (candidate.length >= 16 && candidate.length <= 1200) {
        greetingText = candidate;
        generatedBy = "ai";
      }
    } catch {}
  }

  if (!greetingText) {
    greetingText = buildFallbackGreeting({
      occasionName: params.occasion.name,
      emoji: params.occasion.emoji,
      userName,
      language: params.language,
      style: params.style,
      recipient: params.recipient,
    });
  }

  const createdAt = Date.now();
  const id = `grt_${crypto.randomBytes(8).toString("hex")}`;

  if (params.saveToHistory !== false && params.userId) {
    await recordGreetingHistory({
      userId: params.userId,
      occasionId: params.occasion.id,
      occasionName: params.occasion.name,
      dateKey: params.occasion.date,
      greetingType: gType,
      language: params.language,
      style: params.style,
      contentPreview: greetingText,
      notificationStatus: "none",
      deliveryStatus: "generated",
    }).catch(() => {});
  }

  return {
    id,
    occasionId: params.occasion.id,
    occasionName: params.occasion.name,
    dateKey: params.occasion.date,
    language: params.language,
    style: params.style,
    greetingText,
    shortTitle: buildShortTitle(params.occasion.name, params.occasion.emoji, userName),
    imagePromptSuggestion: `Create a beautiful, tasteful, high-resolution ${params.occasion.name} greeting card image with warm lighting, authentic ${params.occasion.locationRelevance} festive motifs, clean composition, and crisp text reading "Happy ${params.occasion.name}".`,
    generatedBy,
    createdAt,
  };
}
