import { MAX_EVIDENCE_PHOTOS, type EvidencePhoto } from '../features/evidence/types';
import { persistPODPhoto, removePODPhoto } from './files';

/** Existing queued single-photo actions must remain reviewable after upgrade. */
export function normalizeEvidencePhotos(
  photos?: EvidencePhoto[],
  legacyUri?: string | null,
  legacyFilename?: string | null,
): EvidencePhoto[] {
  if (photos?.length) return photos;
  return legacyUri && legacyFilename
    ? [{ id: 'legacy-evidence-photo', uri: legacyUri, filename: legacyFilename, source: 'Unknown' }]
    : [];
}

export async function persistEvidencePhotos(photos: EvidencePhoto[]): Promise<EvidencePhoto[]> {
  if (photos.length > MAX_EVIDENCE_PHOTOS) throw new Error('Attach at most 10 evidence photos.');
  const ids = new Set<string>();
  for (const photo of photos) {
    if (!photo.id || ids.has(photo.id) || !photo.uri || !photo.filename
      || !['Camera', 'Gallery', 'Unknown'].includes(photo.source) || (photo.caption?.length || 0) > 140) {
      throw new Error('Each evidence photo needs a unique ID, an image and a caption of at most 140 characters.');
    }
    ids.add(photo.id);
  }
  const saved: EvidencePhoto[] = [];
  try {
    for (const photo of photos) saved.push({ ...photo, uri: await persistPODPhoto(photo.uri, photo.filename) });
    return saved;
  } catch (error) {
    removeEvidencePhotos(saved);
    throw error;
  }
}

export function removeEvidencePhotos(photos: EvidencePhoto[]) {
  for (const photo of photos) {
    try { removePODPhoto(photo.uri); } catch { /* Cleanup must not reopen accepted work or hide a save error. */ }
  }
}
