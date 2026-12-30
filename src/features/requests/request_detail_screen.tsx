import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeToSessionChange } from '../../auth/session';
import { subscribeToOfflineWorkspace } from '../../auth/offline_workspace';
import { getOfflineScope } from '../../offline/cache';
import { loadMobileRequestDetails } from '../../offline/request_repository';
import { RequestScreen } from './components';
import { ExpenseClaimDetails } from './expense_claim_result';
import { MaterialRequestDetails } from './material_request_result';
import type { MobileRequestDetail } from './types';

/** History opens the same read-only content as a newly created request. */
export function RequestDetailScreen({ doctype, name }: { doctype?: string; name?: string }) {
  const [detail, setDetail] = useState<MobileRequestDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const owner = useRef<string | null>(null);
  const load = useCallback(async (refresh = false) => {
    const ticket = ++generation.current;
    const current = () => ticket === generation.current;
    setLoading(true); setError('');
    try {
      if ((doctype !== 'Expense Claim' && doctype !== 'Material Request') || !name) throw new Error('Select a valid request.');
      const scope = await getOfflineScope();
      if (!current()) return;
      if (!scope || (owner.current && owner.current !== scope)) throw new Error('Sign in to the original account to view this request.');
      owner.current = scope;
      const response = await loadMobileRequestDetails(doctype, name, refresh);
      if (!current()) return;
      if (await getOfflineScope() !== scope) throw new Error('Your account changed. Reopen the request.');
      if (!current()) return;
      if (response.data.doctype !== doctype || response.data.name !== name) throw new Error('The requested document could not be verified.');
      setDetail(response.data);
    } catch (exception) {
      if (!current()) return;
      setDetail(null);
      setError(exception instanceof Error ? exception.message : 'Could not load this request. Pull down to try again.');
    } finally { if (current()) setLoading(false); }
  }, [doctype, name]);

  useEffect(() => {
    const revision = generation;
    const clear = () => { revision.current++; setDetail(null); void load(); };
    const session = subscribeToSessionChange(clear), workspace = subscribeToOfflineWorkspace(clear);
    setDetail(null);
    void load();
    return () => { revision.current++; session(); workspace(); };
  }, [load]);

  return <RequestScreen title={detail?.name || 'Request'} loading={loading && !detail} error={error} onRefresh={() => load(true)}>
    {detail?.doctype === 'Expense Claim' ? <ExpenseClaimDetails detail={detail} /> : detail?.doctype === 'Material Request' ? <MaterialRequestDetails detail={detail} tripName={detail.delivery_trip || ''} /> : null}
  </RequestScreen>;
}
