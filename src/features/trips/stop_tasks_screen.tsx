import { SafeScreen } from '../../shared/safe_screen';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { formatAddress, ScreenHeader, StateView } from './components';
import { StopActionCard, taskStyles as styles, useTaskFonts } from './task_components';
import { stopActions, stopActionPath, taskFinished } from './task_model';
import { loadStopWork } from './task_repository';
import { loadTransportProof } from '../../offline/transport_proof_repository';
import { colors, spacing } from '../../shared/theme';
import { useTripWorkRefresh } from '../../offline/use_trip_work_refresh';
import { useConnectivity } from '../../offline/connectivity';

export default function StopTasksScreen() {
  const { tripName, stopName, completed } = useLocalSearchParams<{ tripName: string; stopName: string; completed?: string }>();
  const [fontsLoaded] = useTaskFonts();
  const [work, setWork] = useState<Awaited<ReturnType<typeof loadStopWork>>>();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const { isOffline } = useConnectivity();
  const load = useCallback(async (refresh = false) => {
    try {
      setError('');
      const result = await loadStopWork(tripName, stopName, refresh);
      setWork(result);
      const actions = stopActions(result.stop, result.pending);
      if (actions.length === 1 && !completed && (result.source === 'server' || isOffline)) router.replace(stopActionPath(tripName, stopName, actions[0]) as never);
      void Promise.allSettled(actions.filter((task) => task.can_record_proof && task.task_type !== 'Customer Delivery' && !task.queued).map((task) => loadTransportProof(task.name)));
      return result.source;
    } catch (exception) { setError(exception instanceof Error ? exception.message : 'Could not load stop actions.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, [tripName, stopName, completed, isOffline]);
  useTripWorkRefresh(load, tripName);
  if (!fontsLoaded || loading) return <SafeScreen style={styles.screen}><StateView loading /></SafeScreen>;
  if (!work || error) return <SafeScreen style={styles.screen}><ScreenHeader back title="Stop actions" /><StateView error={error || 'Stop unavailable.'} onRetry={load} /></SafeScreen>;
  const actions = stopActions(work.stop, work.pending);
  const finished = actions.filter(taskFinished).length;
  const next = actions.find((task) => !taskFinished(task) && !task.queued && !task.blocked_reason);
  const percentage = actions.length ? Math.round(finished / actions.length * 100) : 0;
  return <SafeScreen style={styles.screen}><StatusBar style="dark" />
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(true); }} />}>
      <ScreenHeader back title="Stop actions" />
      <View style={overview.context}>
        <Text style={overview.party}>{work.stop.vuna_depot_names || work.stop.location_label || work.stop.customer || 'Delivery stop'}</Text>
        <Text style={overview.address}>{formatAddress(work.stop) || 'Address unavailable'}</Text>
      </View>
      {actions.length ? <View accessible accessibilityRole="progressbar" accessibilityLabel="Stop progress" accessibilityValue={{ min: 0, max: 100, now: percentage, text: `${finished} of ${actions.length} actions recorded` }} style={overview.progress}>
        <Text style={overview.progressText}>{finished} of {actions.length} recorded</Text>
        <View style={overview.track}><View style={[overview.fill, { width: `${percentage}%` }, finished === actions.length && overview.fillComplete]} /></View>
      </View> : null}
      <View style={overview.actions}>
        {actions.length ? actions.map((task, index) => <StopActionCard key={task.name} task={task} number={index + 1} current={task.name === next?.name} onPress={() => router.push(stopActionPath(tripName, stopName, task) as never)} />) : <StateView empty="No actions are assigned to this stop." />}
      </View>
      {actions.some((task) => task.queued) ? <View style={styles.notice}><Text style={styles.cardTitle}>Handover awaiting sync</Text><Text style={styles.muted}>Saved on this device. Stock is not posted until the server confirms it.</Text><Pressable style={styles.outline} onPress={() => router.push('/sync-center')}><Text style={styles.outlineText}>Open Sync Center</Text></Pressable></View> : null}
      {work.stop.unplanned_pickups_enabled || Boolean(work.stop.unplanned_collection_count) ? <Pressable style={[styles.outline, { marginTop: 24 }]} onPress={() => router.push(`/trips/${encodeURIComponent(tripName)}/collections/${encodeURIComponent(stopName)}` as never)}><Ionicons name="cube-outline" size={18} color={colors.ink} /><Text style={styles.outlineText}>{work.stop.unplanned_pickups_enabled ? 'Unplanned collections' : 'Collection history'}</Text></Pressable> : null}
    </ScrollView>
  </SafeScreen>;
}

const overview = StyleSheet.create({
  context: { marginTop: spacing.lg },
  party: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 20, lineHeight: 28 },
  address: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 14, lineHeight: 21, marginTop: 4 },
  progress: { marginTop: spacing.md },
  progressText: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 12, marginBottom: 8 },
  track: { height: 4, borderRadius: 4, backgroundColor: colors.divider, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 4, backgroundColor: colors.primary },
  fillComplete: { backgroundColor: colors.success },
  actions: { marginTop: spacing.lg },
});
