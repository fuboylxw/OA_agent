import AuthGuard from '../components/AuthGuard';
import { fetchApi } from '../lib/auth';
import ConnectorsContent from './ConnectorsContent';

async function loadConnectors() {
  try {
    const response = await fetchApi('/api/v1/connectors', {
      cache: 'no-store',
    });
    if (!response.ok) {
      return [];
    }
    const data = await response.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export default async function ConnectorsPage() {
  const initialConnectors = await loadConnectors();

  return (
    <AuthGuard allowedRoles={['admin']}>
      <ConnectorsContent initialConnectors={initialConnectors} />
    </AuthGuard>
  );
}
