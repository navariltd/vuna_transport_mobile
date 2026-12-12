import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeScreen } from '../../shared/safe_screen';
import { loadProofHistory } from '../../offline/proof_history_repository';
import { useConnectivity } from '../../offline/connectivity';
import { ScreenHeader, StateView } from '../trips/components';
import { historyStyles as styles, matchesProof, ProofIdentity, proofRoute } from './history_components';
import { useProofHistory } from './use_proof_history';

export default function ProofHistoryScreen() {
  const [query, setQuery] = useState('');
  const { isResolved, isOffline } = useConnectivity();
  const load = useCallback((refresh: boolean, append = false) => loadProofHistory(refresh, append), []);
  const { data, loading, error, refresh, loadMore } = useProofHistory('proofs', load);
  const proofs = (data?.proofs || []).filter((proof) => matchesProof(proof, query));
  return <SafeScreen edges={['top', 'left', 'right']} style={styles.screen}>
    <StatusBar style="dark" />
    <View style={styles.header}><ScreenHeader title="Proofs" /></View>
    <TextInput accessibilityLabel="Search proofs" placeholder="Search party, reference or trip" value={query} onChangeText={setQuery} autoCorrect={false} style={styles.search} />
    <FlatList data={proofs} keyExtractor={(proof) => proof.key} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} />}
      ListHeaderComponent={error || data?.warning ? <Text accessibilityRole="alert" style={styles.meta}>{error || data?.warning}</Text> : undefined}
      ListEmptyComponent={<StateView loading={loading} empty={loading ? 'Loading proofs…' : query.trim() ? 'No proofs match your search.' : 'No saved proofs yet. Delivery and pickup proofs will appear here.'} />}
      ListFooterComponent={data?.hasMore ? <View><Text style={styles.meta}>Search covers loaded history only.</Text><Pressable accessibilityRole="button" disabled={!isResolved || isOffline || loading} onPress={loadMore} style={styles.link}><Text style={styles.linkText}>{isOffline ? 'Connect to load older proofs' : 'Load older proofs'}</Text></Pressable></View> : undefined}
      renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={`View ${item.proofType} proof for ${item.party || item.reference || item.tripName}, ${item.status}`} onPress={() => router.push(proofRoute(item.key) as never)} style={styles.item}><ProofIdentity proof={item} /></Pressable>}
    />
  </SafeScreen>;
}
