import * as SecureStore from 'expo-secure-store';
import api from './api';

export type Role = 'ADMIN' | 'MANAGER' | 'CASHIER' | 'WAITER' | 'KITCHEN' | 'DELIVERY';

export interface AuthUser {
  username: string;
  role: Role;
  token: string;
}

function parseJwtPayload(token: string): { sub: string; role: string } | null {
  try {
    const base64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(base64));
  } catch {
    return null;
  }
}

export async function login(username: string, password: string): Promise<AuthUser> {
  const response = await api.post('/api/auth/login', { email: username, password, rememberMe: false });
  const token: string = response.data.token;

  const payload = parseJwtPayload(token);
  if (!payload) throw new Error('Invalid token received');

  const role = (payload.role ?? payload['role']) as Role;

  await SecureStore.setItemAsync('jwt_token', token);

  return { username: payload.sub, role, token };
}

export async function logout(): Promise<void> {
  const { unregisterPushNotifications } = await import('./push.service');
  await unregisterPushNotifications();
  await SecureStore.deleteItemAsync('jwt_token');
}

export interface StaffProfile {
  id: string;
  name: string;
  photo?: string | null;
}

export async function getStaffProfiles(): Promise<StaffProfile[]> {
  const [waiters, kitchen] = await Promise.all([
    api.get<StaffProfile[]>('/api/auth/waiter-profiles'),
    api.get<StaffProfile[]>('/api/auth/kitchen-profiles'),
  ]);
  return [...waiters.data, ...kitchen.data];
}

export async function staffLogin(userId: string, pin: string): Promise<AuthUser> {
  const response = await api.post('/api/auth/waiter-login', { userId, pin });
  const token: string = response.data.token;
  const payload = parseJwtPayload(token);
  if (!payload) throw new Error('Invalid token received');
  const role = payload.role as Role;
  await SecureStore.setItemAsync('jwt_token', token);
  return { username: payload.sub, role, token };
}

export async function getStoredUser(): Promise<AuthUser | null> {
  const token = await SecureStore.getItemAsync('jwt_token');
  if (!token) return null;

  const payload = parseJwtPayload(token);
  if (!payload) return null;

  return { username: payload.sub, role: payload.role as Role, token };
}
