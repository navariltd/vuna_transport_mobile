import { useCallback } from 'react';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';
import { loadProofHistory } from '../../offline/proof_history_repository';
import { colors } from '../../shared/theme';
import { proofRoute } from './history_components';
import type { ProofSummary } from './history_types';
import { useProofHistory } from './use_proof_history';

export function stopProofKey(proofs: ProofSummary[], tripName: string, stopName: string, taskName?: string, serverName?: string) {
  // A mixed stop can have separate delivery and pickup proofs. Never cross tasks.
  const proof = proofs.find((item) => item.tripName === tripName
    && item.stopName === stopName
    && (taskName ? item.taskName === taskName : !item.taskName));
  return proof?.key || (serverName ? 'server:' + serverName : undefined);
}

export function StopProofLink({ tripName, stopName, taskName, serverName }: {
  tripName: string; stopName: string; taskName?: string; serverName?: string;
}) {
  const load = useCallback(async () => {
    // Local/outbox/archive reads only; the stop already supplies the server proof.
    const result = await loadProofHistory(false);
    return stopProofKey(result.proofs, tripName, stopName, taskName, serverName);
  }, [tripName, stopName, taskName, serverName]);
  const { data: key } = useProofHistory(JSON.stringify([tripName, stopName, taskName, serverName]), load);
  if (!key) return null;
  return <Pressable accessibilityRole="button" onPress={() => router.push(proofRoute(key) as never)} style={styles.link}>
    <Text style={styles.text}>View proof</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 4 },
  text: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 14, textDecorationLine: 'underline' },
});
