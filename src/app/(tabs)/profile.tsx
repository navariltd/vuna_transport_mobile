import { SafeScreen } from '../../shared/safe_screen';
import { Ionicons } from '@expo/vector-icons';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { clearSession } from '../../auth/session';
import { clearCurrentOfflineCache } from '../../offline/cache';
import { ConnectivityBadge } from '../../offline/components';
import { loadDriverProfile, type MobileDriverProfile } from '../../offline/profile_repository';
import { getOnboardingRecord } from '../../storage/onboarding';
import { AppUpdateCard } from '../../features/appUpdates/AppUpdateCard';
import { ChangeSite } from '../../features/settings/ChangeSite';
import { colors, radius, spacing } from '../../shared/theme';

type Driver = NonNullable<MobileDriverProfile['driver']>;

export default function ProfileScreen() {
  const router = useRouter();
  const [fontsLoaded] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  const [driver, setDriver] = useState<Driver | null>(null);
  const [message, setMessage] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [siteUrl, setSiteUrl] = useState('');
  const [changingSite, setChangingSite] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const loadProfile = useCallback(async (refresh = false) => {
    try {
      setMessage('');
      const record = await getOnboardingRecord();
      if (!record || record.requiresSiteSetup) return router.replace('/');
      setSiteUrl(record.siteUrl);
      const loaded = await loadDriverProfile(record.installationId, record.deviceIdentifier, refresh);
      const profile = loaded.data;
      if (profile.linked && profile.driver) {
        setDriver(profile.driver);
      } else {
        setDriver(null);
        setMessage('No driver profile is linked. Contact your administrator.');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not load your profile.');
    } finally {
      setRefreshing(false);
    }
  }, [router]);

  useEffect(() => { void loadProfile(); }, [loadProfile]);

  const logout = async () => {
    if (changingSite || loggingOut) return;
    setLoggingOut(true);
    try {
      await clearCurrentOfflineCache();
      await clearSession();
      router.replace('/login');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not log out. Try again.');
    } finally { setLoggingOut(false); }
  };
  if (!fontsLoaded || (!driver && !message)) return <SafeScreen style={styles.screen}><ActivityIndicator accessibilityLabel="Loading profile" color={colors.primary} style={styles.loading} /></SafeScreen>;

  return <SafeScreen edges={['top', 'right', 'left']} style={styles.screen}>
    <StatusBar style="dark" />
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl colors={[colors.primary]} onRefresh={() => { setRefreshing(true); void loadProfile(true); }} refreshing={refreshing} tintColor={colors.primary} />}
    >
      <View style={styles.pageHeader}><Image source={require('../../../assets/icon.png')} style={styles.logo} /><Text style={styles.pageTitle}>Profile</Text><View style={styles.connectivity}><ConnectivityBadge /></View></View>
      {driver ? <>
        <View style={styles.identity}>
          <View style={styles.avatar}><Ionicons name="person-outline" size={34} color={colors.primary} /><View style={[styles.avatarStatus, driver.status !== 'Active' && styles.statusMuted]} /></View>
          <View style={styles.identityCopy}>
            <Text style={styles.title}>{driver.full_name}</Text>
            <View style={styles.identityMeta}>
              {driver.employee_details?.designation ? <Text style={styles.meta}>{driver.employee_details.designation}</Text> : null}
              <View style={styles.status}><Text style={[styles.statusText, driver.status !== 'Active' && styles.statusMutedText]}>{driver.status}</Text></View>
            </View>
          </View>
        </View>
        <View style={styles.details}>
          <Text style={styles.sectionTitle}>Driver info</Text>
          <InfoRow icon="id-card-outline" label="Driver ID" value={driver.name} />
          {driver.employee_details?.company ? <InfoRow icon="business-outline" label="Company" value={driver.employee_details.company} /> : null}
          {driver.cell_number ? <InfoRow icon="call-outline" label="Phone" value={driver.cell_number} /> : null}
          {driver.license_number ? <InfoRow icon="card-outline" label="Licence" value={driver.license_number} /> : null}
          {driver.expiry_date ? <InfoRow icon="calendar-outline" label="Licence expiry" value={driver.expiry_date} /> : null}
        </View>
      </> : <Text style={styles.unavailable}>Profile unavailable</Text>}
      {message ? <Text accessibilityRole="alert" style={styles.error}>{message}</Text> : null}
      <View style={styles.actions}>
        <Text style={styles.sectionTitle}>App settings</Text>
        <AppUpdateCard compact />
        <ChangeSite siteUrl={siteUrl} variant="settings" disabled={refreshing || loggingOut} onBusyChange={setChangingSite} />
        <Pressable accessibilityRole="button" accessibilityLabel="Legal notices" onPress={() => router.push('/legal' as never)} style={styles.action}><View style={styles.actionIcon}><Ionicons name="document-text-outline" size={18} color={colors.ink} /></View><Text style={styles.actionText}>Legal notices</Text><Ionicons name="chevron-forward" size={16} color={colors.faint} /></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Log out" disabled={changingSite || loggingOut} onPress={() => { void logout(); }} style={[styles.logout, (changingSite || loggingOut) && styles.disabled]}><View style={styles.actionIcon}><Ionicons name="log-out-outline" size={18} color={colors.danger} /></View><Text style={styles.logoutText}>{loggingOut ? 'Logging out…' : 'Log out'}</Text></Pressable>
      </View>
    </ScrollView>
  </SafeScreen>;
}

function InfoRow({ label, value, icon }: { label: string; value: string; icon: React.ComponentProps<typeof Ionicons>['name'] }) {
  return <View style={styles.infoRow}><Ionicons name={icon} size={18} color={colors.ink} /><View style={styles.infoCopy}><Text style={styles.infoLabel}>{label}</Text><Text selectable style={styles.infoValue}>{value}</Text></View></View>;
}

const styles = StyleSheet.create({
  loading: { flex: 1 }, screen: { backgroundColor: colors.background, flex: 1 }, content: { flexGrow: 1, padding: spacing.md, paddingBottom: spacing.lg, paddingTop: 16 },
  pageHeader: { alignItems: 'center', flexDirection: 'row', height: 36 }, logo: { borderRadius: 7, height: 26, width: 26 }, pageTitle: { position: 'absolute', left: 80, right: 80, textAlign: 'center', color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 17 }, connectivity: { flex: 1, alignItems: 'flex-end' },
  identity: { marginTop: 16, marginBottom: spacing.lg, alignItems: 'center', gap: 10 },
  avatar: { height: 76, width: 76, borderRadius: 38, borderWidth: 4, borderColor: colors.surface, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }, avatarStatus: { position: 'absolute', bottom: 0, right: 0, height: 15, width: 15, borderRadius: 8, borderWidth: 3, borderColor: colors.surface, backgroundColor: colors.success }, identityCopy: { alignItems: 'center', gap: 5, alignSelf: 'stretch' },
  identityMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 10 },
  title: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 21, lineHeight: 27, textAlign: 'center' },
  meta: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12 },
  status: { flexDirection: 'row', alignItems: 'center' }, statusText: { color: colors.success, fontFamily: 'Inter_500Medium', fontSize: 11 },
  statusMuted: { backgroundColor: colors.warning }, statusMutedText: { color: colors.warning },
  details: { padding: 14, backgroundColor: colors.surface, borderRadius: radius.md },
  sectionTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 14, marginBottom: 4 },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9 }, infoCopy: { flex: 1, gap: 3 },
  infoLabel: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 10 }, infoValue: { color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 19 },
  actions: { marginTop: 12, paddingHorizontal: 14, paddingTop: 14, backgroundColor: colors.surface, borderRadius: radius.md },
  action: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }, actionText: { flex: 1, color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 13 },
  actionIcon: { height: 28, width: 28, alignItems: 'center', justifyContent: 'center' },
  logout: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }, logoutText: { color: colors.danger, fontFamily: 'Inter_400Regular', fontSize: 13 },
  unavailable: { marginTop: spacing.lg, color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 20 },
  error: { marginTop: 12, color: colors.danger, fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 20 }, disabled: { opacity: 0.5 },
});
