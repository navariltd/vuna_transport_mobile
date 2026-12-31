import { useCallback, useState } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ScreenHeader, StateView } from '../../../features/trips/components';
import { TripMap } from '../../../features/trips/trip_map';
import type { DeliveryTrip } from '../../../features/trips/types';
import { loadTripDetails } from '../../../offline/trip_repository';
import { SafeScreen } from '../../../shared/safe_screen';
import { colors } from '../../../shared/theme';

export default function TripMapScreen() {
  const router = useRouter();
  const { tripName, focusStop } = useLocalSearchParams<{ tripName: string; focusStop?: string }>();
  const [trip, setTrip] = useState<DeliveryTrip | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      if (!tripName) throw new Error('Choose a trip to view its map.');
      const result = await loadTripDetails(tripName);
      setTrip(result.data.trip);
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : 'Could not load the trip map.');
    } finally {
      setLoading(false);
    }
  }, [tripName]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const close = () => {
    if (router.canGoBack()) router.back();
    else if (tripName) router.replace({ pathname: '/trips/[tripName]', params: { tripName } } as never);
    else router.replace('/dashboard' as never);
  };
  return <SafeScreen style={{ flex: 1, backgroundColor: colors.background }}>
    <StatusBar style="dark" />
    {loading || error || !trip ? <>
      <ScreenHeader back title="Trip map" />
      <StateView loading={loading} error={error || undefined} onRetry={load} />
    </> : <TripMap tripName={trip.name} stops={trip.stops} activeStop={focusStop || trip.next_stop} fullscreen onClose={close} />}
  </SafeScreen>;
}
