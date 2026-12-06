import api from './api';
import { AnalyticsSummary, TopItem } from '../types/api';

export async function getAnalyticsSummary(date?: string): Promise<AnalyticsSummary> {
  return (await api.get('/api/admin/analytics/summary', { params: date ? { date } : {} })).data;
}

export async function getTopItems(from: string, to: string, limit = 10): Promise<TopItem[]> {
  return (await api.get('/api/admin/analytics/top-items', { params: { from, to, limit } })).data;
}
