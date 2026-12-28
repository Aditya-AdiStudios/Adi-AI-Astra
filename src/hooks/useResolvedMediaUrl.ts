import { useEffect, useState } from "react";
import { resolveMediaUrl } from "../services/mediaStorage";
import { apiFetch, resolveApiUrl } from "../config/api";
import { auth } from "../services/firebase";

export interface ResolvedMediaState {
  url: string;
  loading: boolean;
  error: boolean;
  retry: () => void;
}

/**
 * Resolves any media reference (`idb-media:sha256:<hex>`, legacy `idb-img:`, `/api/media/...`,
 * protected `/api/files/.../download`, remote URL, blob:, or data:) into a displayable browser URL,
 * tracking explicit loading/error states and offering a retry trigger.
 */
export function useResolvedMediaState(
  rawUrl: string | undefined | null,
  options?: { thumbnail?: boolean }
): ResolvedMediaState {
  const thumb = Boolean(options?.thumbnail);
  const [attempt, setAttempt] = useState(0);

  const needsAsyncResolve = Boolean(
    rawUrl &&
      (rawUrl.startsWith("idb-media:") ||
        rawUrl.startsWith("idb-img:") ||
        rawUrl.startsWith("/api/files/"))
  );

  const [state, setState] = useState<{ url: string; loading: boolean; error: boolean }>(() => {
    if (!rawUrl) return { url: "", loading: false, error: false };
    if (needsAsyncResolve) return { url: "", loading: true, error: false };
    if (rawUrl.startsWith("/api/media/")) {
      return { url: resolveApiUrl(rawUrl), loading: false, error: false };
    }
    return { url: rawUrl, loading: false, error: false };
  });

  useEffect(() => {
    let active = true;
    let createdObjectUrl: string | null = null;

    if (!rawUrl) {
      setState({ url: "", loading: false, error: false });
      return;
    }
    if (rawUrl.startsWith("blob:") || rawUrl.startsWith("data:")) {
      setState({ url: rawUrl, loading: false, error: false });
      return;
    }
    if (rawUrl.startsWith("/api/files/")) {
      setState({ url: "", loading: true, error: false });
      const fbUser = auth?.currentUser;
      if (!fbUser || fbUser.isAnonymous) {
        setState({ url: "", loading: false, error: true });
        return;
      }
      fbUser
        .getIdToken()
        .then((token) =>
          apiFetch(rawUrl, { headers: { Authorization: `Bearer ${token}` } })
        )
        .then((res) => (res.ok ? res.blob() : null))
        .then((blob) => {
          if (!active) return;
          if (!blob) {
            setState({ url: "", loading: false, error: true });
            return;
          }
          createdObjectUrl = URL.createObjectURL(blob);
          setState({ url: createdObjectUrl, loading: false, error: false });
        })
        .catch(() => {
          if (active) setState({ url: "", loading: false, error: true });
        });
      return () => {
        active = false;
        if (createdObjectUrl) URL.revokeObjectURL(createdObjectUrl);
      };
    }
    if (rawUrl.startsWith("/api/media/")) {
      setState({ url: resolveApiUrl(rawUrl), loading: false, error: false });
      return;
    }
    if (!rawUrl.startsWith("idb-media:") && !rawUrl.startsWith("idb-img:")) {
      setState({ url: rawUrl, loading: false, error: false });
      return;
    }

    setState({ url: "", loading: true, error: false });
    resolveMediaUrl(rawUrl, { thumbnail: thumb })
      .then((url) => {
        if (!active) return;
        if (url) {
          setState({ url, loading: false, error: false });
        } else {
          setState({ url: "", loading: false, error: true });
        }
      })
      .catch(() => {
        if (active) setState({ url: "", loading: false, error: true });
      });

    return () => {
      active = false;
    };
  }, [rawUrl, thumb, attempt]);

  return {
    ...state,
    retry: () => setAttempt((a) => a + 1),
  };
}

/**
 * Resolves any media reference (`idb-media:sha256:<hex>`, legacy `idb-img:`, `/api/media/...`,
 * protected `/api/files/.../download`, remote URL, blob:, or data:) into a displayable browser URL.
 * Pass `thumbnail: true` for gallery tiles to load the compact ~15 KB 256px Blob when stored.
 */
export function useResolvedMediaUrl(
  rawUrl: string | undefined | null,
  options?: { thumbnail?: boolean }
): string {
  return useResolvedMediaState(rawUrl, options).url;
}
