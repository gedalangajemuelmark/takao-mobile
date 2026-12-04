import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import api from './api';

const TOPIC_FOR_ROLE: Record<string, string | null> = {
  KITCHEN: 'kitchen',
  WAITER: 'waiter',
  CASHIER: 'cashier',
  MANAGER: 'waiter',
  ADMIN: null,
  DELIVERY: null,
};

export async function registerForPushNotifications(role: string): Promise<void> {
  const topic = TOPIC_FOR_ROLE[role];
  if (!topic) return;

  if (!Device.isDevice) return;

  const { status: existing } = await Notifications.getPermissionsAsync();
  let finalStatus = existing;

  if (existing !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') return;

  try {
    const projectId = (Constants.expoConfig?.extra as any)?.eas?.projectId as string | undefined;
    const tokenData = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined
    );
    await api.post('/api/push/mobile/subscribe', { token: tokenData.data, topic });
  } catch (err) {
    console.warn('Push registration failed:', err);
  }
}

export async function unregisterPushNotifications(): Promise<void> {
  try {
    const projectId = (Constants.expoConfig?.extra as any)?.eas?.projectId as string | undefined;
    const tokenData = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined
    );
    await api.delete('/api/push/mobile/unsubscribe', { data: { token: tokenData.data } });
  } catch {
    // ignore — token may not be registered
  }
}
