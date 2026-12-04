import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuthStore } from '../../../store/auth.store';
import { logout } from '../../../services/auth.service';

export default function CashierScreen() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const router = useRouter();

  const canGoBack = user?.role === 'ADMIN' || user?.role === 'MANAGER';

  async function handleLogout() {
    await logout();
    setUser(null);
    router.replace('/login');
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        {canGoBack && (
          <TouchableOpacity onPress={() => router.replace('/role-select')}>
            <Text style={styles.back}>← Back</Text>
          </TouchableOpacity>
        )}
        <Text style={styles.title}>Cashier</Text>
        <TouchableOpacity onPress={handleLogout}>
          <Text style={styles.logout}>Log Out</Text>
        </TouchableOpacity>
      </View>

      {/* Cashier screen content goes here */}
      <View style={styles.placeholder}>
        <Text style={styles.placeholderText}>Cashier screen — coming soon</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#111' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 56,
    paddingBottom: 16,
    backgroundColor: '#1c1c1e',
  },
  title: { color: '#fff', fontSize: 18, fontWeight: '700' },
  back: { color: '#50c878', fontSize: 14 },
  logout: { color: '#666', fontSize: 14 },
  placeholder: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  placeholderText: { color: '#555', fontSize: 16 },
});
