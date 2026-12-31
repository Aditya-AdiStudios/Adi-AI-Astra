import crypto from "crypto";

export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}

export interface SendEmailResult {
  ok: boolean;
  skipped?: boolean;
  status?: number;
  messageId?: string;
  error?: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const BREVO_SMTP_ENDPOINT = "https://api.brevo.com/v3/smtp/email";
const MAX_EMAILS_PER_SECOND = 10;
const MIN_INTERVAL_MS = Math.ceil(1000 / MAX_EMAILS_PER_SECOND);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function escapeHtml(input: unknown): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function sanitizeHttpUrl(rawUrl: string | undefined, fallback: string): string {
  const candidate = String(rawUrl || "").trim();
  if (!candidate) return fallback;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    // ignore malformed URL
  }
  return fallback;
}

export function isValidEmailAddress(email: string): boolean {
  return EMAIL_REGEX.test(String(email || "").trim());
}

/**
 * Parses EMAIL_FROM such as `Adi AI <noreply@example.com>` or `noreply@example.com`
 * into the address string required by Brevo while keeping sender name as "Adi AI".
 */
export function parseEmailFrom(rawFrom?: string): { name: string; email: string } {
  const raw = String(rawFrom ?? process.env.EMAIL_FROM ?? "").trim();
  if (!raw) {
    return { name: "Adi AI", email: "" };
  }
  const angleMatch = raw.match(/<([^<>]+)>/);
  const email = (angleMatch ? angleMatch[1] : raw).trim();
  return { name: "Adi AI", email };
}

function getAdminSecret(): string {
  return String(process.env.EMAIL_ADMIN_SECRET || "").trim();
}

export function verifyAdminSecretHeader(provided: unknown): boolean {
  const secret = getAdminSecret();
  const candidate = typeof provided === "string" ? provided.trim() : "";
  if (!secret || !candidate) return false;
  const secretHash = crypto.createHash("sha256").update(secret).digest();
  const candidateHash = crypto.createHash("sha256").update(candidate).digest();
  return crypto.timingSafeEqual(secretHash, candidateHash);
}

/**
 * Token = base64url(uid) + "." + HMAC-SHA256(uid, EMAIL_ADMIN_SECRET)
 */
export function signUnsubscribeToken(uid: string): string {
  const secret = getAdminSecret();
  if (!secret) {
    throw new Error("EMAIL_ADMIN_SECRET must be set to sign unsubscribe tokens.");
  }
  const cleanUid = String(uid || "").trim();
  if (!cleanUid) {
    throw new Error("Cannot sign unsubscribe token for empty uid.");
  }
  const encodedUid = Buffer.from(cleanUid, "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(cleanUid, "utf8").digest("hex");
  return `${encodedUid}.${sig}`;
}

export function verifyUnsubscribeToken(token: unknown): string | null {
  const secret = getAdminSecret();
  if (!secret || typeof token !== "string") return null;
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf(".");
  if (dotIdx <= 0 || dotIdx !== trimmed.lastIndexOf(".")) return null;

  const encodedUid = trimmed.slice(0, dotIdx);
  const providedSig = trimmed.slice(dotIdx + 1);
  if (!encodedUid || !/^[a-f0-9]{64}$/i.test(providedSig)) return null;

  let uid = "";
  try {
    uid = Buffer.from(encodedUid, "base64url").toString("utf8");
  } catch {
    return null;
  }
  if (!uid) return null;

  // Reject non-canonical base64url encoding
  if (Buffer.from(uid, "utf8").toString("base64url") !== encodedUid) return null;

  const expectedSig = crypto.createHmac("sha256", secret).update(uid, "utf8").digest("hex");
  const providedBuf = Buffer.from(providedSig.toLowerCase(), "hex");
  const expectedBuf = Buffer.from(expectedSig, "hex");
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  return uid;
}

function getEmailHeaderHtml(): string {
  const rawEnv = process.env.EMAIL_ASSET_BASE_URL;
  const fallbackSpan = `<span style="font-size:20px;font-weight:700;letter-spacing:-0.02em;color:#111827;vertical-align:middle;">Adi AI</span>`;

  if (rawEnv !== undefined && rawEnv.trim() === "") {
    return `<span style="font-size:20px;font-weight:700;letter-spacing:-0.02em;color:#111827;">Adi AI</span>`;
  }

  const baseUrl = (
    rawEnv === undefined
      ? "https://adi-ai-astra.vercel.app"
      : sanitizeHttpUrl(rawEnv.trim(), "")
  ).replace(/\/+$/, "");

  if (!baseUrl) {
    return `<span style="font-size:20px;font-weight:700;letter-spacing:-0.02em;color:#111827;">Adi AI</span>`;
  }

  const logoUrl = escapeHtml(`${baseUrl}/astra-icon-192.png`);
  return `<img src="${logoUrl}" alt="Adi AI" width="36" height="36" style="display:inline-block;vertical-align:middle;border-radius:8px;margin-right:10px;border:0;" />${fallbackSpan}`;
}

function wrapEmailLayout(options: {
  title: string;
  bodyHtml: string;
  bodyText: string;
  footerHtml?: string;
  footerText?: string;
}): { html: string; text: string } {
  const safeTitle = escapeHtml(options.title);
  const headerHtml = getEmailHeaderHtml();
  const footerExtraHtml = options.footerHtml ? `<div style="margin-bottom:10px;">${options.footerHtml}</div>` : "";
  const footerExtraText = options.footerText ? `\n${options.footerText}\n` : "\n";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;color:#111827;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;line-height:1.6;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#ffffff;">
    <tr>
      <td align="center" style="padding:24px 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#ffffff;color:#111827;">
          <tr>
            <td style="padding:0 0 20px 0;border-bottom:1px solid #e5e7eb;">
              ${headerHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:24px 0;font-size:15px;color:#111827;">
              ${options.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:20px 0 0 0;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;line-height:1.5;">
              ${footerExtraHtml}
              <div>Adi Studios &middot; Siwan, Bihar, India</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = `Adi AI\n${"=".repeat(6)}\n\n${options.bodyText.trim()}\n\n---${footerExtraText}Adi Studios · Siwan, Bihar, India\n`;

  return { html, text };
}

export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const apiKey = String(process.env.BREVO_API_KEY || "").trim();
  if (!apiKey) {
    console.warn("[email] BREVO_API_KEY is not configured; skipping email send.");
    return { ok: false, skipped: true, error: "BREVO_API_KEY not configured" };
  }

  const sender = parseEmailFrom();
  if (!sender.email || !isValidEmailAddress(sender.email)) {
    console.warn("[email] EMAIL_FROM is missing or invalid; skipping email send.");
    return { ok: false, skipped: true, error: "EMAIL_FROM missing or invalid" };
  }

  const toEmail = String(input.to || "").trim();
  if (!isValidEmailAddress(toEmail)) {
    console.warn("[email] Invalid recipient email address; skipping send.");
    return { ok: false, skipped: true, error: "Invalid recipient email" };
  }

  const payload: Record<string, any> = {
    sender: { name: sender.name, email: sender.email },
    to: [{ email: toEmail }],
    subject: input.subject,
    htmlContent: input.html,
    textContent: input.text,
  };

  if (input.replyTo && isValidEmailAddress(input.replyTo)) {
    payload.replyTo = { email: input.replyTo.trim() };
  }

  try {
    const response = await fetch(BREVO_SMTP_ENDPOINT, {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      console.warn(`[email] Brevo API returned HTTP ${response.status}: ${errBody.slice(0, 240)}`);
      return {
        ok: false,
        status: response.status,
        error: `Brevo HTTP ${response.status}`,
      };
    }

    const data: any = await response.json().catch(() => ({}));
    return {
      ok: true,
      status: response.status,
      messageId: typeof data?.messageId === "string" ? data.messageId : undefined,
    };
  } catch (err: any) {
    console.warn("[email] Failed to reach Brevo API:", err?.message || err);
    return { ok: false, error: err?.message || "Network error" };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function sendBatch(
  list: SendEmailInput[],
  options: { batchSize?: number; delayMs?: number } = {}
): Promise<{ sent: number; failed: number; skipped: number; results: SendEmailResult[] }> {
  const batchSize = Math.max(1, Math.min(options.batchSize ?? 50, 200));
  const intervalMs = Math.max(MIN_INTERVAL_MS, options.delayMs ?? MIN_INTERVAL_MS);

  const results: SendEmailResult[] = [];
  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (let offset = 0; offset < list.length; offset += batchSize) {
    const chunk = list.slice(offset, offset + batchSize);
    for (let i = 0; i < chunk.length; i++) {
      const start = Date.now();
      const res = await sendEmail(chunk[i]);
      results.push(res);
      if (res.ok) sent++;
      else if (res.skipped) skipped++;
      else failed++;

      // Throttle to max 10 requests per second across the entire batch
      const isLast = offset + i === list.length - 1;
      if (!isLast) {
        const elapsed = Date.now() - start;
        if (elapsed < intervalMs) {
          await sleep(intervalMs - elapsed);
        }
      }
    }
  }

  return { sent, failed, skipped, results };
}

export function buildSignInAlertEmail(params: {
  provider: string;
  timeIst: string;
  location: string;
  device?: string;
}): RenderedEmail {
  const subject = "New sign-in to your Adi AI account";
  const appLabel = `Adi AI (${params.provider || "Web"})`;
  const timeIst = params.timeIst || "Unknown time";
  const location = params.location || "Unknown location";
  const device = params.device ? String(params.device).slice(0, 140) : "";

  const deviceRowHtml = device
    ? `<tr><td style="padding:4px 12px 4px 0;font-weight:600;color:#111827;vertical-align:top;">Device</td><td style="padding:4px 0;color:#374151;">${escapeHtml(device)}</td></tr>`
    : "";
  const deviceLineText = device ? `\nDevice: ${device}` : "";

  const bodyHtml = `
    <p style="margin:0 0 14px 0;">Hello,</p>
    <p style="margin:0 0 16px 0;">We noticed a new sign-in to your Adi AI account.</p>
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px 0;width:100%;background-color:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px 16px;">
      <tr>
        <td style="padding:4px 12px 4px 0;font-weight:600;color:#111827;vertical-align:top;width:160px;">App</td>
        <td style="padding:4px 0;color:#374151;">${escapeHtml(appLabel)}</td>
      </tr>
      <tr>
        <td style="padding:4px 12px 4px 0;font-weight:600;color:#111827;vertical-align:top;">Time (IST)</td>
        <td style="padding:4px 0;color:#374151;">${escapeHtml(timeIst)}</td>
      </tr>
      <tr>
        <td style="padding:4px 12px 4px 0;font-weight:600;color:#111827;vertical-align:top;">Approximate location</td>
        <td style="padding:4px 0;color:#374151;">${escapeHtml(location)}</td>
      </tr>
      ${deviceRowHtml}
    </table>
    <p style="margin:0;color:#374151;">If this wasn't you, reset your password and review your active sessions.</p>
  `;

  const bodyText = `Hello,

We noticed a new sign-in to your Adi AI account.

App: ${appLabel}
Time (IST): ${timeIst}
Approximate location: ${location}${deviceLineText}

If this wasn't you, reset your password and review your active sessions.`;

  const wrapped = wrapEmailLayout({ title: subject, bodyHtml, bodyText });
  return { subject, ...wrapped };
}

export function buildWelcomeEmail(params: {
  displayName?: string;
  appUrl: string;
}): RenderedEmail {
  const subject = "Welcome to Adi AI";
  const safeAppUrl = sanitizeHttpUrl(params.appUrl, "https://adi-ai.vercel.app");
  const greetingName = String(params.displayName || "").trim();
  const greeting = greetingName ? `Hello ${greetingName},` : "Hello,";

  const bullets = [
    "Three engines in one workspace: switch seamlessly between Adi AI, Gemini, and Puter.",
    "Codex Studio: build, inspect, preview, and refine full apps and code right in the browser.",
    "Images and 3D: generate visuals, artwork, and interactive 3D models from natural language.",
    "22 Indian languages: write, translate, and speak naturally across India's languages.",
    "Voice: hold real-time spoken conversations and listen to natural voice output.",
  ];

  const bulletsHtml = bullets
    .map((b) => `<li style="margin:0 0 8px 0;color:#374151;">${escapeHtml(b)}</li>`)
    .join("");
  const bulletsText = bullets.map((b) => `- ${b}`).join("\n");

  const bodyHtml = `
    <h1 style="margin:0 0 14px 0;font-size:22px;font-weight:700;color:#111827;letter-spacing:-0.02em;">Welcome to Adi AI</h1>
    <p style="margin:0 0 14px 0;">${escapeHtml(greeting)}</p>
    <p style="margin:0 0 18px 0;color:#374151;">
      Adi AI is an advanced digital intelligence platform created by Adi Studios in Siwan, Bihar, India — designed to bring writing, research, coding, creative media, and multilingual voice into one calm, capable workspace.
    </p>
    <h2 style="margin:20px 0 10px 0;font-size:16px;font-weight:600;color:#111827;">What you can do</h2>
    <ul style="margin:0 0 18px 0;padding-left:20px;">
      ${bulletsHtml}
    </ul>
    <h2 style="margin:20px 0 8px 0;font-size:16px;font-weight:600;color:#111827;">The technology</h2>
    <p style="margin:0 0 22px 0;color:#374151;">
      Powered by our Adi Astra models, the Gemini API, and browser-first storage so your conversations and workspace feel fast, responsive, and built around you.
    </p>
    <div style="margin:0 0 6px 0;">
      <a href="${escapeHtml(safeAppUrl)}" style="display:inline-block;padding:11px 22px;background-color:#111827;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;border-radius:8px;">Get started</a>
    </div>
  `;

  const bodyText = `Welcome to Adi AI

${greeting}

Adi AI is an advanced digital intelligence platform created by Adi Studios in Siwan, Bihar, India — designed to bring writing, research, coding, creative media, and multilingual voice into one calm, capable workspace.

What you can do
${bulletsText}

The technology
Powered by our Adi Astra models, the Gemini API, and browser-first storage so your conversations and workspace feel fast, responsive, and built around you.

Get started: ${safeAppUrl}`;

  // Transactional email — intentionally no unsubscribe link
  const wrapped = wrapEmailLayout({ title: subject, bodyHtml, bodyText });
  return { subject, ...wrapped };
}

export function buildBroadcastEmail(params: {
  subject: string;
  heading: string;
  intro: string;
  bullets: string[];
  ctaLabel: string;
  ctaUrl: string;
  unsubscribeUrl: string;
}): RenderedEmail {
  const safeUnsubscribeUrl = sanitizeHttpUrl(params.unsubscribeUrl, "");
  if (!safeUnsubscribeUrl) {
    throw new Error("Refusing to build announcement email without a valid unsubscribe URL.");
  }

  const subject = String(params.subject || "").trim() || "Adi AI Announcement";
  const heading = String(params.heading || "").trim() || subject;
  const intro = String(params.intro || "").trim();
  const bullets = Array.isArray(params.bullets)
    ? params.bullets.map((b) => String(b || "").trim()).filter(Boolean)
    : [];
  const ctaLabel = String(params.ctaLabel || "").trim() || "Open Adi AI";
  const safeCtaUrl = sanitizeHttpUrl(params.ctaUrl, "https://adi-ai.vercel.app");

  const bulletsHtml = bullets.length
    ? `<ul style="margin:0 0 22px 0;padding-left:20px;">${bullets
        .map((b) => `<li style="margin:0 0 8px 0;color:#374151;">${escapeHtml(b)}</li>`)
        .join("")}</ul>`
    : "";
  const bulletsText = bullets.length ? `\n${bullets.map((b) => `- ${b}`).join("\n")}\n` : "";

  const bodyHtml = `
    <h1 style="margin:0 0 14px 0;font-size:22px;font-weight:700;color:#111827;letter-spacing:-0.02em;">${escapeHtml(heading)}</h1>
    ${intro ? `<p style="margin:0 0 18px 0;color:#374151;">${escapeHtml(intro)}</p>` : ""}
    ${bulletsHtml}
    <div style="margin:0 0 6px 0;">
      <a href="${escapeHtml(safeCtaUrl)}" style="display:inline-block;padding:11px 22px;background-color:#111827;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;border-radius:8px;">${escapeHtml(ctaLabel)}</a>
    </div>
  `;

  const bodyText = `${heading}

${intro}${bulletsText}
${ctaLabel}: ${safeCtaUrl}`;

  const footerHtml = `You're receiving this because you signed up for Adi AI. <a href="${escapeHtml(safeUnsubscribeUrl)}" style="color:#374151;text-decoration:underline;">Unsubscribe</a>`;
  const footerText = `You're receiving this because you signed up for Adi AI.\nUnsubscribe: ${safeUnsubscribeUrl}`;

  const wrapped = wrapEmailLayout({
    title: subject,
    bodyHtml,
    bodyText,
    footerHtml,
    footerText,
  });

  return { subject, ...wrapped };
}
