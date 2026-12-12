export type EvidenceSource = 'Camera' | 'Gallery' | 'Unknown';
export type EvidencePhoto = {
  id: string;
  uri: string;
  filename: string;
  source: EvidenceSource;
  caption?: string;
};

export type ServerEvidence = {
  evidence_id: string;
  image: string;
  source?: EvidenceSource;
  caption?: string;
  uploaded_on?: string;
};

export const MAX_EVIDENCE_PHOTOS = 10;
