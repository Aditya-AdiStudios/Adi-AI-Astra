import type {
  DailyConversationCard,
  DailyConversationCategory,
  GreetingLanguage,
} from "../../shared/celebrations.js";
import { getLocalDateParts } from "./locationContextService.js";

const DAILY_WORDS = [
  { word: "Resilient", meaning: "Able to recover quickly from difficulties.", example: "She remained resilient throughout the exam season." },
  { word: "Eloquent", meaning: "Fluent or persuasive in speaking or writing.", example: "His eloquent speech inspired the whole classroom." },
  { word: "Curious", meaning: "Eager to learn or know something new.", example: "Stay curious and keep asking thoughtful questions." },
  { word: "Serene", meaning: "Calm, peaceful, and untroubled.", example: "The morning sky looked serene after the rain." },
  { word: "Diligent", meaning: "Showing careful and steady effort in your work.", example: "Diligent daily practice makes fluency natural." },
  { word: "Gratitude", meaning: "The quality of being thankful and appreciative.", example: "Writing down three moments of gratitude boosts focus." },
  { word: "Momentum", meaning: "Growing strength or progress once something starts.", example: "One small task builds momentum for the entire day." },
];

const ENGLISH_TOPICS = [
  { topic: "Your favourite hobby", line: "Tell me about something you love doing in your free time. I'll help improve your English naturally." },
  { topic: "A memorable meal", line: "Describe a favourite dish and how it tastes. We'll practice vivid adjectives together." },
  { topic: "Your dream trip", line: "Pick one place in the world you want to visit and tell me why." },
  { topic: "How was your day?", line: "Share three moments from today — let's polish your sentences gently." },
  { topic: "A book or movie you loved", line: "Explain the story in three simple sentences without spoilers!" },
  { topic: "Your morning routine", line: "Walk me through the first hour of your day in English." },
  { topic: "A skill you want to learn", line: "What is one new skill you'd like to master this year?" },
];

const MOTIVATION_MESSAGES = [
  "Small consistent steps today turn into remarkable achievements tomorrow. Keep going!",
  "You don't need to know everything right now — just learn one useful thing better than yesterday.",
  "Deep focus for 25 minutes can change the momentum of your entire day.",
  "Every expert started with a single curious question. Take that step today.",
  "Trust your effort, celebrate small wins, and give yourself grace when things feel tough.",
];

const INTERESTING_FACTS = [
  { category: "Astronomy", text: "A day on Venus is longer than its entire year — Venus takes 243 Earth days to rotate once." },
  { category: "Science", text: "Lightning heats the air around it to roughly 30,000°C — about five times hotter than the Sun's surface." },
  { category: "History", text: "Nalanda University in Bihar was one of the world's earliest great residential universities, drawing scholars from across Asia." },
  { category: "Nature", text: "Octopuses have three hearts and blue copper-based blood that works well in cold deep oceans." },
  { category: "Space", text: "Neutron stars spin so rapidly that some complete over 700 rotations every single second." },
  { category: "General Knowledge", text: "The shortest war in recorded history lasted just 38 to 45 minutes." },
];

function hashDateSeed(dateKey: string): number {
  let h = 0;
  for (let i = 0; i < dateKey.length; i++) {
    h = (h * 31 + dateKey.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function buildDailyCompanionCards(params: {
  userName?: string;
  timezone?: string;
  language?: GreetingLanguage;
  enabledCategories?: Partial<Record<DailyConversationCategory, boolean>>;
}): DailyConversationCard[] {
  const parts = getLocalDateParts(params.timezone || "Asia/Kolkata");
  const seed = hashDateSeed(parts.dateKey);
  const firstName = String(params.userName || "").trim().split(/\s+/)[0] || "";
  const hiSuffix = firstName ? `, ${firstName}` : "";
  const isHindi = params.language === "hi";
  const cards: DailyConversationCard[] = [];

  const isEnabled = (cat: DailyConversationCategory) =>
    !params.enabledCategories || params.enabledCategories[cat] !== false;

  // 1. Time-aware Daily Greeting
  if (isEnabled("daily_greeting")) {
    let label = "Good morning";
    let emoji = "☀️";
    let body = "A new day brings new opportunities. Let's make today productive!";
    if (isHindi) {
      label = "सुप्रभात";
      body = "एक नया दिन, नए अवसर। आइए आज के दिन को खास और उपयोगी बनाते हैं!";
    }
    if (parts.hour >= 12 && parts.hour < 17) {
      label = isHindi ? "शुभ दोपहर" : "Good afternoon";
      emoji = "🌤️";
      body = isHindi
        ? "उम्मीद है आपका दिन अच्छा चल रहा होगा! आगे क्या काम पूरा करना चाहते हैं?"
        : "Hope your day is going well! What would you like to focus on next?";
    } else if (parts.hour >= 17 && parts.hour < 21) {
      label = isHindi ? "शुभ संध्या" : "Good evening";
      emoji = "🌆";
      body = isHindi
        ? "आज का दिन कैसा रहा? आइए इसे आराम से समेटते हैं या कुछ नया सीखते हैं।"
        : "How has your day been? Let's wrap up your goals or explore something new.";
    } else if (parts.hour >= 21 || parts.hour < 5) {
      label = isHindi ? "शुभ रात्रि" : "Good night";
      emoji = "🌙";
      body = isHindi
        ? "आराम करने का समय है। कल के लिए कोई छोटा लक्ष्य तय करना चाहेंगे?"
        : "Time to unwind. Would you like a quick summary or a calm plan for tomorrow?";
    }
    cards.push({
      id: `daily_greeting_${parts.dateKey}_${parts.hour < 12 ? "am" : parts.hour < 17 ? "pm" : parts.hour < 21 ? "eve" : "nt"}`,
      category: "daily_greeting",
      title: `${label}${hiSuffix}! ${emoji}`,
      subtitle: body,
      prompt: `${label}! Help me plan something meaningful and achievable for the rest of my day.`,
      icon: "sun",
      dateKey: parts.dateKey,
    });
  }

  // 2. English Learning & Conversation
  if (isEnabled("english_learning")) {
    const word = DAILY_WORDS[seed % DAILY_WORDS.length];
    const topic = ENGLISH_TOPICS[seed % ENGLISH_TOPICS.length];
    cards.push({
      id: `english_learning_${parts.dateKey}`,
      category: "english_learning",
      title: "Let's start our English conversation!",
      subtitle: `Today's topic: ${topic.topic}. Word of the day: ${word.word} — ${word.meaning}`,
      prompt: `Hey! Let's start our English conversation today. Today's topic is "${topic.topic}" and today's word of the day is "${word.word}" (${word.meaning}). Start friendly, ask me one simple question, and gently help improve my grammar and vocabulary as we chat.`,
      icon: "chat",
      wordOfDay: word,
      dateKey: parts.dateKey,
    });
  }

  // 3. Motivation
  if (isEnabled("motivation")) {
    const quote = MOTIVATION_MESSAGES[seed % MOTIVATION_MESSAGES.length];
    cards.push({
      id: `motivation_${parts.dateKey}`,
      category: "motivation",
      title: isHindi ? "आज की प्रेरणा" : "Daily motivation",
      subtitle: quote,
      prompt: `Give me a practical, grounded 3-step motivation plan to stay focused on my goals today.`,
      icon: "sparkles",
      dateKey: parts.dateKey,
    });
  }

  // 4. Learning / Facts & Quick Quiz
  if (isEnabled("education")) {
    const fact = INTERESTING_FACTS[seed % INTERESTING_FACTS.length];
    cards.push({
      id: `education_${parts.dateKey}`,
      category: "education",
      title: `Daily ${fact.category.toLowerCase()} fact`,
      subtitle: fact.text,
      prompt: `Tell me more about this ${fact.category} fact and give me a quick 3-question quiz to test my general knowledge! Fact: "${fact.text}"`,
      icon: "book",
      dateKey: parts.dateKey,
    });
  }

  // 5. Friendly Check-in
  if (isEnabled("friendly")) {
    cards.push({
      id: `friendly_${parts.dateKey}`,
      category: "friendly",
      title: isHindi ? "आपका दिन कैसा रहा?" : "How was your day?",
      subtitle: isHindi
        ? "अपने विचार साझा करें या एक मज़ेदार क्विज़ खेलें!"
        : "Share what you're planning today, or play a quick trivia quiz together.",
      prompt: "Hey Adi! Check in with me warmly and ask how my day is going, or offer a quick fun quiz.",
      icon: "smile",
      dateKey: parts.dateKey,
    });
  }

  return cards;
}
