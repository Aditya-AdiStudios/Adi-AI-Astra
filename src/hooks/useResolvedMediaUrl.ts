import { useEffect, useState } from "react";
import { resolveMediaUrl } from "../services/mediaStorage";
import { apiFetch, resolveApiUrl } from "../config/api";
import { auth } from "../services/firebase";

/**
 * Resolves any media reference (`idb-media:sha256:<hex>`, legacy `idb-img:`, `/api/media/...`,
 * protected `/api/files/.../download`, remote URL, blob:, or data:) into a displayable browser URL.
 * Pass `thumbnail: true` for gallery tiles to load the compact ~15 KB 256px Blob when stored.
 */
export function useResolvedMediaUrl(
  rawUrl: string | undefined | null,
  options?: { thumbnail?: boolean }
): string {
  const thumb = Boolean(options?.thumbnail);
  const [resolved, setResolved] = useState<string>(() => {
    if (!rawUrl) return "";
    if (rawUrl.startsWith("idb-media:") || rawUrl.startsWith("idb-img:")) return "";
    if (rawUrl.startsWith("/api/files/")) return "";
    if (rawUrl.startsWith("/api/media/")) return resolveApiUrl(rawUrl);
    return rawUrl;
  });

  useEffect(() => {
    let active = true;
    let createdObjectUrl: string | null = null;

    if (!rawUrl) {
      setResolved("");
      return;
    }
    if (rawUrl.startsWith("blob:") || rawUrl.startsWith("data:")) {
      setResolved(rawUrl);
      return;
    }
    if (rawUrl.startsWith("/api/files/")) {
      setResolved("");
      const fbUser = auth?.currentUser;
      if (!fbUser || fbUser.isAnonymous) return;
      fbUser
        .getIdToken()
        .then((token) =>
          apiFetch(rawUrl, { headers: { Authorization: `Bearer ${token}` } })
        )
        .then((res) => (res.ok ? res.blob() : null))
        .then((blob) => {
          if (!active || !blob) return;
          createdObjectUrl = URL.createObjectURL(blob);
          setResolved(createdObjectUrl);
        })
        .catch(() => {});
      return () => {
        active = false;
        if (createdObjectUrl) URL.revokeObjectURL(createdObjectUrl);
      };
    }
    if (rawUrl.startsWith("/api/media/")) {
      setResolved(resolveApiUrl(rawUrl));
      return;
    }
    if (!rawUrl.startsWith("idb-media:") && !rawUrl.startsWith("idb-img:")) {
      setResolved(rawUrl);
    }

    resolveMediaUrl(rawUrl, { thumbnail: thumb })
      .then((url) => {
        if (active && url) setResolved(url);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [rawUrl, thumb]);

  return resolved;
}
