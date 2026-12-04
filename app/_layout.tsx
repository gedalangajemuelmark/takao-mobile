import { useEffect } from 'react';
import { Platform } from 'react-native';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useAuthStore } from '../store/auth.store';
import { getStoredUser } from '../services/auth.service';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

if (Platform.OS === 'android') {
  Notifications.setNotificationChannelAsync('default', {
    name: 'TAKAO Staff',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#e8b04b',
  });
}

export default function RootLayout() {
  const { user, setUser } = useAuthStore();
  const router = useRouter();
  const segments = useSegments();

  useEffect(() => {
    getStoredUser().then((stored) => {
      if (stored) setUser(stored);
    });
  }, []);

  useEffect(() => {
    const inAuthGroup = segments[0] === '(screens)';

    if (!user && inAuthGroup) {
      router.replace('/login');
    } else if (user && !inAuthGroup && segments[0] !== 'role-select') {
      const role = user.role;
      if (role === 'ADMIN' || role === 'MANAGER') {
        router.replace('/role-select');
      } else if (role === 'WAITER') {
        router.replace('/(screens)/waiter');
      } else if (role === 'CASHIER') {
        router.replace('/(screens)/cashier');
      } else if (role === 'KITCHEN') {
        router.replace('/(screens)/kds');
      } else {
        router.replace('/login');
      }
    }
  }, [user, segments]);

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="login" />
      <Stack.Screen name="role-select" />
      <Stack.Screen name="(screens)" />
    </Stack>
  );
}
