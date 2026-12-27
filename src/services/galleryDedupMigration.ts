import { ChatSession, MediaMetadata, Message } from "../types";
import { resolveMediaIdentity } from "./mediaIdentity";

export const GALLERY_DEDUP_FLAG = "adi_gallery_dedup_v1";

/**
 * One-time idempotent migration that removes duplicate image/media reference
 * entries from saved sessions using canonical SHA-256 content hashes.
 *
 * - NEVER deletes any underlying stored blob in IndexedDB, Supabase, or the server.
 * - Prefers keeping a reference in `generatedImages` over duplicating it in `attachments`.
 * - Deduplicates `mediaItems` by canonical identity / mediaId.
 */
export async function runGalleryDedupMigrationOnce(
  sessions: ChatSession[]
): Promise<{ migrated: boolean; sessions: ChatSession[]; duplicatesRemoved: number }> {
  if (typeof window === "undefined") {
    return { migrated: false, sessions, duplicatesRemoved: 0 };
  }
  try {
    if (window.localStorage.getItem(GALLERY_DEDUP_FLAG)) {
      return { migrated: false, sessions, duplicatesRemoved: 0 };
    }
  } catch {
    return { migrated: false, sessions, duplicatesRemoved: 0 };
  }

  let duplicatesRemoved = 0;
  let anyChanged = false;
  const nextSessions: ChatSession[] = [];

  for (const session of sessions) {
    if (!Array.isArray(session.messages) || session.messages.length === 0) {
      nextSessions.push(session);
      continue;
    }

    let sessionChanged = false;
    const nextMessages: Message[] = [];

    for (const msg of session.messages) {
      let msgChanged = false;
      const genIds = new Set<string>();
      let nextGenImages = msg.generatedImages;

      // 1. Deduplicate generatedImages by content hash
      if (Array.isArray(msg.generatedImages) && msg.generatedImages.length > 0) {
        const kept: string[] = [];
        for (const imgRef of msg.generatedImages) {
          if (!imgRef) {
            duplicatesRemoved += 1;
            msgChanged = true;
            continue;
          }
          const id = await resolveMediaIdentity(imgRef);
          if (genIds.has(id)) {
            duplicatesRemoved += 1;
            msgChanged = true;
            continue;
          }
          genIds.add(id);
          kept.push(imgRef);
        }
        if (kept.length !== msg.generatedImages.length) {
          nextGenImages = kept;
        }
      }

      // 2. Deduplicate attachments among themselves AND drop any entry duplicating generatedImages
      let nextAttachments = msg.attachments;
      if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
        const attIds = new Set<string>();
        const keptAtt: string[] = [];
        for (const attRef of msg.attachments) {
          if (!attRef) {
            duplicatesRemoved += 1;
            msgChanged = true;
            continue;
          }
          const id = await resolveMediaIdentity(attRef);
          if (genIds.has(id) || attIds.has(id)) {
            duplicatesRemoved += 1;
            msgChanged = true;
            continue;
          }
          attIds.add(id);
          keptAtt.push(attRef);
        }
        if (keptAtt.length !== msg.attachments.length) {
          nextAttachments = keptAtt.length > 0 ? keptAtt : undefined;
        }
      }

      // 3. Deduplicate mediaItems by canonical identity / mediaId
      let nextMediaItems = msg.mediaItems;
      if (Array.isArray(msg.mediaItems) && msg.mediaItems.length > 0) {
        const seenMetaIds = new Set<string>();
        const keptMeta: MediaMetadata[] = [];
        for (const item of msg.mediaItems) {
          const id = item.mediaId?.startsWith("sha256:")
            ? item.mediaId
            : item.downloadURL
            ? await resolveMediaIdentity(item.downloadURL)
            : item.mediaId || "";
          if (id && seenMetaIds.has(id)) {
            duplicatesRemoved += 1;
            msgChanged = true;
            continue;
          }
          if (id) seenMetaIds.add(id);
          keptMeta.push(item);
        }
        if (keptMeta.length !== msg.mediaItems.length) {
          nextMediaItems = keptMeta.length > 0 ? keptMeta : undefined;
        }
      }

      if (msgChanged) {
        sessionChanged = true;
        nextMessages.push({
          ...msg,
          generatedImages: nextGenImages,
          attachments: nextAttachments,
          mediaItems: nextMediaItems,
        });
      } else {
        nextMessages.push(msg);
      }
    }

    if (sessionChanged) {
      anyChanged = true;
      nextSessions.push({ ...session, messages: nextMessages });
    } else {
      nextSessions.push(session);
    }
  }

  try {
    window.localStorage.setItem(GALLERY_DEDUP_FLAG, "1");
  } catch {}

  if (duplicatesRemoved > 0) {
    console.info(
      `[GalleryDedup] One-time migration (${GALLERY_DEDUP_FLAG}) removed ${duplicatesRemoved} duplicate reference(s).`
    );
  } else {
    console.info(`[GalleryDedup] One-time migration (${GALLERY_DEDUP_FLAG}) complete — 0 duplicates found.`);
  }

  return {
    migrated: anyChanged,
    sessions: anyChanged ? nextSessions : sessions,
    duplicatesRemoved,
  };
}
