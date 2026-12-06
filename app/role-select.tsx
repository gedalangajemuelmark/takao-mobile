import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuthStore } from '../store/auth.store';
import { logout } from '../services/auth.service';

type RoleOption = {
  label: string;
  route: '/(screens)/waiter' | '/(screens)/cashier' | '/(screens)/kds' | '/(screens)/admin';
  color: string;
};

const ROLE_OPTIONS: RoleOption[] = [
  { label: 'Camarero',       route: '/(screens)/waiter',  color: '#4a9eff' },
  { label: 'Cajero',         route: '/(screens)/cashier', color: '#50c878' },
  { label: 'KDS',            route: '/(screens)/kds',     color: '#ff6b35' },
  { label: 'Panel Admin',    route: '/(screens)/admin',   color: '#e8b04b' },
];

export default function RoleSelectScreen() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const router = useRouter();

  async function handleLogout() {
    await logout();
    setUser(null);
    router.replace('/login');
  }

  return (
    <View style={styles.container}>
      <Text style={styles.greeting}>Bienvenido, {user?.username}</Text>
      <Text style={styles.prompt}>Elige una pantalla</Text>

      <View style={styles.grid}>
        {ROLE_OPTIONS.map((opt) => (
          <TouchableOpacity
            key={opt.route}
            style={[styles.card, { borderColor: opt.color }]}
            onPress={() => router.push(opt.route)}
          >
            <Text style={[styles.cardLabel, { color: opt.color }]}>{opt.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <TouchableOpacity style={styles.logoutButton} onPress={handleLogout}>
        <Text style={styles.logoutText}>Cerrar sesión</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#111',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  greeting: {
    color: '#fff',
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 6,
  },
  prompt: {
    color: '#888',
    fontSize: 14,
    marginBottom: 40,
    letterSpacing: 0.5,
  },
  grid: {
    width: '100%',
    gap: 16,
  },
  card: {
    borderWidth: 2,
    borderRadius: 14,
    paddingVertical: 28,
    alignItems: 'center',
    backgroundColor: '#1c1c1e',
  },
  cardLabel: {
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 1,
  },
  logoutButton: {
    marginTop: 48,
  },
  logoutText: {
    color: '#666',
    fontSize: 14,
  },
});
