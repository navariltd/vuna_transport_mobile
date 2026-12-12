// Restart this watcher on focus or connectivity changes. Cached work stays
// visible offline; a confirmed connection triggers an immediate server retry.
export function watchAssignedTrips(
  load: (refresh?: boolean) => Promise<string | void>,
  online: boolean,
) {
  let active = true;
  void load().then((source) => {
    if (active && online && source === 'cache') return load(true);
  }).catch(() => undefined);
  const timer = online ? setInterval(() => {
    if (active) void load(true).catch(() => undefined);
  }, 30000) : undefined;
  return () => {
    active = false;
    if (timer !== undefined) clearInterval(timer);
  };
}
