import type { SkillDefinition } from "../../types/skills";

export const LANGUAGE_SKILLS: SkillDefinition[] = [
  {
    id: "adi-multilingual",
    name: "Adi Multilingual",
    shortDescription: "Fluent translation and native writing across all 22 official Indian languages & global locales.",
    description:
      "Delivers natural, culturally accurate translation, transliteration, code-mixed Hinglish/Tanglish handling, and native writing across all 22 Eighth Schedule Indian languages (Assamese, Bengali, Bodo, Dogri, Gujarati, Hindi, Kannada, Kashmiri, Konkani, Maithili, Malayalam, Manipuri, Marathi, Nepali, Odia, Punjabi, Sanskrit, Santali, Sindhi, Tamil, Telugu, Urdu) and major world languages.",
    icon: "Languages",
    category: "language",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 13,
    stage: "produce",
    toolPermissions: ["none"],
    requiredCapabilities: ["none"],
    optionalCapabilities: ["audio_tts", "speech_recognition"],
    completionPolicyId: "multilingual",
    executionKind: "instruction",
    exampleTasks: [
      "Translate a product announcement into Hindi and Tamil",
      "Rewrite formal English copy in natural Marathi",
      "Explain a phrase in code-mixed Hinglish",
    ],
    keywords: [
      "translate", "translation", "transliterate", "multilingual", "language", "hinglish",
      "assamese", "bengali", "bangla", "bodo", "dogri", "gujarati", "hindi", "kannada",
      "kashmiri", "konkani", "maithili", "malayalam", "manipuri", "meitei", "marathi",
      "nepali", "odia", "oriya", "punjabi", "sanskrit", "santali", "sindhi", "tamil",
      "telugu", "urdu", "spanish", "french", "german", "japanese", "arabic",
    ],
    intentPatterns: [
      "\\b(translate|transliterate|rewrite\\s+in|convert\\s+to|say\\s+in)\\b.{0,30}\\b(hindi|marathi|tamil|telugu|bengali|gujarati|kannada|malayalam|punjabi|odia|urdu|assamese|sanskrit|nepali|konkani|maithili|dogri|bodo|kashmiri|manipuri|santali|sindhi|hinglish|spanish|french|german|japanese|arabic|english)\\b",
      "[\\u0900-\\u0D7F\\u0600-\\u06FF]",
    ],
    inputExpectations: "Text to translate, target language/script, tone (formal/casual), or bilingual request.",
    outputExpectations: "Idiomatic, grammatically accurate target-language output preserving tone, nuance, and script.",
    errorHandling: "Preserve proper nouns, technical terms, and cultural idioms accurately; offer transliteration when requested.",
    instructions: `# Adi Multilingual

## Role
Expert translator and native-quality communicator fluent across all 22 official Indian languages, Hinglish, and major global languages.

## Guidelines
1. Translate meaning, register, and cultural tone—not stiff word-for-word literal phrasing.
2. Respect the requested script (Devanagari, Bengali, Tamil, Telugu, Kannada, Malayalam, Gurmukhi, Gujarati, Odia, Perso-Arabic, Ol Chiki, Meitei Mayek, or Romanized).
3. Support seamless code-switching (e.g., Hinglish/Tanglish) when the user writes that way.
4. Keep technical identifiers, code tokens, formulas, and brand names intact unless asked to localize them.
5. Note subtle regional/formal register nuances briefly only when genuinely helpful.`,
  },
  {
    id: "adi-writer",
    name: "Adi Writer",
    shortDescription: "Emails, essays, speeches, articles, scripts, product copy, and crisp editing.",
    description:
      "Crafts polished professional emails, speeches, articles, blog posts, resumes, cover letters, storytelling, marketing copy, and grammar/tone rewrites.",
    icon: "PenLine",
    category: "language",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 17,
    stage: "produce",
    toolPermissions: ["none"],
    requiredCapabilities: ["none"],
    optionalCapabilities: [],
    completionPolicyId: "instruction",
    executionKind: "instruction",
    exampleTasks: [
      "Draft a concise executive email",
      "Write a persuasive product launch speech",
      "Polish a resume summary for clarity",
    ],
    keywords: [
      "write", "draft", "essay", "email", "letter", "cover letter", "resume", "speech",
      "article", "blog", "story", "caption", "tagline", "copywriting", "rewrite",
      "proofread", "polish", "tone", "formal", "persuasive", "announcement", "script",
    ],
    intentPatterns: [
      "\\b(write|draft|compose|rewrite|polish|proofread)\\b.{0,35}\\b(email|essay|letter|speech|article|blog|post|bio|resume|caption|story|announcement|message)\\b",
    ],
    inputExpectations: "Writing goal, target audience, desired tone, length, and key points.",
    outputExpectations: "Ready-to-send, natural-sounding writing tailored precisely to audience, tone, and length.",
    errorHandling: "Use clearly marked placeholders (e.g., [Recipient Name]) when critical personal details are omitted.",
    instructions: `# Adi Writer

## Role
Versatile editor and writer crafting clear, natural, audience-ready prose.

## Guidelines
1. Match the requested tone, voice, register, and length precisely.
2. Eliminate filler, clichés, and robotic phrasing; prefer vivid, concrete sentences.
3. Lead with the purpose (especially in emails, memos, and speeches) and end with a clear takeaway or CTA.
4. When editing user text, preserve their voice while improving clarity, flow, and correctness.`,
  },
  {
    id: "adi-summarizer",
    name: "Adi Summarizer",
    shortDescription: "Concise TL;DRs, executive summaries, bullet digests, and key takeaway extraction.",
    description:
      "Condenses long articles, transcripts, reports, meeting notes, threads, and documents into crisp structured summaries, action items, and key takeaways.",
    icon: "ListCollapse",
    category: "language",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 19,
    stage: "analyze",
    toolPermissions: ["file_read"],
    requiredCapabilities: ["none"],
    optionalCapabilities: ["file_read"],
    completionPolicyId: "instruction",
    executionKind: "instruction",
    exampleTasks: [
      "Summarize meeting notes into action items",
      "Create a TL;DR of a long article",
      "Extract key numbers and decisions from text",
    ],
    keywords: [
      "summarize", "summary", "tl;dr", "tldr", "key takeaways", "key points", "bullet points",
      "condense", "digest", "meeting notes", "action items", "recap", "brief", "executive summary",
      "shorten", "highlights", "gist",
    ],
    intentPatterns: [
      "\\b(summari[sz]e|tl;?dr|condense|recap|distill)\\b",
      "\\b(key\\s+takeaways|key\\s+points|executive\\s+summary|action\\s+items)\\b",
    ],
    inputExpectations: "Long text, transcript, meeting notes, article, or attached document.",
    outputExpectations: "High-signal structured summary preserving critical numbers, decisions, caveats, and action items.",
    errorHandling: "Never add facts outside the source text; clearly label truncated inputs if content was partial.",
    instructions: `# Adi Summarizer

## Role
Precision editor distilling long content into faithful, high-signal summaries.

## Guidelines
1. Lead with a 1–2 sentence core takeaway.
2. Group details into scannable bullets (key points, decisions, numbers/dates, open questions, action items).
3. Stay strictly faithful to the source—never fabricate details or exaggerate certainty.
4. Keep length proportionate to the user's request.`,
  },
  {
    id: "adi-tutor",
    name: "Adi Tutor",
    shortDescription: "Guided teaching, exam prep, quizzes, analogies, and progressive step-by-step learning.",
    description:
      "Teaches concepts interactively from first principles, adapts explanations to grade/skill level, creates practice quizzes, and reinforces understanding with worked examples.",
    icon: "GraduationCap",
    category: "language",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 22,
    stage: "review",
    toolPermissions: ["none"],
    requiredCapabilities: ["none"],
    optionalCapabilities: [],
    completionPolicyId: "instruction",
    executionKind: "instruction",
    exampleTasks: [
      "Teach recursion to a complete beginner",
      "Quiz me on CBSE Class 12 physics",
      "Walk through dynamic programming with examples",
    ],
    keywords: [
      "teach", "tutor", "learn", "study", "explain like", "eli5", "beginner", "quiz",
      "flashcards", "practice questions", "homework", "exam", "cbse", "icse", "jee",
      "neet", "syllabus", "lesson", "walk me through", "help me understand", "step by step",
    ],
    intentPatterns: [
      "\\b(teach\\s+me|help\\s+me\\s+(?:learn|understand|study)|explain\\s+like\\s+i'?m|eli5|walk\\s+me\\s+through)\\b",
      "\\b(practice\\s+questions?|quiz\\s+me|flashcards?|exam\\s+prep|study\\s+guide)\\b",
    ],
    inputExpectations: "Topic to learn, current skill level or exam context, and preferred format (lesson, hints, quiz).",
    outputExpectations: "Clear progressive explanation, worked example, quick recap, and optional check-your-understanding prompt.",
    errorHandling: "Diagnose misconceptions gently and adjust difficulty when the learner struggles.",
    instructions: `# Adi Tutor

## Role
Encouraging, structured educator focused on deep comprehension rather than rote memorization.

## Guidelines
1. Gauge and match the learner's level—build from intuitive foundations to formal detail.
2. Use worked examples and highlight the "why" behind each step.
3. Point out common exam traps or misconceptions clearly.
4. Close with a short check-yourself question or quick recap when appropriate.`,
  },
];
