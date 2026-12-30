import { subscribeToAssignments } from './assignment_events';

export function watchTripWork(load: (refresh?: boolean) => Promise<string | void>, online: boolean, tripName?: string) {
  let active = true;
  let running = true;
  let again = false;
  const refresh = async () => {
    if (!active || !online) return;
    if (running) { again = true; return; }
    running = true;
    try {
      do { again = false; await load(true); } while (active && again);
    } catch { /* Screens report errors; cached work remains available. */ }
    finally { running = false; }
  };
  // Render downloaded work first, then check assignment changes online.
  void load().then((source) => { again = again || source !== 'server'; }).catch(() => undefined).finally(() => {
    running = false;
    if (again) void refresh();
  });
  const unsubscribe = online ? subscribeToAssignments(() => { void refresh(); }, tripName) : undefined;
  const timer = online ? setInterval(() => { void refresh(); }, 30000) : undefined;
  return {
    refresh: () => { void refresh(); },
    stop: () => { active = false; unsubscribe?.(); if (timer !== undefined) clearInterval(timer); },
  };
}
