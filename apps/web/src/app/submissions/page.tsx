import AuthGuard from '../components/AuthGuard';
import { fetchApi } from '../lib/auth';
import SubmissionsContent from './SubmissionsContent';

async function loadSubmissions() {
  try {
    const response = await fetchApi('/api/v1/submissions', {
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

export default async function SubmissionsPage() {
  const initialSubmissions = await loadSubmissions();

  return (
    <AuthGuard>
      <SubmissionsContent initialSubmissions={initialSubmissions} />
    </AuthGuard>
  );
}
