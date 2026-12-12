import { uploadPODAttachment } from '../features/trips/api';
import { MAX_EVIDENCE_PHOTOS, type EvidencePhoto, type ServerEvidence } from '../features/evidence/types';
import { getOfflineScope } from './cache';
import { readPODPhotoBase64 } from './files';

/** Persist each acknowledgement before moving on; stable IDs cover lost responses. */
export async function uploadEvidencePhotos(
  scope: string,
  payload: { tripName: string; stopName: string; evidencePhotos?: EvidencePhoto[]; uploadedEvidence?: ServerEvidence[] },
  podName: string,
  saveProgress: (rows: ServerEvidence[]) => Promise<void>,
): Promise<ServerEvidence[]> {
  const photos = payload.evidencePhotos || [];
  if (photos.length > MAX_EVIDENCE_PHOTOS || new Set(photos.map((photo) => photo.id)).size !== photos.length) {
    throw new Error('Use at most 10 evidence photos with unique IDs.');
  }
  const rows = [...(payload.uploadedEvidence || [])];
  for (const photo of photos) {
    if (await getOfflineScope() !== scope) throw new Error('Sign in to the original account before uploading evidence.');
    if (rows.some((row) => row.evidence_id === photo.id)) continue;
    const content = await readPODPhotoBase64(photo.uri);
    const uploaded = await uploadPODAttachment(payload.tripName, payload.stopName, podName,
      'evidence', content, photo.filename, 'base64', scope,
      { id: photo.id, source: photo.source, caption: photo.caption });
    if (!uploaded.file_url.startsWith('/private/files/')) throw new Error('Evidence must be stored privately.');
    rows.push({ evidence_id: photo.id, image: uploaded.file_url, source: photo.source, caption: photo.caption || '' });
    await saveProgress([...rows]);
  }
  return rows;
}

export function mergeEvidenceRows(existing: ServerEvidence[], uploaded: ServerEvidence[]) {
  const rows = new Map(existing.map((row) => [row.evidence_id, row]));
  for (const row of uploaded) rows.set(row.evidence_id, row);
  return [...rows.values()];
}
