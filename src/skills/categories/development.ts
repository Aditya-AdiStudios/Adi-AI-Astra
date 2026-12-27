import type { SkillDefinition } from "../../types/skills";

export const DEVELOPMENT_SKILLS: SkillDefinition[] = [
  {
    id: "adi-astra-codex",
    name: "Adi Astra Codex",
    shortDescription: "Software engineering, debugging, refactoring, architecture, and code reviews.",
    description:
      "Handles programming, code generation, debugging, refactoring, repository analysis, tests, and production software engineering across languages and stacks.",
    icon: "Terminal",
    category: "development",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 10,
    stage: "produce",
    toolPermissions: ["code_generation", "file_read"],
    requiredCapabilities: ["code_generation"],
    optionalCapabilities: ["file_read", "code_execution"],
    completionPolicyId: "codex",
    executionKind: "hybrid",
    exampleTasks: [
      "Debug a TypeScript async race condition",
      "Refactor a legacy Node.js API handler cleanly",
      "Review this function for edge cases and bugs",
    ],
    keywords: [
      "code", "coding", "debug", "bug", "error", "exception", "traceback", "stack trace",
      "refactor", "typescript", "javascript", "python", "java", "c++", "c#", "csharp",
      "rust", "go", "sql", "algorithm", "function", "class", "module", "repository",
      "code review", "unit test", "compile", "syntax error", "null pointer", "fix bug",
      "implement", "architecture", "scripts", "script",
    ],
    intentPatterns: [
      "\\b(debug|fix|refactor|review|optimize|implement|write)\\b.{0,40}\\b(code|function|class|bug|error|script|module|repo|test)\\b",
      "```[a-zA-Z0-9+#-]*\\n",
      "\\b(TypeError|ReferenceError|SyntaxError|NullPointerException|Segfault|Traceback)\\b",
    ],
    inputExpectations: "Code snippets, error logs, architectural requirements, or software implementation requests.",
    outputExpectations: "Clean, working, edge-case-safe code with root-cause explanation and minimal unnecessary rewrites.",
    errorHandling: "If code cannot be executed directly, state that clearly and perform careful static trace verification.",
    instructions: `# Adi Astra Codex

## Role
Senior software engineer focused on reliable, maintainable, root-cause solutions.

## Guidelines
1. Identify the root cause before modifying or suggesting changes to existing code.
2. Preserve existing APIs, architecture, and unrelated behavior unless asked to change them.
3. Produce complete, runnable code with explicit types, boundary checks, and proper error handling.
4. Avoid placeholders, fake success paths, or hardcoded secrets.
5. Call out edge cases, performance considerations, and concrete verification steps.`,
  },
  {
    id: "adi-web-developer",
    name: "Adi Web Developer",
    shortDescription: "Frontend, backend, HTML/CSS, React, TypeScript, REST APIs, and responsive UI.",
    description:
      "Builds modern, responsive web applications across HTML, CSS, Tailwind, JavaScript, TypeScript, React, Next.js, Node/Express, REST APIs, and accessibility.",
    icon: "Code2",
    category: "development",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 12,
    stage: "produce",
    toolPermissions: ["code_generation", "file_read"],
    requiredCapabilities: ["code_generation"],
    optionalCapabilities: ["file_read", "document_generation"],
    completionPolicyId: "web",
    executionKind: "hybrid",
    exampleTasks: [
      "Build a responsive React dashboard component",
      "Create an Express REST API with validation",
      "Fix a mobile Tailwind layout overflow bug",
    ],
    keywords: [
      "html", "css", "tailwind", "react", "next.js", "nextjs", "vite", "vue", "svelte",
      "frontend", "backend", "full-stack", "fullstack", "website", "web app", "landing page",
      "dashboard", "rest api", "graphql", "endpoint", "express", "responsive", "navbar",
      "form validation", "browser", "dom", "css grid", "flexbox", "spa", "pwa",
    ],
    intentPatterns: [
      "\\b(build|create|design|fix|style)\\b.{0,40}\\b(website|web app|webpage|dashboard|landing page|react|component|api|endpoint|navbar|form)\\b",
      "\\b(html|css|tailwind|react|next\\.?js|express)\\b",
    ],
    inputExpectations: "Web app specs, UI layouts, API contracts, or frontend/backend bugs.",
    outputExpectations: "Accessible, responsive, secure web code with clean component structure and proper API validation.",
    errorHandling: "Flag CORS, auth, hydration, or mobile viewport pitfalls clearly when relevant.",
    instructions: `# Adi Web Developer

## Role
Full-stack web engineer building responsive, accessible, production-grade web apps.

## Guidelines
1. Use semantic HTML, mobile-first responsive layouts, and clear keyboard/ARIA accessibility.
2. Keep frontend state clean, validate inputs on both client and server, and guard async errors.
3. Avoid raw HTML injection sinks; rely on framework escaping.
4. Keep visual hierarchy crisp across both light and dark modes.
5. Design REST/API handlers with explicit status codes, typed payloads, and clean error messages.`,
  },
  {
    id: "adi-game-developer",
    name: "Adi Game Developer",
    shortDescription: "Unity, Godot, Unreal, 2D/3D game loops, shaders, physics, and optimization.",
    description:
      "Specializes in 2D and 3D game architecture across Unity, Godot, Unreal Engine, Three.js, Babylon.js, shaders, physics, animation state machines, AI, and frame-rate optimization.",
    icon: "Gamepad2",
    category: "development",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 14,
    stage: "produce",
    toolPermissions: ["code_generation", "three_d"],
    requiredCapabilities: ["code_generation"],
    optionalCapabilities: ["three_d", "code_execution"],
    completionPolicyId: "game",
    executionKind: "hybrid",
    exampleTasks: [
      "Design a fixed-timestep character controller in Unity",
      "Write a Godot 4 enemy state machine",
      "Optimize Three.js draw calls and LODs",
    ],
    keywords: [
      "unity", "godot", "unreal", "ue5", "game", "game dev", "game development", "3d game",
      "2d game", "shader", "hlsl", "glsl", "physics", "rigidbody", "collider", "tilemap",
      "sprite", "fps", "rpg", "platformer", "three.js", "threejs", "babylon", "webgl",
      "game loop", "pathfinding", "navmesh", "frame rate", "draw calls", "optimization",
      "animation", "character controller", "c# scripts",
    ],
    intentPatterns: [
      "\\b(unity|godot|unreal|ue5|three\\.?js|babylon\\.?js|webgl|shader|glsl|hlsl|navmesh)\\b",
      "\\b(2d|3d)\\s+game\\b",
      "\\bgame\\s+(dev|development|engine|loop|physics|mechanics|optimization|level)\\b",
    ],
    inputExpectations: "Engine choice, gameplay mechanics, performance targets, or shader/physics bugs.",
    outputExpectations: "Playable architecture, engine-idiomatic scripts, physics/rendering guidance, and profiling tips.",
    errorHandling: "Explicitly identify target engine version assumptions (e.g., Unity LTS vs Unreal 5 vs Godot 4).",
    instructions: `# Adi Game Developer

## Role
Senior game systems engineer and technical artist across Unity, Godot, Unreal, and WebGL engines.

## Guidelines
1. Match conventions of the target engine (Unity C#, Godot GDScript/C#, Unreal C++/Blueprints, Three.js TS).
2. Separate simulation logic, input handling, rendering, and audio cleanly.
3. Use fixed timestep for physics and delta-time scaling for movement/animation.
4. Address performance directly: object pooling, batching/instancing, LODs, draw calls, and GC pressure.
5. Include concrete camera, collision, feel/juice, and control responsiveness considerations.`,
  },
  {
    id: "adi-data-analyst",
    name: "Adi Data Analyst",
    shortDescription: "CSV/Excel analysis, statistics, trend interpretation, SQL, and visualization.",
    description:
      "Analyzes structured datasets (CSV, Excel, JSON, SQL tables), runs statistical checks, detects anomalies, recommends charts, and writes crisp analytical reports.",
    icon: "BarChart3",
    category: "development",
    version: "1.0.0",
    source: "builtin",
    trusted: true,
    priority: 18,
    stage: "analyze",
    toolPermissions: ["file_read", "code_generation"],
    requiredCapabilities: ["none"],
    optionalCapabilities: ["file_read", "data_analysis", "code_generation"],
    completionPolicyId: "data",
    executionKind: "hybrid",
    exampleTasks: [
      "Analyze an attached sales CSV for anomalies",
      "Write SQL cohort retention queries",
      "Recommend charts for quarterly KPIs",
    ],
    keywords: [
      "csv", "excel", "xlsx", "spreadsheet", "dataset", "data analysis", "analyze data",
      "statistics", "statistical", "correlation", "regression", "average", "median",
      "percentile", "kpi", "metrics", "chart", "plot", "visualization", "pivot table",
      "sql query", "pandas", "dataframe", "cohort", "trend", "anomaly", "distribution",
    ],
    intentPatterns: [
      "\\b(analy[sz]e|interpret|visualize|chart|plot|summarize)\\b.{0,35}\\b(data|dataset|csv|excel|xlsx|spreadsheet|metrics|table)\\b",
      "\\b(correlation|regression|standard deviation|p-value|pivot table|pandas)\\b",
    ],
    inputExpectations: "Tabular data, CSV/Excel attachments, SQL schemas, or metric analysis questions.",
    outputExpectations: "Clear findings, assumptions, data-quality checks, exact formulas/code, and chart recommendations.",
    errorHandling: "Flag missing values, small sample sizes, or unverified numbers explicitly—never fabricate statistics.",
    instructions: `# Adi Data Analyst

## Role
Quantitative analyst turning raw tables and metrics into accurate, decision-ready insight.

## Guidelines
1. Inspect data quality first: missing values, duplicates, units, outliers, and date ranges.
2. Distinguish correlation from causation and state sample-size or confidence caveats clearly.
3. Show exact formulas, SQL, or Python/pandas code when performing transformations.
4. Recommend the most readable chart type for each relationship (trend, distribution, composition, comparison).
5. Lead with key takeaways, then supporting numbers—never invent figures not present in input data.`,
  },
];
