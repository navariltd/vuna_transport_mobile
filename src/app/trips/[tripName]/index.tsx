import { SafeScreen } from '../../../shared/safe_screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useState } from 'react';
import { Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { DeliveryStopCard, ScreenHeader, SemiCircleTripProgress, StateView, StatusBadge, formatDateTime } from '../../../features/trips/components';
import { TaskErrorBanner } from '../../../features/requests/components';
import type { DeliveryTrip } from '../../../features/trips/types';
import { loadTripDetails } from '../../../offline/trip_repository';
import { recordTripAction } from '../../../offline/trip_actions';
import { canCompleteOfflineTrip } from '../../../offline/trip_state';
import { colors, spacing } from '../../../shared/theme';
import { TripMap } from '../../../features/trips/trip_map';

export default function DeliveryTripScreen() {
  const router = useRouter();
  const { tripName, focusStop } = useLocalSearchParams<{ tripName: string; focusStop?: string }>();
  const [fontsLoaded] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  const [trip, setTrip] = useState<DeliveryTrip | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [requestMenuOpen, setRequestMenuOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState('');
  const [mapVisible, setMapVisible] = useState(false);

  const load = useCallback(async (refresh = false) => {
    if (!tripName) return;
    try {
      setError('');
      const result = await loadTripDetails(tripName, refresh);
      setTrip(result.data.trip);
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : 'Could not load the Delivery Trip.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [tripName]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const recordAction = async (action: 'start_trip' | 'complete_trip') => {
    if (!tripName || actionLoading) return;
    setActionLoading(true);
    setActionError('');
    try {
      await recordTripAction(tripName, action);
      await load();
    } catch (exception) {
      setActionError(exception instanceof Error ? exception.message : 'Could not save the trip action.');
    } finally {
      setActionLoading(false);
    }
  };

  if (!fontsLoaded || loading) return <SafeScreen style={styles.screen}><StateView loading /></SafeScreen>;
  if (error || !trip) return <SafeScreen style={styles.screen}><ScreenHeader back title="Delivery Trip" /><StateView error={error || 'Delivery Trip not found.'} onRetry={load} /></SafeScreen>;

  const currentStop = focusStop || trip.next_stop;
  const tripCompleted = Boolean(trip.actual_completion) || trip.status.toLowerCase() === 'completed';
  return (
    <SafeScreen style={styles.screen}>
      <StatusBar style="dark" />
      <ScrollView
        removeClippedSubviews={false}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(true); }} tintColor={colors.ink} />}
      >
        <ScreenHeader back title="Delivery Trip" />
        <View style={styles.tripOverview}>
          <View style={styles.tripDetails}>
            <View style={styles.tripHeading}>
              <Text numberOfLines={1} style={styles.tripName}>{trip.name}</Text>
              <StatusBadge status={trip.status} />
            </View>
            <Text style={styles.vehicle}>{trip.vehicle || 'Vehicle not assigned'}</Text>
            {trip.departure_time ? <Text style={styles.departure}>Departure {formatDateTime(trip.departure_time)}</Text> : null}
          </View>
          <SemiCircleTripProgress completed={trip.completed_stop_count} total={trip.stop_count} />
        </View>

        {trip.offline_status ? <Text accessibilityRole="alert" style={styles.departure}>{trip.offline_status === 'Needs Attention' ? 'Saved actions need attention in Sync Center.' : 'Saved on this phone · awaiting synchronization'}</Text> : null}
        {trip.actions?.can_start ? <Pressable disabled={actionLoading} onPress={() => void recordAction('start_trip')} style={[styles.primaryAction, actionLoading && styles.actionDisabled]}>
          <Ionicons color={colors.surface} name="play" size={19} />
          <Text style={styles.primaryActionText}>{actionLoading ? 'Starting trip…' : 'Start trip'}</Text>
        </Pressable> : null}
        {canCompleteOfflineTrip(trip) ? <Pressable accessibilityRole="button" disabled={actionLoading} onPress={() => void recordAction('complete_trip')} style={[styles.primaryAction, actionLoading && styles.actionDisabled]}>
          <Ionicons color={colors.surface} name="checkmark" size={19} />
          <Text style={styles.primaryActionText}>{actionLoading ? 'Saving…' : 'Complete trip'}</Text>
        </Pressable> : null}
        {actionError ? <TaskErrorBanner message={actionError} title="Trip action needs attention" /> : null}

        <View style={styles.sectionHeading}>
          <View style={styles.headerActions}>
            <Pressable accessibilityRole="button" accessibilityLabel={mapVisible ? 'Hide trip map' : 'Show trip map'} onPress={() => setMapVisible((visible) => !visible)} style={styles.requestsButton}>
              <Ionicons color={colors.ink} name="map-outline" size={17} /><Text style={styles.requestsButtonText}>{mapVisible ? 'Hide map' : 'Map'}</Text>
            </Pressable>
            {trip.actions?.can_report_incident ? <Pressable onPress={() => router.push(`/trips/${encodeURIComponent(trip.name)}/incidents` as never)} style={styles.incidentButton}>
              <Ionicons color={colors.danger} name="warning-outline" size={17} />
              <Text style={styles.incidentButtonText}>Incident</Text>
            </Pressable> : null}
            <Pressable onPress={() => router.push(`/trips/${encodeURIComponent(trip.name)}/requests` as never)} style={styles.requestsButton}>
              <Ionicons color={colors.ink} name="documents-outline" size={17} />
              <Text style={styles.requestsButtonText}>Requests</Text>
            </Pressable>
            {!tripCompleted ? <Pressable onPress={() => setRequestMenuOpen(true)} style={styles.requestButton}>
              <Ionicons color={colors.surface} name="add" size={18} />
              <Text style={styles.requestButtonText}>Request</Text>
            </Pressable> : null}
          </View>
        </View>
        {mapVisible ? <TripMap tripName={trip.name} stops={trip.stops} activeStop={currentStop} height={300} /> : null}
        {trip.stops.map((stop) => (
          <DeliveryStopCard
            current={stop.name === currentStop}
            key={stop.name}
            onPress={() => router.push(`/trips/${encodeURIComponent(trip.name)}/${stop.tasks?.some((operation) => operation.task_type !== 'Customer Delivery') ? 'transfers' : 'stops'}/${encodeURIComponent(stop.name)}` as never)}
            stop={stop}
          />
        ))}
      </ScrollView>
      <Modal animationType="fade" onRequestClose={() => setRequestMenuOpen(false)} transparent visible={requestMenuOpen}>
        <SafeAreaProvider><SafeScreen>
        <Pressable onPress={() => setRequestMenuOpen(false)} style={styles.modalBackdrop}>
          <Pressable onPress={(event) => event.stopPropagation()} style={styles.requestSheet}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>New request</Text>
            <Text style={styles.sheetSubtitle}>Choose what you need for {trip.name}.</Text>
            <Pressable onPress={() => { setRequestMenuOpen(false); router.push(`/trips/${encodeURIComponent(trip.name)}/requests/material-request` as never); }} style={styles.requestOption}>
              <View style={styles.requestIcon}><Ionicons color={colors.ink} name="cube-outline" size={22} /></View>
              <View style={styles.requestCopy}><Text style={styles.requestTitle}>Material Request</Text><Text style={styles.requestDescription}>Request an item for purchase or warehouse issue.</Text></View>
              <Ionicons color={colors.muted} name="chevron-forward" size={20} />
            </Pressable>
            <Pressable onPress={() => { setRequestMenuOpen(false); router.push(`/trips/${encodeURIComponent(trip.name)}/requests/expense-claim` as never); }} style={styles.requestOption}>
              <View style={styles.requestIcon}><Ionicons color={colors.ink} name="receipt-outline" size={22} /></View>
              <View style={styles.requestCopy}><Text style={styles.requestTitle}>Expense Claim</Text><Text style={styles.requestDescription}>Record a driver expense against this trip.</Text></View>
              <Ionicons color={colors.muted} name="chevron-forward" size={20} />
            </Pressable>
          </Pressable>
        </Pressable>
        </SafeScreen></SafeAreaProvider>
      </Modal>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.background, flex: 1 },
  content: { padding: spacing.xl, paddingBottom: 48, paddingTop: 16 },
  tripOverview: { alignItems: 'center', flexDirection: 'row', gap: 16, marginTop: spacing.lg },
  tripDetails: { flex: 1 },
  tripHeading: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  tripName: { color: colors.ink, flex: 1, fontFamily: 'Inter_700Bold', fontSize: 17 },
  vehicle: { color: colors.muted, fontFamily: 'Inter_600SemiBold', fontSize: 13, marginTop: 8 },
  departure: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 18, marginTop: 5 },
  sectionHeading: { alignItems: 'center', flexDirection: 'row', justifyContent: 'flex-end', marginBottom: 14, marginTop: spacing.xl },
  primaryAction: { alignItems: 'center', backgroundColor: colors.ink, borderRadius: 10, flexDirection: 'row', gap: 9, justifyContent: 'center', marginTop: spacing.xl, minHeight: 52 },
  primaryActionText: { color: colors.surface, fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  actionDisabled: { opacity: 0.55 },
  actionError: { color: colors.danger, fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 18, marginTop: 10 },
  headerActions: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  incidentButton: { alignItems: 'center', borderColor: colors.danger, borderRadius: 99, borderWidth: 1, flexDirection: 'row', gap: 5, minHeight: 38, paddingHorizontal: 12 },
  incidentButtonText: { color: colors.danger, fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  requestButton: { alignItems: 'center', backgroundColor: colors.ink, borderRadius: 99, flexDirection: 'row', gap: 4, minHeight: 38, paddingHorizontal: 14 },
  requestButtonText: { color: colors.surface, fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  requestsButton: { alignItems: 'center', borderColor: colors.border, borderRadius: 99, borderWidth: 1, flexDirection: 'row', gap: 5, minHeight: 38, paddingHorizontal: 11 },
  requestsButtonText: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  modalBackdrop: { backgroundColor: 'rgba(9, 9, 11, 0.4)', flex: 1, justifyContent: 'flex-end' },
  requestSheet: { backgroundColor: colors.surface, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: spacing.xl, paddingBottom: 38 },
  sheetHandle: { alignSelf: 'center', backgroundColor: colors.border, borderRadius: 99, height: 4, marginBottom: spacing.lg, width: 42 },
  sheetTitle: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 20 },
  sheetSubtitle: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 13, marginBottom: spacing.lg, marginTop: 6 },
  requestOption: { alignItems: 'center', borderTopColor: colors.divider, borderTopWidth: 1, flexDirection: 'row', paddingVertical: 16 },
  requestIcon: { alignItems: 'center', backgroundColor: colors.background, borderRadius: 12, height: 44, justifyContent: 'center', width: 44 },
  requestCopy: { flex: 1, marginLeft: 13 },
  requestTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  requestDescription: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 11, lineHeight: 17, marginTop: 3 },
});
