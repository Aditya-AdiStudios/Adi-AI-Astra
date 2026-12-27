import assert from "node:assert/strict";
import {
  detectContentType,
  extractSectionText,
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
