import { SafeScreen } from '../../shared/safe_screen';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { StatusBadge, TripProgress, formatDateTime } from '../../features/trips/components';
import { searchAssignedTrips } from '../../features/trips/trip_search';
import type { DeliveryTrip } from '../../features/trips/types';
import { SyncStatusPill } from '../../offline/components';
import { useConnectivity } from '../../offline/connectivity';
import { watchAssignedTrips } from '../../offline/home_refresh';
import { loadAssignedTrips } from '../../offline/trip_repository';
import { colors } from '../../shared/theme';
import { getOnboardingRecord } from '../../storage/onboarding';

export default function DashboardScreen() {
  const router = useRouter();
  const { isOffline, isResolved } = useConnectivity();
  const [fontsLoaded] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  const [driverName, setDriverName] = useState('');
  const [message, setMessage] = useState('Your assigned trips will appear here.');
  const [trips, setTrips] = useState<DeliveryTrip[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showCompleted, setShowCompleted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadProfile = useCallback(async (refresh = false) => {
    try {
      const record = await getOnboardingRecord();
      if (!record) return router.replace('/');
      const loaded = await loadAssignedTrips(record.installationId, record.deviceIdentifier, refresh);
      const result = loaded.data;
      if (result.linked && result.driver) {
        setDriverName(result.driver.full_name);
        setTrips(result.trips || []);
        setMessage(result.trips?.length ? '' : 'Your assigned trips will appear here.');
      } else {
        setMessage('Your driver profile is not linked to this account. Please contact your administrator.');
      }
      return loaded.source;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not load your work profile.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [router]);

  useFocusEffect(useCallback(() => watchAssignedTrips(loadProfile, isResolved && !isOffline),
    [loadProfile, isResolved, isOffline]));

  const { activeTrips, completedTrips, isSearching } = searchAssignedTrips(trips, searchQuery);
  const resultCount = activeTrips.length + completedTrips.length;
  const completedExpanded = isSearching || showCompleted;

  if (!fontsLoaded) return <ActivityIndicator color="#111111" style={styles.loading} />;
  return <SafeScreen edges={['top', 'right', 'left']} style={styles.screen}>
    <StatusBar style="dark" />
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl colors={["#111111"]} onRefresh={() => { setRefreshing(true); void loadProfile(true); }} refreshing={refreshing} tintColor="#111111" />}
    >
      <View style={styles.pageHeader}><Image source={require('../../../assets/icon.png')} style={styles.logo} /><Text style={styles.pageTitle}>Home</Text><SyncStatusPill /></View>
      {loading ? <DashboardSkeleton /> : <>
      <Text style={styles.greeting}>{driverName ? `Good day, ${driverName}.` : 'Good day.'}</Text>
      {message ? <Text style={styles.subtitle}>{message}</Text> : null}
      {trips.length ? <>
        <View style={styles.searchBar}>
          <Ionicons accessible={false} color={colors.muted} name="search-outline" size={20} />
          <TextInput
            accessibilityLabel="Search trips by trip number or vehicle registration"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect={false}
            onChangeText={setSearchQuery}
            placeholder="Search trip or vehicle"
            placeholderTextColor={colors.muted}
            returnKeyType="search"
            style={styles.searchInput}
            value={searchQuery}
          />
          {searchQuery.length ? <Pressable
            accessibilityLabel="Clear trip search"
            accessibilityRole="button"
            onPress={() => setSearchQuery('')}
            style={styles.clearSearch}
          >
            <Ionicons accessible={false} color={colors.muted} name="close-circle" size={21} />
          </Pressable> : null}
        </View>
        {isSearching ? <Text accessibilityLiveRegion="polite" style={styles.searchSummary}>
          {resultCount} {resultCount === 1 ? 'trip' : 'trips'} found
        </Text> : null}
        {isSearching && !resultCount ? <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No matching trips</Text>
          <Text style={styles.emptyText}>Try a different trip number or vehicle registration.</Text>
        </View> : <>
        {activeTrips.length || !isSearching ? <>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Active deliveries</Text>
          <Text style={styles.sectionCount}>{activeTrips.length}</Text>
        </View>
        {activeTrips.length
          ? activeTrips.map((trip) => <TripCard key={trip.name} trip={trip} />)
          : <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No active deliveries</Text>
            <Text style={styles.emptyText}>Your scheduled and in-progress trips will appear here.</Text>
          </View>}
        </> : null}
        {completedTrips.length ? <View style={styles.completedSection}>
          <Pressable
            accessibilityRole={isSearching ? 'header' : 'button'}
            accessibilityState={isSearching ? undefined : { expanded: completedExpanded }}
            onPress={isSearching ? undefined : () => setShowCompleted((visible) => !visible)}
            style={styles.completedHeader}
          >
            <View style={styles.completedTitleRow}>
              <Text style={styles.completedTitle}>Completed deliveries</Text>
              <Text style={styles.sectionCount}>{completedTrips.length}</Text>
            </View>
            {!isSearching ? <Ionicons color={colors.muted} name={completedExpanded ? 'chevron-up' : 'chevron-down'} size={20} /> : null}
          </Pressable>
          {completedExpanded ? completedTrips.map((trip) => <TripCard key={trip.name} trip={trip} />) : null}
        </View> : null}
        </>}
      </> : <View style={styles.emptyCard}>
        <Text style={styles.emptyTitle}>No assigned trips yet</Text>
        <Text style={styles.emptyText}>When a Delivery Trip is assigned to you, its stops and delivery actions will be available here.</Text>
      </View>}
      </>}
    </ScrollView>
  </SafeScreen>;
}

function DashboardSkeleton() {
  return <View accessibilityLabel="Loading assigned trips" accessibilityRole="progressbar" style={styles.skeleton}>
    <View style={[styles.skeletonBlock, styles.skeletonGreeting]} />
    <View style={[styles.skeletonBlock, styles.skeletonSubtitle]} />
    <View style={[styles.skeletonBlock, styles.skeletonSectionTitle]} />
    <View style={styles.skeletonCard}>
      <View style={[styles.skeletonBlock, styles.skeletonVehicle]} />
      <View style={[styles.skeletonBlock, styles.skeletonReference]} />
      <View style={[styles.skeletonBlock, styles.skeletonProgress]} />
    </View>
    <View style={styles.skeletonCard}>
      <View style={[styles.skeletonBlock, styles.skeletonVehicleShort]} />
      <View style={[styles.skeletonBlock, styles.skeletonReference]} />
      <View style={[styles.skeletonBlock, styles.skeletonProgress]} />
    </View>
  </View>;
}

function TripCard({ trip }: { trip: DeliveryTrip }) {
  const router = useRouter();
  return <Pressable onPress={() => router.push(`/trips/${encodeURIComponent(trip.name)}` as never)} style={styles.tripCard}>
    <View style={styles.tripBody}>
      <View style={styles.vehicleRow}>
        <Text numberOfLines={1} style={styles.vehiclePlate}>{trip.vehicle || 'Vehicle not assigned'}</Text>
        <Text style={styles.stopCount}>{trip.stop_count} {trip.stop_count === 1 ? 'stop' : 'stops'}</Text>
      </View>
      <View style={styles.tripReferenceRow}>
        <Text numberOfLines={1} style={styles.tripName}>{trip.name}</Text>
        <StatusBadge status={trip.status} />
      </View>
      {trip.departure_time ? <Text style={styles.tripTime}>Departure {formatDateTime(trip.departure_time)}</Text> : null}
      <View style={styles.tripProgress}><TripProgress completed={trip.completed_stop_count || 0} total={trip.stop_count} /></View>
    </View>
    <Ionicons color={colors.faint} name="chevron-forward" size={22} />
  </Pressable>;
}

const styles = StyleSheet.create({
  loading: { backgroundColor: '#F7F7F5', flex: 1 },
  screen: { backgroundColor: '#F7F7F5', flex: 1 },
  content: { flexGrow: 1, padding: 28, paddingTop: 16 },
  pageHeader: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  logo: { borderRadius: 7, height: 28, width: 28 },
  pageTitle: { color: '#111111', fontFamily: 'Inter_700Bold', fontSize: 20 },
  skeleton: { paddingTop: 30 },
  skeletonBlock: { backgroundColor: colors.divider, borderRadius: 7 },
  skeletonGreeting: { height: 35, width: '72%' },
  skeletonSubtitle: { height: 16, marginTop: 18, width: '58%' },
  skeletonSectionTitle: { height: 20, marginTop: 34, width: 150 },
  skeletonCard: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 16, borderWidth: 1, marginTop: 18, padding: 18 },
  skeletonVehicle: { height: 23, width: '54%' },
  skeletonVehicleShort: { height: 23, width: '42%' },
  skeletonReference: { height: 14, marginTop: 14, width: '68%' },
  skeletonProgress: { height: 6, marginTop: 22, width: '100%' },
  greeting: { color: '#111111', fontFamily: 'Inter_700Bold', fontSize: 32, lineHeight: 39, marginTop: 28 },
  subtitle: { color: '#6B6B6B', fontFamily: 'Inter_400Regular', fontSize: 16, lineHeight: 24, marginTop: 16 },
  searchBar: { alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 12, borderWidth: 1, flexDirection: 'row', gap: 10, marginTop: 24, minHeight: 52, paddingLeft: 14, paddingRight: 4 },
  searchInput: { color: colors.ink, flex: 1, fontFamily: 'Inter_400Regular', fontSize: 15, minWidth: 0, paddingVertical: 14 },
  clearSearch: { alignItems: 'center', justifyContent: 'center', minHeight: 44, minWidth: 44 },
  searchSummary: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 13, marginTop: 10 },
  sectionHeader: { alignItems: 'center', flexDirection: 'row', gap: 8, marginTop: 30 },
  sectionTitle: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 18 },
  sectionCount: { backgroundColor: colors.divider, borderRadius: 12, color: colors.muted, fontFamily: 'Inter_600SemiBold', fontSize: 12, minWidth: 24, overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 3, textAlign: 'center' },
  completedSection: { borderTopColor: colors.border, borderTopWidth: 1, marginTop: 30, paddingTop: 6 },
  completedHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', minHeight: 50, paddingVertical: 8 },
  completedTitleRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  completedTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 16 },
  emptyCard: { backgroundColor: '#FFFFFF', borderColor: '#D9D9D4', borderRadius: 16, borderWidth: 1, marginTop: 32, padding: 20 },
  emptyTitle: { color: '#111111', fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  emptyText: { color: '#6B6B6B', fontFamily: 'Inter_400Regular', fontSize: 14, lineHeight: 21, marginTop: 10 },
  tripCard: { alignItems: 'center', backgroundColor: '#FFFFFF', borderColor: '#D9D9D4', borderRadius: 16, borderWidth: 1, flexDirection: 'row', gap: 12, marginTop: 18, padding: 18 },
  tripBody: { flex: 1 },
  vehicleRow: { alignItems: 'center', flexDirection: 'row', gap: 9 },
  vehiclePlate: { color: colors.ink, flexShrink: 1, fontFamily: 'Inter_700Bold', fontSize: 20 },
  stopCount: { backgroundColor: colors.divider, borderRadius: 12, color: colors.muted, fontFamily: 'Inter_600SemiBold', fontSize: 11, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 4 },
  tripReferenceRow: { alignItems: 'center', flexDirection: 'row', gap: 8, marginTop: 9 },
  tripName: { color: '#111111', flex: 1, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  tripTime: { color: '#6B6B6B', fontFamily: 'Inter_400Regular', fontSize: 13, marginTop: 6 },
  tripProgress: { marginTop: 16 },
});
