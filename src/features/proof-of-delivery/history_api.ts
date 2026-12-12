import { callMobileMethod } from '../../auth/session';
import { getOnboardingRecord } from '../../storage/onboarding';
import type { ServerProofRecord } from './history_types';

async function deviceArgs() {
  const record = await getOnboardingRecord();
  if (!record) throw new Error('Connect this device to your site first.');
  return { installation_id: record.installationId, device_identifier: record.deviceIdentifier };
}

export async function getDriverProofHistory(scope: string, start = 0): Promise<{ proofs: ServerProofRecord[]; has_more: boolean }> {
  return callMobileMethod('vuna_transport.api.get_mobile_driver_proofs',
    { ...(await deviceArgs()), start, limit: 50 }, 'Could not refresh proof history.', undefined, scope);
}

export async function getDriverProofDetails(name: string, scope: string): Promise<{ proof: ServerProofRecord }> {
  return callMobileMethod('vuna_transport.api.get_mobile_driver_proof',
    { ...(await deviceArgs()), proof_name: name }, 'Could not load this proof.', undefined, scope);
}
