import { Redirect } from 'expo-router';

// Old history links should not restore a separate top-level workflow.
export default function ProofHistoryRedirect() {
  return <Redirect href="/dashboard" />;
}
