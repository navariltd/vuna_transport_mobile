import { SafeScreen } from '../../../shared/safe_screen';
import { useTripWorkRefresh } from '../../../offline/use_trip_work_refresh';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useState } from 'react';
import { Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { DeliveryStopCard, ScreenHeader, SemiCircleTripProgress, StateView, StatusBadge, formatDateTime } from '../../../features/trips/components';
import { TaskErrorBanner } from '../../../features/requests/components';
import type { DeliveryTrip } from '../../../features/trips/types';
import { loadTripDetails } from '../../../offline/trip_repository';
import { recordTripAction } from '../../../offline/trip_actions';
import { canCompleteOfflineTrip } from '../../../offline/trip_state';
import { colors } from '../../../shared/theme';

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

  const load = useCallback(async (refresh = false) => {
    if (!tripName) return;
    try {
      setError('');
      const result = await loadTripDetails(tripName, refresh);
      setTrip(result.data.trip);
      return result.source;
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : 'Could not load the Delivery Trip.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [tripName]);

  useTripWorkRefresh(load, tripName);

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
      <View style={styles.header}><ScreenHeader back title="Trip" /></View>
      <ScrollView
        removeClippedSubviews={false}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(true); }} tintColor={colors.ink} />}
      >
        <View style={styles.tripOverview}>
          <View style={styles.tripHeading}>
            <View style={styles.vehicleIdentity}><Ionicons accessible={false} color={colors.primary} name="car-outline" size={22} /><Text style={styles.vehicle}>{trip.vehicle || 'Vehicle not assigned'}</Text></View>
            <StatusBadge status={trip.status} />
          </View>
          <View style={styles.overviewDetails}>
            <View style={styles.tripReference}>
              <Text style={styles.tripName}>{trip.name}</Text>
              {trip.departure_time ? <Text style={styles.departure}>Departure · {formatDateTime(trip.departure_time)}</Text> : null}
            </View>
            <SemiCircleTripProgress completed={trip.completed_stop_count} total={trip.stop_count} />
          </View>
        </View>

        {trip.offline_status ? <Text accessibilityRole="alert" style={styles.departure}>{trip.offline_status === 'Needs Attention' ? 'Saved actions need attention in Sync Center.' : 'Saved on this phone · awaiting synchronization'}</Text> : null}
        {trip.actions?.can_start ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: actionLoading }} disabled={actionLoading} onPress={() => void recordAction('start_trip')} style={[styles.primaryAction, actionLoading && styles.actionDisabled]}>
          <Ionicons color={colors.surface} name="play" size={19} />
          <Text style={styles.primaryActionText}>{actionLoading ? 'Starting trip…' : 'Start trip'}</Text>
        </Pressable> : null}
        {canCompleteOfflineTrip(trip) ? <Pressable accessibilityRole="button" disabled={actionLoading} onPress={() => void recordAction('complete_trip')} style={[styles.primaryAction, actionLoading && styles.actionDisabled]}>
          <Ionicons color={colors.surface} name="checkmark" size={19} />
          <Text style={styles.primaryActionText}>{actionLoading ? 'Saving…' : 'Complete trip'}</Text>
        </Pressable> : null}
        {actionError ? <TaskErrorBanner message={actionError} title="Trip action needs attention" /> : null}

        <View style={styles.headerActions}>
            <Pressable accessibilityRole="button" accessibilityLabel="Trip requests" onPress={() => router.push(`/trips/${encodeURIComponent(trip.name)}/requests` as never)} style={styles.utilityButton}>
              <Ionicons color={colors.ink} name="documents-outline" size={18} />
              <Text style={styles.utilityButtonText}>Requests</Text>
            </Pressable>
            {!tripCompleted ? <Pressable accessibilityRole="button" accessibilityLabel="New request" accessibilityState={{ expanded: requestMenuOpen }} onPress={() => setRequestMenuOpen(true)} style={[styles.utilityButton, styles.newRequestButton]}>
              <Ionicons color={colors.primary} name="add" size={18} />
              <Text style={[styles.utilityButtonText, styles.newRequestButtonText]}>New request</Text>
            </Pressable> : null}
            {trip.actions?.can_report_incident ? <Pressable accessibilityRole="button" accessibilityLabel="Report incident" onPress={() => router.push(`/trips/${encodeURIComponent(trip.name)}/incidents` as never)} style={[styles.utilityButton, styles.incidentButton]}>
              <Ionicons color={colors.danger} name="warning-outline" size={17} />
              <Text style={[styles.utilityButtonText, styles.incidentButtonText]}>Incident</Text>
            </Pressable> : null}
        </View>
        <View style={styles.sectionHeading}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>Stops · {trip.stop_count}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Show trip map" onPress={() => router.push({ pathname: '/trips/[tripName]/map', params: { tripName: trip.name, ...(currentStop ? { focusStop: currentStop } : {}) } } as never)} style={styles.mapButton}>
            <Ionicons color={colors.muted} name="map-outline" size={18} /><Text style={styles.mapButtonText}>Map</Text>
          </Pressable>
        </View>
        {trip.stops.map((stop) => (
          <DeliveryStopCard
            current={stop.name === currentStop}
            next={stop.name === trip.next_stop && !tripCompleted && !stop.visited}
            key={stop.name}
            onPress={() => router.push(`/trips/${encodeURIComponent(trip.name)}/${stop.tasks?.some((operation) => operation.task_type !== 'Customer Delivery') ? 'transfers' : 'stops'}/${encodeURIComponent(stop.name)}` as never)}
            stop={stop}
          />
        ))}
      </ScrollView>
      <Modal animationType="fade" onRequestClose={() => setRequestMenuOpen(false)} transparent visible={requestMenuOpen}>
        <SafeAreaProvider><SafeScreen>
        <Pressable accessible={false} onPress={() => setRequestMenuOpen(false)} style={styles.modalBackdrop}>
          <Pressable accessible={false} accessibilityViewIsModal onPress={(event) => event.stopPropagation()} style={styles.requestSheet}>
            <View style={styles.sheetHeader}>
              <Text accessibilityRole="header" style={styles.sheetTitle}>New request</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close new request menu" onPress={() => setRequestMenuOpen(false)} style={styles.sheetClose}>
                <Ionicons accessible={false} color={colors.ink} name="close" size={22} />
              </Pressable>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled">
            {!tripCompleted ? <>
            <Pressable accessibilityRole="button" accessibilityLabel="New material request" onPress={() => { setRequestMenuOpen(false); router.push(`/trips/${encodeURIComponent(trip.name)}/requests/material-request` as never); }} style={styles.requestOption}>
              <View style={styles.requestIcon}><Ionicons color={colors.ink} name="cube-outline" size={22} /></View>
              <View style={styles.requestCopy}><Text style={styles.requestTitle}>New material request</Text></View>
              <Ionicons color={colors.muted} name="chevron-forward" size={20} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="New expense claim" onPress={() => { setRequestMenuOpen(false); router.push(`/trips/${encodeURIComponent(trip.name)}/requests/expense-claim` as never); }} style={styles.requestOption}>
              <View style={styles.requestIcon}><Ionicons color={colors.ink} name="receipt-outline" size={22} /></View>
              <View style={styles.requestCopy}><Text style={styles.requestTitle}>New expense claim</Text></View>
              <Ionicons color={colors.muted} name="chevron-forward" size={20} />
            </Pressable>
            </> : null}
            </ScrollView>
          </Pressable>
        </Pressable>
        </SafeScreen></SafeAreaProvider>
      </Modal>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.background, flex: 1 },
  header: { alignSelf: 'center', maxWidth: 720, paddingHorizontal: 20, paddingVertical: 8, width: '100%' },
  content: { alignSelf: 'center', maxWidth: 720, padding: 20, paddingBottom: 32, paddingTop: 8, width: '100%' },
  tripOverview: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 12, borderWidth: 1, padding: 12 },
  tripHeading: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' },
  vehicleIdentity: { alignItems: 'center', flexDirection: 'row', flexShrink: 1, gap: 8 },
  tripName: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 13, lineHeight: 20, marginTop: 4 },
  vehicle: { color: colors.ink, flexShrink: 1, fontFamily: 'Inter_700Bold', fontSize: 20 },
  departure: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 20, marginTop: 4 },
  overviewDetails: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8 },
  tripReference: { flexBasis: 120, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  sectionHeading: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', marginBottom: 8, marginTop: 8 },
  sectionTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 18 },
  mapButton: { alignItems: 'center', flexDirection: 'row', gap: 8, minHeight: 48, paddingHorizontal: 8 },
  mapButtonText: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 14 },
  primaryAction: { alignItems: 'center', backgroundColor: colors.primary, borderRadius: 8, flexDirection: 'row', gap: 8, justifyContent: 'center', marginTop: 16, minHeight: 52, padding: 12 },
  primaryActionText: { color: colors.surface, fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  actionDisabled: { opacity: 0.55 },
  actionError: { color: colors.danger, fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 18, marginTop: 10 },
  headerActions: { alignItems: 'stretch', flexDirection: 'row', gap: 8, marginTop: 8 },
  utilityButton: { alignItems: 'center', borderColor: colors.border, borderRadius: 8, borderWidth: 1, flex: 1, flexBasis: 0, gap: 4, justifyContent: 'center', minHeight: 56, minWidth: 0, paddingHorizontal: 4, paddingVertical: 8 },
  utilityButtonText: { alignSelf: 'stretch', color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 13, textAlign: 'center' },
  newRequestButton: { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
  newRequestButtonText: { color: colors.primary },
  incidentButton: { backgroundColor: colors.dangerSoft, borderColor: colors.dangerBorder },
  incidentButtonText: { color: colors.danger },
  modalBackdrop: { backgroundColor: 'rgba(9, 9, 11, 0.4)', flex: 1, justifyContent: 'flex-end' },
  requestSheet: { backgroundColor: colors.surface, borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: '85%', paddingHorizontal: 20, paddingBottom: 20 },
  sheetHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8 },
  sheetClose: { alignItems: 'center', justifyContent: 'center', minHeight: 48, minWidth: 48 },
  sheetTitle: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 20 },
  requestOption: { alignItems: 'center', borderTopColor: colors.divider, borderTopWidth: 1, flexDirection: 'row', minHeight: 56, paddingVertical: 12 },
  requestIcon: { alignItems: 'center', backgroundColor: colors.background, borderRadius: 12, height: 44, justifyContent: 'center', width: 44 },
  requestCopy: { flex: 1, marginLeft: 13 },
  requestTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
});
