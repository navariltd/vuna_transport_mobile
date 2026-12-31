import { router, usePathname } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors } from './theme';

export function MobileTabBar() {
  const pathname = usePathname();
  const homeActive = pathname === '/dashboard';
  const profileActive = pathname === '/profile';

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.bar}>
      <Pressable accessibilityRole="tab" accessibilityState={{ selected: homeActive }} onPress={() => router.navigate('/dashboard')} style={styles.tab}>
        <Ionicons color={homeActive ? colors.primary : colors.muted} name={homeActive ? 'home' : 'home-outline'} size={22} />
        <Text style={[styles.label, homeActive && styles.active]}>Home</Text>
      </Pressable>
      <Pressable accessibilityRole="tab" accessibilityState={{ selected: profileActive }} onPress={() => router.navigate('/profile')} style={styles.tab}>
        <Ionicons color={profileActive ? colors.primary : colors.muted} name={profileActive ? 'person' : 'person-outline'} size={22} />
        <Text style={[styles.label, profileActive && styles.active]}>Profile</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: colors.surface, borderTopColor: colors.divider, borderTopWidth: 1, flexDirection: 'row', justifyContent: 'space-around', paddingTop: 8 },
  tab: { alignItems: 'center', flex: 1, justifyContent: 'center', minHeight: 56, paddingHorizontal: 8, paddingVertical: 8 },
  label: {
    alignSelf: 'stretch',
    color: colors.muted,
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
    marginTop: 3,
    paddingHorizontal: 2,
    textAlign: 'center',
  },
  active: { color: colors.primary },
});
