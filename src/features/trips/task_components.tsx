import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatAddress, StatusBadge } from './components';
import { stopCoordinate } from './map_model';
import type { DeliveryStop, TransportTask } from './types';
import { taskFinished, taskTitle } from './task_model';
import { colors, radius, spacing } from '../../shared/theme';
import { useStopNavigation } from './use_stop_navigation';

export function useTaskFonts() {
  return useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
}

export function StopLocation({ stop, party, tripName, pickup = false }: { stop: DeliveryStop; party?: string; tripName: string; pickup?: boolean }) {
  const router = useRouter();
  const navigate = useStopNavigation(tripName, stop);
  const address = formatAddress(stop);
  const phone = stop.contact_details?.mobile_no || stop.contact_details?.phone || stop.address_details?.phone;
  const recipient = [stop.contact_details?.first_name, stop.contact_details?.last_name].filter(Boolean).join(' ') || party || stop.customer || stop.location_label || 'Not provided';
  const hasLocation = Boolean(address || stopCoordinate(stop));
  return <>
    <View style={taskStyles.locationRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={pickup ? 'View pickup address on map' : 'View delivery address on map'} disabled={!hasLocation} accessibilityState={{ disabled: !hasLocation }} onPress={() => router.push({ pathname: '/trips/[tripName]/map', params: { tripName, focusStop: stop.name } } as never)} style={taskStyles.locationLink}>
        <Ionicons accessible={false} name="location-outline" size={20} color={colors.muted} />
        <View style={taskStyles.flex}><Text style={taskStyles.locationLabel}>{pickup ? 'Pickup address' : 'Delivery address'}</Text><Text style={taskStyles.locationAddress}>{address || 'Address unavailable'}</Text></View>
        {hasLocation ? <Ionicons accessible={false} name="chevron-forward" size={16} color={colors.muted} /> : null}
      </Pressable>
      {hasLocation ? <Pressable accessibilityRole="button" accessibilityLabel="Open directions" onPress={navigate} style={taskStyles.directions}><Ionicons name="navigate-outline" size={17} color={colors.primary} /><Text style={taskStyles.directionsText}>Directions</Text></Pressable> : null}
    </View>
    <View style={taskStyles.contactRow}>
      <View style={taskStyles.flex}><Text style={taskStyles.eyebrow}>{pickup ? 'CONTACT' : 'RECIPIENT'}</Text><Text style={taskStyles.contactName}>{recipient}</Text>{phone ? <Text style={taskStyles.muted}>{phone}</Text> : null}</View>
      {phone ? <Pressable accessibilityLabel="Call stop contact" onPress={() => void Linking.openURL(`tel:${phone}`)} style={taskStyles.outline}><Ionicons name="call-outline" size={18} color={colors.ink} /><Text style={taskStyles.outlineText}>Call</Text></Pressable> : null}
    </View>
  </>;
}

export function StopActionCard({ task, number, current = false, onPress }: { task: TransportTask; number: number; current?: boolean; onPress: () => void }) {
  const finished = taskFinished(task);
  const reference = task.reference_name || task.return_request || task.dispatch_stock_entry || task.delivery_note || 'Document pending';
  return <Pressable accessibilityRole="button" accessibilityLabel={`${taskTitle(task)}, ${reference}, ${task.status}`} onPress={onPress} style={({ pressed }) => [taskStyles.actionCard, finished && taskStyles.actionFinished, current && taskStyles.actionCurrent, pressed && taskStyles.actionPressed]}>
    <View style={taskStyles.sequence}>
      <View style={[taskStyles.sequenceFrame, current && taskStyles.sequenceCurrent]}><Text style={[taskStyles.sequenceText, current && taskStyles.sequenceCurrentText]}>{number}</Text></View>
      <View accessible={false} style={[taskStyles.sequenceLine, finished && taskStyles.sequenceLineFinished]} />
    </View>
    <View style={taskStyles.actionBody}>
      {current ? <Text style={taskStyles.nextAction}>Next action</Text> : null}
      <View style={taskStyles.actionHeading}><Text style={[taskStyles.actionTitle, finished && taskStyles.actionTitleFinished]}>{task.task_type === 'Customer Delivery' ? 'Delivery' : taskTitle(task)}</Text><StatusBadge status={task.status} /></View>
      <Text style={taskStyles.actionReference}>{reference}</Text>
      {task.items?.length ? <Text style={taskStyles.actionMeta}>{task.items.length} {task.items.length === 1 ? 'item' : 'items'}</Text> : null}
      {task.blocked_reason ? <Text style={taskStyles.warning}>{task.blocked_reason}</Text> : null}
    </View><Ionicons accessible={false} name="chevron-forward" color={current ? colors.primary : colors.muted} size={20} />
  </Pressable>;
}

export const taskStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl, paddingTop: 16, paddingBottom: 24 },
  place: { fontFamily: 'Inter_700Bold', fontSize: 23, color: colors.ink, marginTop: spacing.lg },
  eyebrow: { fontFamily: 'Inter_600SemiBold', fontSize: 10, color: colors.muted, letterSpacing: 1 },
  body: { fontFamily: 'Inter_500Medium', fontSize: 15, lineHeight: 23, color: colors.ink, marginTop: 6 },
  muted: { fontFamily: 'Inter_400Regular', fontSize: 12, color: colors.muted, lineHeight: 19, marginTop: 5 },
  flex: { flex: 1 },
  documentHeading: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginTop: spacing.lg },
  documentName: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 23 },
  documentParty: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 15, marginTop: 7 },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 16, paddingVertical: 8, borderBottomColor: colors.divider, borderBottomWidth: 1 },
  locationLink: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingVertical: 4 },
  locationLabel: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12 },
  locationAddress: { color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 14, lineHeight: 20, marginTop: 4 },
  directions: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder, borderWidth: 1, borderRadius: 8, flexDirection: 'row', gap: 4, minHeight: 48, paddingHorizontal: 8 },
  directionsText: { color: colors.primary, fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  contactName: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 16, marginTop: 7 },
  contactRow: { flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: spacing.xl, borderBottomColor: colors.divider, borderBottomWidth: 1 },
  outline: { borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 14, minHeight: 44, flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center' },
  outlineText: { fontFamily: 'Inter_600SemiBold', color: colors.ink, fontSize: 13 },
  actionCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, marginBottom: 8, minHeight: 80 },
  actionFinished: { borderColor: colors.divider },
  actionCurrent: { borderColor: colors.primary },
  actionPressed: { backgroundColor: colors.primarySoft },
  sequence: { alignItems: 'center', alignSelf: 'stretch', marginRight: 12 },
  sequenceFrame: { minWidth: 32, minHeight: 32, borderRadius: 8, padding: 4, backgroundColor: colors.divider, alignItems: 'center', justifyContent: 'center' },
  sequenceCurrent: { backgroundColor: colors.primarySoft },
  sequenceText: { color: colors.muted, fontFamily: 'Inter_700Bold', fontSize: 13, textAlign: 'center', fontVariant: ['tabular-nums'] },
  sequenceCurrentText: { color: colors.primary },
  sequenceLine: { width: 2, flex: 1, minHeight: 36, marginTop: 8, backgroundColor: colors.divider },
  sequenceLineFinished: { backgroundColor: colors.success },
  actionBody: { flex: 1, minWidth: 0, marginRight: 8 },
  actionHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  actionTitle: { flexBasis: 100, flexGrow: 1, flexShrink: 1, color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 16, lineHeight: 23 },
  actionTitleFinished: { color: colors.muted, fontFamily: 'Inter_500Medium' },
  actionReference: { color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 12, marginTop: 4 },
  actionMeta: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 18, marginTop: 4 },
  nextAction: { color: colors.primary, fontFamily: 'Inter_600SemiBold', fontSize: 12, lineHeight: 18, marginBottom: 4 },
  cardHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  cardTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  reference: { color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 12, marginTop: 7 },
  warning: { color: colors.warning, fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 18, marginTop: 9 },
  notice: { backgroundColor: colors.warningSoft, padding: spacing.md, borderRadius: radius.md, marginTop: spacing.lg },
  success: { backgroundColor: colors.successSoft, padding: spacing.md, borderRadius: radius.md, marginTop: spacing.lg },
  footer: { backgroundColor: colors.surface, paddingHorizontal: spacing.xl, paddingTop: spacing.md, paddingBottom: 16, borderTopWidth: 1, borderTopColor: colors.border, gap: 10 },
  primary: { backgroundColor: colors.primary, borderRadius: radius.sm, minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: spacing.md },
  primaryText: { color: colors.surface, fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  itemList: { borderColor: colors.border, borderWidth: 1, borderRadius: radius.md, backgroundColor: colors.surface, overflow: 'hidden' },
  itemEntry: { padding: spacing.md, borderBottomColor: colors.divider, borderBottomWidth: 1 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sourceReference: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 18, marginTop: 8 },
  quantity: { fontFamily: 'Inter_700Bold', color: colors.ink, fontSize: 14 },
});
