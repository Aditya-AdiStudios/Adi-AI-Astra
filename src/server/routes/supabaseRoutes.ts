import { Router } from "express";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { authAdmin } from "../core/firebaseAdmin.js";
import {
  detectDangerousBinarySignature,
  detectMimeBySignature,
  isBlockedUploadExtension,
  normalizeMimeType,
  resolveFormatFromFilename,
} from "../../shared/fileFormatRegistry.js";
import {
  checkDistributedUploadRateLimit,
  isUploadAbuseBlocked,
  MAX_UPLOAD_BYTES,
  recordUploadFailure,
  sanitizeSafeFilename,
  sanitizeSvgContent,
} from "../files/fileSecurityService.js";
import {
  reconcileBucketWithMetadata,
  type BucketObjectEntry,
} from "../../services/storageAuditCore.js";

export function createSupabaseRoutes(): Router {
  const router = Router();

  const getSupabaseAdmin = async () => {
    const rawUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").trim();
    const cleanUrl = rawUrl.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
    if (!cleanUrl || !serviceKey) return null;
    const { createClient } = await import("@supabase/supabase-js");
    return createClient(cleanUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  };

  router.get("/api/supabase/status", async (_req, res) => {
    try {
      const rawUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").trim();
      const cleanUrl = rawUrl.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
      const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || "").trim();

      if (!cleanUrl || !anonKey) {
        return res.json({
          configured: false,
          status: "not_configured",
          message: "VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY is missing.",
        });
      }

      const { createClient } = await import("@supabase/supabase-js");
      const supabase = createClient(cleanUrl, anonKey, {
        auth: { persistSession: false },
      });

      let authConnected = false;
      try {
        const { error } = await supabase.auth.getSession();
        authConnected = !error;
      } catch {
        authConnected = false;
      }

      const tables = [
        "chat_sessions",
        "messages",
        "media_assets",
        "profiles",
        "user_settings",
        "user_memories",
        "notification_preferences",
        "notification_devices",
        "notification_history",
        "scheduled_notifications",
      ];
      const tablesStatus: Record<string, boolean> = {};
      const missingTables: string[] = [];

      for (const t of tables) {
        try {
          const { error } = await supabase.from(t).select("*").limit(1);
          if (error && (error.code === "PGRST205" || error.message?.includes("schema cache"))) {
            tablesStatus[t] = false;
            missingTables.push(t);
          } else {
            tablesStatus[t] = true;
          }
        } catch {
          tablesStatus[t] = false;
          missingTables.push(t);
        }
      }

      let storageReady = false;
      let bucketsList: string[] = [];
      try {
        const adminClient = await getSupabaseAdmin();
        const clientToTest = adminClient || supabase;
        const { data: buckets, error: bErr } = await clientToTest.storage.listBuckets();
        if (!bErr && buckets) {
          bucketsList = buckets.map((b: any) => b.name);
          storageReady = bucketsList.includes("adi-media");
        }
        if (!storageReady) {
          const { data: bData, error: bErr2 } = await clientToTest.storage.getBucket("adi-media");
          if (!bErr2 && bData) {
            storageReady = true;
            if (!bucketsList.includes("adi-media")) bucketsList.push("adi-media");
          }
        }
      } catch {
        storageReady = false;
      }

      const allTablesReady = missingTables.length === 0;

      return res.json({
        configured: true,
        projectUrl: cleanUrl,
        keyType: anonKey.startsWith("sb_publishable_") ? "Publishable Key" : "Anon JWT Key",
        authConnected,
        tablesStatus,
        missingTables,
        allTablesReady,
        storageReady,
        bucketsList,
        status: !authConnected ? "auth_failed" : !allTablesReady ? "missing_tables" : "ready",
        message: !authConnected
          ? "Failed to connect to Supabase Auth service."
          : !allTablesReady
          ? `Connected to Supabase, but ${missingTables.length} tables are not created yet in the database.`
          : "✅ Supabase is fully configured, connected, and ready for all persistence and storage operations!",
      });
    } catch (err: any) {
      return res.status(500).json({
        configured: false,
        error: err?.message || "Unknown error",
      });
    }
  });

  router.get("/api/supabase/schema", async (_req, res) => {
    try {
      const schemaPath = path.resolve(process.cwd(), "supabase_schema.sql");
      const sql = await fs.readFile(schemaPath, "utf-8");
      res.setHeader("Content-Type", "text/plain");
      res.send(sql);
    } catch (err: any) {
      res.status(500).send("-- Error reading schema file: " + err.message);
    }
  });

  const verifyFirebaseUser = async (req: any, res: any, next: any) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({
          error: "Unauthorized: Missing Authorization Bearer header. Cryptographic Firebase ID token is required.",
        });
      }

      const token = authHeader.split("Bearer ")[1]?.trim();
      if (!token || token === "null" || token === "undefined") {
        return res.status(401).json({
          error: "Unauthorized: Missing or empty Bearer token.",
        });
      }

      const decoded = await authAdmin.verifyIdToken(token);
      if (!decoded || !decoded.uid) {
        return res.status(401).json({
          error: "Unauthorized: Token decoded but missing valid UID.",
        });
      }

      req.verifiedUserId = decoded.uid;
      return next();
    } catch (err: any) {
      console.warn("[Auth Bridge] ID Token verification failed:", err?.message);
      return res.status(401).json({
        error: "Unauthorized: Firebase ID Token cryptographic verification failed: " + (err?.message || "Invalid token"),
      });
    }
  };

  router.post("/api/supabase/bridge/session", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }

      const { session, messages } = req.body;
      const userId = req.verifiedUserId;

      if (!session || !session.id) {
        return res.status(400).json({ error: "Missing session or session.id in payload." });
      }

      const sessionCreatedAt = session.createdAt || new Date().toISOString();
      const sessionUpdatedAt = session.updatedAt || new Date().toISOString();

      const { error: sErr } = await admin.from("chat_sessions").upsert(
        {
          id: session.id,
          user_id: userId,
          title: session.title || "New Chat",
          model: session.model || "auto",
          is_pinned: Boolean(session.isPinned),
          metadata: session.metadata || {},
          created_at: sessionCreatedAt,
          updated_at: sessionUpdatedAt,
          last_message_at: sessionUpdatedAt,
        },
        { onConflict: "id" }
      );

      if (sErr) {
        return res.status(500).json({ error: sErr.message, code: sErr.code });
      }

      if (Array.isArray(messages) && messages.length > 0) {
        const rows = messages.map((m: any) => ({
          id: m.id,
          session_id: session.id,
          user_id: userId,
          role: m.role,
          content: m.content || "",
          metadata: m.metadata || {},
          created_at: m.created_at || m.timestamp || new Date().toISOString(),
          updated_at: sessionUpdatedAt,
        }));

        const { error: mErr } = await admin.from("messages").upsert(rows, { onConflict: "id" });
        if (mErr) {
          return res.status(500).json({ error: mErr.message, code: mErr.code });
        }
      }

      return res.json({ success: true, sessionId: session.id });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  router.get("/api/supabase/bridge/sessions", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }

      const userId = req.verifiedUserId;
      const { data: sessions, error: sErr } = await admin
        .from("chat_sessions")
        .select("*")
        .eq("user_id", userId)
        .order("updated_at", { ascending: false });

      if (sErr) {
        return res.status(500).json({ error: sErr.message, code: sErr.code });
      }

      if (!sessions || sessions.length === 0) {
        return res.json({ success: true, sessions: [], messages: [] });
      }

      const sessionIds = sessions.map((s: any) => s.id);
      const { data: messages, error: mErr } = await admin
        .from("messages")
        .select("*")
        .in("session_id", sessionIds)
        .eq("user_id", userId)
        .order("created_at", { ascending: true });

      if (mErr) {
        console.warn("[Auth Bridge] Fetch messages notice:", mErr.message);
      }

      return res.json({ success: true, sessions, messages: messages || [] });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  router.delete("/api/supabase/bridge/session/:id", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }

      const sessionId = req.params.id;
      const userId = req.verifiedUserId;

      const { error } = await admin.from("chat_sessions").delete().eq("id", sessionId).eq("user_id", userId);

      if (error) {
        return res.status(500).json({ error: error.message });
      }

      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  const isSafeUserStoragePath = (storagePath: string, userId: string): boolean => {
    if (!storagePath || typeof storagePath !== "string") return false;
    const norm = storagePath.replace(/\\/g, "/");
    if (norm.includes("..") || norm.startsWith("/") || norm.includes("\0")) return false;
    return norm.startsWith(`${userId}/`);
  };

  // Presigned direct binary upload URL for private Supabase Storage (bypasses Vercel 4.5 MB JSON body limit)
  router.post("/api/supabase/bridge/media/upload-url", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }
      const userId = req.verifiedUserId;
      const abuse = isUploadAbuseBlocked(userId);
      if (abuse.blocked) {
        return res.status(429).json({ error: `Upload temporarily paused after repeated failures. Retry in ${abuse.retryAfterSec}s.` });
      }
      const rate = await checkDistributedUploadRateLimit(userId, "supa_upload_url", 60);
      if (!rate.allowed) {
        return res.status(429).json({ error: `Too many uploads. Please wait ${rate.retryAfterSec}s and retry.`, distributed: rate.distributed });
      }

      const { fileName, mimeType, contentHash, fileSize } = req.body || {};
      const safeFileName = sanitizeSafeFilename(String(fileName || "media.bin"), "media.bin").replace(/[^a-zA-Z0-9._-]/g, "_");
      if (isBlockedUploadExtension(safeFileName)) {
        recordUploadFailure(userId);
        return res.status(400).json({ error: `File type for "${safeFileName}" is blocked for security reasons.` });
      }

      const requestedSize = Number(fileSize);
      if (fileSize !== undefined && (!Number.isFinite(requestedSize) || requestedSize <= 0)) {
        recordUploadFailure(userId);
        return res.status(400).json({ error: "Uploaded file size must be greater than 0 bytes." });
      }
      if (Number.isFinite(requestedSize) && requestedSize > MAX_UPLOAD_BYTES) {
        recordUploadFailure(userId);
        return res.status(413).json({ error: `File "${safeFileName}" exceeds the ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB upload limit.` });
      }

      const regSpec = resolveFormatFromFilename(safeFileName, String(mimeType || ""));
      const normalizedMime = normalizeMimeType(mimeType || regSpec.mimeType || "application/octet-stream");
      const safeHash = typeof contentHash === "string" && /^[a-f0-9]{16,64}$/i.test(contentHash.trim())
        ? contentHash.trim().slice(0, 32).toLowerCase()
        : "";
      const storagePath = safeHash
        ? `${userId}/sha256_${safeHash}_${safeFileName}`
        : `${userId}/${Date.now()}_${crypto.randomBytes(4).toString("hex")}_${safeFileName}`;

      // Ensure private bucket exists
      let { data, error } = await admin.storage.from("adi-media").createSignedUploadUrl(storagePath, { upsert: true });
      if (error && /bucket|not found/i.test(error.message || "")) {
        try {
          await admin.storage.createBucket("adi-media", { public: false });
          const retry = await admin.storage.from("adi-media").createSignedUploadUrl(storagePath, { upsert: true });
          data = retry.data;
          error = retry.error;
        } catch {}
      }

      if (error || !data?.signedUrl) {
        return res.status(500).json({ error: error?.message || "Failed to create presigned upload URL." });
      }

      return res.json({
        success: true,
        storagePath,
        signedUrl: data.signedUrl,
        token: data.token,
        mimeType: normalizedMime,
        maxBytes: MAX_UPLOAD_BYTES,
        rateLimitBackend: rate.backend,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to prepare direct upload." });
    }
  });

  // Finalizes a direct presigned binary upload: verifies ownership, downloads & verifies actual bytes,
  // enforces size/magic-byte/SHA-256/strict-SVG rules, deletes rejected objects, and returns signed read URL.
  router.post("/api/supabase/bridge/media/confirm", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }
      const userId = req.verifiedUserId;
      const rate = await checkDistributedUploadRateLimit(userId, "supa_confirm", 60);
      if (!rate.allowed) {
        return res.status(429).json({ error: `Too many upload confirmations. Please wait ${rate.retryAfterSec}s.` });
      }

      const { storagePath, fileName, mimeType, expectedSha256, contentHash, sessionId, messageId, metadata } = req.body || {};

      if (!isSafeUserStoragePath(String(storagePath || ""), userId)) {
        recordUploadFailure(userId);
        return res.status(403).json({ error: "Forbidden: invalid or unauthorized storagePath." });
      }

      const safeFileName = sanitizeSafeFilename(String(fileName || "media.bin"), "media.bin").replace(/[^a-zA-Z0-9._-]/g, "_");
      if (isBlockedUploadExtension(safeFileName)) {
        await admin.storage.from("adi-media").remove([storagePath]).catch(() => {});
        recordUploadFailure(userId);
        return res.status(400).json({ error: `File type for "${safeFileName}" is blocked for security reasons.` });
      }

      // Download uploaded bytes to verify existence, real size, magic bytes, SHA-256, and SVG safety
      const { data: downloadedBlob, error: dlErr } = await admin.storage.from("adi-media").download(storagePath);
      if (dlErr || !downloadedBlob) {
        return res.status(404).json({ error: dlErr?.message || "Uploaded object not found or inaccessible." });
      }

      const removeRejected = async () => {
        await admin.storage.from("adi-media").remove([storagePath]).catch(() => {});
      };

      let verifiedBuffer = Buffer.from(await downloadedBlob.arrayBuffer());
      if (verifiedBuffer.length <= 0) {
        await removeRejected();
        recordUploadFailure(userId);
        return res.status(400).json({ error: "Uploaded file is empty (0 bytes)." });
      }
      if (verifiedBuffer.length > MAX_UPLOAD_BYTES) {
        await removeRejected();
        recordUploadFailure(userId);
        return res.status(413).json({ error: `Uploaded file exceeds the ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB limit.` });
      }

      const dangerSig = detectDangerousBinarySignature(verifiedBuffer);
      if (dangerSig) {
        await removeRejected();
        recordUploadFailure(userId);
        return res.status(400).json({ error: `Upload rejected for "${safeFileName}": detected disguised ${dangerSig}.` });
      }

      const actualSha256 = crypto.createHash("sha256").update(verifiedBuffer).digest("hex");
      const providedHash = String(expectedSha256 || contentHash || "").trim().toLowerCase();
      if (/^[a-f0-9]{64}$/.test(providedHash) && actualSha256 !== providedHash) {
        await removeRejected();
        recordUploadFailure(userId);
        return res.status(422).json({ error: `Upload integrity check failed for "${safeFileName}" (SHA-256 mismatch).` });
      }

      const sigMime = detectMimeBySignature(verifiedBuffer);
      const regSpec = resolveFormatFromFilename(safeFileName, String(mimeType || ""));
      let verifiedMime = normalizeMimeType(mimeType || regSpec.mimeType || "application/octet-stream");
      if (sigMime) {
        if (sigMime === "application/zip" && /\.(docx|xlsx|pptx|odt|ods|odp|epub)$/i.test(safeFileName)) {
          verifiedMime = regSpec.mimeType;
        } else if (sigMime === "application/x-ole-storage" && /\.(doc|xls|ppt)$/i.test(safeFileName)) {
          verifiedMime = regSpec.mimeType;
        } else if (sigMime === "video/mp4" && /\.m4a$/i.test(safeFileName)) {
          verifiedMime = "audio/mp4";
        } else if (verifiedMime === "application/octet-stream" || regSpec.category === "other") {
          verifiedMime = normalizeMimeType(sigMime);
        }
      }

      // Direct SVG uploads MUST pass strict allowlist sanitization before becoming accessible
      let finalSha256 = actualSha256;
      if (verifiedMime === "image/svg+xml" || safeFileName.toLowerCase().endsWith(".svg")) {
        try {
          const cleanSvg = sanitizeSvgContent(verifiedBuffer.toString("utf8"));
          const sanitizedBuf = Buffer.from(cleanSvg, "utf8");
          const { error: overwriteErr } = await admin.storage.from("adi-media").upload(storagePath, sanitizedBuf, {
            contentType: "image/svg+xml",
            upsert: true,
          });
          if (overwriteErr) {
            await removeRejected();
            return res.status(500).json({ error: "Failed to persist sanitized SVG." });
          }
          verifiedBuffer = sanitizedBuf;
          verifiedMime = "image/svg+xml";
          finalSha256 = crypto.createHash("sha256").update(verifiedBuffer).digest("hex");
        } catch (svgErr: any) {
          await removeRejected();
          recordUploadFailure(userId);
          return res.status(400).json({ error: svgErr?.message || `SVG "${safeFileName}" failed safety sanitization.` });
        }
      }

      const verifiedSize = verifiedBuffer.length;
      const { data: signData, error: signErr } = await admin.storage
        .from("adi-media")
        .createSignedUrl(storagePath, 7 * 24 * 60 * 60);

      if (signErr || !signData?.signedUrl) {
        return res.status(404).json({ error: signErr?.message || "Uploaded object not found or inaccessible." });
      }

      try {
        const assetPayload = {
          user_id: userId,
          session_id: sessionId || null,
          message_id: messageId || null,
          storage_path: storagePath,
          public_url: signData.signedUrl,
          file_name: safeFileName,
          mime_type: verifiedMime,
          file_size: verifiedSize,
          media_type: verifiedMime.startsWith("image/")
            ? "image"
            : verifiedMime.startsWith("video/")
            ? "video"
            : verifiedMime.startsWith("audio/")
            ? "audio"
            : "file",
          metadata: {
            ...(metadata || {}),
            source: (metadata && typeof metadata.source === "string" && metadata.source) || "uploaded",
            contentHash: finalSha256,
            verified: true,
          },
        };
        const { data: existingAsset } = await admin
          .from("media_assets")
          .select("id")
          .eq("user_id", userId)
          .eq("storage_path", storagePath)
          .maybeSingle();
        if (existingAsset?.id) {
          await admin.from("media_assets").update(assetPayload).eq("id", existingAsset.id);
        } else {
          await admin.from("media_assets").insert(assetPayload);
        }
      } catch (mInsertErr) {
        console.warn("[Media Bridge] Notice upserting media_assets record:", mInsertErr);
      }

      return res.json({
        success: true,
        storagePath,
        downloadURL: signData.signedUrl,
        mimeType: verifiedMime,
        contentHash: finalSha256,
        size: verifiedSize,
        verified: true,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to confirm direct upload." });
    }
  });

  router.post("/api/supabase/bridge/media/upload", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }

      const { fileData, fileName, mimeType, sessionId, messageId, metadata } = req.body;
      const userId = req.verifiedUserId;
      const abuse = isUploadAbuseBlocked(userId);
      if (abuse.blocked) {
        return res.status(429).json({ error: `Upload temporarily paused after repeated failures. Retry in ${abuse.retryAfterSec}s.` });
      }
      const rate = await checkDistributedUploadRateLimit(userId, "supa_upload", 60);
      if (!rate.allowed) {
        return res.status(429).json({ error: `Too many uploads. Please wait ${rate.retryAfterSec}s and retry.`, distributed: rate.distributed });
      }

      if (!fileData) {
        return res.status(400).json({ error: "Missing fileData" });
      }

      let buffer: Buffer | null;
      if (typeof fileData === "string" && fileData.startsWith("data:")) {
        const commaIdx = fileData.indexOf(",");
        const base64 = commaIdx !== -1 ? fileData.slice(commaIdx + 1) : "";
        buffer = Buffer.from(base64, "base64");
      } else if (typeof fileData === "string") {
        buffer = Buffer.from(fileData, "base64");
      } else {
        buffer = Buffer.from(fileData);
      }

      if (!buffer || buffer.length <= 0) {
        buffer = null;
        recordUploadFailure(userId);
        return res.status(400).json({ error: "Uploaded file data is empty (0 bytes)." });
      }

      const safeFileName = sanitizeSafeFilename(fileName || "media.bin", "media.bin").replace(/[^a-zA-Z0-9._-]/g, "_");
      if (isBlockedUploadExtension(safeFileName)) {
        buffer = null;
        recordUploadFailure(userId);
        return res.status(400).json({ error: `File type for "${safeFileName}" is blocked for security reasons.` });
      }

      // Magic-byte anti-spoofing check (blocks disguised PE/ELF/Mach-O executables)
      const dangerSig = detectDangerousBinarySignature(buffer);
      if (dangerSig) {
        buffer = null;
        recordUploadFailure(userId);
        return res.status(400).json({ error: `Upload rejected for "${safeFileName}": detected disguised ${dangerSig}.` });
      }

      const normMime = normalizeMimeType(mimeType || "application/octet-stream");
      if (normMime === "image/svg+xml" || safeFileName.toLowerCase().endsWith(".svg")) {
        try {
          buffer = Buffer.from(sanitizeSvgContent(buffer.toString("utf8")), "utf8");
        } catch (svgErr: any) {
          buffer = null;
          recordUploadFailure(userId);
          return res.status(400).json({ error: svgErr?.message || `SVG "${safeFileName}" failed safety sanitization.` });
        }
      }

      const fileSizeBytes = buffer.length;
      const contentHash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 24);
      const storagePath = `${userId}/sha256_${contentHash}_${safeFileName}`;

      let upErr: any;
      try {
        const firstUpload = await admin.storage.from("adi-media").upload(storagePath, buffer, {
          contentType: normMime,
          upsert: true,
        });
        upErr = firstUpload.error;

        if (
          upErr &&
          (upErr.message.includes("not found") || upErr.message.includes("Bucket") || upErr.message.includes("bucket"))
        ) {
          try {
            await admin.storage.createBucket("adi-media", { public: false });
            const retry = await admin.storage.from("adi-media").upload(storagePath, buffer, {
              contentType: normMime,
              upsert: true,
            });
            upErr = retry.error;
          } catch (bErr) {
            console.warn("[Media Bridge] Auto-create bucket notice:", bErr);
          }
        }
      } finally {
        buffer = null;
      }

      if (upErr) {
        return res.status(500).json({ error: upErr.message });
      }

      const { data: signData } = await admin.storage.from("adi-media").createSignedUrl(storagePath, 7 * 24 * 60 * 60);
      const downloadURL = signData?.signedUrl || "";

      try {
        const assetPayload = {
          user_id: userId,
          session_id: sessionId || null,
          message_id: messageId || null,
          storage_path: storagePath,
          public_url: downloadURL,
          file_name: safeFileName,
          mime_type: normMime,
          file_size: fileSizeBytes,
          media_type: normMime.startsWith("image/")
            ? "image"
            : normMime.startsWith("video/")
            ? "video"
            : normMime.startsWith("audio/")
            ? "audio"
            : "file",
          metadata: {
            ...(metadata || {}),
            source: (metadata && typeof metadata.source === "string" && metadata.source) || "uploaded",
            contentHash,
          },
        };
        const { data: existingAsset } = await admin
          .from("media_assets")
          .select("id")
          .eq("user_id", userId)
          .eq("storage_path", storagePath)
          .maybeSingle();
        if (existingAsset?.id) {
          await admin.from("media_assets").update(assetPayload).eq("id", existingAsset.id);
        } else {
          await admin.from("media_assets").insert(assetPayload);
        }
      } catch (mInsertErr) {
        console.warn("[Media Bridge] Notice upserting media_assets record:", mInsertErr);
      }

      return res.json({
        success: true,
        storagePath,
        downloadURL,
        contentHash,
        size: fileSizeBytes,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Media upload bridge error" });
    }
  });

  router.post("/api/supabase/bridge/media/sign", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured." });
      }

      const { storagePath, expiresInSeconds } = req.body;
      const userId = req.verifiedUserId;
      const rate = await checkDistributedUploadRateLimit(userId, "supa_sign", 120);
      if (!rate.allowed) {
        return res.status(429).json({ error: `Too many URL sign requests. Retry in ${rate.retryAfterSec}s.` });
      }

      if (!storagePath) {
        return res.status(400).json({ error: "storagePath is required" });
      }

      if (!isSafeUserStoragePath(String(storagePath), userId)) {
        return res.status(403).json({ error: "Forbidden: You can only access media in your own storage folder." });
      }

      const duration = Math.max(60, Math.min(7 * 24 * 60 * 60, Number(expiresInSeconds) || 3600));
      const { data, error } = await admin.storage.from("adi-media").createSignedUrl(storagePath, duration);

      if (error) {
        return res.status(500).json({ error: error.message });
      }

      return res.json({ success: true, signedUrl: data.signedUrl });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Sign URL error" });
    }
  });

  router.delete("/api/supabase/bridge/media", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured." });
      }

      const { storagePath } = req.body;
      const userId = req.verifiedUserId;

      if (!storagePath) {
        return res.status(400).json({ error: "storagePath is required." });
      }

      if (!isSafeUserStoragePath(String(storagePath), userId)) {
        return res.status(403).json({ error: "Forbidden: You can only delete media in your own storage folder." });
      }

      const { error: sErr } = await admin.storage.from("adi-media").remove([storagePath]);

      if (sErr) {
        return res.status(500).json({ error: sErr.message });
      }

      await admin.from("media_assets").delete().eq("storage_path", storagePath).eq("user_id", userId);

      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Media deletion error" });
    }
  });

  const listAllUserBucketObjects = async (
    admin: any,
    bucket: string,
    userId: string
  ): Promise<{ objects: BucketObjectEntry[]; complete: boolean; error: string | null }> => {
    const objects: BucketObjectEntry[] = [];
    const queue: string[] = [userId];
    const visitedPrefixes = new Set<string>();
    const PAGE_SIZE = 1000;
    const MAX_OBJECTS = 20000;
    let complete = true;

    try {
      while (queue.length > 0) {
        const prefix = queue.shift()!;
        if (visitedPrefixes.has(prefix)) continue;
        visitedPrefixes.add(prefix);

        let offset = 0;
        while (true) {
          const { data, error } = await admin.storage.from(bucket).list(prefix, {
            limit: PAGE_SIZE,
            offset,
            sortBy: { column: "name", order: "asc" },
          });

          if (error) {
            return { objects, complete: false, error: error.message || "Bucket listing failed." };
          }
          if (!Array.isArray(data) || data.length === 0) break;

          for (const item of data) {
            const name = typeof item?.name === "string" ? item.name.trim() : "";
            if (!name || name === ".emptyFolderPlaceholder") continue;
            const fullPath = `${prefix}/${name}`;
            // Supabase Storage returns id === null and/or metadata === null for virtual folders
            const isFolder = item.id === null || item.metadata === null;
            if (isFolder) {
              queue.push(fullPath);
            } else {
              const size = Math.max(
                0,
                Number(item.metadata?.size ?? item.metadata?.contentLength ?? 0) || 0
              );
              objects.push({
                path: fullPath,
                size,
                updatedAt: item.updated_at || item.created_at || null,
              });
              if (objects.length >= MAX_OBJECTS) {
                complete = false;
                return { objects, complete, error: `Bucket listing capped at ${MAX_OBJECTS} objects.` };
              }
            }
          }

          if (data.length < PAGE_SIZE) break;
          offset += PAGE_SIZE;
        }
      }
      return { objects, complete, error: null };
    } catch (err: any) {
      return {
        objects,
        complete: false,
        error: err?.message || "Unexpected error while listing storage bucket.",
      };
    }
  };

  router.get("/api/supabase/bridge/storage-stats", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({
          success: false,
          error: "Supabase service role admin is not configured on the server.",
          code: "supabase_unconfigured",
          cloudAccountingSource: "unavailable",
        });
      }

      // Derive userId exclusively from the cryptographically verified Firebase ID token.
      // Never trust a userId query parameter or request body field.
      const userId: string = req.verifiedUserId;
      if (!userId) {
        return res.status(401).json({
          success: false,
          error: "Authentication required to read cloud storage usage.",
          code: "unauthorized",
        });
      }

      // Paginate media_assets so large collections (>1000 rows) are never silently truncated
      const PAGE_SIZE = 1000;
      const MAX_META_ROWS = 20000;
      const mediaRows: any[] = [];
      let mediaTruncated = false;
      for (let from = 0; from < MAX_META_ROWS; from += PAGE_SIZE) {
        const { data: page, error: mediaErr } = await admin
          .from("media_assets")
          .select("file_size, media_type, storage_path, metadata, session_id")
          .eq("user_id", userId)
          .range(from, from + PAGE_SIZE - 1);

        if (mediaErr) {
          return res.status(500).json({
            success: false,
            error: `Failed to query media_assets: ${mediaErr.message}`,
            code: mediaErr.code || "media_query_failed",
            cloudAccountingSource: "unavailable",
          });
        }
        if (!Array.isArray(page) || page.length === 0) break;
        mediaRows.push(...page);
        if (page.length < PAGE_SIZE) break;
        if (from + PAGE_SIZE >= MAX_META_ROWS) {
          mediaTruncated = true;
        }
      }

      // Perform real server-side recursive listing of physical objects in adi-media/${userId}/
      const bucketListing = await listAllUserBucketObjects(admin, "adi-media", userId);
      const bucketVerified = bucketListing.error === null && bucketListing.complete;
      const reconciliation = reconcileBucketWithMetadata(bucketListing.objects, mediaRows);

      let metadataBytes = 0;
      let metadataCount = 0;
      let chatMediaBytes = 0;
      let chatMediaCount = 0;
      let threeDMediaBytes = 0;
      let threeDMediaCount = 0;
      let uploadedMediaBytes = 0;
      let uploadedMediaCount = 0;
      let generatedMediaBytes = 0;
      let generatedMediaCount = 0;
      let duplicateRowsSkipped = 0;

      const byType = {
        image: { count: 0, bytes: 0 },
        video: { count: 0, bytes: 0 },
        audio: { count: 0, bytes: 0 },
        threeD: { count: 0, bytes: 0 },
        other: { count: 0, bytes: 0 },
      };

      const seenPaths = new Set<string>();
      for (const row of mediaRows) {
        const storagePathKey =
          typeof row.storage_path === "string" && row.storage_path.trim()
            ? row.storage_path.trim()
            : "";
        if (storagePathKey) {
          if (seenPaths.has(storagePathKey)) {
            duplicateRowsSkipped++;
            continue;
          }
          seenPaths.add(storagePathKey);
        }

        const size = Math.max(0, Number(row.file_size) || 0);
        metadataCount++;
        metadataBytes += size;

        const mediaType = typeof row.media_type === "string" ? row.media_type.toLowerCase() : "";
        const source =
          row.metadata && typeof row.metadata === "object" && typeof row.metadata.source === "string"
            ? row.metadata.source.toLowerCase()
            : "uploaded";
        if (source === "ai_generated" || source === "generated") {
          generatedMediaCount++;
          generatedMediaBytes += size;
        } else {
          uploadedMediaCount++;
          uploadedMediaBytes += size;
        }

        const isThreeD =
          mediaType === "3d_model" ||
          storagePathKey.includes("/3d/") ||
          storagePathKey.includes("3d_models/");
        if (isThreeD) {
          threeDMediaCount++;
          threeDMediaBytes += size;
          byType.threeD.count++;
          byType.threeD.bytes += size;
        } else {
          chatMediaCount++;
          chatMediaBytes += size;
          if (mediaType === "image") {
            byType.image.count++;
            byType.image.bytes += size;
          } else if (mediaType === "video") {
            byType.video.count++;
            byType.video.bytes += size;
          } else if (mediaType === "audio") {
            byType.audio.count++;
            byType.audio.bytes += size;
          } else {
            byType.other.count++;
            byType.other.bytes += size;
          }
        }
      }

      // Separate PostgreSQL row estimates from Storage object usage
      let databaseMessageCount = 0;
      let databaseSessionCount = 0;
      let dbCountError: string | null = null;
      const [{ count: msgCount, error: msgErr }, { count: sessCount, error: sessErr }] = await Promise.all([
        admin.from("messages").select("*", { count: "exact", head: true }).eq("user_id", userId),
        admin.from("chat_sessions").select("*", { count: "exact", head: true }).eq("user_id", userId),
      ]);

      if (msgErr) {
        dbCountError = msgErr.message;
      } else if (typeof msgCount === "number") {
        databaseMessageCount = msgCount;
      }
      if (!dbCountError && sessErr) {
        dbCountError = sessErr.message;
      } else if (typeof sessCount === "number") {
        databaseSessionCount = sessCount;
      }

      const estimatedDbBytes = databaseMessageCount * 600 + databaseSessionCount * 250;

      // Never report metadata totals as verified physical bucket usage.
      const cloudAccountingSource = bucketVerified
        ? "supabase_bucket_reconciled"
        : bucketListing.objects.length > 0
        ? "supabase_bucket_partial"
        : "media_assets_metadata_only";

      const hasBucketData = bucketVerified || bucketListing.objects.length > 0;
      const cloudMediaBytes = hasBucketData ? reconciliation.actualBucketBytes : metadataBytes;
      const cloudMediaCount = hasBucketData ? reconciliation.actualBucketObjectCount : metadataCount;

      return res.json({
        success: true,
        cloudAccountingSource,
        bucketVerified,
        bucketListingComplete: bucketListing.complete,
        bucketListingError: bucketListing.error,
        mediaRowsTruncated: mediaTruncated,
        verifiedAt: Date.now(),
        cloudMediaBytes,
        cloudMediaCount,
        actualBucketBytes: hasBucketData ? reconciliation.actualBucketBytes : null,
        actualBucketObjectCount: hasBucketData ? reconciliation.actualBucketObjectCount : null,
        metadataBytes,
        metadataCount,
        chatMediaBytes,
        chatMediaCount,
        threeDMediaBytes,
        threeDMediaCount,
        uploadedMediaBytes,
        uploadedMediaCount,
        generatedMediaBytes,
        generatedMediaCount,
        byType,
        duplicateRowsSkipped,
        reconciliation: {
          missingMetadataCount: hasBucketData ? reconciliation.missingMetadataCount : null,
          missingMetadataPaths: hasBucketData ? reconciliation.missingMetadataPaths : [],
          orphanedObjectCount: hasBucketData ? reconciliation.orphanedObjectCount : null,
          orphanedObjectPaths: hasBucketData ? reconciliation.orphanedObjectPaths : [],
          deletedObjectCount: hasBucketData ? reconciliation.deletedObjectCount : null,
          deletedObjectPaths: hasBucketData ? reconciliation.deletedObjectPaths : [],
          sizeMismatchCount: hasBucketData ? reconciliation.sizeMismatchCount : null,
          sizeDeltaBytes: hasBucketData ? reconciliation.sizeDeltaBytes : null,
        },
        databaseMessageCount,
        databaseSessionCount,
        estimatedDbBytes,
        estimatedDbBytesIsEstimate: true,
        dbCountError,
        userQuotaBytes: 15 * 1024 * 1024,
        globalBucketQuotaBytes: 1000 * 1024 * 1024,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to compute cloud storage statistics.",
        code: "storage_stats_error",
        cloudAccountingSource: "unavailable",
      });
    }
  });

  router.post("/api/supabase/bridge/settings", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) return res.status(503).json({ error: "Supabase service role admin not configured." });

      const { settings } = req.body;
      const userId = req.verifiedUserId;

      const { error } = await admin.from("user_settings").upsert(
        {
          user_id: userId,
          settings: settings || {},
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );

      if (error) return res.status(500).json({ error: error.message });
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  router.get("/api/supabase/bridge/settings", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) return res.status(503).json({ error: "Supabase service role admin not configured." });

      const userId = req.verifiedUserId;
      const { data, error } = await admin
        .from("user_settings")
        .select("settings")
        .eq("user_id", userId)
        .maybeSingle();

      if (error) return res.status(500).json({ error: error.message });
      return res.json({ success: true, settings: data?.settings || null });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  router.post("/api/supabase/bridge/memories", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) return res.status(503).json({ error: "Supabase service role admin not configured." });

      const { summary, memories } = req.body;
      const userId = req.verifiedUserId;

      const { error } = await admin.from("user_memories").upsert(
        {
          user_id: userId,
          summary: summary || "",
          memories: Array.isArray(memories) ? memories : [],
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );

      if (error) return res.status(500).json({ error: error.message });
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  router.get("/api/supabase/bridge/memories", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) return res.status(503).json({ error: "Supabase service role admin not configured." });

      const userId = req.verifiedUserId;
      const { data, error } = await admin
        .from("user_memories")
        .select("summary, memories")
        .eq("user_id", userId)
        .maybeSingle();

      if (error) return res.status(500).json({ error: error.message });
      return res.json({
        success: true,
        summary: data?.summary || "",
        memories: Array.isArray(data?.memories) ? data.memories : [],
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  return router;
}
