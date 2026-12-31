import { getSession, isConnectivityFailure } from '../auth/session';
import { getDriverOfflineActionSetup } from '../features/requests/api';
import type { MaterialRequestItemOption, MobileRequestSetup } from '../features/requests/types';
import { getTripIncidents } from '../features/trips/api';
import type { MobileTripIncidents } from '../features/trips/types';
import { captureDeviceLocation } from '../shared/device_location';
import { getCachedValue, getOfflineScope, setCachedValue } from './cache';
import { persistPODPhoto, removePODPhoto } from './files';
import { enqueueOfflineOperation, getActiveOfflineOperation, getOfflineOperation, type OfflineOperationStatus } from './outbox';
import { synchronizeOfflineOperation } from './sync';
import type { EvidencePhoto, ServerEvidence } from '../features/evidence/types';
import { persistEvidencePhotos, removeEvidencePhotos } from './evidence';

export type DriverActionType = 'report_incident' | 'create_material_request';
export type DriverActionPayload = {
  server_result?: { doctype?: string; name?: string; status?: string; evidence?: ServerEvidence[] };
  tripName: string;
  occurredAt: string;
  payload: Record<string, unknown>;
  photoUri?: string;
  photoFilename?: string;
  evidencePhotos?: EvidencePhoto[];
};
export type SavedDriverAction = { operationId: string; status: OfflineOperationStatus; lastError?: string; draft?: DriverActionPayload };
export type MaterialActionOptions = { setup: MobileRequestSetup; items: MaterialRequestItemOption[]; incomplete: boolean; policy: { offline_allowed: boolean; purposes: ('Purchase' | 'Material Issue')[]; max_items: number } };
export const DRIVER_CHOICES_NOTE = 'Choices downloaded for this trip only. Sync online to refresh; the server rechecks permissions before posting.';

const namespace = 'driver-action-options';

/** Download scoped authorized choices, never an arbitrary inventory search. */
export async function downloadDriverActionOptions(tripName: string, expectedScope: string | null): Promise<string[]> {
  await assertOwner(expectedScope);
  if (!await getSession()) throw new Error('Sign in online to download request options.');
  const warnings: string[] = [];
  const results = await Promise.allSettled([
    (async () => {
      const data = await getTripIncidents(tripName);
      await setCachedValue(namespace, `incidents:${tripName}`, data, expectedScope);
    })(),
    (async () => {
      const options = await downloadMaterialOptions(tripName, expectedScope);
      const { setup, policy } = options;
      if (setup.permissions.material_request && options.incomplete) warnings.push(policy.offline_allowed
        ? 'Material requests use only the downloaded authorized items.'
        : 'Material requests are unavailable offline because their required options are not available.');
    })(),
  ]);
  const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failed) throw failed.reason;
  return warnings;
}

function boundedItems(items: MaterialRequestItemOption[], limit = 20) {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (!item.name || !item.stock_uom || seen.has(item.name)) return false;
    seen.add(item.name);
    return true;
  }).slice(0, limit).map(({ name, item_name, stock_uom }) => ({ name, item_name, stock_uom }));
}

async function downloaded<T>(key: string): Promise<T> {
  const scope = await getOfflineScope();
  const saved = await getCachedValue<T>(namespace, key);
  await assertOwner(scope);
  if (!saved) throw new Error('These options have not been downloaded. Sign in online and sync this trip, then try again.');
  return saved.value;
}

export function loadDriverIncidents(tripName: string, refresh = false) {
  const key = `incidents:${tripName}`;
  return refresh ? refreshDownloaded(key, async (scope) => {
    const data = await getTripIncidents(tripName);
    await assertOwner(scope);
    await setCachedValue(namespace, key, data, scope);
    return data;
  }) : downloaded<MobileTripIncidents>(key);
}
async function downloadMaterialOptions(tripName: string, expectedScope: string | null): Promise<MaterialActionOptions> {
  await assertOwner(expectedScope);
  const result = await getDriverOfflineActionSetup(tripName);
  await assertOwner(expectedScope);
  if (result.version !== 1 || result.trip.name !== tripName) throw new Error('Unsupported or mismatched driver action options. Update the app and try again.');
  const options: MaterialActionOptions = {
    setup: result.request_setup,
    items: result.material_items_complete || result.material_items_partial ? boundedItems(result.material_items, 1000) : [],
    incomplete: !result.material_items_complete,
    policy: result.policy.material_request,
  };
  await setCachedValue(namespace, `material:${tripName}`, options, expectedScope);
  await assertOwner(expectedScope);
  return options;
}

export async function loadDriverMaterialOptions(tripName: string, refresh = false): Promise<MaterialActionOptions> {
  if (!refresh) return downloaded<MaterialActionOptions>(`material:${tripName}`);
  return refreshDownloaded(`material:${tripName}`, (scope) => downloadMaterialOptions(tripName, scope));
}

async function refreshDownloaded<T>(key: string, loader: (scope: string | null) => Promise<T>): Promise<T> {
  const scope = await getOfflineScope();
  await assertOwner(scope);
  if (!await getSession()) { await assertOwner(scope); return downloaded<T>(key); }
  await assertOwner(scope);
  try {
    const result = await loader(scope);
    await assertOwner(scope);
    return result;
  } catch (error) {
    await assertOwner(scope);
    // Only a connection failure can use old choices. Never hide revoked access
    // or a server validation error by silently falling back to cached authority.
    if (!isConnectivityFailure(error)) throw error;
    const cached = await getCachedValue<T>(namespace, key);
    await assertOwner(scope);
    if (!cached) throw error;
    return cached.value;
  }
}
export async function pendingDriverAction(type: DriverActionType, tripName: string): Promise<SavedDriverAction | null> {
  const operation = await getActiveOfflineOperation(type, tripName);
  return operation ? { operationId: operation.operationId, status: operation.status, lastError: operation.lastError, draft: operation.payload as DriverActionPayload } : null;
}

/** Scoped, immutable review. Never turn an invalid review link into a new submission form. */
export async function reviewDriverAction(operationId: string, type: DriverActionType, tripName: string): Promise<SavedDriverAction> {
  const operation = await getOfflineOperation(operationId);
  if (!operation || operation.operationType !== type || operation.payload.tripName !== tripName) throw new Error('This saved action is unavailable for this trip and account. Open Sync Center to review it.');
  return { operationId, status: operation.status, lastError: operation.lastError, draft: operation.payload as DriverActionPayload };
}

async function assertOwner(expectedScope: string | null) {
  if (!expectedScope || await getOfflineScope() !== expectedScope) {
    throw new Error('Your signed-in account changed or saved workspace is locked. Unlock the original account before continuing.');
  }
}

/** One active form per trip/action, including simultaneous taps and revisits. Completed actions do not block a new form. */
const saving = new Map<string, Promise<SavedDriverAction>>();
export async function saveDriverAction(
  type: DriverActionType,
  tripName: string,
  payload: Record<string, unknown>,
  photo?: EvidencePhoto[] | { uri: string; filename: string } | null,
): Promise<SavedDriverAction> {
  const scope = await getOfflineScope();
  await assertOwner(scope);
  const key = `${scope}:${type}:${tripName}`;
  const running = saving.get(key);
  if (running) return running;
  const promise = queueAndSync(type, tripName, payload, photo, scope);
  saving.set(key, promise);
  try { return await promise; }
  finally { if (saving.get(key) === promise) saving.delete(key); }
}

async function queueAndSync(
  type: DriverActionType, tripName: string, payload: Record<string, unknown>,
  photo: EvidencePhoto[] | { uri: string; filename: string } | null | undefined, scope: string | null,
): Promise<SavedDriverAction> {
  const active = await pendingDriverAction(type, tripName);
  if (active) return active;
  // Validate against only this owner's downloaded choices; never accept an arbitrary item code.
  if (type === 'report_incident') {
    const options = await loadDriverIncidents(tripName);
    if (!options.incident_types.includes(String(payload.incident_type)) || !options.severities.includes(String(payload.severity)) || !String(payload.description || '').trim()) {
      throw new Error('Select a downloaded incident type and severity, and describe what happened.');
    }
  } else {
    const { setup, items, policy } = await loadDriverMaterialOptions(tripName);
    const lines = payload.items as { item_code: string; qty: number; schedule_date: string }[] | undefined;
    if (!setup.permissions.material_request || !policy.offline_allowed) throw new Error('Your account cannot create Material Requests.');
    if (!lines?.length || lines.length > Math.min(20, policy.max_items) || lines.some((line) => !items.some((item) => item.name === line.item_code) || !Number.isFinite(line.qty) || line.qty <= 0 || !validDate(line.schedule_date))) {
      throw new Error('Use downloaded items, positive finite quantities, and valid due dates.');
    }
    if (!policy.purposes.includes(payload.purpose as 'Purchase' | 'Material Issue')) throw new Error('Select Purchase or Material Issue.');
    if (payload.warehouse && !setup.warehouses.some((row) => row.name === payload.warehouse)) throw new Error('Select a downloaded source warehouse.');
  }
  const occurredAt = new Date().toISOString();
  const evidence = payload.device_location ?? await captureDeviceLocation();
  await assertOwner(scope);
  let photoUri: string | undefined;
  let evidencePhotos: EvidencePhoto[] = [];
  let operationId: string;
  try {
    if (Array.isArray(photo)) evidencePhotos = await persistEvidencePhotos(photo);
    else if (photo) photoUri = await persistPODPhoto(photo.uri, photo.filename);
    await assertOwner(scope);
    operationId = await enqueueOfflineOperation(type, tripName, {
      tripName, occurredAt,
      // request_id is assigned from operationId by the sync handler, never a new UUID on retry.
      payload: { ...payload, occurred_at: occurredAt, device_location: evidence },
      ...(photoUri && photo && !Array.isArray(photo) ? { photoUri, photoFilename: photo.filename } : {}),
      ...(evidencePhotos.length ? { evidencePhotos } : {}),
    } satisfies DriverActionPayload);
  } catch (error) {
    if (photoUri) { try { removePODPhoto(photoUri); } catch { /* Do not hide the save failure. */ } }
    removeEvidencePhotos(evidencePhotos);
    throw error;
  }
  // Once enqueued, every network/auth/validation/dependency failure is a saved result, not a failed form.
  try { await synchronizeOfflineOperation(operationId); }
  catch { /* Sync owns Failed / Pending / Needs Attention, including DeferredSyncError. */ }
  let operation;
  try { operation = await getOfflineOperation(operationId); } catch { /* A saved action must remain saved even if status lookup fails. */ }
  return { operationId, status: operation?.status || 'Pending', lastError: operation?.lastError, draft: operation?.payload as DriverActionPayload | undefined };
}

export function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
