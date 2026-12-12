import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import type { SavedDriverAction } from '../../offline/driver_request_repository';
import { requestStyles } from './components';

/** Saved locally is not ERP approval, fuel authorization, or incident resolution. */
export function DriverActionResult({ saved, fuel = false }: { saved: SavedDriverAction; fuel?: boolean }) {
  const completed = saved.status === 'Completed';
  const attention = saved.status === 'Needs Attention';
  const payload = saved.draft?.payload;
  const lines = Array.isArray(payload?.items) ? payload.items as { item_code?: string; qty?: number; schedule_date?: string }[] : [];
  return <View accessibilityLiveRegion="polite" style={requestStyles.success}>
    <Text style={requestStyles.successTitle}>{attention ? 'Needs Attention' : completed ? 'Synced' : 'Awaiting Sync'}</Text>
    <Text style={requestStyles.successReference}>{saved.operationId}</Text>
    {saved.draft?.occurredAt ? <Text style={requestStyles.successText}>Recorded: {saved.draft.occurredAt}</Text> : null}
    {payload?.description ? <Text style={requestStyles.successText}>{String(payload.incident_type || '')} · {String(payload.severity || '')}: {String(payload.description)}</Text> : null}
    {lines.map((line, index) => <Text key={index} style={requestStyles.successText}>{line.item_code} · {line.qty} · due {line.schedule_date}</Text>)}
    {payload?.fuel_item ? <Text style={requestStyles.successText}>{String(payload.fuel_item)} · {String(payload.approval_basis)}{payload.approval_basis === 'Full Tank' ? '' : ` · ${String(payload.value)}`} · {String(payload.destination)} · valid until {String(payload.valid_until)}</Text> : null}
    {saved.draft?.evidencePhotos?.length ? <Text style={requestStyles.successText}>{saved.draft.evidencePhotos.length} evidence photos saved with this action.</Text>
      : saved.draft?.photoUri ? <Text style={requestStyles.successText}>Evidence photo saved with this action.</Text> : null}
    <Text style={requestStyles.successText}>{attention
      ? 'Saved on this device, but the server could not accept it. Review the error in Sync Center. Do not submit a duplicate.'
      : completed ? 'Saved to the server. Follow progress in Requests or trip incident history.'
        : 'Saved on this device. Sign in online and sync to send it. Do not submit again.'}</Text>
    {saved.lastError ? <Text style={requestStyles.successText}>{saved.lastError}</Text> : null}
    {fuel ? <Text style={requestStyles.successText}>This is not a Fuel Authorization Card. Fuel can only be issued after approval.</Text> : null}
    <Pressable accessibilityRole="button" onPress={() => router.push('/sync-center')}><Text style={requestStyles.successText}>Open Sync Center →</Text></Pressable>
  </View>;
}
