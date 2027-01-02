import { Router } from "express";
import { checkUserRateLimit, requireAuthenticatedCaller } from "../security/firebaseAuth.js";
import {
  deleteUserSecretValue,
  getMaskedSecretsStatus,
  isManagedSecretKey,
  saveUserSecretValue,
} from "../services/userSecretsStore.js";

export function createSecretsRoutes(deps: { authAdmin?: any } = {}): Router {
  const router = Router();

  router.get("/api/settings/secrets", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    try {
      const secrets = await getMaskedSecretsStatus(caller.userId);
      return res.json({ success: true, secrets });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to load secret status.",
      });
    }
  });

  router.put("/api/settings/secrets", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    const rate = checkUserRateLimit(`secrets_write:${caller.userId}`, 30, 60_000);
    if (!rate.allowed) {
      return res.status(429).json({
        success: false,
        error: `Too many updates. Wait ${Math.ceil(rate.retryAfterMs / 1000)}s.`,
      });
    }

    const { key, value } = req.body || {};
    if (typeof key !== "string" || !isManagedSecretKey(key)) {
      return res.status(400).json({ success: false, error: "Unsupported secret key." });
    }
    if (typeof value !== "string" || !value.trim()) {
      return res.status(400).json({ success: false, error: "Secret value is required." });
    }

    try {
      const updated = await saveUserSecretValue(caller.userId, key, value);
      return res.json({ success: true, secret: updated });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        error: err?.message || "Failed to save secret.",
      });
    }
  });

  router.delete("/api/settings/secrets/:key", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;

    const key = String(req.params.key || "");
    if (!isManagedSecretKey(key)) {
      return res.status(400).json({ success: false, error: "Unsupported secret key." });
    }

    try {
      await deleteUserSecretValue(caller.userId, key);
      const secrets = await getMaskedSecretsStatus(caller.userId);
      return res.json({ success: true, secrets });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Failed to delete secret.",
      });
    }
  });

  return router;
}
