import api from './api';
import { SystemConfig } from '../types/api';

export async function getSettings(): Promise<SystemConfig> {
  return (await api.get('/api/admin/settings')).data;
}

export async function getPublicConfig(): Promise<SystemConfig> {
  return (await api.get('/api/config')).data;
}

export async function updateSettings(payload: Partial<SystemConfig>): Promise<SystemConfig> {
  return (await api.put('/api/admin/settings', payload)).data;
}
