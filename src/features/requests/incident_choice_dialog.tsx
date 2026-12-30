import { Ionicons } from '@expo/vector-icons';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SafeScreen } from '../../shared/safe_screen';
import { colors, radius, spacing } from '../../shared/theme';

export function IncidentChoiceDialog({ title, options, value, onSelect, onClose }: {
  title: string; options: string[]; value: string; onSelect: (value: string) => void; onClose: () => void;
}) {
  return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
    <SafeAreaProvider><SafeScreen style={styles.backdrop}><View style={styles.dialog}>
      <View style={styles.header}><Text style={styles.title}>{title}</Text><Pressable accessibilityRole="button" accessibilityLabel="Close choices" onPress={onClose} style={styles.close}><Ionicons name="close" size={22} color={colors.ink} /></Pressable></View>
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.list}>
        {options.map(option => <Pressable key={option} accessibilityRole="radio" accessibilityState={{ checked: value === option }} accessibilityLabel={option} onPress={() => onSelect(option)} style={styles.option}><Text style={styles.optionText}>{option}</Text><Ionicons name={value === option ? 'radio-button-on' : 'radio-button-off'} size={21} color={value === option ? colors.primary : colors.faint} /></Pressable>)}
        {!options.length ? <Text style={styles.empty}>No options available.</Text> : null}
      </ScrollView>
    </View></SafeScreen></SafeAreaProvider>
  </Modal>;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(9,9,11,0.42)', justifyContent: 'center', padding: spacing.md },
  dialog: { backgroundColor: colors.surface, borderRadius: radius.lg, maxHeight: '85%', paddingHorizontal: spacing.md, paddingBottom: 8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider },
  title: { flex: 1, color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 17 }, close: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  list: { flexGrow: 0 }, option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider },
  optionText: { flex: 1, color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 14 }, empty: { color: colors.muted, paddingVertical: 16, fontFamily: 'Inter_400Regular', fontSize: 14 },
});
