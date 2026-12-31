import crypto from "crypto";
import net from "net";
import { Router, type Request, type Response } from "express";
import { sanitizeNotificationDeepLink } from "../../shared/notifications.js";
import { getAuthAdmin, getDbAdmin } from "../core/firebaseAdmin.js";
import { dispatchNotificationToUser } from "../notifications/notificationService.js";
import {
  listNotificationEnabledUserIds,
  recordUserActivity,
} from "../notifications/notificationStore.js";
import { resolveCallerIdentity } from "../security/firebaseAuth.js";
import { kvGet, kvListByPrefix, kvSet } from "../storage/persistentStore.js";
import {
  buildBroadcastEmail,
  buildSignInAlertEmail,
  buildWelcomeEmail,
  isValidEmailAddress,
  sanitizeHttpUrl,
  sendBatch,
  sendEmail,
  signUnsubscribeToken,
  verifyAdminSecretHeader,
  verifyUnsubscribeToken,
  type SendEmailInput,
} from "../email/emailService.js";

const EMAIL_KV_NAMESPACE = "email";
const LOGIN_ALERT_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes per user

// In-memory fast check backed by persistentStore so restarts also respect rate limits when DB/dir is configured
const lastAlertByUidMemory = new Map<string, number>();
const inFlightWelcomeUids = new Set<string>();

interface KnownUserEntry {
  uid: string;
  email: string;
  updatedAt: number;
}

function getBaseAppUrl(req: Request): string {
  const configured = String(process.env.APP_URL || "").trim();
  if (configured) {
    return sanitizeHttpUrl(configured, "https://adi-ai.vercel.app").replace(/\/+$/, "");
  }
  const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https")
    .split(",")[0]
    .trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  if (host) {
    return sanitizeHttpUrl(`${proto}://${host}`, "https://adi-ai.vercel.app").replace(/\/+$/, "");
  }
  return "https://adi-ai.vercel.app";
}

function extractClientIp(req: Request): string {
  const forwarded = String(req.headers["x-forwarded-for"] || "").trim();
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim() || "";
    if (first) return first;
  }
  const realIp = String(req.headers["x-real-ip"] || "").trim();
  if (realIp) return realIp;
  return String(req.socket?.remoteAddress || "").trim();
}

function isPrivateOrLocalIp(rawIp: string): boolean {
  const ip = rawIp.replace(/^::ffff:/i, "").trim();
  const version = net.isIP(ip);
  if (version === 0) return true;
  if (version === 4) {
    const parts = ip.split(".").map((n) => parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  // IPv6 loopback / unique local / link-local
  const lower = ip.toLowerCase();
  return (
    lower === "::1" ||
    lower === "::" ||
    lower.startsWith("fc") ||
    lower.startsWith("fd") ||
    lower.startsWith("fe80")
  );
}

async function lookupApproximateCity(rawIp: string): Promise<string> {
  const ip = rawIp.replace(/^::ffff:/i, "").trim();
  if (!ip || isPrivateOrLocalIp(ip)) return "Unknown location";
  try {
    const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
      method: "GET",
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return "Unknown location";
    const data: any = await res.json();
    if (!data || data.success === false) return "Unknown location";
    const parts = [data.city, data.region, data.country]
      .map((p) => (typeof p === "string" ? p.trim() : ""))
      .filter(Boolean);
    return parts.length > 0 ? parts.slice(0, 3).join(", ") : "Unknown location";
  } catch {
    return "Unknown location";
  }
}

function formatIstTimestamp(date: Date = new Date()): string {
  try {
    const formatted = new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(date);
    return `${formatted} IST`;
  } catch {
    return `${date.toISOString()} (UTC)`;
  }
}

function summarizeUserAgent(uaRaw: unknown): string {
  const ua = typeof uaRaw === "string" ? uaRaw.trim() : "";
  if (!ua) return "Unknown device";
  let os = "Unknown OS";
  if (/Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  let browser = "Browser";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = "Chrome";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = "Safari";

  return `${browser} on ${os}`;
}

async function isSignInAlertRateLimited(uid: string): Promise<boolean> {
  const now = Date.now();
  const memLast = lastAlertByUidMemory.get(uid) || 0;
  if (now - memLast < LOGIN_ALERT_COOLDOWN_MS) return true;

  try {
    const stored = await kvGet<{ sentAt: number }>(EMAIL_KV_NAMESPACE, `login_alert_last:${uid}`);
    const persistedLast = typeof stored?.sentAt === "number" ? stored.sentAt : 0;
    if (now - persistedLast < LOGIN_ALERT_COOLDOWN_MS) {
      lastAlertByUidMemory.set(uid, persistedLast);
      return true;
    }
  } catch {
    // Non-fatal: rely on memory rate limit if persistent store is temporarily unavailable
  }
  return false;
}

async function markSignInAlertSent(uid: string): Promise<void> {
  const now = Date.now();
  lastAlertByUidMemory.set(uid, now);
  try {
    await kvSet(EMAIL_KV_NAMESPACE, `login_alert_last:${uid}`, { sentAt: now });
  } catch {
    // Non-fatal
  }
}

async function recordKnownUser(uid: string, email: string): Promise<void> {
  if (!uid || !isValidEmailAddress(email)) return;
  try {
    await kvSet<KnownUserEntry>(EMAIL_KV_NAMESPACE, `known_user:${uid}`, {
      uid,
      email: email.trim().toLowerCase(),
      updatedAt: Date.now(),
    });
  } catch {
    // Non-fatal
  }
}

export async function collectAllKnownUsers(
  authAdmin: any,
  dbAdmin: any
): Promise<Array<{ uid: string; email: string }>> {
  const byEmail = new Map<string, { uid: string; email: string }>();
  const addUser = (uid: unknown, email: unknown) => {
    const cleanEmail = String(email || "").trim().toLowerCase();
    const cleanUid = String(uid || "").trim();
    if (!cleanEmail || !isValidEmailAddress(cleanEmail)) return;
    if (!byEmail.has(cleanEmail)) {
      byEmail.set(cleanEmail, { uid: cleanUid || cleanEmail, email: cleanEmail });
    }
  };

  // 1. Firebase Admin Auth users
  if (authAdmin && typeof authAdmin.listUsers === "function") {
    try {
      let pageToken: string | undefined;
      for (let page = 0; page < 20; page++) {
        const res = await authAdmin.listUsers(1000, pageToken);
        const users = Array.isArray(res?.users) ? res.users : [];
        for (const u of users) {
          addUser(u?.uid, u?.email);
        }
        pageToken = res?.pageToken;
        if (!pageToken) break;
      }
    } catch (err: any) {
      console.warn("[email] authAdmin.listUsers unavailable:", err?.message || err);
    }
  }

  // 2. Firestore users collection
  if (dbAdmin && typeof dbAdmin.collection === "function") {
    try {
      const snap = await dbAdmin.collection("users").get();
      if (snap && Array.isArray(snap.docs)) {
        for (const doc of snap.docs) {
          const data = doc.data?.() || {};
          addUser(data.uid || doc.id, data.email || data.identity?.email);
        }
      }
    } catch (err: any) {
      console.warn("[email] dbAdmin users query unavailable:", err?.message || err);
    }
  }

  // 3. Persistent KV known_user records populated by login-notify
  try {
    const kvUsers = await kvListByPrefix<KnownUserEntry>(EMAIL_KV_NAMESPACE, "known_user:");
    for (const row of kvUsers) {
      addUser(row.value?.uid || row.key.replace(/^known_user:/, ""), row.value?.email);
    }
  } catch (err: any) {
    console.warn("[email] kv known_user lookup warning:", err?.message || err);
  }

  return Array.from(byEmail.values());
}

export async function loadUnsubscribedUids(): Promise<Set<string>> {
  const unsub = new Set<string>();
  try {
    const rows = await kvListByPrefix<{ uid?: string }>(EMAIL_KV_NAMESPACE, "unsubscribed:");
    for (const row of rows) {
      const uid = String(row.value?.uid || row.key.replace(/^unsubscribed:/, "")).trim();
      if (uid) unsub.add(uid);
    }
  } catch (err: any) {
    console.warn("[email] Could not load unsubscribed set:", err?.message || err);
  }
  return unsub;
}

function renderSimpleHtmlPage(title: string, heading: string, message: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${title}</title>
</head>
<body style="margin:0;padding:48px 16px;background-color:#f9fafb;color:#111827;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;text-align:center;">
  <main style="max-width:460px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:32px 24px;">
    <div style="font-size:18px;font-weight:700;margin-bottom:16px;letter-spacing:-0.02em;">Adi AI</div>
    <h1 style="margin:0 0 12px 0;font-size:20px;font-weight:600;color:#111827;">${heading}</h1>
    <p style="margin:0;font-size:14px;color:#4b5563;line-height:1.6;">${message}</p>
    <div style="margin-top:24px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;">Adi Studios &middot; Siwan, Bihar, India</div>
  </main>
</body>
</html>`;
}

export function createMailRoutes(deps: { authAdmin?: any; dbAdmin?: any } = {}): Router {
  const router = Router();
  const resolveAuth = () => deps.authAdmin || getAuthAdmin();
  const resolveDb = () => deps.dbAdmin || getDbAdmin();

  // TASK 2 & 3: Sign-in alert + one-time Welcome email
  router.post("/api/auth/login-notify", async (req: Request, res: Response) => {
    const idToken = typeof req.body?.idToken === "string" ? req.body.idToken.trim() : "";
    const providerRaw = typeof req.body?.provider === "string" ? req.body.provider.trim() : "Email";
    const provider = providerRaw.slice(0, 40) || "Email";

    if (!idToken) {
      return res.status(401).json({ error: "Missing idToken" });
    }

    const adminAuth = resolveAuth();
    if (!adminAuth || typeof adminAuth.verifyIdToken !== "function") {
      return res.status(401).json({ error: "Authentication verifier unavailable" });
    }

    let decoded: any;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return res.status(401).json({ error: "Invalid or expired idToken" });
    }

    const uid = String(decoded?.uid || "").trim();
    const email = String(decoded?.email || "").trim().toLowerCase();
    const displayName = String(decoded?.name || "").trim();
    if (!uid || !email || !isValidEmailAddress(email)) {
      return res.json({ ok: true, skipped: "no_email", welcomeSent: false, signInAlertSent: false });
    }

    await recordKnownUser(uid, email);
    recordUserActivity(uid);

    const appUrl = getBaseAppUrl(req);
    let welcomeSent = false;
    let signInAlertSent = false;
    let rateLimited = false;

    // One-time welcome email (persistent flag welcome_sent:<uid>)
    const welcomeFlagKey = `welcome_sent:${uid}`;
    if (!inFlightWelcomeUids.has(uid)) {
      inFlightWelcomeUids.add(uid);
      try {
        let alreadyWelcomed = false;
        try {
          const existingFlag = await kvGet(EMAIL_KV_NAMESPACE, welcomeFlagKey);
          alreadyWelcomed = Boolean(existingFlag);
        } catch {
          alreadyWelcomed = false;
        }

        if (!alreadyWelcomed) {
          const welcomeEmail = buildWelcomeEmail({ displayName, appUrl });
          const welcomeRes = await sendEmail({
            to: email,
            ...welcomeEmail,
          });
          if (welcomeRes.ok) {
            welcomeSent = true;
            try {
              await kvSet(EMAIL_KV_NAMESPACE, welcomeFlagKey, {
                sentAt: Date.now(),
                email,
              });
            } catch (err: any) {
              console.warn("[email] Could not persist welcome_sent flag:", err?.message || err);
            }
          }
        }
      } finally {
        inFlightWelcomeUids.delete(uid);
      }
    }

    // Sign-in alert (rate limited: max 1 per user per 10 minutes)
    if (await isSignInAlertRateLimited(uid)) {
      rateLimited = true;
    } else {
      const ip = extractClientIp(req);
      const location = await lookupApproximateCity(ip);
      const device = summarizeUserAgent(req.headers["user-agent"]);
      const timeIst = formatIstTimestamp(new Date());

      const alertEmail = buildSignInAlertEmail({
        provider,
        timeIst,
        location,
        device,
      });
      const alertRes = await sendEmail({
        to: email,
        ...alertEmail,
      });
      if (alertRes.ok) {
        signInAlertSent = true;
        await markSignInAlertSent(uid);
      }
    }

    return res.json({
      ok: true,
      welcomeSent,
      signInAlertSent,
      rateLimited,
    });
  });

  // TASK 4: Admin-triggered announcement broadcast
  router.post("/api/admin/broadcast", async (req: Request, res: Response) => {
    if (!verifyAdminSecretHeader(req.headers["x-admin-secret"])) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const body = req.body || {};
    const subject = typeof body.subject === "string" ? body.subject.trim() : "";
    const heading = typeof body.heading === "string" ? body.heading.trim() : "";
    const intro = typeof body.intro === "string" ? body.intro.trim() : "";
    const bullets = Array.isArray(body.bullets)
      ? body.bullets.map((b: unknown) => String(b ?? "").trim()).filter(Boolean)
      : [];
    const ctaLabel = typeof body.ctaLabel === "string" ? body.ctaLabel.trim() : "Open Adi AI";
    const appUrl = getBaseAppUrl(req);
    const ctaUrl = sanitizeHttpUrl(typeof body.ctaUrl === "string" ? body.ctaUrl : appUrl, appUrl);
    const testOnly = Boolean(body.testOnly);
    const testRecipient = typeof body.to === "string" ? body.to.trim().toLowerCase() : "";

    if (!subject || !heading || !intro) {
      return res.status(400).json({ error: "subject, heading, and intro are required." });
    }

    const buildUnsubUrl = (uid: string) => {
      const token = signUnsubscribeToken(uid);
      return `${appUrl}/api/email/unsubscribe?token=${encodeURIComponent(token)}`;
    };

    if (testOnly) {
      if (!isValidEmailAddress(testRecipient)) {
        return res.status(400).json({ error: "A valid 'to' email address is required when testOnly is true." });
      }
      const rendered = buildBroadcastEmail({
        subject,
        heading,
        intro,
        bullets,
        ctaLabel,
        ctaUrl,
        unsubscribeUrl: buildUnsubUrl(`test:${testRecipient}`),
      });
      const result = await sendEmail({ to: testRecipient, ...rendered });
      console.log(`[email] Broadcast testOnly to ${testRecipient}: ok=${result.ok} skipped=${Boolean(result.skipped)}`);
      return res.json({
        ok: true,
        testOnly: true,
        sent: result.ok ? 1 : 0,
        failed: !result.ok && !result.skipped ? 1 : 0,
        skipped: result.skipped ? 1 : 0,
        skippedUnsubscribed: 0,
        total: 1,
      });
    }

    const [allUsers, unsubscribedUids] = await Promise.all([
      collectAllKnownUsers(resolveAuth(), resolveDb()),
      loadUnsubscribedUids(),
    ]);

    const recipients: Array<{ uid: string; email: string }> = [];
    let skippedUnsubscribed = 0;

    for (const user of allUsers) {
      if (unsubscribedUids.has(user.uid)) {
        skippedUnsubscribed++;
        continue;
      }
      recipients.push(user);
    }

    const messages: SendEmailInput[] = recipients.map((user) => {
      const rendered = buildBroadcastEmail({
        subject,
        heading,
        intro,
        bullets,
        ctaLabel,
        ctaUrl,
        unsubscribeUrl: buildUnsubUrl(user.uid),
      });
      return { to: user.email, ...rendered };
    });

    const batchResult = await sendBatch(messages, { batchSize: 50 });
    console.log(
      `[email] Broadcast complete: sent=${batchResult.sent}, failed=${batchResult.failed}, skipped=${batchResult.skipped}, skippedUnsubscribed=${skippedUnsubscribed}, total=${allUsers.length}`
    );

    return res.json({
      ok: true,
      testOnly: false,
      sent: batchResult.sent,
      failed: batchResult.failed,
      skipped: batchResult.skipped,
      skippedUnsubscribed,
      total: allUsers.length,
    });
  });

  // TASK B3: Admin-triggered push notification
  router.post("/api/admin/push", async (req: Request, res: Response) => {
    if (!verifyAdminSecretHeader(req.headers["x-admin-secret"])) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const body = req.body || {};
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 200) : "";
    const messageBody = typeof body.body === "string" ? body.body.trim().slice(0, 1000) : "";
    const deepLink = sanitizeNotificationDeepLink(
      typeof body.deepLink === "string" && body.deepLink.trim() ? body.deepLink.trim() : "/"
    );
    const testOnly = Boolean(body.testOnly);
    const explicitUid = typeof body.uid === "string" ? body.uid.trim() : "";

    if (!title || !messageBody) {
      return res.status(400).json({ error: "title and body are required." });
    }

    const eventId = `admin_push:${crypto.randomUUID()}`;

    if (testOnly) {
      let targetUid = explicitUid;
      if (!targetUid) {
        const caller = await resolveCallerIdentity(req, resolveAuth());
        if (caller.isAuthenticated && caller.userId) {
          targetUid = caller.userId;
        }
      }
      if (!targetUid) {
        return res.status(400).json({
          error: "A valid 'uid' or Bearer auth token is required when testOnly is true.",
        });
      }

      const result = await dispatchNotificationToUser({
        userId: targetUid,
        eventId,
        category: "marketing",
        eventType: "announcements",
        title,
        body: messageBody,
        deepLink,
        respectQuietHours: true,
        forcePush: false,
      });

      const delivered = result.status === "delivered" ? 1 : 0;
      const sent = result.status === "sent" || result.status === "delivered" ? 1 : 0;
      const suppressed = result.status === "suppressed" || result.deduplicated ? 1 : 0;
      const failed = result.status === "failed" ? 1 : 0;

      return res.json({
        ok: true,
        testOnly: true,
        targeted: 1,
        sent,
        delivered,
        suppressed,
        failed,
      });
    }

    const userIds = await listNotificationEnabledUserIds();
    let sent = 0;
    let delivered = 0;
    let suppressed = 0;
    let failed = 0;

    for (const userId of userIds) {
      try {
        const result = await dispatchNotificationToUser({
          userId,
          eventId,
          category: "marketing",
          eventType: "announcements",
          title,
          body: messageBody,
          deepLink,
          respectQuietHours: true,
          forcePush: false,
        });
        if (result.status === "delivered") {
          delivered++;
          sent++;
        } else if (result.status === "sent") {
          sent++;
        } else if (result.status === "suppressed" || result.deduplicated) {
          suppressed++;
        } else {
          failed++;
        }
      } catch {
        failed++;
      }
    }

    return res.json({
      ok: true,
      testOnly: false,
      targeted: userIds.length,
      sent,
      delivered,
      suppressed,
      failed,
    });
  });

  // TASK 5: Signed unsubscribe endpoint (only affects announcements)
  router.get("/api/email/unsubscribe", async (req: Request, res: Response) => {
    const token = typeof req.query?.token === "string" ? req.query.token : "";
    const uid = verifyUnsubscribeToken(token);
    if (!uid) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res
        .status(400)
        .send(
          renderSimpleHtmlPage(
            "Invalid unsubscribe link — Adi AI",
            "Invalid unsubscribe link",
            "This unsubscribe link is invalid or has been modified. Please use the link from a recent Adi AI announcement email."
          )
        );
    }

    try {
      await kvSet(EMAIL_KV_NAMESPACE, `unsubscribed:${uid}`, {
        uid,
        unsubscribedAt: Date.now(),
      });
    } catch (err: any) {
      console.warn("[email] Could not persist unsubscribe state:", err?.message || err);
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res
        .status(500)
        .send(
          renderSimpleHtmlPage(
            "Unable to unsubscribe — Adi AI",
            "Something went wrong",
            "We could not save your preference right now. Please try again in a moment."
          )
        );
    }

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res
      .status(200)
      .send(
        renderSimpleHtmlPage(
          "You've been unsubscribed — Adi AI",
          "You've been unsubscribed",
          "You will no longer receive announcement emails from Adi AI. Important security and account emails (like sign-in alerts) are not affected."
        )
      );
  });

  return router;
}
