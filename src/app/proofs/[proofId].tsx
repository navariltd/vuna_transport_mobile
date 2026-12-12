import { useLocalSearchParams } from 'expo-router';
import ProofDetailScreen from '../../features/proof-of-delivery/detail_screen';

export default function ProofRoute() {
  // Router decodes the segment once. The key itself is opaque.
  const { proofId, saved } = useLocalSearchParams<{ proofId: string; saved?: string }>();
  return <ProofDetailScreen key={proofId} proofId={typeof proofId === 'string' ? proofId : ''} saved={saved === '1'} />;
}
