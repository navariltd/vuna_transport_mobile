import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../../shared/theme';
import { formatDateTime } from '../trips/components';
import type { ProofHistoryStatus, ProofSummary } from './history_types';

export function proofRoute(key: string) { return `/proofs/${encodeURIComponent(key)}`; }
export function matchesProof(proof: ProofSummary, query: string) {
  const text = [proof.party, proof.reference, proof.tripName, proof.name, proof.proofType, proof.status].filter(Boolean).join(' ').toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every((term) => text.includes(term));
}
export function ProofStatus({ status }: { status: ProofHistoryStatus }) {
  const tone = status === 'Synced' ? colors.success : status === 'Needs Attention' ? colors.danger : colors.warning;
  return <Text style={[historyStyles.status, { color: tone }]}>{status === 'Awaiting Sync' ? 'Pending sync' : status}</Text>;
}
export function ProofIdentity({ proof }: { proof: ProofSummary }) {
  return <View style={historyStyles.identity}>
    <View style={historyStyles.row}><Text style={historyStyles.meta}>{proof.proofType}</Text><ProofStatus status={proof.status} /></View>
    <Text style={historyStyles.title}>{proof.party || proof.reference || proof.name || 'Proof'}</Text>
    {proof.reference && proof.reference !== (proof.party || proof.reference || proof.name) ? <Text style={historyStyles.body}>{proof.reference}</Text> : null}
    <Text style={historyStyles.meta}>{proof.tripName}</Text>
    <Text style={historyStyles.meta}>{formatDateTime(proof.savedAt)}</Text>
  </View>;
}
export const historyStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, paddingBottom: 40, gap: 16, flexGrow: 1 },
  header: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  identity: { gap: 6 },
  title: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 16 },
  body: { color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 14, lineHeight: 21 },
  meta: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 20 },
  status: { fontFamily: 'Inter_600SemiBold', fontSize: 12, lineHeight: 20 },
  item: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 12, padding: 16, gap: 8 },
  search: { marginHorizontal: 20, marginTop: 8, marginBottom: 4, minHeight: 48, paddingHorizontal: 14, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 9, color: colors.ink, fontSize: 15 },
  link: { minHeight: 48, justifyContent: 'center', paddingVertical: 12 },
  linkText: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  photo: { width: 160, height: 120, borderRadius: 8, backgroundColor: colors.surface },
  signature: { width: '100%', height: 160, backgroundColor: colors.surface },
});
