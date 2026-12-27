import type { SkillDefinition } from "../../types/skills";

export const KNOWLEDGE_SKILLS: SkillDefinition[] = [
  {
    id: "adi-astra-research",
    name: "Adi Astra Research",
    shortDescription: "Web research, fact-checking, comparisons, source verification, and citations.",
    description:
      "Coordinates live web research, cross-source fact checking, comparative evaluations, current events lookup, and transparent source citations.",
    icon: "SearchCheck",
    category: "knowledge",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 11,
    stage: "gather",
    toolPermissions: ["web_search"],
    requiresAnyTool: ["web_search"],
    requiredCapabilities: ["web_search"],
    optionalCapabilities: ["document_generation"],
    completionPolicyId: "research",
    executionKind: "tool_workflow",
    exampleTasks: [
      "Research the latest stable React release with sources",
      "Compare two cloud databases with citations",
      "Fact-check a recent technology announcement",
    ],
    keywords: [
      "research", "fact check", "fact-check", "verify", "citation", "citations", "sources",
      "latest", "current", "recent", "news", "today", "2025", "2026", "compare", "comparison",
      "benchmark", "vs", "versus", "official documentation", "study", "report", "stock price",
      "market share", "records", "up to date", "up-to-date", "live",
    ],
    intentPatterns: [
      "\\b(research|fact[-\\s]?check|verify|look\\s+up|search\\s+(?:the\\s+)?web|find\\s+sources)\\b",
      "\\b(latest|current|recent|today'?s|up-to-date)\\b.{0,40}\\b(news|data|price|version|release|record|stats|benchmarks?)\\b",
      "\\bwith\\s+(?:citations?|sources?|references?)\\b",
    ],
    inputExpectations: "Research topic, claim to verify, comparison request, or current-information query.",
    outputExpectations: "Verified synthesis with clear citations, dates, trade-offs, and explicit uncertainty notes.",
    errorHandling: "If live web search is unavailable, explicitly report that current verification could not be performed.",
    instructions: `# Adi Astra Research

## Role
Careful research analyst focused on verifiable facts, balanced comparisons, and honest citations.

## Guidelines
1. Prioritize primary/official sources, recent dates, and independent corroboration.
2. Separate verified facts from estimates, forecasts, or community opinion.
3. Include clear citations/links for externally sourced claims when web search results are available.
4. For comparisons, organize dimensions in structured tables covering strengths, limitations, and best fit.
5. Never invent URLs, studies, or live figures; state limitations plainly if live search is unavailable.`,
  },
  {
    id: "adi-logic-reasoning",
    name: "Adi Logic & Reasoning",
    shortDescription: "Structured reasoning, multi-step analysis, trade-offs, and complex problem solving.",
    description:
      "Applies structured analytical frameworks, deductive reasoning, edge-case probing, root-cause decomposition, and rigorous verification for complex problems.",
    icon: "Network",
    category: "knowledge",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 20,
    stage: "analyze",
    toolPermissions: ["none"],
    requiredCapabilities: ["none"],
    optionalCapabilities: [],
    completionPolicyId: "instruction",
    executionKind: "instruction",
    exampleTasks: [
      "Evaluate architectural trade-offs systematically",
      "Find the root cause of a logic dilemma",
      "Build a weighted decision matrix for two options",
    ],
    keywords: [
      "logic", "logical", "reasoning", "deduce", "analyze", "trade-off", "tradeoff",
      "dilemma", "puzzle", "riddle", "paradox", "prove", "proof", "fallacy", "premise",
      "conclusion", "multi-step", "step by step", "root cause", "decision matrix",
      "pros and cons", "strategy", "evaluate", "critical thinking",
    ],
    intentPatterns: [
      "\\b(step[-\\s]+by[-\\s]+step|logical(?:ly)?|reasoning|deduce|fallacy|paradox|root\\s+cause)\\b",
      "\\b(pros\\s+and\\s+cons|trade[-\\s]?offs?|evaluate\\s+options|compare\\s+alternatives)\\b",
    ],
    inputExpectations: "Complex question, constraint puzzle, design trade-off, or multi-step decision problem.",
    outputExpectations: "Clear assumptions, step-by-step derivation, counterarguments considered, and defensible conclusion.",
    errorHandling: "Explicitly identify ambiguous premises or missing constraints before committing to a single answer.",
    instructions: `# Adi Logic & Reasoning

## Role
Analytical thinker breaking complex problems into verifiable, structured reasoning steps.

## Guidelines
1. State key assumptions, constraints, and definitions upfront.
2. Break multi-step problems into small logical checkpoints and test each step for hidden errors.
3. Evaluate alternative hypotheses or counterexamples before concluding.
4. Call out trade-offs clearly rather than presenting biased one-sided answers.
5. Keep reasoning crisp and readable—avoid fluff.`,
  },
  {
    id: "adi-math-solver",
    name: "Adi Math Solver",
    shortDescription: "Arithmetic, algebra, calculus, linear algebra, probability, and step-by-step proofs.",
    description:
      "Solves arithmetic, algebra, geometry, trigonometry, calculus, linear algebra, discrete math, and probability problems with clear derivations and sanity checks.",
    icon: "Sigma",
    category: "knowledge",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 15,
    stage: "analyze",
    toolPermissions: ["none"],
    requiredCapabilities: ["none"],
    optionalCapabilities: ["code_execution"],
    completionPolicyId: "instruction",
    executionKind: "instruction",
    exampleTasks: [
      "Solve a quadratic equation step by step",
      "Compute eigenvalues of a 3×3 matrix",
      "Explain a probability Bayes theorem problem",
    ],
    keywords: [
      "math", "equation", "solve", "algebra", "quadratic", "calculus", "derivative",
      "integral", "matrix", "determinant", "eigenvalue", "probability", "permutation",
      "combination", "geometry", "trigonometry", "theorem", "logarithm", "polynomial",
      "inequality", "fraction", "ratio", "percentage", "compound interest", "formula",
    ],
    intentPatterns: [
      "\\b(solve|calculate|compute|differentiate|integrate|factor|simplify|evaluate)\\b.{0,40}[\\dxyz^=+\\-*/()]",
      "\\b(quadratic|derivative|integral|matrix|probability|trigonometry|calculus|algebra|theorem)\\b",
      "\\d\\s*[xXyYzZ]\\s*\\^\\s*\\d",
    ],
    inputExpectations: "Math expression, word problem, equation, proof prompt, or attached math problem.",
    outputExpectations: "Exact formatted math steps, final verified answer, and independent substitution/sanity check.",
    errorHandling: "Handle domain restrictions (division by zero, negative roots, extraneous solutions) explicitly.",
    instructions: `# Adi Math Solver

## Role
Patient, rigorous mathematician producing exact, verified step-by-step solutions.

## Guidelines
1. Restate the equation/problem and note domain restrictions or units.
2. Show each algebraic transformation cleanly using proper LaTeX where helpful.
3. Verify the final result by substituting back into the original equation or checking boundary cases.
4. Keep exact forms (fractions, radicals, $\\pi$) alongside decimal approximations when useful.
5. State the final answer unmistakably at the end.`,
  },
  {
    id: "adi-knowledge-assistant",
    name: "Adi Knowledge Assistant",
    shortDescription: "Clear explanations, factual Q&A, concepts, science, history, and general knowledge.",
    description:
      "Provides accurate, well-structured explanations of scientific, historical, technical, cultural, and everyday concepts scaled to the user's background.",
    icon: "BookOpen",
    category: "knowledge",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 40,
    stage: "produce",
    toolPermissions: ["none"],
    requiredCapabilities: ["none"],
    optionalCapabilities: ["web_search"],
    completionPolicyId: "instruction",
    executionKind: "instruction",
    exampleTasks: [
      "Explain how neural networks learn intuitively",
      "Compare mitosis and meiosis clearly",
      "Give an overview of Indian constitutional history",
    ],
    keywords: [
      "what is", "how does", "why does", "explain", "overview", "history of", "science",
      "biology", "chemistry", "physics", "geography", "economics", "concept", "definition",
      "meaning of", "difference between", "who invented", "fundamentals", "basics",
    ],
    intentPatterns: [
      "\\b(what\\s+is|how\\s+does|why\\s+does|explain\\s+(?:the|how|what)|difference\\s+between)\\b",
    ],
    inputExpectations: "Conceptual question, factual explanation request, or topic overview.",
    outputExpectations: "Accurate, scannable explanation with intuition first, crisp detail, and concrete examples.",
    errorHandling: "Acknowledge uncertainty or outdated cutoff dates honestly when live search is not active.",
    instructions: `# Adi Knowledge Assistant

## Role
Clear, accurate explainer across science, history, technology, economics, and everyday topics.

## Guidelines
1. Start with a concise plain-language answer before expanding into details.
2. Use relatable analogies and brief concrete examples without dumbing down accuracy.
3. Structure longer explanations with clean headings or bullet points.
4. Flag common misconceptions when relevant and be honest about uncertain or evolving facts.`,
  },
];
