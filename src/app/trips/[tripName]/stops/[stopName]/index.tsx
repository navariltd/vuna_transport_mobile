import { SafeScreen } from '../../../../../shared/safe_screen';
import { Ionicons } from '@expo/vector-icons';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import * as Linking from 'expo-linking';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ScreenHeader, Section, StateView, StatusBadge, formatAddress, formatDateTime } from '../../../../../features/trips/components';
import { stopCoordinate } from '../../../../../features/trips/map_model';
import { nextStopAction, stopActions, stopActionPath, taskTitle } from '../../../../../features/trips/task_model';
import type { DeliveryNoteDetails } from '../../../../../features/trips/types';
import { loadDeliveryNoteDetails } from '../../../../../offline/trip_repository';
import { colors, radius, spacing } from '../../../../../shared/theme';
import { useStopNavigation } from '../../../../../features/trips/use_stop_navigation';
import { StopProofLink } from '../../../../../features/proof-of-delivery/stop_proof_link';
import { useTripWorkRefresh } from '../../../../../offline/use_trip_work_refresh';

export default function DeliveryNoteScreen() {
  const router = useRouter();
  const { tripName, stopName } = useLocalSearchParams<{ tripName: string; stopName: string }>();
  const [fontsLoaded] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  const [details, setDetails] = useState<DeliveryNoteDetails | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const navigate = useStopNavigation(tripName, details?.stop);

  const load = useCallback(async (refresh = false) => {
    if (!tripName || !stopName) return;
    try {
      setError('');
      const result = await loadDeliveryNoteDetails(tripName, stopName, refresh);
      setDetails(result.data);
      return result.source;
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : 'Could not load the Delivery Note.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [stopName, tripName]);

  useTripWorkRefresh(load, tripName);
  if (!fontsLoaded || loading) return <SafeScreen style={styles.screen}><StateView loading /></SafeScreen>;
  if (error || !details) return <SafeScreen style={styles.screen}><ScreenHeader back title="Delivery Note" /><StateView error={error || 'Delivery Note not found.'} onRetry={load} /></SafeScreen>;

  const { stop, delivery_note: note } = details;
  const submittedPod = details.proof_of_delivery?.docstatus === 1 ? details.proof_of_delivery : null;
  const phone = stop.contact_details?.mobile_no || stop.contact_details?.phone || stop.address_details?.phone;
  const address = formatAddress(stop);
  const awaitingSync = stop.delivery_status === 'Awaiting Sync'
    || stop.proof_of_delivery?.status === 'Awaiting Sync';
  const needsAttention = stop.proof_of_delivery?.status === 'Needs Attention';
  const completed = !awaitingSync && Boolean(submittedPod || stop.proof_of_delivery?.docstatus === 1);
  const deliveryRecorded = awaitingSync || needsAttention || completed;
  const currentAction = stopActions(stop).find((task) => task.task_type === 'Customer Delivery');
  const nextAction = nextStopAction(stop, currentAction?.name || '');
  const canCompleteDelivery = Boolean(
    stop.can_complete_delivery
    || (details.trip.actual_start && !details.trip.actual_completion && !deliveryRecorded),
  );

  return (
    <SafeScreen style={styles.screen}>
      <StatusBar style="dark" />
      <ScrollView
        style={{ flex: 1 }}
        removeClippedSubviews={false}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(true); }} tintColor={colors.ink} />}
      >
        <ScreenHeader back title="Delivery Note" />
        {stop.unplanned_pickups_enabled || Boolean(stop.unplanned_collection_count) ? <Pressable onPress={() => router.push(`/trips/${encodeURIComponent(tripName)}/collections/${encodeURIComponent(stopName)}` as never)} style={styles.outlineButton}>
          <Ionicons color={colors.ink} name="cube-outline" size={19} /><Text style={styles.outlineText}>{stop.unplanned_pickups_enabled ? 'Unplanned collections' : 'Collection history'}</Text>
        </Pressable> : null}
        <View style={styles.titleRow}>
          <View style={styles.titleCopy}><Text style={styles.noteName}>{note.name}</Text><Text style={styles.customer}>{note.customer_name || note.customer}</Text></View>
          <StatusBadge status={stop.delivery_status || note.status} />
        </View>

        <View style={styles.addressRow}>
          <Pressable accessibilityRole="button" accessibilityLabel="View delivery address on map" accessibilityHint="Opens the trip map with this stop selected" disabled={!address && !stopCoordinate(stop)} accessibilityState={{ disabled: !address && !stopCoordinate(stop) }} onPress={() => router.push({ pathname: '/trips/[tripName]/map', params: { tripName, focusStop: stop.name } } as never)} style={styles.addressLink}>
            <Ionicons accessible={false} color={colors.muted} name="location-outline" size={20} />
            <View style={styles.addressCopy}>
              <Text style={styles.addressLabel}>Delivery address</Text>
              <Text style={styles.address}>{address || 'Address unavailable'}</Text>
            </View>
            {address || stopCoordinate(stop) ? <Ionicons accessible={false} color={colors.muted} name="chevron-forward" size={16} /> : null}
          </Pressable>
          {address || stopCoordinate(stop) ? <Pressable accessibilityRole="button" accessibilityLabel="Open directions" onPress={navigate} style={styles.directionsButton}><Ionicons color={colors.primary} name="navigate-outline" size={17} /><Text style={styles.directionsText}>Directions</Text></Pressable> : null}
        </View>

        <View style={styles.contactRow}>
          <View style={styles.contactCopy}>
            <Text style={styles.label}>RECIPIENT</Text>
            <Text style={styles.contactName}>{[stop.contact_details?.first_name, stop.contact_details?.last_name].filter(Boolean).join(' ') || stop.customer || 'Not provided'}</Text>
            {phone ? <Text style={styles.phone}>{phone}</Text> : null}
          </View>
          {phone && !deliveryRecorded ? <Pressable accessibilityLabel="Call customer" onPress={() => Linking.openURL(`tel:${phone}`)} style={styles.outlineButton}><Ionicons color={colors.ink} name="call-outline" size={19} /><Text style={styles.outlineText}>Call</Text></Pressable> : null}
        </View>

        {stop.estimated_arrival ? <View style={styles.timeRow}><Ionicons color={colors.muted} name="time-outline" size={22} /><View><Text style={styles.label}>EXPECTED ARRIVAL</Text><Text style={styles.timeValue}>{formatDateTime(stop.estimated_arrival)}</Text></View></View> : null}

        {stopActions(stop).length > 1 ? <Pressable accessibilityRole="button" accessibilityLabel="Stop actions" style={styles.outlineButton} onPress={() => router.push(`/trips/${encodeURIComponent(tripName)}/transfers/${encodeURIComponent(stopName)}` as never)}><Text style={styles.outlineText}>Stop actions</Text><Ionicons name="chevron-forward" size={18} color={colors.ink} /></Pressable> : null}
        <Section title={`Items · ${note.items.length}`}>
          <View style={styles.itemList}>{note.items.map((item) => <View key={item.name} style={styles.itemRow}>
            <View style={styles.itemCopy}><Text style={styles.itemName}>{item.item_name || item.item_code}</Text><Text style={styles.itemCode}>{item.item_code}{item.batch_no ? ` · Batch ${item.batch_no}` : ''}</Text></View>
            <Text style={styles.itemQty}>{item.qty} {item.uom}</Text>
          </View>)}</View>
        </Section>

        {completed ? <View style={styles.completedCard}><Ionicons color={colors.success} name="checkmark-circle" size={24} /><View style={styles.completedCopy}><Text style={styles.completedTitle}>Delivery recorded</Text><Text style={styles.completedText}>{stop.proof_of_delivery?.name || 'Proof of Delivery submitted'}</Text></View></View> : null}
        {submittedPod ? <Section title="Proof of Delivery">
          <View style={styles.proofCard}>
            <View style={styles.proofHeader}><View style={styles.proofIcon}><Ionicons color={colors.success} name="shield-checkmark-outline" size={23} /></View><View style={styles.proofCopy}><Text style={styles.proofTitle}>Submitted and read-only</Text><Text style={styles.proofReference}>{submittedPod.name}</Text></View></View>
            <View style={styles.proofMeta}><View style={styles.proofMetaItem}><Text style={styles.label}>RECEIVED BY</Text><Text style={styles.proofValue}>{submittedPod.received_by || 'Not provided'}</Text></View>{submittedPod.delivery_datetime ? <View style={styles.proofMetaItem}><Text style={styles.label}>RECEIVED AT</Text><Text style={styles.proofValue}>{formatDateTime(submittedPod.delivery_datetime)}</Text></View> : null}</View>
            <View style={styles.proofItems}>{submittedPod.items.map((item) => <View key={item.name} style={styles.proofItem}><View style={styles.itemCopy}><Text style={styles.itemName}>{item.item_name || item.item_code}</Text><Text style={styles.itemCode}>{item.item_code}</Text></View><View style={styles.quantitySummary}><Text style={styles.acceptedQuantity}>{item.delivered_qty} accepted</Text><Text style={item.rejected_qty > 0 ? styles.rejectedQuantity : styles.proofSubtle}>{item.rejected_qty} rejected</Text></View></View>)}</View>
          </View>
        </Section> : null}
        {awaitingSync || needsAttention ? <View style={styles.pendingCard}><Ionicons color={colors.warning} name="cloud-upload-outline" size={24} /><View style={styles.completedCopy}><Text style={styles.pendingTitle}>Delivery saved</Text><Text style={styles.pendingText}>{needsAttention ? 'Needs attention in Sync Center' : 'Awaiting synchronization'}</Text></View></View> : null}
        <StopProofLink tripName={tripName} stopName={stopName} serverName={submittedPod?.name || (stop.proof_of_delivery?.docstatus === 1 ? stop.proof_of_delivery.name : undefined)} />
        {!deliveryRecorded && stop.requires_trip_start ? <View style={styles.startNotice}><Ionicons color={colors.muted} name="information-circle-outline" size={20} /><Text style={styles.startNoticeText}>Start the Delivery Trip before recording arrival at this stop.</Text></View> : null}
      </ScrollView>
      {!deliveryRecorded && canCompleteDelivery ? <View style={styles.footer}>
        {canCompleteDelivery ? <Pressable onPress={() => router.push(`/trips/${encodeURIComponent(tripName)}/stops/${encodeURIComponent(stopName)}/pod` as never)} style={styles.primary}><Text style={styles.primaryText}>Complete delivery</Text><Ionicons color={colors.surface} name="arrow-forward" size={20} /></Pressable> : null}
      </View> : null}
      {deliveryRecorded && nextAction ? <View style={styles.footer}><Pressable style={styles.primary} onPress={() => router.replace(stopActionPath(tripName, stopName, nextAction) as never)}><Text style={styles.primaryText}>Next task · {taskTitle(nextAction)}</Text><Ionicons name="arrow-forward" size={20} color={colors.surface} /></Pressable></View> : null}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.background, flex: 1 },
  content: { padding: spacing.xl, paddingBottom: 24, paddingTop: 16 },
  titleRow: { alignItems: 'flex-start', flexDirection: 'row', gap: 12, justifyContent: 'space-between', marginTop: spacing.lg },
  titleCopy: { flex: 1 },
  noteName: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 23 },
  customer: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 15, marginTop: 7 },
  addressRow: { alignItems: 'center', borderBottomColor: colors.divider, borderBottomWidth: 1, flexDirection: 'row', gap: 12, marginTop: 16, paddingVertical: 8 },
  addressLink: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 8, minHeight: 48, paddingVertical: 4 },
  addressCopy: { flex: 1, minWidth: 0 },
  addressLabel: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12 },
  label: { color: colors.muted, fontFamily: 'Inter_600SemiBold', fontSize: 10, letterSpacing: 1 },
  address: { color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 14, lineHeight: 20, marginTop: 4 },
  directionsButton: { alignItems: 'center', backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder, borderRadius: 8, borderWidth: 1, flexDirection: 'row', gap: 4, minHeight: 48, paddingHorizontal: 8 },
  directionsText: { color: colors.primary, fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  contactRow: { alignItems: 'center', borderBottomColor: colors.divider, borderBottomWidth: 1, flexDirection: 'row', paddingVertical: spacing.xl },
  contactCopy: { flex: 1 },
  contactName: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 16, marginTop: 7 },
  phone: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 14, marginTop: 4 },
  outlineButton: { alignItems: 'center', borderColor: colors.border, borderRadius: radius.sm, borderWidth: 1, flexDirection: 'row', gap: 7, minHeight: 44, paddingHorizontal: 15 },
  outlineText: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  timeRow: { alignItems: 'center', borderBottomColor: colors.divider, borderBottomWidth: 1, flexDirection: 'row', gap: 13, paddingVertical: spacing.lg },
  timeValue: { color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 14, marginTop: 5 },
  itemList: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.md, borderWidth: 1, overflow: 'hidden' },
  itemRow: { alignItems: 'center', borderBottomColor: colors.divider, borderBottomWidth: 1, flexDirection: 'row', gap: 12, padding: 16 },
  itemCopy: { flex: 1 },
  itemName: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  itemCode: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 5 },
  itemQty: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 14 },
  completedCard: { alignItems: 'center', backgroundColor: colors.successSoft, borderRadius: radius.md, flexDirection: 'row', marginTop: spacing.xl, padding: spacing.lg },
  completedCopy: { marginLeft: 12 },
  completedTitle: { color: colors.success, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  completedText: { color: colors.success, fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 4 },
  pendingCard: { alignItems: 'center', backgroundColor: colors.warningSoft, borderRadius: radius.md, flexDirection: 'row', marginTop: spacing.xl, padding: spacing.lg },
  pendingTitle: { color: colors.warning, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  pendingText: { color: colors.warning, fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 4 },
  proofCard: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.md, borderWidth: 1, padding: spacing.md },
  proofHeader: { alignItems: 'center', flexDirection: 'row' },
  proofIcon: { alignItems: 'center', backgroundColor: colors.successSoft, borderRadius: 12, height: 44, justifyContent: 'center', width: 44 },
  proofCopy: { flex: 1, marginLeft: 12 },
  proofTitle: { color: colors.success, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  proofReference: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 11, marginTop: 4 },
  proofMeta: { borderBottomColor: colors.divider, borderBottomWidth: 1, borderTopColor: colors.divider, borderTopWidth: 1, flexDirection: 'row', gap: 20, marginTop: spacing.md, paddingVertical: 13 },
  proofMetaItem: { flex: 1 },
  proofValue: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 13, marginTop: 5 },
  proofItems: { marginTop: 4 },
  proofItem: { alignItems: 'center', borderBottomColor: colors.divider, borderBottomWidth: 1, flexDirection: 'row', paddingVertical: 12 },
  quantitySummary: { alignItems: 'flex-end' },
  acceptedQuantity: { color: colors.success, fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  rejectedQuantity: { color: colors.danger, fontFamily: 'Inter_600SemiBold', fontSize: 12, marginTop: 4 },
  proofSubtle: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 4 },
  startNotice: { alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.sm, borderWidth: 1, flexDirection: 'row', gap: 9, marginTop: spacing.xl, padding: 14 },
  startNoticeText: { color: colors.muted, flex: 1, fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 18 },
  footer: { backgroundColor: colors.surface, borderTopColor: colors.border, borderTopWidth: 1, padding: 16 },
  primary: { alignItems: 'center', backgroundColor: colors.primary, borderRadius: radius.sm, flexDirection: 'row', justifyContent: 'center', minHeight: 54 },
  primaryText: { color: colors.surface, fontFamily: 'Inter_600SemiBold', fontSize: 15, marginRight: 10 },
});
