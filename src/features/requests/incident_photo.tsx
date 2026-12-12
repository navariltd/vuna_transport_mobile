import { EvidencePhotoPicker } from '../evidence/photo_picker';
import { SubmittedEvidence } from '../proof-of-delivery/submitted_evidence';
import type { EvidencePhoto, ServerEvidence } from '../evidence/types';

export { EvidencePhotoPicker as IncidentPhotoPicker } from '../evidence/photo_picker';
export type { EvidencePhoto as IncidentPhoto } from '../evidence/types';

export function IncidentEvidenceReview({ status, photos, serverEvidence }: {
  status: string; photos: EvidencePhoto[]; serverEvidence?: ServerEvidence[];
}) {
  if (status === 'Completed') return <SubmittedEvidence evidence={serverEvidence} />;
  if (!['Pending', 'Failed', 'Needs Attention'].includes(status)) return null;
  return <EvidencePhotoPicker photos={photos} disabled onChange={() => undefined} onBusyChange={() => undefined} onError={() => undefined} />;
}
