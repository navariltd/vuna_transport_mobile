import * as ImagePicker from 'expo-image-picker';
import { useRef, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { prepareIncidentPhoto } from './incident_evidence';
import { requestStyles } from './components';

export type IncidentPhoto = { uri: string; filename: string };

export function IncidentPhotoPicker({ photo, disabled, onChange, onBusyChange, onError }: {
  photo: IncidentPhoto | null; disabled: boolean;
  onChange: (photo: IncidentPhoto | null) => void;
  onBusyChange: (busy: boolean) => void; onError: (message: string) => void;
}) {
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const pick = async (camera: boolean) => {
    if (disabled || busyRef.current) return;
    busyRef.current = true; setBusy(true); onBusyChange(true);
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) throw new Error('Allow camera access to take a photo, or choose an existing photo.');
      const options = { mediaTypes: ['images'] as ImagePicker.MediaType[], quality: 0.8 };
      const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (!result.canceled && result.assets[0]) onChange(await prepareIncidentPhoto(result.assets[0]));
    } catch (error) { onError(error instanceof Error ? error.message : 'Could not prepare the photo. Try again or save without a photo.'); }
    finally { busyRef.current = false; setBusy(false); onBusyChange(false); }
  };
  return <View>
    <Text style={requestStyles.label}>Photo (optional)</Text>
    <Text style={requestStyles.intro}>One compressed photo, saved with this report. You can report without a photo.</Text>
    {photo ? <><Image accessibilityLabel="Selected incident evidence" source={{ uri: photo.uri }} style={{ width: '100%', height: 180 }} resizeMode="contain" /><Text style={requestStyles.intro}>{photo.filename}</Text></> : null}
    <Pressable accessibilityRole="button" disabled={disabled || busy} onPress={() => { void pick(true); }} style={requestStyles.input}><Text>{busy ? 'Preparing photo…' : 'Take photo'}</Text></Pressable>
    <Pressable accessibilityRole="button" disabled={disabled || busy} onPress={() => { void pick(false); }} style={requestStyles.input}><Text>Choose photo</Text></Pressable>
    {photo ? <Pressable accessibilityRole="button" disabled={disabled || busy} onPress={() => onChange(null)} style={requestStyles.input}><Text>Remove photo</Text></Pressable> : null}
  </View>;
}
