import { useLocalSearchParams } from 'expo-router';
import { RequestDetailScreen } from '../../../features/requests/request_detail_screen';

export default function RequestDetailsRoute() {
  const { doctype, name } = useLocalSearchParams<{ doctype: string; name: string }>();
  return <RequestDetailScreen doctype={typeof doctype === 'string' ? doctype : undefined} name={typeof name === 'string' ? name : undefined} />;
}
