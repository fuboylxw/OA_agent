import AuthGuard from '../components/AuthGuard';
import { fetchApi } from '../lib/auth';
import ProcessLibraryContent from './ProcessLibraryContent';

async function loadProcessLibraryInitialData() {
  const [processesResult, connectorsResult] = await Promise.allSettled([
    fetchApi('/api/v1/process-library?view=summary', {
      cache: 'no-store',
    }),
    fetchApi('/api/v1/connectors', {
      cache: 'no-store',
    }),
  ]);

  const processes = processesResult.status === 'fulfilled' && processesResult.value.ok
    ? await processesResult.value.json().catch(() => [])
    : [];
  const connectors = connectorsResult.status === 'fulfilled' && connectorsResult.value.ok
    ? await connectorsResult.value.json().catch(() => [])
    : [];

  return {
    processes: Array.isArray(processes) ? processes : [],
    connectors: Array.isArray(connectors) ? connectors : [],
  };
}

export default async function ProcessLibraryPage() {
  const initialData = await loadProcessLibraryInitialData();

  return (
    <AuthGuard allowedRoles={['admin', 'flow_manager']}>
      <ProcessLibraryContent
        initialProcesses={initialData.processes}
        initialConnectors={initialData.connectors}
      />
    </AuthGuard>
  );
}
