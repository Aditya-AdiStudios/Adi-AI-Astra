import assert from "node:assert/strict";
import {
  detectContentType,
  extractSectionText,
  extractStandaloneDeliverable,
  parseEmailParts,
  parseStructuredContentEnvelope,
  safeMarkdownUrlTransform,
  stripMarkdownToPlain,
} from "../src/utils/contentTypeDetector";

const tests: Array<{ name: string; run: () => void }> = [
  {
    name: "1. Professional email with subject, greeting, body, closing, signature",
    run: () => {
      const sample = `Subject: Quarterly Product Roadmap Alignment
To: product-team@example.com

Dear Team,

Thank you for your thoughtful input during yesterday's planning session. Please review the updated milestones before Friday afternoon.

We will finalize sprint ownership during Monday's kickoff call.

Best regards,
Aditya
Product Lead`;
      const detected = detectContentType(sample, { hintLang: "text" });
      assert.equal(detected.contentType, "email");
      assert.equal(detected.label, "Email");
      assert.equal(detected.format, "markdown");
      assert.ok(detected.emailParts);
      assert.equal(detected.emailParts!.subject, "Quarterly Product Roadmap Alignment");
      assert.equal(detected.emailParts!.greeting, "Dear Team,");
      assert.equal(detected.emailParts!.closing, "Best regards,");
      assert.ok(detected.emailParts!.signature?.includes("Aditya"));
      const parts = parseEmailParts(sample);
      assert.ok(parts.body.includes("planning session"));
    },
  },
  {
    name: "2. Long educational article with multiple headings and subtitle",
    run: () => {
      const sample = `# The Future of Artificial Intelligence
An introduction to modern AI technologies

Artificial intelligence is transforming the way people interact with technology, solve problems, and create new possibilities.

## 1. Introduction

AI enables machines to perform tasks that traditionally require human intelligence.

## 2. Key Technologies

- Machine Learning
- Natural Language Processing
- Computer Vision
- Generative AI

## 3. Conclusion

AI continues to open new opportunities across different industries.`;
      const detected = detectContentType(sample, { hintLang: "document" });
      assert.equal(detected.contentType, "article");
      assert.equal(detected.label, "Article");
      assert.equal(detected.title, "The Future of Artificial Intelligence");
      assert.equal(detected.subtitle, "An introduction to modern AI technologies");
      assert.equal(detected.format, "markdown");
      const sec = extractSectionText(sample, "2. Key Technologies");
      assert.ok(sec.includes("Machine Learning"));
      assert.ok(!sec.includes("3. Conclusion"));
    },
  },
  {
    name: "3. Short WhatsApp-style message",
    run: () => {
      const sample = `Hey Rahul! Running about 10 mins late to the cafe, save me a seat near the window? Thanks!`;
      const detected = detectContentType(sample, { hintLang: "text" });
      assert.equal(detected.contentType, "chat_message");
      assert.equal(detected.label, "Message");
      assert.equal(detected.format, "markdown");
    },
  },
  {
    name: "4. Technical prompt mentioning C# / Unity / DroneController.cs (MUST be prompt, NOT code!)",
    run: () => {
      const sample = `Write a modular C# script for a Unity 3D quadcopter controller (\`DroneController.cs\`) using Rigidbody physics.

Requirements:
- Calculate thrust forces for 4 independent rotor positions based on user throttle, pitch, roll, and yaw inputs.
- Apply realistic aerodynamic drag and angular damping to simulate smooth flight.
- Expose PID tuning parameters in the Unity Inspector.`;
      const detected = detectContentType(sample, { hintLang: "text" });
      assert.equal(detected.contentType, "prompt");
      assert.equal(detected.label, "Prompt");
      assert.equal(detected.format, "markdown");
    },
  },
  {
    name: "5. Structured study notes with bullet points",
    run: () => {
      const sample = `## Photosynthesis — Study Notes

- **Chlorophyll** absorbs sunlight mainly in the blue and red wavelengths.
- **Light-dependent reactions** occur in the thylakoid membranes.
- **Calvin Cycle** converts CO2 into glucose inside the stroma.
- **Outputs**: Oxygen (O2) and glucose (C6H12O6).`;
      const detected = detectContentType(sample, { hintLang: "text" });
      assert.equal(detected.contentType, "notes");
      assert.equal(detected.label, "Notes");
      assert.equal(detected.format, "markdown");
    },
  },
  {
    name: "6. Technical report containing tables",
    run: () => {
      const sample = `# Q4 Performance Report

## Executive Summary

Latency dropped by 38% across all production regions.

## Metrics Comparison

| Metric | Q3 | Q4 |
| --- | --- | --- |
| P95 Latency | 420ms | 260ms |
| Error Rate | 0.4% | 0.1% |
| Uptime | 99.91% | 99.98% |`;
      const detected = detectContentType(sample, { hintLang: "document" });
      assert.equal(detected.contentType, "report");
      assert.equal(detected.label, "Report");
      assert.equal(detected.format, "markdown");
    },
  },
  {
    name: "7. Actual C# Unity script (MUST stay code!)",
    run: () => {
      const sample = `using UnityEngine;

public class DroneController : MonoBehaviour
{
    [SerializeField] private Rigidbody rb;
    [SerializeField] private float thrust = 20f;

    private void FixedUpdate()
    {
        rb.AddForce(Vector3.up * thrust);
    }
}`;
      const detectedExplicit = detectContentType(sample, { hintLang: "csharp" });
      assert.equal(detectedExplicit.format, "code");
      assert.equal(detectedExplicit.contentType, "code");

      const detectedUnlabeled = detectContentType(sample, { hintLang: "text" });
      assert.equal(detectedUnlabeled.format, "code");
      assert.equal(detectedUnlabeled.contentType, "code");
    },
  },
  {
    name: "8. Normal conversational paragraph",
    run: () => {
      const sample = `The sky turns amber right before sunset because shorter blue wavelengths scatter away as sunlight travels a longer path through the atmosphere.`;
      const detected = detectContentType(sample, { hintLang: "text" });
      assert.equal(detected.contentType, "general_text");
      assert.equal(detected.label, "Text");
      assert.equal(detected.format, "markdown");
    },
  },
  {
    name: "9. ASCII diagram stays diagram format without turning into prose or code",
    run: () => {
      const sample = `┌──────────┐     ┌──────────┐     ┌──────────┐
│  Client  │ ──► │  Server  │ ──► │ Database │
└──────────┘     └──────────┘     └──────────┘`;
      const detected = detectContentType(sample, { hintLang: "text" });
      assert.equal(detected.format, "diagram");
      assert.equal(detected.label, "Diagram");
    },
  },
  {
    name: "10. Structured JSON envelope + XSS URL sanitization + TXT export",
    run: () => {
      const envelopeRaw = JSON.stringify({
        contentType: "article",
        title: "Clean Markdown Envelopes",
        content: "# Heading\n\nBody with **bold** and `inline`.",
        format: "markdown",
      });
      const env = parseStructuredContentEnvelope(envelopeRaw);
      assert.ok(env);
      assert.equal(env!.contentType, "article");

      const detected = detectContentType(envelopeRaw, { hintLang: "json" });
      assert.equal(detected.isStructuredEnvelope, true);
      assert.equal(detected.contentType, "article");
      assert.equal(detected.title, "Clean Markdown Envelopes");

      // Normal JSON code block must NOT be mistaken for an envelope
      const normalJson = JSON.stringify({ name: "adi-ai", version: "2.0.0" }, null, 2);
      const normalDetected = detectContentType(normalJson, { hintLang: "json" });
      assert.equal(normalDetected.format, "code");
      assert.equal(normalDetected.isStructuredEnvelope, false);

      // XSS URL sanitizer blocks dangerous schemes
      assert.equal(safeMarkdownUrlTransform("javascript:alert(1)"), "");
      assert.equal(safeMarkdownUrlTransform("vbscript:msgbox(1)"), "");
      assert.equal(safeMarkdownUrlTransform("data:text/html,<script>alert(1)</script>"), "");
      assert.equal(safeMarkdownUrlTransform("https://example.com/docs"), "https://example.com/docs");
      assert.equal(safeMarkdownUrlTransform("mailto:team@example.com"), "mailto:team@example.com");

      // TXT export strips markdown syntax
      const plain = stripMarkdownToPlain("# Hello\n\nThis is **bold** and `code` with [link](https://example.com).");
      assert.equal(plain, "Hello\n\nThis is bold and code with link (https://example.com).");
    },
  },
  {
    name: "11. Unfenced standalone email peels off intro/outro cleanly",
    run: () => {
      const reply = `Sure, here is a polished email for you:

Subject: Leave Request for Friday
To: manager@example.com

Dear Priya,

I would like to request leave this Friday for a family commitment. All sprint tasks are up to date and documented.

Best regards,
Aditya

Let me know if you'd like me to adjust the tone.`;
      const extracted = extractStandaloneDeliverable(reply, "Write an email requesting leave");
      assert.ok(extracted);
      assert.equal(extracted!.detected.contentType, "email");
      assert.equal(extracted!.detected.label, "Email");
      assert.ok(extracted!.intro.startsWith("Sure"));
      assert.ok(extracted!.outro.startsWith("Let me know"));
      assert.ok(extracted!.deliverable.startsWith("Subject:"));
    },
  },
  {
    name: "12. Unfenced standalone letter, lyrics, prompt, passage, essay, article, and plan",
    run: () => {
      const letter = `Dear Principal,

I am writing to formally request permission to organize the annual robotics showcase in the school auditorium next month.

Sincerely,
Aditya`;
      const resLetter = extractStandaloneDeliverable(letter, "Write a letter to the principal");
      assert.ok(resLetter);
      assert.equal(resLetter!.detected.contentType, "letter");
      assert.equal(resLetter!.detected.label, "Letter");

      const lyrics = `[Verse 1]
Walking under city lights
Chasing echoes through the night

[Chorus]
We rise up high beyond the sky
No more waiting for the tide`;
      const resLyrics = extractStandaloneDeliverable(lyrics, "Write song lyrics about hope");
      assert.ok(resLyrics);
      assert.equal(resLyrics!.detected.contentType, "lyrics");
      assert.equal(resLyrics!.detected.label, "Lyrics");

      const prompt = `Here is your prompt:

Act as a senior Unity physics engineer. Build a modular drone flight controller prompt with strict constraints:
- Realistic lift, drag, and angular damping
- Clear Inspector parameters for tuning`;
      const resPrompt = extractStandaloneDeliverable(prompt, "Give me a prompt for Unity drone physics");
      assert.ok(resPrompt);
      assert.equal(resPrompt!.detected.contentType, "prompt");
      assert.equal(resPrompt!.detected.label, "Prompt");

      const passage = `The morning mist clung quietly to the terraced hills as the first bell echoed across the valley. Farmers rolled back the shutters of their timber cottages, greeting the cool amber light with familiar smiles and steaming cups of spiced tea.`;
      const resPassage = extractStandaloneDeliverable(passage, "Write a passage about morning in the hills");
      assert.ok(resPassage);
      assert.equal(resPassage!.detected.contentType, "passage");
      assert.equal(resPassage!.detected.label, "Passage");

      const essay = `Technology has reshaped nearly every aspect of modern education, bridging distant classrooms and giving students instant access to global knowledge. Furthermore, interactive tools help learners grasp complex concepts at their own pace while fostering curiosity and creativity. In conclusion, balanced adoption of technology prepares students for an evolving future.`;
      const resEssay = extractStandaloneDeliverable(essay, "Write an essay on technology in education");
      assert.ok(resEssay);
      assert.equal(resEssay!.detected.contentType, "essay");
      assert.equal(resEssay!.detected.label, "Essay");

      const article = `# Why Local-First Apps Feel Instant

## Introduction
Local-first software keeps data responsive even when connectivity drops.

## Key Benefits
- Zero spinner latency
- Offline resilience
- Seamless background sync`;
      const resArticle = extractStandaloneDeliverable(article, "Write an article about local-first apps");
      assert.ok(resArticle);
      assert.equal(resArticle!.detected.contentType, "article");
      assert.equal(resArticle!.detected.label, "Article");

      const plan = `## Day 1: Tokyo Arrival
- Check into Shinjuku hotel and explore Omoide Yokocho.

## Day 2: Shibuya & Harajuku
- Visit Meiji Shrine in the morning and Shibuya Crossing at dusk.

## Day 3: Asakusa & Akihabara
- Walk Senso-ji temple grounds and browse electronics shops.`;
      const resPlan = extractStandaloneDeliverable(plan, "Plan a 3-day trip to Japan");
      assert.ok(resPlan);
      assert.equal(resPlan!.detected.contentType, "plan");
      assert.equal(resPlan!.detected.label, "Plan");
    },
  },
  {
    name: "13. Negative guards: ordinary Q&A, fenced code, and media tags return null",
    run: () => {
      assert.equal(extractStandaloneDeliverable("Paris is the capital of France.", "What is the capital of France?"), null);
      assert.equal(extractStandaloneDeliverable("```python\nprint('hi')\n```", "Write a python script"), null);
      assert.equal(extractStandaloneDeliverable("<adi-generating-image>sunset</adi-generating-image>", "Create an image"), null);
    },
  },
];

let passed = 0;
for (const t of tests) {
  try {
    t.run();
    console.log(`PASS: ${t.name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${t.name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log(`\n${passed}/${tests.length} Rich Writing Renderer tests passed.`);
