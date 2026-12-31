import { useCallback } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useConnectivity } from './connectivity';
import { watchTripWork } from './trip_work_refresh';

export function useTripWorkRefresh(load: (refresh?: boolean) => Promise<string | void>, tripName?: string) {
  const { isResolved, isOffline } = useConnectivity();
  useFocusEffect(useCallback(() => {
    let watcher = watchTripWork(load, isResolved && !isOffline && AppState.currentState !== 'background', tripName);
    const subscription = AppState.addEventListener('change', (state) => {
      watcher.stop();
      if (state === 'active') watcher = watchTripWork(load, isResolved && !isOffline, tripName);
    });
    return () => { watcher.stop(); subscription.remove(); };
  }, [load, tripName, isResolved, isOffline]));
}
