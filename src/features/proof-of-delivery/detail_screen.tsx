import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, Text, View, type ImageSourcePropType } from 'react-native';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SvgXml } from 'react-native-svg';
import { getSession, subscribeToSessionChange } from '../../auth/session';
import { subscribeToOfflineWorkspace } from '../../auth/offline_workspace';
import { getOfflineScope } from '../../offline/cache';
import { loadProofHistoryDetail } from '../../offline/proof_history_repository';
import { SafeScreen } from '../../shared/safe_screen';
import { ScreenHeader, Section, StateView } from '../trips/components';
import { SubmittedEvidence, serverEvidenceSource } from './submitted_evidence';
import { historyStyles as styles, ProofIdentity } from './history_components';
import type { ProofHistoryDetail } from './history_types';
import { useProofHistory } from './use_proof_history';

export function PrivateSignature({ url }: { url: string }) {
  const [preview, setPreview] = useState<{ url: string; source?: ImageSourcePropType; xml?: string }>();
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const clear = () => { active = false; controller.abort(); setPreview(undefined); };
    const sessionChange = subscribeToSessionChange(clear);
    const workspaceChange = subscribeToOfflineWorkspace(clear);
    void (async () => {
      const scope = await getOfflineScope();
      const session = await getSession();
      if (!active || !session || scope !== `${session.siteUrl}|${session.user}`) return;
      const source = serverEvidenceSource(url, session.siteUrl, session.sid);
      if (!source || typeof source !== 'object' || !('uri' in source) || !source.uri) return;
      if (new URL(source.uri).pathname.toLowerCase().endsWith('.svg')) {
        // Reject redirects so credentials cannot be forwarded to another origin.
        const response = await fetch(source.uri, { headers: source.headers, redirect: 'error', signal: controller.signal });
        if (!response.ok) return;
        const xml = await response.text();
        // Signatures are standalone paths, never remote resources or executable markup.
        if (xml.length > 512000 || !/<svg[\s>]/i.test(xml) || /<(?:script|foreignObject|image|use)\b|\bon\w+\s*=|(?:href|url)\s*[=(]/i.test(xml)) return;
        if (await getOfflineScope() === scope && active) setPreview({ url, xml });
      } else if (await getOfflineScope() === scope && active) setPreview({ url, source });
    })().catch(() => undefined);
    return () => { clear(); sessionChange(); workspaceChange(); };
  }, [url]);
  if (preview?.url !== url) return <Text style={styles.meta}>Connect and sign in to view the signature.</Text>;
  return preview.xml ? <SvgXml accessibilityLabel="Receiver signature" xml={preview.xml} width="100%" height={160} /> : <Image accessibilityLabel="Receiver signature" resizeMode="contain" source={preview.source} style={styles.signature} />;
}

export function ProofDetailContent({ detail }: { detail: ProofHistoryDetail }) {
  const synced = detail.summary.status === 'Synced';
  return <>
    <ProofIdentity proof={detail.summary} />
    {detail.summary.status === 'Needs Attention' ? <View>
      <Text accessibilityRole="alert" style={styles.body}>{detail.summary.error || 'This proof needs a sync review.'}</Text>
      <Pressable accessibilityRole="link" onPress={() => router.push('/sync-center')} style={styles.link}><Text style={styles.linkText}>View Sync Center</Text></Pressable>
    </View> : null}
    <Section title="Receiver"><Text style={styles.body}>{detail.receiverName || 'Not recorded'}</Text>
      {detail.receiverPhone ? <Text style={styles.body}>{detail.receiverPhone}</Text> : null}
      {detail.goodsLocation ? <Text style={styles.meta}>{detail.goodsLocation}</Text> : null}
    </Section>
    <Section title="Items">
      {!detail.items.length ? <Text style={styles.meta}>No item details recorded.</Text> : null}
      {detail.items.map((item, index) => <View key={`${item.item_code}-${index}`} style={styles.item}>
        <Text style={styles.title}>{item.item_name || item.item_code}</Text>
        {item.item_name ? <Text style={styles.meta}>{item.item_code}</Text> : null}
        <Text style={styles.body}>Accepted: {item.delivered_qty ?? '—'} {item.uom} · Rejected: {item.rejected_qty ?? '—'} {item.uom}</Text>
        {item.ordered_qty !== undefined ? <Text style={styles.meta}>Ordered: {item.ordered_qty} {item.uom}</Text> : null}
        {item.rejection_reason ? <Text style={styles.body}>{item.rejection_reason}</Text> : null}
        {item.rejection_reason_remarks ? <Text style={styles.meta}>{item.rejection_reason_remarks}</Text> : null}
      </View>)}
    </Section>
    {detail.remarks ? <Section title="Remarks"><Text style={styles.body}>{detail.remarks}</Text></Section> : null}
    {detail.signatureSvg || detail.signatureUrl ? <Section title="Signature">
      {detail.signatureSvg ? <SvgXml accessibilityLabel="Receiver signature" xml={detail.signatureSvg} width="100%" height={160} /> : detail.signatureUrl ? <PrivateSignature url={detail.signatureUrl} /> : null}
    </Section> : null}
    {synced ? <SubmittedEvidence evidence={detail.evidence} legacyPhoto={detail.legacyPhoto} /> : detail.photos.length ? <Section title="Saved photos">
      <ScrollView horizontal contentContainerStyle={{ gap: 12 }}>{detail.photos.map((photo, index) => <View key={photo.id} style={{ width: 160 }}>
        {/^(file|content):\/\//i.test(photo.uri) ? <Image accessibilityLabel={`Saved evidence photo ${index + 1}`} source={{ uri: photo.uri }} style={styles.photo} /> : <Text style={styles.meta}>Photo unavailable on this device.</Text>}
        {photo.caption ? <Text style={styles.meta}>{photo.caption}</Text> : null}
      </View>)}</ScrollView>
    </Section> : null}
  </>;
}

export default function ProofDetailScreen({ proofId, saved = false }: { proofId: string; saved?: boolean }) {
  const load = useCallback((refresh: boolean) => loadProofHistoryDetail(proofId, refresh), [proofId]);
  const { data, loading, error, refresh } = useProofHistory(proofId, load);
  return <SafeScreen style={styles.screen}>
    <StatusBar style="dark" />
    <View style={styles.header}><ScreenHeader back title="Proof details" /></View>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} />}>
      {saved && data ? <Text accessibilityLiveRegion="polite" style={styles.body}>Saved on phone</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.meta}>{error}</Text> : null}
      {data ? <ProofDetailContent detail={data} /> : <StateView loading={loading} empty={loading ? 'Loading proof…' : 'This proof is not available in saved history. Connect and refresh to check the server.'} />}
    </ScrollView>
  </SafeScreen>;
}
