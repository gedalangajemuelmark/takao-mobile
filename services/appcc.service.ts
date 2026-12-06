import api from './api';
import { AppccLog } from '../types/api';

export async function getAppccLogs(from?: string, to?: string): Promise<AppccLog[]> {
  return (await api.get('/api/admin/appcc', { params: { from, to } })).data;
}

export async function createAppccLog(payload: {
  date: string; logType: string; description: string;
  value?: number | null; unit?: string | null;
  recordedBy?: string | null; status: string;
}): Promise<AppccLog> {
  return (await api.post('/api/admin/appcc', payload)).data;
}

export async function deleteAppccLog(id: number): Promise<void> {
  await api.delete(`/api/admin/appcc/${id}`);
}
