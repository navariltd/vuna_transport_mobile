import { useRouter, useLocalSearchParams } from 'expo-router';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ConnectivityBadge } from '../offline/components';
import { loginColors } from '../auth/login_theme';
import {
  clearSession,
  getPendingSession,
  loginAndRegisterDevice,
  MobileAccessError,
  refreshDeviceRegistration,
} from '../auth/session';
import { requestOfflineSync } from '../offline/sync';
import { getOnboardingRecord } from '../storage/onboarding';
import { ChangeSite } from '../features/settings/ChangeSite';
import { OfflineUnlockButton } from '../auth/offline_access';

export default function LoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { reason } = useLocalSearchParams<{ reason?: string }>();
  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  const [siteUrl, setSiteUrl] = useState('');
  const [device, setDevice] = useState<Record<string, unknown>>({});
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);
  const [focusedField, setFocusedField] = useState<
    'username' | 'password' | null
  >(null);
  const passwordInput = useRef<{ focus: () => void } | null>(null);
  const submitting = useRef(false);
  const usernameHasError = attemptedSubmit && !username.trim();
  const passwordHasError = attemptedSubmit && !password;
  const sessionExpired = error === 'Session expired';

  useEffect(() => {
    if (reason === 'expired') {
      setBlocked(false);
      setError('Session expired');
    }
    void getPendingSession()
      .then((pending) => {
        if (pending) {
          setBlocked(true);
          setUsername(pending.user);
          setError('');
        }
      })
      .catch(() =>
        setError('Could not restore device access. Please sign in again.')
      );
  }, [reason]);

  const openWork = () => {
    requestOfflineSync();
    router.replace('/dashboard');
  };

  const checkAccess = async () => {
    if (loading || !device.installation_id) return;
    setLoading(true);
    setError('');
    try {
      const result = await refreshDeviceRegistration(device);
      if (result?.allowed) openWork();
    } catch (exception) {
      if (
        exception instanceof MobileAccessError &&
        exception.reason === 'expired'
      )
        setBlocked(false);
      setError(
        exception instanceof Error
          ? exception.message
          : 'Could not check device access.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    getOnboardingRecord().then((record) => {
      if (!record || record.requiresSiteSetup) {
        router.replace('/');
        return;
      }
      setSiteUrl(record.siteUrl);
      setDevice({
        installation_id: record.installationId,
        device_identifier: record.deviceIdentifier,
        platform: record.platform,
        manufacturer: record.manufacturer,
        model_name: record.modelName,
        os_name: record.osName,
        os_version: record.osVersion,
        app_version: '1.0.0',
      });
    });
  }, [router]);

  const signIn = async () => {
    if (submitting.current || loading || !device.installation_id) return;
    setAttemptedSubmit(true);
    if (!username.trim() || !password) return;
    submitting.current = true;
    setLoading(true);
    setError('');
    setBlocked(false);
    try {
      const result = await loginAndRegisterDevice(
        siteUrl,
        username.trim(),
        password,
        device
      );
      setPassword('');
      if (!result.allowed) {
        setBlocked(true);
        return;
      }
      openWork();
    } catch (exception) {
      setError(
        exception instanceof Error ? exception.message : 'Sign in failed.'
      );
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  };

  if (!fontsLoaded)
    return (
      <ActivityIndicator color={loginColors.primary} style={styles.screen} />
    );

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.screen}
    >
      <StatusBar style="dark" />
      <ScrollView
        alwaysBounceVertical
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top, 16),
            paddingBottom: Math.max(insets.bottom, 16),
            paddingLeft: 24 + insets.left,
            paddingRight: 24 + insets.right,
          },
        ]}
        refreshControl={
          blocked ? (
            <RefreshControl
              refreshing={loading}
              onRefresh={() => {
                void checkAccess();
              }}
              tintColor={loginColors.primary}
            />
          ) : undefined
        }
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ alignItems: 'flex-end' }}>
          <ConnectivityBadge />
        </View>
        <View style={styles.main}>
          <View style={styles.form}>
            <View style={styles.brandRow}>
              <Image
                accessibilityLabel="Vuna Transport"
                accessible
                source={require('../../assets/vuna-transport-logo.png')}
                resizeMode="contain"
                style={styles.logo}
              />
              <Text accessibilityRole="header" style={styles.appName}>Vuna Transport</Text>
            </View>
            {blocked ? <>
              <Text accessibilityRole="header" style={styles.title}>Device approval needed</Text>
              <Text style={styles.subtitle}>Ask your administrator to approve this device.</Text>
            </> : null}
            <View style={blocked ? styles.approvalActions : undefined}>
              {!blocked ? (
                <>
                  {sessionExpired ? <Text accessibilityRole="alert" style={styles.sessionNotice}>Session expired</Text> : null}
                  <View style={styles.fields}>
                    <View style={styles.field}>
                      <Text style={styles.label}>
                        Email, phone, or username
                      </Text>
                      <TextInput
                        accessibilityLabel="Email, phone, or username"
                        autoFocus
                        autoCapitalize="none"
                        autoComplete="username"
                        autoCorrect={false}
                        editable={!loading}
                        onBlur={() => setFocusedField(null)}
                        onFocus={() => setFocusedField('username')}
                        onChangeText={(value) => {
                          setUsername(value);
                          setError((current) => current === 'Session expired' ? '' : current);
                        }}
                        onSubmitEditing={() => passwordInput.current?.focus()}
                        returnKeyType="next"
                        selectionColor={loginColors.primary}
                        style={[
                          styles.input,
                          focusedField === 'username' && styles.focused,
                          usernameHasError && styles.invalid,
                        ]}
                        submitBehavior="submit"
                        value={username}
                      />
                      {usernameHasError ? (
                        <Text
                          accessibilityRole="alert"
                          style={styles.fieldError}
                        >
                          Enter your sign-in ID.
                        </Text>
                      ) : null}
                    </View>
                    <View style={styles.field}>
                      <Text style={styles.label}>Password</Text>
                      <View
                        style={[
                          styles.passwordField,
                          focusedField === 'password' && styles.focused,
                          passwordHasError && styles.invalid,
                        ]}
                      >
                        <TextInput
                          ref={(input) => {
                            passwordInput.current = input;
                          }}
                          accessibilityLabel="Password"
                          autoCapitalize="none"
                          autoComplete="current-password"
                          autoCorrect={false}
                          editable={!loading}
                          onBlur={() => setFocusedField(null)}
                          onFocus={() => setFocusedField('password')}
                          onChangeText={(value) => {
                            setPassword(value);
                            setError((current) => current === 'Session expired' ? '' : current);
                          }}
                          onSubmitEditing={() => {
                            void signIn();
                          }}
                          returnKeyType="done"
                          selectionColor={loginColors.primary}
                          secureTextEntry={!showPassword}
                          style={styles.passwordInput}
                          value={password}
                        />
                        <Pressable
                          accessibilityLabel={
                            showPassword ? 'Hide password' : 'Show password'
                          }
                          accessibilityRole="button"
                          hitSlop={10}
                          onPress={() => setShowPassword((visible) => !visible)}
                          style={styles.passwordToggle}
                        >
                          <Ionicons
                            color={loginColors.muted}
                            name={
                              showPassword ? 'eye-off-outline' : 'eye-outline'
                            }
                            size={21}
                          />
                        </Pressable>
                      </View>
                      {passwordHasError ? (
                        <Text
                          accessibilityRole="alert"
                          style={styles.fieldError}
                        >
                          Enter your password.
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  {error && !sessionExpired ? (
                    <Text accessibilityRole="alert" style={styles.error}>
                      {error}
                    </Text>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Sign in"
                    accessibilityState={{
                      busy: loading,
                      disabled: loading || !device.installation_id,
                    }}
                    disabled={loading || !device.installation_id}
                    onPress={signIn}
                    style={({ pressed }) => [
                      styles.button,
                      (loading || !device.installation_id) && styles.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    {loading ? (
                      <ActivityIndicator color={loginColors.foreground} />
                    ) : (
                      <Text style={styles.buttonText}>Sign in</Text>
                    )}
                  </Pressable>
                  <OfflineUnlockButton
                    siteUrl={siteUrl}
                    disabled={loading}
                    onUnlocked={() => router.replace('/dashboard')}
                  />
                </>
              ) : (
                <>
                  {error ? (
                    <Text accessibilityRole="alert" style={styles.error}>
                      {error}
                    </Text>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{
                      busy: loading,
                      disabled: loading || !device.installation_id,
                    }}
                    disabled={loading || !device.installation_id}
                    onPress={() => {
                      void checkAccess();
                    }}
                    style={[
                      styles.button,
                      (loading || !device.installation_id) && styles.disabled,
                    ]}
                  >
                    {loading ? (
                      <ActivityIndicator color={loginColors.foreground} />
                    ) : (
                      <Text style={styles.buttonText}>Check again</Text>
                    )}
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={loading}
                    onPress={async () => {
                      await clearSession();
                      setBlocked(false);
                      setPassword('');
                      setError('');
                      setAttemptedSubmit(false);
                    }}
                    style={styles.secondaryButton}
                  >
                    <Text style={styles.secondaryText}>
                      Use another account
                    </Text>
                  </Pressable>
                </>
              )}
            </View>
          </View>
        </View>
        <View style={styles.footer}>
          <ChangeSite
            siteUrl={siteUrl}
            variant="footer"
            disabled={loading}
            onBusyChange={setLoading}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: loginColors.background, flex: 1 },
  content: { flexGrow: 1 },
  main: { flexGrow: 1, justifyContent: 'center', paddingVertical: 24 },
  form: { width: '100%', maxWidth: 440, alignSelf: 'center' },
  brandRow: { alignItems: 'center', flexDirection: 'row', gap: 12, marginBottom: 28 },
  logo: { height: 56, width: 56, borderRadius: 8 },
  appName: { color: loginColors.ink, flex: 1, fontFamily: 'Inter_600SemiBold', fontSize: 20, lineHeight: 28 },
  footer: { alignItems: 'center', paddingTop: 16 },
  title: {
    color: loginColors.ink,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 26,
    lineHeight: 30,
  },
  subtitle: {
    color: loginColors.muted,
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    lineHeight: 21,
    marginTop: 8,
  },
  approvalActions: { marginTop: 24 },
  fields: { gap: 24 },
  sessionNotice: { color: loginColors.danger, fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 20, marginBottom: 20 },
  field: { position: 'relative' },
  label: {
    backgroundColor: loginColors.surface,
    color: loginColors.muted,
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    lineHeight: 18,
    left: 12,
    paddingHorizontal: 4,
    position: 'absolute',
    top: -9,
    zIndex: 1,
  },
  input: {
    backgroundColor: loginColors.surface,
    borderColor: loginColors.border,
    borderWidth: 1,
    borderRadius: 8,
    color: loginColors.ink,
    fontFamily: 'Inter_400Regular',
    fontSize: 16,
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  passwordField: {
    alignItems: 'center',
    backgroundColor: loginColors.surface,
    borderColor: loginColors.border,
    borderWidth: 1,
    borderRadius: 8,
    flexDirection: 'row',
    minHeight: 56,
  },
  passwordInput: {
    color: loginColors.ink,
    flex: 1,
    fontFamily: 'Inter_400Regular',
    fontSize: 16,
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 12,
  },
  passwordToggle: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    minWidth: 48,
  },
  focused: { borderColor: loginColors.primary, borderWidth: 2 },
  invalid: { borderColor: loginColors.danger },
  fieldError: {
    color: loginColors.danger,
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    lineHeight: 20,
    marginTop: 8,
  },
  error: {
    backgroundColor: loginColors.dangerSoft,
    borderRadius: 8,
    color: loginColors.danger,
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    lineHeight: 20,
    marginTop: 20,
    padding: 12,
  },
  button: {
    alignItems: 'center',
    backgroundColor: loginColors.primary,
    borderRadius: 8,
    justifyContent: 'center',
    marginTop: 24,
    minHeight: 48,
  },
  buttonText: {
    color: loginColors.foreground,
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
  },
  secondaryButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    marginTop: 4,
  },
  secondaryText: {
    color: loginColors.muted,
    fontFamily: 'Inter_500Medium',
    fontSize: 14,
  },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.85 },
});
