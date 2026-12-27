import assert from "node:assert/strict";
import {
  markdownToCleanHtml,
  markdownToStructuredPlainText,
} from "../src/utils/richClipboard";
import { formatCodeLanguageLabel } from "../src/utils/contentTypeDetector";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`PASS ${passed}: ${name}`);
}

test("Headings, bold, italic, strikethrough strip Markdown in plain text and keep HTML tags", () => {
  const md = [
    "# Main Title",
    "",
    "## Section One",
    "",
    "This has **bold**, __also bold__, *italic*, and ~~old~~ text.",
  ].join("\n");

  const plain = markdownToStructuredPlainText(md);
  const html = markdownToCleanHtml(md);

  assert.equal(plain.includes("##"), false, `Unexpected ## in: ${plain}`);
  assert.equal(plain.includes("**"), false, `Unexpected ** in: ${plain}`);
  assert.equal(plain.includes("__"), false, `Unexpected __ in: ${plain}`);
  assert.equal(plain.includes("~~"), false, `Unexpected ~~ in: ${plain}`);
  assert.ok(plain.includes("Main Title"));
  assert.ok(plain.includes("This has bold, also bold, italic, and old text."));

  assert.ok(html.includes("<h1"));
  assert.ok(html.includes("<h2"));
  assert.ok(html.includes("<strong>bold</strong>"));
  assert.ok(html.includes("<strong>also bold</strong>"));
  assert.ok(html.includes("<em>italic</em>"));
  assert.ok(html.includes("<del>old</del>"));
});

test("Bullet, numbered, nested lists, and checklists format cleanly", () => {
  const md = [
    "- Item A",
    "  - Nested A1",
    "- [x] Done task",
    "- [ ] Open task",
    "",
    "1. Step one",
    "2. Step two",
    "   - Sub step",
  ].join("\n");

  const plain = markdownToStructuredPlainText(md);
  const html = markdownToCleanHtml(md);

  assert.ok(plain.includes("• Item A"));
  assert.ok(plain.includes("  • Nested A1"));
  assert.ok(plain.includes("☑ Done task"));
  assert.ok(plain.includes("☐ Open task"));
  assert.ok(plain.includes("1. Step one"));
  assert.ok(plain.includes("2. Step two"));
  assert.ok(plain.includes("  • Sub step"));

  assert.ok(html.includes("<ul"));
  assert.ok(html.includes("<ol"));
  assert.ok(html.includes("<li"));
  assert.ok(html.includes("☑ Done task"));
  assert.ok(html.includes("☐ Open task"));
});

test("Tables format cleanly without raw Markdown pipes or separator dashes", () => {
  const md = [
    "| Name | Role |",
    "| --- | --- |",
    "| Adi | Founder |",
    "| Astra | Engine |",
  ].join("\n");

  const plain = markdownToStructuredPlainText(md);
  const html = markdownToCleanHtml(md);

  assert.equal(plain.includes("|"), false, `Unexpected pipe in: ${plain}`);
  assert.equal(plain.includes("---"), false, `Unexpected separator in: ${plain}`);
  assert.ok(plain.includes("Name") && plain.includes("Role"));
  assert.ok(plain.includes("Adi") && plain.includes("Founder"));

  assert.ok(html.includes("<table"));
  assert.ok(html.includes("<th"));
  assert.ok(html.includes("<td"));
});

test("Math delimiters unwrap cleanly while currency amounts stay intact", () => {
  const md =
    "Energy is $E = mc^2$ and $$\\text{Force} = m \\cdot a$$. The ticket costs $5 and snacks cost $10. Also $20.00 - $30.00.";
  const plain = markdownToStructuredPlainText(md);
  const html = markdownToCleanHtml(md);

  assert.ok(plain.includes("E = mc^2"), `Math failed in: ${plain}`);
  assert.ok(plain.includes("Force = m \\cdot a"), `Display math failed in: ${plain}`);
  assert.ok(plain.includes("$5 and snacks cost $10"), `Currency mangled in: ${plain}`);
  assert.ok(plain.includes("$20.00 - $30.00"), `Price range mangled in: ${plain}`);
  assert.ok(html.includes("$5 and snacks cost $10"), `HTML currency mangled in: ${html}`);
});

test("Hashtags at line start are preserved while headings strip hashes", () => {
  const md = "# Title Heading\n#AI is great for #developers";
  const plain = markdownToStructuredPlainText(md);
  assert.ok(plain.startsWith("Title Heading"));
  assert.ok(plain.includes("#AI is great for #developers"));
});

test("Inline code, fenced code blocks, and blockquotes format cleanly", () => {
  const md = [
    "Use `print('hi')` here.",
    "",
    "> Keep it simple.",
    "",
    "```python",
    "print('hello')",
    "```",
  ].join("\n");

  const plain = markdownToStructuredPlainText(md);
  const html = markdownToCleanHtml(md);

  assert.equal(plain.includes("```"), false);
  assert.equal(plain.includes("`"), false);
  assert.ok(plain.includes("Use print('hi') here."));
  assert.ok(plain.includes(`"Keep it simple."`));
  assert.ok(plain.includes("print('hello')"));
  assert.ok(html.includes("<blockquote"));
  assert.ok(html.includes("<pre"));
  assert.ok(html.includes("<code"));
});

test("XSS javascript links are stripped in HTML output", () => {
  const md = "[Click](javascript:alert(1)) and [Safe](https://adi-ai-astra.vercel.app)";
  const html = markdownToCleanHtml(md);
  assert.equal(html.includes("javascript:"), false);
  assert.ok(html.includes('href="https://adi-ai-astra.vercel.app"'));
});

test("Email mode formats headers, greeting, bullets, and signature cleanly", () => {
  const email = [
    "Subject: Project Update",
    "",
    "Dear Team,",
    "",
    "Here are **today's** updates:",
    "- Launched rich copy",
    "- Fixed Python preview",
    "",
    "Best regards,",
    "Aditya",
  ].join("\n");

  const plain = markdownToStructuredPlainText(email, { emailMode: true });
  assert.equal(plain.includes("**"), false);
  assert.ok(plain.includes("Subject: Project Update"));
  assert.ok(plain.includes("Dear Team,"));
  assert.ok(plain.includes("• Launched rich copy"));
  assert.ok(plain.includes("Best regards,\nAditya"));
});

test("formatCodeLanguageLabel returns clean exact labels including Unity", () => {
  assert.equal(formatCodeLanguageLabel("html"), "HTML");
  assert.equal(formatCodeLanguageLabel("css"), "CSS");
  assert.equal(formatCodeLanguageLabel("ts"), "TypeScript");
  assert.equal(formatCodeLanguageLabel("typescript"), "TypeScript");
  assert.equal(formatCodeLanguageLabel("js"), "JavaScript");
  assert.equal(formatCodeLanguageLabel("py"), "Python");
  assert.equal(formatCodeLanguageLabel("python"), "Python");
  assert.equal(
    formatCodeLanguageLabel("csharp", "using UnityEngine; public class Drone : MonoBehaviour {}"),
    "Unity"
  );
  assert.equal(formatCodeLanguageLabel("cs", "class Program { static void Main() {} }"), "C#");
  assert.equal(formatCodeLanguageLabel("cpp"), "C++");
  assert.equal(formatCodeLanguageLabel("mermaid"), "Mermaid");
  assert.equal(formatCodeLanguageLabel("ascii"), "Diagram");
});

console.log(`\nALL ${passed} RICH CLIPBOARD & LABEL TESTS PASSED`);
