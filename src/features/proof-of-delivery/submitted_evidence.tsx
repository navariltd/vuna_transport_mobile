import { useEffect, useState } from 'react';
import { Image, ScrollView, Text, View, type ImageSourcePropType } from 'react-native';
import { getSession, subscribeToSessionChange } from '../../auth/session';
import { getOfflineScope } from '../../offline/cache';
import type { ServerEvidence } from '../evidence/types';
import { requestStyles } from '../requests/components';

const EMPTY_EVIDENCE: ServerEvidence[] = [];

/** Display compatibility only; never add the legacy field to a submission. */
export function submittedEvidenceRows(evidence: ServerEvidence[], legacyPhoto?: string | null): ServerEvidence[] {
  if (!legacyPhoto || evidence.some((photo) => photo.image === legacyPhoto)) return evidence;
  return [...evidence, { evidence_id: 'legacy-evidence-photo', image: legacyPhoto, source: 'Unknown' }];
}

/** Never send the session cookie to a URL outside the currently authorized site. */
export function serverEvidenceSource(image: string, siteUrl: string, sid: string): ImageSourcePropType | null {
  try {
    const site = new URL(siteUrl);
    const url = new URL(image, siteUrl + '/');
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== site.origin || !/^\/private\/files\//.test(url.pathname) || url.username || url.password) return null;
    return { uri: url.href, headers: { Cookie: `sid=${sid}` } };
  } catch { return null; }
}

type Preview = { id: string; source: ImageSourcePropType; caption?: string };
export function SubmittedEvidence({ evidence = EMPTY_EVIDENCE, legacyPhoto, showTitle = true }: { evidence?: ServerEvidence[]; legacyPhoto?: string | null; showTitle?: boolean }) {
  const [loaded, setLoaded] = useState<{ evidence: ServerEvidence[]; legacyPhoto?: string | null; sources: Preview[] }>();
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const session = await getSession();
      const scope = await getOfflineScope();
      if (cancelled || !session || scope !== `${session.siteUrl}|${session.user}`) return;
      const seen = new Set<string>();
      const sources = submittedEvidenceRows(evidence, legacyPhoto).flatMap((photo) => {
        const source = serverEvidenceSource(photo.image, session.siteUrl, session.sid);
        // Compare resolved URLs too: legacy relative paths can match absolute evidence URLs.
        const uri = source && typeof source === 'object' && 'uri' in source ? source.uri : undefined;
        if (!source || !uri || seen.has(uri)) return [];
        seen.add(uri);
        return [{ id: photo.evidence_id, source, caption: photo.caption }];
      });
      setLoaded({ evidence, legacyPhoto, sources });
    };
    const unsubscribe = subscribeToSessionChange(() => { cancelled = true; setLoaded(undefined); });
    void load().catch(() => undefined);
    return () => { cancelled = true; unsubscribe(); };
  }, [evidence, legacyPhoto]);
  // Never show a previous document's images/captions while replacement props authorize.
  const sources = loaded?.evidence === evidence && loaded?.legacyPhoto === legacyPhoto ? loaded.sources : [];
  const rows = submittedEvidenceRows(evidence, legacyPhoto);
  if (!rows.length) return null;
  return <View>{showTitle ? <Text style={requestStyles.label}>Submitted photos · {sources.length || rows.length}</Text> : null}
    <ScrollView horizontal contentContainerStyle={{ gap: 12 }}>
      {sources.map((photo, index) => <View key={photo.id} style={{ width: 144 }}>
        <Image accessibilityLabel={`Submitted evidence photo ${index + 1}`} source={photo.source} style={{ width: 144, height: 104, borderRadius: 8 }} />
        {photo.caption ? <Text style={requestStyles.intro}>{photo.caption}</Text> : null}
      </View>)}
    </ScrollView>
    {!sources.length ? <Text style={requestStyles.intro}>Sign in online to the original site to view submitted photos.</Text> : null}
  </View>;
}
