import api from './api';
import { TableSession } from '../types/api';

export async function getActiveSessions(): Promise<TableSession[]> {
  return (await api.get<TableSession[]>('/api/sessions/active')).data;
}

export async function activateSession(tableId: number | null, groupId: number | null): Promise<TableSession> {
  return (await api.post<TableSession>('/api/sessions/activate', { tableId, groupId })).data;
}

export async function closeSession(sessionId: number): Promise<TableSession> {
  return (await api.post<TableSession>(`/api/sessions/close/${sessionId}`, {})).data;
}

export async function getSessionCode(sessionId: number): Promise<string> {
  const res = await api.get<{ activationCode: string }>('/api/sessions/code', { params: { id: sessionId } });
  return res.data.activationCode;
}

export async function transferSession(
  sessionId: number,
  targetTableId: number | null,
  targetGroupId: number | null,
): Promise<TableSession> {
  return (await api.post<TableSession>(`/api/sessions/${sessionId}/transfer`, {
    tableId: targetTableId,
    groupId: targetGroupId,
  })).data;
}
