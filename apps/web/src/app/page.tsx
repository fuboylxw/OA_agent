import AuthGuard from './components/AuthGuard';
import HomeContent from './components/HomeContent';
import { fetchApi } from './lib/auth';

async function loadHomeData() {
  try {
    const response = await fetchApi('/api/v1/dashboard/home', {
      cache: 'no-store',
    });
    if (!response.ok) {
      return null;
    }
    return await response.json();
  } catch {
    return null;
  }
}

export default async function Home() {
  const initialHomeData = await loadHomeData();

  return (
    <AuthGuard>
      <HomeContent initialHomeData={initialHomeData} />
    </AuthGuard>
  );
}
