import { Ionicons } from '@expo/vector-icons';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, BackHandler, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { RequestScreen, SubmitButton } from '../../../features/requests/components';
import { IncidentChoiceDialog } from '../../../features/requests/incident_choice_dialog';
import { resolveTripIncident } from '../../../features/trips/api';
import type { MobileTripIncidents, VehicleIncidentSummary } from '../../../features/trips/types';
import { colors, radius, spacing } from '../../../shared/theme';
import { getSession } from '../../../auth/session';
import { useConnectivity } from '../../../offline/connectivity';
import { loadDriverIncidents, pendingDriverAction, reviewDriverAction, saveDriverAction, type SavedDriverAction } from '../../../offline/driver_request_repository';
import { normalizeEvidencePhotos } from '../../../offline/evidence';
import { SubmittedEvidence } from '../../../features/proof-of-delivery/submitted_evidence';
import { IncidentEvidenceReview, IncidentPhotoPicker, type IncidentPhoto } from '../../../features/requests/incident_photo';


export default function TripIncidentsScreen() {
  const { tripName, operationId } = useLocalSearchParams<{ tripName: string; operationId?: string }>();
  const [fontsLoaded] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  const [data, setData] = useState<MobileTripIncidents | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [incidentType, setIncidentType] = useState('');
  const [severity, setSeverity] = useState('Medium');
  const [description, setDescription] = useState('');
  const [vehicleImmobilized, setVehicleImmobilized] = useState(false);
  const [cargoAffected, setCargoAffected] = useState(false);
  const [driverAffected, setDriverAffected] = useState(false);
  const { isOffline } = useConnectivity();
  const submitInFlight = useRef(false);
  const photoBusyRef = useRef(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photos, setPhotos] = useState<IncidentPhoto[]>([]);
  const [saved, setSaved] = useState<SavedDriverAction | null>(null);
  const [choosing, setChoosing] = useState<'type' | 'severity' | null>(null);
  const [resolving, setResolving] = useState<VehicleIncidentSummary | null>(null);
  const [resolution, setResolution] = useState('');

  const load = useCallback(async (refresh = false) => {
    if (!tripName) return;
    try {
      setError('');
      setSaved(operationId ? await reviewDriverAction(operationId, 'report_incident', tripName) : await pendingDriverAction('report_incident', tripName));
      setData(await loadDriverIncidents(tripName, refresh));
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : 'Could not load Vehicle Incidents.');
    } finally {
      setLoading(false);
    }
  }, [tripName, operationId]);

  useEffect(() => { void load(); }, [load]);
  const closeEditor = useCallback(() => {
    if (submitInFlight.current || photoBusyRef.current) return;
    const close = () => {
      setChoosing(null); setShowForm(false); setResolving(null); setError('');
      setPhotos([]); setIncidentType(''); setSeverity('Medium'); setDescription('');
      setVehicleImmobilized(false); setCargoAffected(false); setDriverAffected(false);
    };
    if ((showForm && (incidentType || description.trim() || photos.length || vehicleImmobilized || cargoAffected || driverAffected)) || (resolving && resolution.trim())) {
      Alert.alert('Discard changes?', 'These changes have not been submitted.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: close }]);
    } else close();
  }, [showForm, resolving, resolution, incidentType, description, photos, vehicleImmobilized, cargoAffected, driverAffected]);
  useEffect(() => {
    if (!showForm && !resolving) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { closeEditor(); return true; });
    return () => back.remove();
  }, [showForm, resolving, closeEditor]);

  const submitIncident = async () => {
    if (!tripName || operationId || submitInFlight.current || photoBusyRef.current || saved) return;
    if (!incidentType) return setError('Select what happened.');
    if (!data?.incident_types.includes(incidentType) || !data.severities.includes(severity)) return setError('Select an available incident type and severity.');
    if (!description.trim()) return setError('Describe what happened.');
    submitInFlight.current = true;
    setSubmitting(true);
    setError('');
    try {
      setSaved(await saveDriverAction('report_incident', tripName, {
        cargo_affected: cargoAffected,
        description,
        driver_affected: driverAffected,
        incident_type: incidentType,
        severity,
        vehicle_immobilized: vehicleImmobilized,
      }, photos));
      setPhotos([]);
      setShowForm(false);
      setIncidentType('');
      setSeverity('Medium');
      setDescription('');
      setVehicleImmobilized(false);
      setCargoAffected(false);
      setDriverAffected(false);

    } catch (exception) {
      setError(exception instanceof Error ? exception.message : 'Could not report the Vehicle Incident.');
    } finally {
      submitInFlight.current = false;
      setSubmitting(false);
    }
  };

  const submitResolution = async () => {
    if (!tripName || !resolving || submitInFlight.current) return;
    if (!resolution.trim()) return setError('Describe how the incident was resolved.');
    submitInFlight.current = true;
    setSubmitting(true);
    setError('');
    try {
      if (isOffline || !await getSession()) throw new Error('Incident resolution requires an online sign-in. No resolution was saved.');
      await resolveTripIncident(tripName, resolving.name, resolution);
      setResolving(null);
      setResolution('');
      await load();
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : 'Could not resolve the Vehicle Incident.');
    } finally {
      submitInFlight.current = false;
      setSubmitting(false);
    }
  };

  if (!fontsLoaded || loading) return <RequestScreen title="Vehicle incidents" loading><View /></RequestScreen>;
  if (operationId && !saved) return <RequestScreen title="Vehicle incidents" error={error || 'This saved incident is unavailable.'} onRefresh={() => load(true)}><View /></RequestScreen>;
  if (saved) return <RequestScreen title={saved.draft?.server_result?.name || 'Incident report'} error={error} onRefresh={() => load(true)}>
    <SavedIncident saved={saved} tripName={tripName} />
  </RequestScreen>;
  if (!data) return <RequestScreen title="Vehicle incidents" error={error || 'Vehicle incidents are unavailable.'} onRefresh={() => load(true)}><View /></RequestScreen>;

  if (resolving) return <RequestScreen title="Resolve incident" error={error} onBack={closeEditor}
    footer={<SubmitButton label="Submit" pinned loading={submitting} onPress={() => { void submitResolution(); }} />}>
    <View style={styles.context}><Text style={styles.vehicle}>{resolving.incident_type}</Text><Text style={styles.meta}>{resolving.name}</Text></View>
    <Text style={styles.label}>Resolution</Text>
    <TextInput accessibilityLabel="Resolution" editable={!submitting} multiline maxLength={4000} value={resolution} onChangeText={setResolution} placeholder="How was the incident resolved?" placeholderTextColor={colors.faint} style={styles.textArea} />
  </RequestScreen>;

  if (showForm) return <RequestScreen title="Report incident" error={error} onBack={closeEditor} onRefresh={submitting || photoBusy ? undefined : () => load(true)}
    footer={<SubmitButton label="Submit" pinned loading={submitting} disabled={photoBusy} onPress={() => { void submitIncident(); }} />}>
    <View style={styles.context}><Text style={styles.vehicle}>{data.trip.vehicle}</Text><Text style={styles.meta}>{data.trip.name}</Text></View>
    <SelectField label="Incident type" value={incidentType} placeholder="Select incident type" disabled={submitting || photoBusy} onPress={() => setChoosing('type')} />
    <SelectField label="Severity" value={severity} placeholder="Select severity" disabled={submitting || photoBusy} onPress={() => setChoosing('severity')} />
    <Text style={styles.label}>What happened?</Text>
    <TextInput accessibilityLabel="What happened?" editable={!submitting} maxLength={4000} multiline onChangeText={setDescription} placeholder="Describe the incident" placeholderTextColor={colors.faint} style={styles.textArea} value={description} />
    <Text style={styles.sectionTitle}>Impact</Text>
    <View style={styles.impact}>
      <Toggle label="Vehicle immobilized" disabled={submitting} onPress={() => setVehicleImmobilized(value => !value)} selected={vehicleImmobilized} />
      <Toggle label="Cargo affected" disabled={submitting} onPress={() => setCargoAffected(value => !value)} selected={cargoAffected} />
      <Toggle label="Driver affected" disabled={submitting} onPress={() => setDriverAffected(value => !value)} selected={driverAffected} />
    </View>
    <View style={styles.attachments}><IncidentPhotoPicker compact photos={photos} disabled={submitting} onChange={setPhotos} onBusyChange={busy => { photoBusyRef.current = busy; setPhotoBusy(busy); }} onError={setError} /></View>
    {choosing ? <IncidentChoiceDialog title={choosing === 'type' ? 'Incident type' : 'Severity'} options={choosing === 'type' ? data.incident_types : data.severities} value={choosing === 'type' ? incidentType : severity} onClose={() => setChoosing(null)} onSelect={value => { if (choosing === 'type') setIncidentType(value); else setSeverity(value); setChoosing(null); }} /> : null}
  </RequestScreen>;

  return <RequestScreen title="Vehicle incidents" error={error} onRefresh={() => load(true)}
    footer={<SubmitButton label="Report incident" pinned onPress={() => { setError(''); setShowForm(true); }} />}>
    <View style={styles.context}><Text style={styles.vehicle}>{data.trip.vehicle}</Text><Text style={styles.meta}>{data.trip.name}</Text></View>
    {data.incidents.length ? <><Text style={styles.sectionTitle}>Reported incidents · {data.incidents.length}</Text>{data.incidents.map(incident => <IncidentCard key={incident.name} incident={incident} onResolve={() => {
      if (isOffline) { setError('Connect to the internet to resolve this incident.'); return; }
      setError(''); setResolution(''); setResolving(incident);
    }} />)}</> : <View style={styles.empty}><Ionicons color={colors.muted} name="shield-checkmark-outline" size={32} /><Text style={styles.emptyTitle}>No incidents reported</Text></View>}
  </RequestScreen>;
}

function SelectField({ label, value, placeholder, onPress, disabled }: { label: string; value: string; placeholder: string; onPress: () => void; disabled: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={styles.select}>
    <View style={styles.selectCopy}><Text style={styles.selectLabel}>{label}</Text><Text style={[styles.selectValue, !value && styles.placeholder]}>{value || placeholder}</Text></View><Ionicons name="chevron-down" size={18} color={colors.muted} />
  </Pressable>;
}

function Toggle({ label, selected, onPress, disabled }: { label: string; selected: boolean; onPress: () => void; disabled: boolean }) {
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked: selected }} disabled={disabled} onPress={onPress} style={styles.toggle}><Text style={styles.toggleText}>{label}</Text><Ionicons color={selected ? colors.primary : colors.faint} name={selected ? 'checkbox' : 'square-outline'} size={23} /></Pressable>;
}

function SavedIncident({ saved, tripName }: { saved: SavedDriverAction; tripName: string }) {
  const payload = saved.draft?.payload;
  const attention = saved.status === 'Needs Attention' || saved.status === 'Failed';
  const status = saved.status === 'Completed' ? saved.draft?.server_result?.status || 'Reported' : attention ? 'Needs attention' : saved.status === 'Syncing' ? 'Sending' : 'Saved offline';
  return <>
    <View style={styles.readOnly}><View style={styles.readOnlyHeading}><Ionicons name="lock-closed-outline" size={14} color={colors.muted} /><Text style={styles.meta}>Read-only</Text><Text style={[styles.savedStatus, attention && styles.danger]}>{status}</Text></View><Text style={styles.meta}>{tripName}</Text></View>
    <Text style={styles.savedTitle}>{String(payload?.incident_type || 'Incident report')}</Text>
    <Text style={styles.meta}>{String(payload?.severity || '')}</Text>
    <Text style={styles.description}>{String(payload?.description || '')}</Text>
    {payload?.vehicle_immobilized ? <Text style={styles.impactText}>Vehicle immobilized</Text> : null}
    {payload?.cargo_affected ? <Text style={styles.impactText}>Cargo affected</Text> : null}
    {payload?.driver_affected ? <Text style={styles.impactText}>Driver affected</Text> : null}
    <IncidentEvidenceReview status={saved.status} photos={normalizeEvidencePhotos(saved.draft?.evidencePhotos, saved.draft?.photoUri, saved.draft?.photoFilename)} serverEvidence={saved.draft?.server_result?.evidence} />
    {attention ? <><Text style={styles.errorText}>{saved.lastError || 'This report needs review before it can be sent.'}</Text><Pressable accessibilityRole="button" onPress={() => router.push('/sync-center')} style={styles.resolve}><Text style={styles.danger}>Review sync issue</Text><Ionicons name="arrow-forward" size={17} color={colors.danger} /></Pressable></> : null}
  </>;
}

function IncidentCard({ incident, onResolve }: { incident: VehicleIncidentSummary; onResolve: () => void }) {
  const resolved = ['Resolved', 'Closed'].includes(incident.resolution_status);
  return <View style={styles.incidentCard}>
    <View style={styles.incidentTop}><Text style={styles.incidentType}>{incident.incident_type}</Text><View style={[styles.status, resolved && styles.statusResolved]}><Text style={[styles.statusText, resolved && styles.statusTextResolved]}>{incident.resolution_status}</Text></View></View>
    <Text style={styles.meta}>{incident.name} · {incident.severity}</Text>
    <Text style={styles.description}>{incident.description}</Text>
    {incident.vehicle_immobilized ? <Text style={styles.impactText}>Vehicle immobilized</Text> : null}
    {incident.cargo_affected ? <Text style={styles.impactText}>Cargo affected</Text> : null}
    {incident.driver_affected ? <Text style={styles.impactText}>Driver affected</Text> : null}
    <SubmittedEvidence evidence={incident.evidence} />
    {incident.resolution ? <View style={styles.resolutionSummary}><Text style={styles.selectLabel}>Resolution</Text><Text style={styles.description}>{incident.resolution}</Text></View> : null}
    {!resolved ? <Pressable accessibilityRole="button" accessibilityLabel={'Resolve ' + incident.name} onPress={onResolve} style={styles.resolve}><Text style={styles.resolveText}>Record resolution</Text><Ionicons color={colors.primary} name="arrow-forward" size={17} /></Pressable> : null}
  </View>;
}

const styles = StyleSheet.create({
  context: { marginTop: spacing.lg, marginBottom: spacing.lg, gap: 5 },
  vehicle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 19 }, meta: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12 },
  select: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, paddingHorizontal: 14, paddingVertical: 9, marginBottom: 12 },
  selectCopy: { flex: 1, gap: 5 }, selectLabel: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 11 }, selectValue: { color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 14 }, placeholder: { color: colors.faint },
  label: { color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 13, marginBottom: 8, marginTop: 4 },
  textArea: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 14, minHeight: 100, padding: 14, textAlignVertical: 'top' },
  sectionTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 15, marginTop: 20, marginBottom: 10 },
  impact: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: 14 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }, toggleText: { flex: 1, color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 13 }, attachments: { marginTop: 16 },
  empty: { alignItems: 'center', paddingVertical: 48, gap: 12 }, emptyTitle: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 14 },
  incidentCard: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, marginBottom: 12, gap: 6 },
  incidentTop: { flexDirection: 'row', alignItems: 'center', gap: 10 }, incidentType: { flex: 1, color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  savedTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  status: { backgroundColor: colors.warningSoft, borderRadius: 99, paddingHorizontal: 9, paddingVertical: 5 }, statusResolved: { backgroundColor: colors.successSoft },
  statusText: { color: colors.warning, fontFamily: 'Inter_600SemiBold', fontSize: 10 }, statusTextResolved: { color: colors.success },
  description: { color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 14, lineHeight: 21, marginVertical: 8 }, impactText: { color: colors.danger, fontFamily: 'Inter_500Medium', fontSize: 12, marginTop: 5 },
  resolutionSummary: { borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 12, marginTop: 8 },
  resolve: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 44, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider, marginTop: 10 },
  resolveText: { color: colors.primary, fontFamily: 'Inter_500Medium', fontSize: 13 }, danger: { color: colors.danger, fontFamily: 'Inter_500Medium', fontSize: 13 },
  readOnly: { borderLeftWidth: 3, borderLeftColor: colors.primary, paddingLeft: 14, marginTop: spacing.lg, marginBottom: spacing.lg, gap: 8 },
  readOnlyHeading: { flexDirection: 'row', alignItems: 'center', gap: 6 }, savedStatus: { flex: 1, textAlign: 'right', color: colors.primary, fontFamily: 'Inter_500Medium', fontSize: 12 },
  errorText: { color: colors.danger, fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 20, marginTop: 16 },
});
