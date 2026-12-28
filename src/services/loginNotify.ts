import { resolveApiUrl } from "../config/api";

interface NotifiableUser {
  isAnonymous?: boolean;
  email?: string | null;
  getIdToken?: () => Promise<string>;
}

/**
 * Notifies our own backend (/api/auth/login-notify) after a user signs in so it can
 * send the transactional sign-in alert and one-time welcome email.
 * The Firebase ID token is NEVER sent to any third-party endpoint.
 */
export async function notifyServerOfSignIn(
  user: NotifiableUser | null | undefined,
  provider: string
): Promise<void> {
  if (!user || user.isAnonymous || !user.email || typeof user.getIdToken !== "function") {
    return;
  }

  try {
    const idToken = await user.getIdToken();
    if (!idToken) return;

    const endpoint = resolveApiUrl("/api/auth/login-notify");
    await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        idToken,
        provider: String(provider || "Email").slice(0, 40),
      }),
    });
  } catch (err: any) {
    console.warn("[loginNotify] Could not notify server of sign-in:", err?.message || err);
  }
}
