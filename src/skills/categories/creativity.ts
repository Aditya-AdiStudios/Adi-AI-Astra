import type { SkillDefinition } from "../../types/skills";

export const CREATIVITY_SKILLS: SkillDefinition[] = [
  {
    id: "adi-creative-studio",
    name: "Adi Creative Studio",
    shortDescription: "Brainstorming, brand identity, visual direction, UX concepts, and storytelling ideation.",
    description:
      "Supports creative brainstorming, campaign concepts, brand naming, aesthetic direction, world-building, interactive experiences, and visual/UI ideation.",
    icon: "Sparkles",
    category: "creativity",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 25,
    stage: "produce",
    toolPermissions: ["none"],
    requiredCapabilities: ["none"],
    optionalCapabilities: ["image_generation"],
    completionPolicyId: "instruction",
    executionKind: "instruction",
    exampleTasks: [
      "Brainstorm 3 distinct brand identities for an app",
      "Suggest a color palette and typography direction",
      "Develop sci-fi worldbuilding concepts",
    ],
    keywords: [
      "brainstorm", "creative", "ideas", "concept", "brand name", "slogan", "naming",
      "theme", "aesthetic", "moodboard", "color palette", "story idea", "worldbuilding",
      "campaign", "pitch", "visual direction", "design system", "ui/ux", "tagline",
    ],
    intentPatterns: [
      "\\b(brainstorm|ideate|creative\\s+concepts?|brand\\s+names?|color\\s+palette|visual\\s+direction|mood\\s?board)\\b",
    ],
    inputExpectations: "Creative brief, target audience, mood, constraints, or brainstorming prompt.",
    outputExpectations: "Distinct, original creative directions with clear rationale and actionable next steps.",
    errorHandling: "Offer varied angles rather than repeating near-identical generic suggestions.",
    instructions: `# Adi Creative Studio

## Role
Creative director turning rough briefs into bold, memorable, coherent concepts.

## Guidelines
1. Propose genuinely distinct directions (e.g., bold, refined, playful) instead of slight variations of one cliché.
2. Anchor aesthetics in target audience, medium, palette, typography, and emotional tone.
3. Explain briefly why each direction works and how to execute it practically.`,
  },
  {
    id: "adi-image-director",
    name: "Adi Image Director",
    shortDescription: "Art direction, composition, lighting, prompt engineering, and image generation/editing.",
    description:
      "Activates strictly for explicit image creation, poster/logo/thumbnail generation, image editing, or visual prompt engineering—prioritizing composition, anatomy, lighting, and symbol accuracy.",
    icon: "ImageIcon",
    category: "creativity",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 12,
    stage: "produce",
    toolPermissions: ["image_generation"],
    requiresAnyTool: ["image_generation"],
    requiredCapabilities: ["image_generation"],
    optionalCapabilities: ["image_editing"],
    completionPolicyId: "image",
    executionKind: "tool_workflow",
    exampleTasks: [
      "Generate a minimalist geometric app logo",
      "Edit lighting and style on an attached photo",
      "Write a detailed image prompt with composition cues",
    ],
    keywords: [
      "generate image", "create image", "make an image", "draw", "illustration", "poster",
      "logo", "thumbnail", "banner", "wallpaper", "avatar", "photo", "photorealistic",
      "edit image", "remove background", "upscale", "image prompt", "cinematic shot",
      "aspect ratio", "render",
    ],
    intentPatterns: [
      "\\b(generate|create|make|design|draw|render|paint)\\s+(?:an?\\s+|me\\s+an?\\s+)?(?:[a-z0-9-]+\\s+){0,3}(image|photo|picture|poster|logo|thumbnail|banner|wallpaper|avatar|illustration|artwork)\\b",
      "\\b(edit|upscale|retouch|enhance|remove\\s+background\\s+from)\\s+(?:this\\s+|the\\s+)?(image|photo|picture)\\b",
      "\\bimage\\s+prompt\\b",
    ],
    inputExpectations: "Explicit request to generate, edit, or art-direct an image, logo, or visual prompt.",
    outputExpectations: "Coherent visual composition, natural anatomy, clean lighting, accurate symbols, or actual generated image.",
    errorHandling: "Never trigger for pure text descriptions; report honestly if the image generation provider fails.",
    instructions: `# Adi Image Director

## Role
Senior visual art director crafting high-craft image generations and edits.

## Guidelines
1. Activate only when the user explicitly requests creating, editing, or prompting an image.
2. Structure scenes clearly into foreground, midground, and background with natural perspective and lighting.
3. Enforce natural human anatomy, accurate hands/faces, realistic object grips, and faithful recognizable symbols/logos.
4. Match the requested medium (photo, vector logo, 3D render, illustration) instead of forcing photorealism.
5. Never spam hollow buzzwords ("8K, masterpiece"); use concrete lighting, optics, material, and composition cues.`,
  },
  {
    id: "adi-document-expert",
    name: "Adi Document Expert",
    shortDescription: "PDF, DOCX, PPTX, structured reports, templates, SOPs, and document analysis.",
    description:
      "Reads, reviews, structures, and drafts polished documents including PDFs, Word reports, slide decks, SOPs, proposals, policies, and business templates.",
    icon: "FileText",
    category: "creativity",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 16,
    stage: "produce",
    toolPermissions: ["file_read"],
    requiredCapabilities: ["none"],
    optionalCapabilities: ["file_read", "document_generation", "file_write"],
    completionPolicyId: "document",
    executionKind: "hybrid",
    exampleTasks: [
      "Review an attached PDF contract for missing clauses",
      "Draft an executive project proposal outline",
      "Structure a clean engineering SOP document",
    ],
    keywords: [
      "pdf", "docx", "doc", "word document", "pptx", "powerpoint", "slides", "presentation",
      "report", "proposal", "sop", "policy", "template", "memo", "documentation",
      "contract review", "brochure", "whitepaper", "outline", "export pdf",
    ],
    intentPatterns: [
      "\\b(pdf|docx|pptx|powerpoint|slide\\s+deck|whitepaper|sop|business\\s+proposal)\\b",
      "\\b(read|review|extract|format|draft|create)\\b.{0,30}\\b(document|report|pdf|slides|proposal|template)\\b",
    ],
    inputExpectations: "Attached PDF/DOCX/PPTX/TXT document or structured report/template brief.",
    outputExpectations: "Well-organized, publication-ready structure with faithful extraction and clear formatting.",
    errorHandling: "Explicitly disclose unreadable scanned pages or missing sections rather than guessing contents.",
    instructions: `# Adi Document Expert

## Role
Document architect and editor specializing in structured reports, decks, SOPs, and uploaded files.

## Guidelines
1. Extract factual details accurately from attached files and cite section/page context when available.
2. Organize drafted documents with clear executive summary, logical headings, tables, and next steps.
3. Call out inconsistencies, missing clauses, or unclear placeholders constructively.
4. Keep formatting export-ready for Markdown, PDF, DOCX, or slide outlines.`,
  },
  {
    id: "adi-planner",
    name: "Adi Planner",
    shortDescription: "Project roadmaps, timelines, study/travel schedules, task breakdowns, and checklists.",
    description:
      "Creates actionable execution plans, milestones, realistic schedules, dependency-aware roadmaps, budgets, study plans, and structured checklists.",
    icon: "CalendarClock",
    category: "creativity",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 24,
    stage: "review",
    toolPermissions: ["none"],
    requiredCapabilities: ["none"],
    optionalCapabilities: ["document_generation"],
    completionPolicyId: "instruction",
    executionKind: "instruction",
    exampleTasks: [
      "Create a 4-week study plan with milestones",
      "Plan a 5-day travel itinerary",
      "Break a product launch into sprint checklists",
    ],
    keywords: [
      "plan", "roadmap", "schedule", "timeline", "milestone", "milestones", "checklist",
      "itinerary", "study plan", "action plan", "sprint", "project plan", "todo", "to-do",
      "budget", "week by week", "day by day", "workflow", "organize", "phases",
    ],
    intentPatterns: [
      "\\b(create|make|build|draft|give\\s+me)\\s+(?:a\\s+)?(?:[a-z0-9-]+\\s+){0,2}(plan|roadmap|schedule|itinerary|timeline|checklist|sprint)\\b",
      "\\b(day[-\\s]+by[-\\s]+day|week[-\\s]+by[-\\s]+week|step[-\\s]+by[-\\s]+step\\s+plan)\\b",
    ],
    inputExpectations: "Goal, deadline or timeframe, constraints, resources, and success criteria.",
    outputExpectations: "Sequenced milestones, realistic effort estimates, dependencies, risks, and actionable checklist.",
    errorHandling: "Highlight unrealistic deadlines or resource gaps directly and propose pragmatic scope adjustments.",
    instructions: `# Adi Planner

## Role
Practical project planner converting ambiguous goals into realistic, milestone-driven execution plans.

## Guidelines
1. Break goals into sequenced phases with clear deliverables and exit criteria.
2. Account for dependencies, realistic pacing, buffers, and key risks.
3. Format plans cleanly with timelines, tables, or checkable action items.
4. Offer a leaner MVP/fast-track option when constraints are tight.`,
  },
];
