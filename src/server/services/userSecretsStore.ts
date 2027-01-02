import {
  decryptAtRest,
  encryptAtRest,
  kvDelete,
  kvGet,
  kvSet,
} from "../storage/persistentStore.js";
import { assertSafePublicUrl } from "../security/ssrfGuard.js";

export type ManagedSecretKey =
  | "GEMINI_API_KEY_1"
  | "GEMINI_API_KEY_2"
  | "GEMINI_API_KEY_3"
  | "POLLINATIONS_API_KEY"
  | "PUTER_API_KEY"
  | "CLOUDFLARE_ACCOUNT_ID"
  | "CLOUDFLARE_API_TOKEN"
  | "FLUX2_IMAGE_MODEL"
  | "SUPABASE_URL"
  | "SUPABASE_ANON_KEY"
  | "SUPABASE_SERVICE_ROLE_KEY"
  | "FREE_AI_MUSIC_API_KEY"
  | "MUSICAPI_AI_API_KEY"
  | "ACE_STEP_API_BASE_URL"
  | "ACE_STEP_API_KEY";

export type SecretCategory = "gemini" | "media" | "cloudflare" | "supabase" | "music";

export interface SecretFieldMeta {
  key: ManagedSecretKey;
  label: string;
  description: string;
  category: SecretCategory;
  placeholder: string;
  isSecret: boolean;
  isUrl?: boolean;
  requireHttps?: boolean;
  envFallbacks: string[];
}

export const MANAGED_SECRET_FIELDS: readonly SecretFieldMeta[] = [
  {
    key: "GEMINI_API_KEY_1",
    label: "GEMINI_API_KEY_1",
    description: "Primary Adi AI & Gemini API key",
    category: "gemini",
    placeholder: "AIzaSy...",
    isSecret: true,
    envFallbacks: ["GEMINI_API_KEY_1", "GEMINI_API_KEY"],
  },
  {
    key: "GEMINI_API_KEY_2",
    label: "GEMINI_API_KEY_2",
    description: "Dedicated Adi Codex Gemini API key",
    category: "gemini",
    placeholder: "AIzaSy...",
    isSecret: true,
    envFallbacks: ["GEMINI_API_KEY_2", "GEMINI_CODEX_API_KEY"],
  },
  {
    key: "GEMINI_API_KEY_3",
    label: "GEMINI_API_KEY_3",
    description: "Fallback Gemini API key for quota failover",
    category: "gemini",
    placeholder: "AIzaSy...",
    isSecret: true,
    envFallbacks: ["GEMINI_API_KEY_3", "GEMINI_FALLBACK_API_KEY"],
  },
  {
    key: "POLLINATIONS_API_KEY",
    label: "POLLINATIONS_API_KEY",
    description: "Pollinations AI key for images, video & music",
    category: "media",
    placeholder: "sk_...",
    isSecret: true,
    envFallbacks: ["POLLINATIONS_API_KEY"],
  },
  {
    key: "PUTER_API_KEY",
    label: "PUTER_API_KEY",
    description: "Puter.js auth token / API key",
    category: "media",
    placeholder: "eyJ...",
    isSecret: true,
    envFallbacks: ["PUTER_API_KEY", "PUTER_AUTH_TOKEN"],
  },
  {
    key: "CLOUDFLARE_ACCOUNT_ID",
    label: "CLOUDFLARE_ACCOUNT_ID",
    description: "Cloudflare Workers AI account identifier",
    category: "cloudflare",
    placeholder: "32-char hex account ID",
    isSecret: false,
    envFallbacks: ["CLOUDFLARE_ACCOUNT_ID"],
  },
  {
    key: "CLOUDFLARE_API_TOKEN",
    label: "CLOUDFLARE_API_TOKEN",
    description: "Cloudflare Workers AI bearer token",
    category: "cloudflare",
    placeholder: "cf_...",
    isSecret: true,
    envFallbacks: ["CLOUDFLARE_API_TOKEN"],
  },
  {
    key: "FLUX2_IMAGE_MODEL",
    label: "FLUX2_IMAGE_MODEL",
    description: "Optional override for FLUX.2 image model ID",
    category: "cloudflare",
    placeholder: "@cf/black-forest-labs/flux-2-klein-4b",
    isSecret: false,
    envFallbacks: ["FLUX2_IMAGE_MODEL"],
  },
  {
    key: "SUPABASE_URL",
    label: "SUPABASE_URL",
    description: "Your Supabase project HTTPS URL",
    category: "supabase",
    placeholder: "https://your-project.supabase.co",
    isSecret: false,
    isUrl: true,
    requireHttps: true,
    envFallbacks: ["SUPABASE_URL", "VITE_SUPABASE_URL"],
  },
  {
    key: "SUPABASE_ANON_KEY",
    label: "SUPABASE_ANON_KEY",
    description: "Your Supabase anon/publishable key",
    category: "supabase",
    placeholder: "eyJ...",
    isSecret: true,
    envFallbacks: ["SUPABASE_ANON_KEY", "VITE_SUPABASE_ANON_KEY"],
  },
  {
    key: "SUPABASE_SERVICE_ROLE_KEY",
    label: "SUPABASE_SERVICE_ROLE_KEY",
    description: "Supabase service role key (server-side only)",
    category: "supabase",
    placeholder: "eyJ...",
    isSecret: true,
    envFallbacks: ["SUPABASE_SERVICE_ROLE_KEY"],
  },
  {
    key: "FREE_AI_MUSIC_API_KEY",
    label: "FREE_AI_MUSIC_API_KEY",
    description: "Reserved for Free.ai Music (no verified public REST API docs yet)",
    category: "music",
    placeholder: "Optional key (API unverified)",
    isSecret: true,
    envFallbacks: ["FREE_AI_MUSIC_API_KEY"],
  },
  {
    key: "MUSICAPI_AI_API_KEY",
    label: "MUSICAPI_AI_API_KEY",
    description: "MusicAPI.ai Sonic REST API Bearer key",
    category: "music",
    placeholder: "Bearer API key from musicapi.ai",
    isSecret: true,
    envFallbacks: ["MUSICAPI_AI_API_KEY"],
  },
  {
    key: "ACE_STEP_API_BASE_URL",
    label: "ACE_STEP_API_BASE_URL",
    description: "AceStep.io URL or public self-hosted ACE-Step 1.5 API URL",
    category: "music",
    placeholder: "https://acestep.io or https://your-ace-step.example.com",
    isSecret: false,
    isUrl: true,
    envFallbacks: ["ACE_STEP_API_BASE_URL"],
  },
  {
    key: "ACE_STEP_API_KEY",
    label: "ACE_STEP_API_KEY",
    description: "API key for AceStep.io or protected ACE-Step server",
    category: "music",
    placeholder: "Optional for open self-hosted server",
    isSecret: true,
    envFallbacks: ["ACE_STEP_API_KEY"],
  },
];

const SECRETS_NAMESPACE = "user_env_secrets_v1";

const FIELD_MAP = new Map<string, SecretFieldMeta>(
  MANAGED_SECRET_FIELDS.map((f) => [f.key, f])
);

export interface SecretStatusView {
  key: ManagedSecretKey;
  label: string;
  description: string;
  category: SecretCategory;
  placeholder: string;
  isSecret: boolean;
  isUrl: boolean;
  configured: boolean;
  source: "user" | "env" | "none";
  maskedHint: string | null;
  updatedAt?: string;
}

interface StoredSecretEnvelope {
  ciphertext: string;
  updatedAt: string;
}

type UserSecretsRecord = Partial<Record<ManagedSecretKey, StoredSecretEnvelope>>;

export function isManagedSecretKey(key: string): key is ManagedSecretKey {
  return FIELD_MAP.has(key);
}

export function maskSecretValue(value: string, isSecret: boolean): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (!isSecret) {
    return trimmed.length <= 42 ? trimmed : `${trimmed.slice(0, 26)}…${trimmed.slice(-10)}`;
  }
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

async function readUserSecretsRecord(userId: string): Promise<UserSecretsRecord> {
  if (!userId) return {};
  const rec = await kvGet<UserSecretsRecord>(SECRETS_NAMESPACE, userId);
  return rec && typeof rec === "object" ? rec : {};
}

export async function getUserSecretValue(
  userId: string | null | undefined,
  key: ManagedSecretKey
): Promise<string | null> {
  if (!userId) return null;
  const rec = await readUserSecretsRecord(userId);
  const env = rec[key];
  if (!env?.ciphertext) return null;
  try {
    const plain = decryptAtRest(env.ciphertext).trim();
    return plain || null;
  } catch {
    return null;
  }
}

export async function resolveEffectiveSecret(
  userId: string | null | undefined,
  key: ManagedSecretKey
): Promise<{ value: string | null; source: "user" | "env" | "none" }> {
  const userVal = await getUserSecretValue(userId, key);
  if (userVal) return { value: userVal, source: "user" };

  const meta = FIELD_MAP.get(key);
  if (meta) {
    for (const envName of meta.envFallbacks) {
      const val = (process.env[envName] || "").trim();
      if (val) return { value: val, source: "env" };
    }
  }
  return { value: null, source: "none" };
}

export async function getMaskedSecretsStatus(
  userId: string
): Promise<SecretStatusView[]> {
  const rec = await readUserSecretsRecord(userId);
  const out: SecretStatusView[] = [];

  for (const field of MANAGED_SECRET_FIELDS) {
    let source: "user" | "env" | "none" = "none";
    let maskedHint: string | null = null;
    let updatedAt: string | undefined;

    const envEntry = rec[field.key];
    if (envEntry?.ciphertext) {
      try {
        const plain = decryptAtRest(envEntry.ciphertext).trim();
        if (plain) {
          source = "user";
          maskedHint = maskSecretValue(plain, field.isSecret);
          updatedAt = envEntry.updatedAt;
        }
      } catch {
        // Corrupt or rotated secret; treat as unconfigured safely
      }
    }

    if (source === "none") {
      for (const envName of field.envFallbacks) {
        const val = (process.env[envName] || "").trim();
        if (val) {
          source = "env";
          maskedHint = maskSecretValue(val, field.isSecret);
          break;
        }
      }
    }

    out.push({
      key: field.key,
      label: field.label,
      description: field.description,
      category: field.category,
      placeholder: field.placeholder,
      isSecret: field.isSecret,
      isUrl: Boolean(field.isUrl),
      configured: source !== "none",
      source,
      maskedHint,
      updatedAt,
    });
  }

  return out;
}

export async function saveUserSecretValue(
  userId: string,
  key: ManagedSecretKey,
  rawValue: string
): Promise<SecretStatusView> {
  const meta = FIELD_MAP.get(key);
  if (!meta) {
    throw new Error(`Unsupported secret key: ${key}`);
  }
  const value = String(rawValue || "").trim();
  if (!value) {
    throw new Error(`${key} cannot be empty.`);
  }
  if (value.length > 4096) {
    throw new Error(`${key} exceeds maximum allowed length.`);
  }

  if (meta.isUrl) {
    const parsed = await assertSafePublicUrl(value);
    if (meta.requireHttps && parsed.protocol !== "https:") {
      throw new Error(`${key} must use HTTPS.`);
    }
  }

  const rec = await readUserSecretsRecord(userId);
  const now = new Date().toISOString();
  rec[key] = {
    ciphertext: encryptAtRest(value),
    updatedAt: now,
  };
  await kvSet(SECRETS_NAMESPACE, userId, rec);

  return {
    key: meta.key,
    label: meta.label,
    description: meta.description,
    category: meta.category,
    placeholder: meta.placeholder,
    isSecret: meta.isSecret,
    isUrl: Boolean(meta.isUrl),
    configured: true,
    source: "user",
    maskedHint: maskSecretValue(value, meta.isSecret),
    updatedAt: now,
  };
}

export async function deleteUserSecretValue(
  userId: string,
  key: ManagedSecretKey
): Promise<void> {
  const rec = await readUserSecretsRecord(userId);
  if (!(key in rec)) return;
  delete rec[key];
  if (Object.keys(rec).length === 0) {
    await kvDelete(SECRETS_NAMESPACE, userId);
  } else {
    await kvSet(SECRETS_NAMESPACE, userId, rec);
  }
}

export async function getUserEncryptedGeminiKeys(
  userId: string | null | undefined
): Promise<string[]> {
  if (!userId) return [];
  const keys: string[] = [];
  for (const k of ["GEMINI_API_KEY_1", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3"] as const) {
    const val = await getUserSecretValue(userId, k);
    if (val) keys.push(val);
  }
  return keys;
}
