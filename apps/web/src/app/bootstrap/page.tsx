import AuthGuard from '../components/AuthGuard';
import { fetchApi } from '../lib/auth';
import BootstrapContent from './BootstrapContent';

async function loadBootstrapInitialData() {
  const [jobsResult, connectorsResult] = await Promise.allSettled([
    fetchApi('/api/v1/bootstrap/jobs', {
      cache: 'no-store',
    }),
    fetchApi('/api/v1/connectors', {
      cache: 'no-store',
    }),
  ]);

  const jobs = jobsResult.status === 'fulfilled' && jobsResult.value.ok
    ? await jobsResult.value.json().catch(() => [])
    : [];
  const connectors = connectorsResult.status === 'fulfilled' && connectorsResult.value.ok
    ? await connectorsResult.value.json().catch(() => [])
    : [];

  return {
    jobs: Array.isArray(jobs) ? jobs : [],
    connectors: Array.isArray(connectors) ? connectors : [],
  };
}

export default async function BootstrapPage() {
  const initialData = await loadBootstrapInitialData();

  return (
    <AuthGuard allowedRoles={['admin']}>
      <BootstrapContent
        initialJobs={initialData.jobs}
        initialConnectors={initialData.connectors}
      />
    </AuthGuard>
  );
}
