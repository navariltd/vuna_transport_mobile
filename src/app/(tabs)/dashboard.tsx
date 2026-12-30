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
  const [message, setMessage] = useState('');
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
        setMessage('');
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

  if (!fontsLoaded) return <ActivityIndicator color={colors.primary} style={styles.loading} />;
  return <SafeScreen edges={['top', 'right', 'left']} style={styles.screen}>
    <StatusBar style="dark" />
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl colors={[colors.primary]} onRefresh={() => { setRefreshing(true); void loadProfile(true); }} refreshing={refreshing} tintColor={colors.primary} />}
    >
      <View style={styles.pageHeader}><Image source={require('../../../assets/icon.png')} style={styles.logo} /><Text style={styles.pageTitle}>Home</Text><SyncStatusPill /></View>
      {loading ? <DashboardSkeleton /> : <>
      <Text style={styles.greeting}>{driverName ? `Good day, ${driverName}.` : 'Good day.'}</Text>
      {message ? <View accessibilityLiveRegion="polite" style={styles.notice}>
        <Text style={styles.noticeText}>{message}</Text>
        <Pressable accessibilityRole="button" disabled={refreshing} onPress={() => { setRefreshing(true); void loadProfile(true); }} style={styles.retry}>
          <Text style={styles.retryText}>{refreshing ? 'Refreshing…' : 'Try again'}</Text>
        </Pressable>
      </View> : null}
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
          <Text accessibilityRole="header" style={styles.sectionTitle}>Active trips</Text>
          <Text style={styles.sectionCount}>{activeTrips.length}</Text>
        </View>
        {activeTrips.length
          ? activeTrips.map((trip, index) => <TripCard key={trip.name} trip={trip} featured={index === 0 && trip.status === 'In Transit'} />)
          : <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No active trips</Text>
            <Text style={styles.emptyText}>Your next assigned trip will appear here.</Text>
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
              <Text style={styles.completedTitle}>Completed trips</Text>
              <Text style={styles.sectionCount}>{completedTrips.length}</Text>
            </View>
            {!isSearching ? <Ionicons color={colors.muted} name={completedExpanded ? 'chevron-up' : 'chevron-down'} size={20} /> : null}
          </Pressable>
          {completedExpanded ? completedTrips.map((trip) => <TripCard key={trip.name} trip={trip} />) : null}
        </View> : null}
        </>}
      </> : !message ? <View style={styles.emptyCard}>
        <Ionicons accessible={false} color={colors.muted} name="car-outline" size={28} />
        <Text style={styles.emptyTitle}>No assigned trips yet</Text>
        <Text style={styles.emptyText}>Assigned trips will appear here. Pull down to refresh.</Text>
      </View> : null}
      </>}
    </ScrollView>
  </SafeScreen>;
}

function DashboardSkeleton() {
  return <View accessibilityLabel="Loading assigned trips" accessibilityRole="progressbar" style={styles.skeleton}>
    <View style={[styles.skeletonBlock, styles.skeletonGreeting]} />
    <View style={[styles.skeletonBlock, styles.skeletonSearch]} />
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

function TripCard({ trip, featured = false }: { trip: DeliveryTrip; featured?: boolean }) {
  const router = useRouter();
  return <Pressable accessibilityRole="button" accessibilityLabel={`Open trip ${trip.name}, ${trip.vehicle || 'vehicle not assigned'}, ${trip.status}`} onPress={() => router.push(`/trips/${encodeURIComponent(trip.name)}` as never)} style={({ pressed }) => [styles.tripCard, pressed && styles.pressedCard]}>
    <View style={styles.tripBody}>
      <View style={styles.vehicleRow}>
        <View style={styles.vehicleIdentity}>
          <Ionicons accessible={false} color={featured ? colors.primary : colors.muted} name="car-outline" size={20} />
          <Text style={styles.vehiclePlate}>{trip.vehicle || 'Vehicle not assigned'}</Text>
        </View>
        <StatusBadge status={trip.status} />
      </View>
      <Text style={styles.tripName}>{trip.name}</Text>
      {trip.departure_time ? <Text style={styles.tripTime}>Departure · {formatDateTime(trip.departure_time)}</Text> : null}
      <View style={styles.tripProgress}><TripProgress completed={trip.completed_stop_count || 0} total={trip.stop_count} showPercentage={false} /></View>
      <View style={styles.tripFooter}>
        <Text style={[styles.openTripText, featured && styles.featuredLink]}>{trip.status === 'In Transit' ? 'Continue' : 'Open trip'}</Text>
        <Ionicons accessible={false} color={featured ? colors.primary : colors.ink} name="arrow-forward" size={20} />
      </View>
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  loading: { backgroundColor: colors.background, flex: 1 },
  screen: { backgroundColor: colors.background, flex: 1 },
  content: { alignSelf: 'center', flexGrow: 1, maxWidth: 720, padding: 20, paddingTop: 12, paddingBottom: 32, width: '100%' },
  pageHeader: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, minHeight: 48 },
  logo: { borderRadius: 8, height: 32, width: 32 },
  pageTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 18 },
  skeleton: { paddingTop: 12 },
  skeletonBlock: { backgroundColor: colors.divider, borderRadius: 7 },
  skeletonGreeting: { height: 22, width: '72%' },
  skeletonSearch: { height: 48, marginTop: 12, width: '100%' },
  skeletonSectionTitle: { height: 20, marginTop: 16, width: 150 },
  skeletonCard: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 12, borderWidth: 1, marginTop: 8, padding: 12 },
  skeletonVehicle: { height: 23, width: '54%' },
  skeletonVehicleShort: { height: 23, width: '42%' },
  skeletonReference: { height: 14, marginTop: 8, width: '68%' },
  skeletonProgress: { height: 6, marginTop: 12, width: '100%' },
  greeting: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 15, lineHeight: 22, marginTop: 12 },
  notice: { backgroundColor: colors.warningSoft, borderRadius: 12, marginTop: 16, padding: 16 },
  noticeText: { color: colors.warning, fontFamily: 'Inter_400Regular', fontSize: 14, lineHeight: 21 },
  retry: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: 48 },
  retryText: { color: colors.warning, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  searchBar: { alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 8, borderWidth: 1, flexDirection: 'row', gap: 8, marginTop: 12, minHeight: 48, paddingLeft: 12, paddingRight: 4 },
  searchInput: { color: colors.ink, flex: 1, fontFamily: 'Inter_400Regular', fontSize: 15, minWidth: 0, paddingVertical: 14 },
  clearSearch: { alignItems: 'center', justifyContent: 'center', minHeight: 44, minWidth: 44 },
  searchSummary: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 13, marginTop: 10 },
  sectionHeader: { alignItems: 'center', flexDirection: 'row', gap: 8, marginTop: 16 },
  sectionTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 16 },
  sectionCount: { backgroundColor: colors.divider, borderRadius: 12, color: colors.muted, fontFamily: 'Inter_600SemiBold', fontSize: 12, minWidth: 24, overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 3, textAlign: 'center' },
  completedSection: { borderTopColor: colors.border, borderTopWidth: 1, marginTop: 20, paddingTop: 4 },
  completedHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', minHeight: 50, paddingVertical: 8 },
  completedTitleRow: { alignItems: 'center', flexDirection: 'row', flexShrink: 1, flexWrap: 'wrap', gap: 8 },
  completedTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 16 },
  emptyCard: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 12, borderWidth: 1, gap: 8, marginTop: 16, padding: 20 },
  emptyTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  emptyText: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 14, lineHeight: 21 },
  tripCard: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 12, borderWidth: 1, marginTop: 8, padding: 12 },
  pressedCard: { backgroundColor: colors.primarySoft },
  tripBody: { minWidth: 0 },
  vehicleRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' },
  vehicleIdentity: { alignItems: 'center', flexDirection: 'row', flexShrink: 1, gap: 8 },
  vehiclePlate: { color: colors.ink, flexShrink: 1, fontFamily: 'Inter_700Bold', fontSize: 20 },
  tripName: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 13, lineHeight: 20, marginTop: 4 },
  tripTime: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 20, marginTop: 4 },
  tripProgress: { marginTop: 12 },
  tripFooter: { alignItems: 'center', flexDirection: 'row', gap: 8, justifyContent: 'space-between', marginTop: 8, minHeight: 32 },
  openTripText: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  featuredLink: { color: colors.primary },
});
