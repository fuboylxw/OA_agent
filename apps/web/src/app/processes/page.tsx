import AuthGuard from '../components/AuthGuard';
import { fetchApi } from '../lib/auth';
import ProcessesContent from './ProcessesContent';

async function loadProcesses() {
  try {
    const response = await fetchApi('/api/v1/process-library?view=summary', {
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

export default async function ProcessesPage() {
  const initialProcesses = await loadProcesses();

  return (
    <AuthGuard allowedRoles={['admin', 'flow_manager']}>
      <ProcessesContent initialProcesses={initialProcesses} />
    </AuthGuard>
  );
}
