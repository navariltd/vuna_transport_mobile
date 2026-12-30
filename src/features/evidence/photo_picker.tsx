import * as ImagePicker from 'expo-image-picker';
import { File } from 'expo-file-system';
import { useEffect, useRef, useState } from 'react';
import { Alert, Image, Keyboard, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../shared/theme';
import { MAX_EVIDENCE_PHOTOS, type EvidencePhoto } from './types';
import { prepareIncidentPhoto } from '../requests/incident_evidence';
import { requestStyles } from '../requests/components';

type Props = {
  photos: EvidencePhoto[]; disabled?: boolean; compact?: boolean;
  onChange: (photos: EvidencePhoto[]) => void;
  onBusyChange: (busy: boolean) => void;
  onError: (message: string) => void;
};

/** Only files created by this picker are disposable; queued/document photos are never deleted here. */
export function EvidencePhotoPicker({ photos, disabled = false, compact = false, onChange, onBusyChange, onError }: Props) {
  const busyRef = useRef(false);
  const latest = useRef({ photos, disabled, onChange, onBusyChange });
  useEffect(() => { latest.current = { photos, disabled, onChange, onBusyChange }; }, [photos, disabled, onChange, onBusyChange]);
  const mounted = useRef(true);
  const temporary = useRef(new Set<string>());
  const [busy, setBusy] = useState(false);
  const discard = (uri: string) => {
    if (!temporary.current.delete(uri)) return;
    try { const file = new File(uri); if (file.exists) file.delete(); } catch { /* Cache cleanup is best effort. */ }
  };
  useEffect(() => {
    mounted.current = true;
    const files = temporary.current;
    return () => {
      mounted.current = false;
      for (const uri of files) {
        try { const file = new File(uri); if (file.exists) file.delete(); } catch { /* Cache only. */ }
      }
      files.clear();
    };
  }, []);
  const pick = async (camera: boolean) => {
    if (latest.current.disabled || busyRef.current || latest.current.photos.length >= MAX_EVIDENCE_PHOTOS) return;
    busyRef.current = true; setBusy(true); onBusyChange(true);
    const prepared: EvidencePhoto[] = [];
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) throw new Error('Allow camera access to take a photo, or choose from gallery.');
      if (!mounted.current || latest.current.disabled) return;
      const remaining = MAX_EVIDENCE_PHOTOS - latest.current.photos.length;
      const result = camera
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: remaining, quality: 0.8 });
      if (result.canceled) return;
      for (const asset of result.assets.slice(0, remaining)) {
        const photo = await prepareIncidentPhoto(asset, camera ? 'Camera' : 'Gallery');
        temporary.current.add(photo.uri); prepared.push(photo);
      }
      if (!mounted.current || latest.current.disabled) { prepared.forEach((photo) => discard(photo.uri)); return; }
      const accepted = prepared.slice(0, MAX_EVIDENCE_PHOTOS - latest.current.photos.length);
      prepared.slice(accepted.length).forEach((photo) => discard(photo.uri));
      latest.current.onChange([...latest.current.photos, ...accepted]);
    } catch (error) {
      prepared.forEach((photo) => discard(photo.uri));
      if (mounted.current) onError(error instanceof Error ? error.message : 'Could not prepare photos. Try again.');
    } finally {
      busyRef.current = false;
      if (mounted.current) { setBusy(false); latest.current.onBusyChange(false); }
    }
  };
  const locked = disabled || busy;
  const full = photos.length >= MAX_EVIDENCE_PHOTOS;
  return <View>
    {!compact || photos.length ? <Text style={requestStyles.label}>Photos (optional) · {photos.length}/{MAX_EVIDENCE_PHOTOS}</Text> : null}
    {photos.length ? <ScrollView horizontal contentContainerStyle={{ gap: 12 }} keyboardShouldPersistTaps="handled">
      {photos.map((photo, index) => <View key={photo.id} style={{ width: 144 }}>
        <Image accessibilityLabel={`Evidence photo ${index + 1}`} source={{ uri: photo.uri }} style={{ width: 144, height: 104, borderRadius: 8 }} />
        <TextInput accessibilityLabel={`Caption for photo ${index + 1}`} placeholder="Caption (optional)" maxLength={140} editable={!locked} value={photo.caption || ''} style={requestStyles.input}
          onChangeText={(caption) => { if (!latest.current.disabled && !busyRef.current) onChange(photos.map((item) => item.id === photo.id ? { ...item, caption } : item)); }} />
        {!disabled ? <Pressable accessibilityRole="button" accessibilityLabel={`Remove photo ${index + 1}`} disabled={locked} style={[requestStyles.input, { minHeight: 44 }]} onPress={() => {
          if (latest.current.disabled || busyRef.current) return;
          onChange(photos.filter((item) => item.id !== photo.id)); discard(photo.uri);
        }}><Text>Remove</Text></Pressable> : null}
      </View>)}
    </ScrollView> : null}
    {!disabled && compact ? <Pressable accessibilityRole="button" accessibilityLabel="Attach photos" disabled={locked || full} style={{ alignItems: 'center', alignSelf: 'flex-start', backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder, borderRadius: 8, borderWidth: 1, flexDirection: 'row', gap: 8, minHeight: 48, marginTop: photos.length ? 8 : 0, paddingHorizontal: 12, opacity: locked || full ? 0.5 : 1 }} onPress={() => {
      if (latest.current.disabled || busyRef.current || latest.current.photos.length >= MAX_EVIDENCE_PHOTOS) return;
      Keyboard.dismiss();
      Alert.alert('Attach photos', undefined, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Take photo', onPress: () => { void pick(true); } },
        { text: 'Choose photos', onPress: () => { void pick(false); } },
      ], { cancelable: true });
    }}><Ionicons name="attach-outline" size={19} color={colors.primary} /><Text style={{ color: colors.primary, fontFamily: 'Inter_600SemiBold', fontSize: 13 }}>Attach photos</Text></Pressable> : null}
    {!disabled && !compact ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <Pressable accessibilityRole="button" disabled={locked || full} style={[requestStyles.input, { minHeight: 44, opacity: locked || full ? 0.5 : 1 }]} onPress={() => { void pick(true); }}><Text>Take photo</Text></Pressable>
      <Pressable accessibilityRole="button" disabled={locked || full} style={[requestStyles.input, { minHeight: 44, opacity: locked || full ? 0.5 : 1 }]} onPress={() => { void pick(false); }}><Text>Choose from gallery</Text></Pressable>
    </View> : null}
    {busy ? <Text accessibilityLiveRegion="polite" style={requestStyles.intro}>Preparing photos…</Text> : null}
  </View>;
}
