import { io, type Socket } from 'socket.io-client';
import { callMobileMethod, getSession, subscribeToSessionChange, type MobileSession } from '../auth/session';
import { getOnboardingRecord } from '../storage/onboarding';

type Configuration = { site_name: string; port?: number | null };

export function assignmentConnection(siteUrl: string, config: Configuration, sid: string) {
  const site = new URL(siteUrl);
  const host = new URL(site.origin);
  // Bench development serves realtime separately. Production uses its proxy.
  if (site.protocol === 'http:' && config.port) host.port = String(config.port);
  return {
    url: `${host.origin}/${encodeURIComponent(config.site_name)}`,
    options: {
      transports: ['websocket'], forceNew: true, autoConnect: false,
      reconnectionAttempts: 3, timeout: 10000,
      extraHeaders: { Cookie: `sid=${sid}`, Origin: host.origin, 'X-Frappe-Site-Name': config.site_name },
    },
  };
}

/** Hints only: every actual work download still checks the registered device. */
export function subscribeToAssignments(onChanged: () => void, tripName?: string) {
  let active = true;
  let generation = 0;
  let socket: Socket | undefined;
  let identity = '';
  const connect = async (session: MobileSession | null) => {
    const nextIdentity = session ? JSON.stringify([session.siteUrl, session.user, session.sid]) : '';
    if (!active || nextIdentity === identity) return;
    identity = nextIdentity;
    const version = ++generation;
    socket?.disconnect();
    socket = undefined;
    if (!session) return;
    try {
      const device = await getOnboardingRecord();
      if (!device || device.siteUrl !== session.siteUrl) return;
      const config: Configuration = await callMobileMethod('vuna_transport.api.get_mobile_realtime_configuration', {
        installation_id: device.installationId, device_identifier: device.deviceIdentifier,
      }, 'Realtime updates are unavailable.');
      const current = await getSession();
      if (!active || version !== generation || !current || current.sid !== session.sid || current.siteUrl !== session.siteUrl || current.user !== session.user) return;
      const connection = assignmentConnection(session.siteUrl, config, session.sid);
      socket = io(connection.url, connection.options);
      const changed = () => { if (active && version === generation) onChanged(); };
      socket.on('connect', changed); // Catch events missed while disconnected.
      socket.on('transport_assignment_changed', (event: unknown) => {
        if (!event || typeof event !== 'object' || !('trip_name' in event) || typeof event.trip_name !== 'string') return;
        if (!tripName || event.trip_name === tripName) changed();
      });
      socket.connect();
    } catch { /* Focus, reconnect and timed refresh remain available. */ }
  };
  const unsubscribe = subscribeToSessionChange((session) => { void connect(session); });
  // Register first so a late initial read cannot revive an old session.
  const initialGeneration = generation;
  void getSession().then((session) => { if (active && generation === initialGeneration) return connect(session); }).catch(() => undefined);
  return () => { active = false; generation += 1; unsubscribe(); socket?.disconnect(); };
}
