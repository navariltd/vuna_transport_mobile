import { SafeScreen } from '../../shared/safe_screen';
import { Ionicons } from '@expo/vector-icons';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { useFocusEffect, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { MobileRequestHistoryItem } from '../../features/requests/types';
import { ConnectivityBadge } from '../../offline/components';
import { loadMobileRequestHistory } from '../../offline/request_repository';
import { colors, radius, spacing } from '../../shared/theme';
import { ScreenHeader } from '../../features/trips/components';

export default function RequestsScreen({ tripName }: { tripName?: string }) {
  const router = useRouter();
  const [fontsLoaded] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  const [requests, setRequests] = useState<MobileRequestHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (refresh = false) => {
    try {
      setError('');
      const loaded = await loadMobileRequestHistory(tripName, refresh);
      setRequests(loaded.data);
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : 'Could not load your requests.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [tripName]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const openRequest = (request: MobileRequestHistoryItem) => router.push({
    pathname: '/requests/[doctype]/[name]', params: { doctype: request.doctype, name: request.name },
  });

  if (!fontsLoaded) return <ActivityIndicator color={colors.ink} style={styles.loading} />;

  return <SafeScreen edges={tripName ? ['top', 'right', 'bottom', 'left'] : ['top', 'right', 'left']} style={styles.screen}>
    <StatusBar style="dark" />
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl colors={[colors.primary]} onRefresh={() => { setRefreshing(true); void load(true); }} refreshing={refreshing} tintColor={colors.primary} />}
    >
      {tripName ? <ScreenHeader back title="Trip requests" /> : <View style={styles.pageHeader}><Image source={require('../../../assets/icon.png')} style={styles.logo} /><Text style={styles.pageTitle}>Requests</Text><ConnectivityBadge /></View>}
      {tripName ? <Text style={styles.tripReference}>{tripName}</Text> : null}
      {loading ? <RequestListSkeleton /> : error ? <View style={styles.messageCard}>
        <Ionicons color={colors.danger} name="alert-circle-outline" size={24} />
        <Text style={styles.messageTitle}>Requests unavailable</Text>
        <Text style={styles.messageText}>{error}</Text>
        <Pressable onPress={() => { setLoading(true); void load(); }} style={styles.retryButton}>
          <Text style={styles.retryText}>Try again</Text>
        </Pressable>
      </View> : requests.length ? <View style={styles.list}>
        {requests.map((request) => <RequestCard key={`${request.doctype}-${request.name}`} onPress={() => { void openRequest(request); }} request={request} showTrip={!tripName} />)}
      </View> : <View style={styles.messageCard}>
        <Ionicons color={colors.muted} name="document-text-outline" size={27} />
        <Text style={styles.messageTitle}>No requests yet</Text>
        <Text style={styles.messageText}>{tripName ? 'Material Requests and Expense Claims raised from this Delivery Trip will appear here.' : 'Material Requests and Expense Claims raised from Delivery Trips will appear here.'}</Text>
      </View>}
    </ScrollView>
  </SafeScreen>;
}

function RequestCard({ request, onPress, showTrip }: { request: MobileRequestHistoryItem; onPress: () => void; showTrip: boolean }) {
  const expenseClaim = request.doctype === 'Expense Claim';
  return <Pressable accessibilityRole="button" accessibilityLabel={`Open ${request.doctype} ${request.name}`} onPress={onPress} style={styles.card}>
    <View style={styles.cardHeading}>
      <Ionicons color={colors.muted} name={expenseClaim ? 'receipt-outline' : 'cube-outline'} size={17} />
      <Text style={styles.typeLabel}>{request.doctype}</Text>
      <RequestStatus status={request.status} />
      <Ionicons color={colors.faint} name="chevron-forward" size={18} style={styles.cardChevron} />
    </View>
    <Text style={styles.reference}>{request.name}</Text>
    {showTrip && request.delivery_trip ? <Text style={styles.cardTrip}>{request.delivery_trip}</Text> : null}
    <View style={styles.metadata}>
      <Text style={styles.date}>{formatDate(request.date)}</Text>
      <Text style={styles.requestSummary}>{expenseClaim ? `${request.currency || ''} ${formatAmount(request.amount)}`.trim() : `${request.purpose || 'Material'} · ${request.item_count || 0} ${(request.item_count || 0) === 1 ? 'item' : 'items'}`}</Text>
    </View>
    {request.document_status && request.document_status !== request.status ? <Text style={styles.documentStatus}>{request.document_status}</Text> : null}
  </Pressable>;
}


function RequestStatus({ status }: { status: string }) {
  const normalized = (status || 'Draft').toLowerCase();
  const success = ['approved', 'completed', 'fulfilled', 'transferred'].some((value) => normalized.includes(value));
  const danger = ['rejected', 'cancelled', 'stopped'].some((value) => normalized.includes(value));
  return <View style={[styles.status, success && styles.statusSuccess, danger && styles.statusDanger]}>
    <Text style={[styles.statusText, success && styles.statusSuccessText, danger && styles.statusDangerText]}>{status || 'Draft'}</Text>
  </View>;
}

function RequestListSkeleton() {
  return <View accessibilityLabel="Loading requests" accessibilityRole="progressbar" style={styles.list}>
    {[0, 1, 2].map((index) => <View key={index} style={styles.skeletonCard}>
      <View style={styles.skeletonHeading}><View style={styles.skeletonIcon} /><View style={styles.skeletonTitle}><View style={styles.skeletonLabel} /><View style={styles.skeletonReference} /></View><View style={styles.skeletonStatus} /></View>
      <View style={styles.skeletonLine} />
    </View>)}
  </View>;
}

function formatDate(value?: string) {
  if (!value) return 'Not set';
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString([], { dateStyle: 'medium' });
}

function formatAmount(value?: number) {
  return Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const styles = StyleSheet.create({
  loading: { backgroundColor: colors.background, flex: 1 },
  screen: { backgroundColor: colors.background, flex: 1 },
  content: { flexGrow: 1, padding: spacing.md, paddingBottom: spacing.xl, paddingTop: 16 },
  pageHeader: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  logo: { borderRadius: 7, height: 28, width: 28 },
  pageTitle: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 20 },
  tripReference: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 13, marginTop: 4 },
  list: { marginTop: spacing.md },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.md, borderWidth: 1, marginBottom: 12, padding: 14 },
  cardHeading: { alignItems: 'center', flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  typeLabel: { flex: 1, color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 12 },
  reference: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 15, lineHeight: 22, marginTop: 7 },
  cardTrip: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 4 },
  metadata: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, rowGap: 4, marginTop: 10 },
  date: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 18 },
  requestSummary: { color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 18 },
  documentStatus: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 5 },
  status: { backgroundColor: colors.warningSoft, borderRadius: 99, marginLeft: 8, paddingHorizontal: 9, paddingVertical: 5 },
  statusSuccess: { backgroundColor: colors.successSoft },
  statusDanger: { backgroundColor: colors.dangerSoft },
  statusText: { color: colors.warning, fontFamily: 'Inter_600SemiBold', fontSize: 10 },
  statusSuccessText: { color: colors.success },
  statusDangerText: { color: colors.danger },
  cardChevron: { marginLeft: 4 },
  messageCard: { alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.md, borderWidth: 1, marginTop: spacing.xl, padding: spacing.xl },
  messageTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 16, marginTop: 12 },
  messageText: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 20, marginTop: 7, textAlign: 'center' },
  retryButton: { borderColor: colors.ink, borderRadius: radius.sm, borderWidth: 1, marginTop: 18, minHeight: 42, paddingHorizontal: 20, justifyContent: 'center' },
  retryText: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  skeletonCard: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.md, borderWidth: 1, marginBottom: 13, padding: spacing.md },
  skeletonHeading: { alignItems: 'center', flexDirection: 'row' },
  skeletonIcon: { backgroundColor: colors.divider, borderRadius: 5, height: 18, width: 18 },
  skeletonTitle: { flex: 1, marginLeft: 12 },
  skeletonLabel: { backgroundColor: colors.divider, borderRadius: 5, height: 10, width: 85 },
  skeletonReference: { backgroundColor: colors.divider, borderRadius: 5, height: 14, marginTop: 7, width: 145 },
  skeletonStatus: { backgroundColor: colors.divider, borderRadius: 99, height: 24, width: 65 },
  skeletonLine: { backgroundColor: colors.divider, borderRadius: 5, height: 11, marginTop: 18, width: '100%' },
});
