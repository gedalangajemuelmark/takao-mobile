import api from './api';
import { Staff } from '../types/api';

export async function getStaff(): Promise<Staff[]> {
  return (await api.get('/api/admin/staff')).data;
}

export async function createStaff(payload: { name: string; pin: string; role: string }): Promise<Staff> {
  return (await api.post('/api/admin/staff', payload)).data;
}

export async function changeStaffPin(id: number, pin: string): Promise<void> {
  await api.patch(`/api/admin/staff/${id}/pin`, { pin });
}

export async function deleteStaff(id: number): Promise<void> {
  await api.delete(`/api/admin/staff/${id}`);
}
