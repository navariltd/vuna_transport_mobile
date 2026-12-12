import type { PropsWithChildren } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

type SafeScreenProps = PropsWithChildren<{ style?: StyleProp<ViewStyle>; edges?: Edge[] }>;

/** Keep even absolute footers inside the safe bounds, not the system-bar padding. */
export function SafeScreen({ children, style, edges = ['top', 'right', 'bottom', 'left'] }: SafeScreenProps) {
  return <SafeAreaView edges={edges} style={[styles.screen, style]}>
    <View style={styles.body}>{children}</View>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { flex: 1, minHeight: 0 },
});
