import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SvgXml } from 'react-native-svg';
import { getSession, subscribeToSessionChange } from '../../auth/session';
import { subscribeToOfflineWorkspace } from '../../auth/offline_workspace';
import { getOfflineScope } from '../../offline/cache';
import { loadProofHistoryDetail } from '../../offline/proof_history_repository';
import { SafeScreen } from '../../shared/safe_screen';
import { colors, radius } from '../../shared/theme';
import { ScreenHeader, StateView, formatDateTime } from '../trips/components';
import { useTaskFonts } from '../trips/task_components';
import { SubmittedEvidence, serverEvidenceSource } from './submitted_evidence';
import { ProofStatus } from './history_components';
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
  return preview.xml ? <SvgXml accessibilityLabel="Receiver signature" xml={preview.xml} width="100%" height={96} /> : <Image accessibilityLabel="Receiver signature" resizeMode="contain" source={preview.source} style={styles.signature} />;
}

function ProofSection({ title, icon, children }: { title: string; icon: ComponentProps<typeof Ionicons>['name']; children: ReactNode }) {
  return <View style={styles.section}><View style={styles.sectionHeading}><View style={styles.sectionIcon}><Ionicons accessible={false} name={icon} size={15} color={colors.primary} /></View><Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text></View>{children}</View>;
}

export function ProofDetailContent({ detail }: { detail: ProofHistoryDetail }) {
  const synced = detail.summary.status === 'Synced';
  const pickup = /pickup|collection/i.test(detail.summary.proofType) && !/transfer/i.test(detail.summary.proofType);
  const statusTone = synced ? styles.statusSynced : detail.summary.status === 'Needs Attention' ? styles.statusAttention : styles.statusPending;
  return <>
    <View style={styles.identity}>
      <View style={styles.identityHeading}>
        <Text style={styles.party}>{detail.summary.party || detail.summary.reference || detail.summary.name || 'Proof of Delivery'}</Text>
        <View style={[styles.status, statusTone]}><ProofStatus status={detail.summary.status} /></View>
      </View>
      {detail.summary.reference ? <Text selectable style={styles.reference}>{detail.summary.reference}</Text> : null}
      <Text style={styles.meta}>{[formatDateTime(detail.summary.savedAt), detail.summary.tripName].filter(Boolean).join(' · ')}</Text>
    </View>
    {detail.summary.status === 'Needs Attention' ? <View style={styles.attention}>
      <Text accessibilityRole="alert" style={styles.body}>{detail.summary.error || 'This proof needs a sync review.'}</Text>
      <Pressable accessibilityRole="link" onPress={() => router.push('/sync-center')} style={styles.link}><Text style={styles.linkText}>View Sync Center</Text></Pressable>
    </View> : null}
    <ProofSection title={pickup ? 'Collected quantities' : 'Delivered quantities'} icon="cube-outline">
      {!detail.items.length ? <Text style={styles.meta}>No item details recorded.</Text> : null}
      {detail.items.map((item, index) => {
        const secondQuantity = pickup
          ? item.ordered_qty !== undefined && item.delivered_qty !== undefined ? Math.max(item.ordered_qty - item.delivered_qty, 0) : undefined
          : item.rejected_qty;
        const accepted = Number(item.delivered_qty) > 0;
        const exception = Number(secondQuantity) > 0;
        const exceptionPanel = pickup ? styles.quantityWarning : styles.quantityRejected;
        const exceptionText = pickup ? styles.uncollected : styles.rejected;
        return <View key={`${item.item_code}-${index}`} style={styles.item}>
          <View style={styles.itemHeading}>
            <View style={styles.flex}><Text style={styles.itemName}>{item.item_name || item.item_code}</Text><Text style={styles.itemMeta}>{item.item_code}</Text></View>
            {item.ordered_qty !== undefined ? <Text style={styles.planned}>of {item.ordered_qty} {item.uom}</Text> : null}
          </View>
          <View style={styles.quantities}>
            <View style={[styles.quantityPanel, accepted && styles.quantityAccepted]}><Text style={[styles.quantityLabel, accepted && styles.accepted]}>{pickup ? 'Collected' : 'Accepted'}{item.uom ? ` · ${item.uom}` : ''}</Text><Text selectable style={[styles.quantity, accepted && styles.accepted]}>{item.delivered_qty ?? '—'}</Text></View>
            <View style={[styles.quantityPanel, exception && exceptionPanel]}><Text style={[styles.quantityLabel, exception && exceptionText]}>{pickup ? 'Uncollected' : 'Rejected'}{item.uom ? ` · ${item.uom}` : ''}</Text><Text selectable style={[styles.quantity, exception && exceptionText]}>{secondQuantity ?? '—'}</Text></View>
          </View>
          {item.rejection_reason || item.rejection_reason_remarks ? <View style={styles.reason}>
            {item.rejection_reason ? <Text style={styles.body}>{item.rejection_reason}</Text> : null}
            {item.rejection_reason_remarks ? <Text style={styles.meta}>{item.rejection_reason_remarks}</Text> : null}
          </View> : null}
        </View>;
      })}
    </ProofSection>
    <ProofSection title={pickup ? 'Released by' : 'Receiver'} icon="person-outline">
      <View style={styles.fields}>
        <View style={styles.field}><Text style={styles.fieldLabel}>{pickup ? 'Name of person releasing goods' : 'Receiver name'}</Text><Text selectable style={styles.fieldValue}>{detail.receiverName || 'Not recorded'}</Text></View>
        {detail.receiverPhone ? <View style={styles.field}><Text style={styles.fieldLabel}>Phone number</Text><Text selectable style={styles.fieldValue}>{detail.receiverPhone}</Text></View> : null}
      </View>
      {detail.goodsLocation ? <Text style={styles.meta}>Goods location: {detail.goodsLocation}</Text> : null}
    </ProofSection>
    {detail.signatureSvg || detail.signatureUrl ? <ProofSection title="Signature" icon="create-outline">
      <View style={styles.signatureFrame}>{detail.signatureSvg ? <SvgXml accessibilityLabel="Receiver signature" xml={detail.signatureSvg} width="100%" height={96} /> : detail.signatureUrl ? <PrivateSignature url={detail.signatureUrl} /> : null}</View>
    </ProofSection> : null}
    {synced && (detail.evidence.length || detail.legacyPhoto) ? <ProofSection title="Photos" icon="images-outline"><SubmittedEvidence evidence={detail.evidence} legacyPhoto={detail.legacyPhoto} showTitle={false} /></ProofSection> : !synced && detail.photos.length ? <ProofSection title="Photos" icon="images-outline">
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photos}>{detail.photos.map((photo, index) => <View key={photo.id} style={styles.photoColumn}>
        {/^(file|content):\/\//i.test(photo.uri) ? <Image accessibilityLabel={`Saved evidence photo ${index + 1}`} source={{ uri: photo.uri }} style={styles.photo} /> : <Text style={styles.meta}>Photo unavailable on this device.</Text>}
        {photo.caption ? <Text style={styles.meta}>{photo.caption}</Text> : null}
      </View>)}</ScrollView>
    </ProofSection> : null}
    {detail.remarks ? <ProofSection title="Remarks" icon="chatbubble-ellipses-outline"><View style={styles.remarks}><Text selectable style={styles.body}>{detail.remarks}</Text></View></ProofSection> : null}
  </>;
}

export default function ProofDetailScreen({ proofId }: { proofId: string; saved?: boolean }) {
  const [fontsLoaded] = useTaskFonts();
  const load = useCallback((refresh: boolean) => loadProofHistoryDetail(proofId, refresh), [proofId]);
  const { data, loading, error, refresh } = useProofHistory(proofId, load);
  if (!fontsLoaded) return <SafeScreen style={styles.screen}><StateView loading /></SafeScreen>;
  return <SafeScreen style={styles.screen}>
    <StatusBar style="dark" />
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} />}>
      <ScreenHeader back title="Proof details" />
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {data ? <ProofDetailContent detail={data} /> : <StateView loading={loading} empty={loading ? 'Loading proof…' : 'This proof is not available in saved history. Connect and refresh to check the server.'} />}
    </ScrollView>
  </SafeScreen>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { alignSelf: 'center', maxWidth: 720, width: '100%', padding: 20, paddingTop: 8, paddingBottom: 32 },
  identity: { marginTop: 16, borderLeftColor: colors.primaryBorder, borderLeftWidth: 3, paddingLeft: 12 },
  identityHeading: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 },
  party: { flexGrow: 1, flexShrink: 1, flexBasis: 160, color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 20, lineHeight: 28 },
  reference: { color: colors.primary, fontFamily: 'Inter_600SemiBold', fontSize: 13, lineHeight: 20, marginTop: 4 },
  status: { borderRadius: 16, paddingVertical: 2, paddingHorizontal: 10, alignSelf: 'flex-start' },
  statusSynced: { backgroundColor: colors.successSoft },
  statusAttention: { backgroundColor: colors.dangerSoft },
  statusPending: { backgroundColor: colors.warningSoft },
  section: { marginTop: 16 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  sectionIcon: { backgroundColor: colors.primarySoft, borderRadius: 6, minWidth: 26, minHeight: 26, alignItems: 'center', justifyContent: 'center' },
  sectionTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 13, flexShrink: 1 },
  item: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm, padding: 10, marginBottom: 8 },
  itemHeading: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  flex: { flex: 1, minWidth: 0 },
  itemName: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 13, lineHeight: 19 },
  itemMeta: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 17, marginTop: 2 },
  planned: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 17, maxWidth: '40%', textAlign: 'right' },
  quantities: { flexDirection: 'row', marginTop: 8, alignItems: 'stretch', gap: 8 },
  quantityPanel: { flex: 1, minWidth: 0, borderRadius: 8, backgroundColor: colors.background, padding: 10 },
  quantityAccepted: { backgroundColor: colors.successSoft },
  quantityRejected: { backgroundColor: colors.dangerSoft },
  quantityWarning: { backgroundColor: colors.warningSoft },
  quantityLabel: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 18 },
  quantity: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 20, paddingVertical: 6, minHeight: 36, fontVariant: ['tabular-nums'] },
  accepted: { color: colors.success },
  rejected: { color: colors.danger },
  uncollected: { color: colors.warning },
  reason: { borderTopColor: colors.divider, borderTopWidth: 1, marginTop: 8, paddingTop: 8 },
  fields: { gap: 16, marginTop: 4 },
  field: { position: 'relative', backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm, minHeight: 52, paddingHorizontal: 14, paddingVertical: 12 },
  fieldLabel: { position: 'absolute', top: -9, left: 12, paddingHorizontal: 4, backgroundColor: colors.background, color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 18 },
  fieldValue: { color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 15, lineHeight: 24 },
  body: { color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 14, lineHeight: 21 },
  meta: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 18, marginTop: 6 },
  signatureFrame: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 8, overflow: 'hidden', padding: 8 },
  signature: { width: '100%', height: 96, backgroundColor: colors.surface },
  photos: { gap: 12 }, photoColumn: { width: 144 },
  photo: { width: 144, height: 104, borderRadius: 8, backgroundColor: colors.surface },
  remarks: { borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm, padding: 12 },
  attention: { backgroundColor: colors.dangerSoft, borderRadius: radius.sm, padding: 12, marginTop: 16 },
  error: { color: colors.danger, fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 20, marginTop: 12 },
  link: { minHeight: 48, justifyContent: 'center', paddingVertical: 12 },
  linkText: { color: colors.danger, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
});
