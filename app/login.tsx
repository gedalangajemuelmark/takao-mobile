import { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  FlatList,
  Dimensions,
  KeyboardAvoidingView,
  Platform,
  Image,
} from 'react-native';
import * as Updates from 'expo-updates';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { login, staffLogin, getStaffProfiles, StaffProfile } from '../services/auth.service';
import { registerForPushNotifications } from '../services/push.service';
import { useAuthStore } from '../store/auth.store';

const AVATAR_COLORS = ['#e8b04b', '#4b9ee8', '#e84b7a', '#4be87a', '#a04be8', '#e8714b'];

function avatarColor(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function firstName(name: string) {
  return name.split(' ')[0];
}

const NUM_COLS = 3;
const { width } = Dimensions.get('window');
const CARD_SIZE = (width - 48 - (NUM_COLS - 1) * 12) / NUM_COLS;

type Mode = 'grid' | 'pin' | 'admin';

const NUMPAD: string[][] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['', '0', '⌫'],
];

export default function LoginScreen() {
  const [mode, setMode] = useState<Mode>('grid');
  const [profiles, setProfiles] = useState<StaffProfile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(true);
  const [selected, setSelected] = useState<StaffProfile | null>(null);
  const [pin, setPin] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const setUser = useAuthStore((s) => s.setUser);
  const router = useRouter();

  useEffect(() => {
    getStaffProfiles()
      .then(setProfiles)
      .catch(() => setError('Could not load staff. Check connection.'))
      .finally(() => setLoadingProfiles(false));
  }, []);

  async function routeByRole(role: string) {
    registerForPushNotifications(role);
    if (role === 'ADMIN' || role === 'MANAGER') router.replace('/role-select');
    else if (role === 'WAITER') router.replace('/(screens)/waiter');
    else if (role === 'CASHIER') router.replace('/(screens)/cashier');
    else if (role === 'KITCHEN') router.replace('/(screens)/kds');
    else setError('This role does not have mobile access.');
  }

  async function handlePinDigit(digit: string) {
    if (loading || pin.length >= 4) return;
    const next = pin + digit;
    setPin(next);
    setError('');
    if (next.length === 4) {
      setLoading(true);
      try {
        const user = await staffLogin(selected!.id, next);
        setUser(user);
        routeByRole(user.role);
      } catch {
        setError('Wrong PIN. Try again.');
        setPin('');
      } finally {
        setLoading(false);
      }
    }
  }

  function handlePinBack() {
    if (loading) return;
    setPin((p) => p.slice(0, -1));
    setError('');
  }

  async function handleAdminLogin() {
    if (!email || !password) {
      setError('Enter email and password.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const user = await login(email, password);
      setUser(user);
      routeByRole(user.role);
    } catch {
      setError('Credenciales incorrectas. Inténtalo de nuevo.');
    } finally {
      setLoading(false);
    }
  }

  if (mode === 'grid') {
    return (
      <SafeAreaView style={styles.container}>
        <Text style={styles.logo}>TAKAO</Text>
        <Text style={styles.subtitle}>¿Quién inicia sesión?</Text>

        {loadingProfiles ? (
          <ActivityIndicator color="#e8b04b" size="large" style={{ marginTop: 48 }} />
        ) : (
          <FlatList
            data={profiles}
            keyExtractor={(item) => item.id}
            numColumns={NUM_COLS}
            style={{ flex: 1, width: '100%' }}
            contentContainerStyle={styles.grid}
            columnWrapperStyle={{ gap: 12 }}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={[styles.profileCard, { width: CARD_SIZE }]}
                onPress={() => {
                  setSelected(item);
                  setPin('');
                  setError('');
                  setMode('pin');
                }}
              >
                {item.photo ? (
                  <Image source={{ uri: item.photo }} style={styles.avatar} />
                ) : (
                  <View style={[styles.avatar, { backgroundColor: avatarColor(item.name) }]}>
                    <Text style={styles.avatarText}>{item.name[0].toUpperCase()}</Text>
                  </View>
                )}
                <Text style={styles.profileName} numberOfLines={1}>
                  {firstName(item.name)}
                </Text>
              </TouchableOpacity>
            )}
          />
        )}

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <TouchableOpacity
          style={styles.adminLink}
          onPress={() => {
            setMode('admin');
            setError('');
          }}
        >
          <Text style={styles.adminLinkText}>Acceso Admin</Text>
        </TouchableOpacity>
        <VersionLabel />
      </SafeAreaView>
    );
  }

  if (mode === 'pin') {
    return (
      <SafeAreaView style={styles.container}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => {
            setMode('grid');
            setPin('');
            setError('');
          }}
        >
          <Text style={styles.backBtnText}>← Atrás</Text>
        </TouchableOpacity>

        {selected!.photo ? (
          <Image source={{ uri: selected!.photo }} style={styles.bigAvatar} />
        ) : (
          <View style={[styles.bigAvatar, { backgroundColor: avatarColor(selected!.name) }]}>
            <Text style={styles.bigAvatarText}>{selected!.name[0].toUpperCase()}</Text>
          </View>
        )}
        <Text style={styles.selectedName}>{selected!.name}</Text>
        <Text style={styles.pinLabel}>Introduce PIN</Text>

        <View style={styles.pinDots}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={[styles.dot, pin.length > i && styles.dotFilled]} />
          ))}
        </View>

        {error ? <Text style={styles.error}>{error}</Text> : null}

        {loading ? (
          <ActivityIndicator color="#e8b04b" size="large" style={{ marginTop: 32 }} />
        ) : (
          <View style={styles.numpad}>
            {NUMPAD.map((row, ri) => (
              <View key={ri} style={styles.numpadRow}>
                {row.map((key, ki) => (
                  <TouchableOpacity
                    key={ki}
                    style={[styles.numpadKey, key === '' && styles.numpadKeyEmpty]}
                    onPress={() => {
                      if (key === '⌫') handlePinBack();
                      else if (key !== '') handlePinDigit(key);
                    }}
                    disabled={key === ''}
                    activeOpacity={key === '' ? 1 : 0.6}
                  >
                    <Text style={styles.numpadKeyText}>{key}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ))}
          </View>
        )}
      </SafeAreaView>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <SafeAreaView style={{ width: '100%', alignItems: 'center' }}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => {
            setMode('grid');
            setError('');
          }}
        >
          <Text style={styles.backBtnText}>← Atrás</Text>
        </TouchableOpacity>

        <View style={styles.adminCard}>
          <Text style={styles.logo}>TAKAO</Text>
          <Text style={styles.subtitle}>Acceso Admin</Text>

          <TextInput
            style={styles.input}
            placeholder="Correo electrónico"
            placeholderTextColor="#999"
            autoCapitalize="none"
            keyboardType="email-address"
            value={email}
            onChangeText={setEmail}
          />
          <TextInput
            style={styles.input}
            placeholder="Contraseña"
            placeholderTextColor="#999"
            secureTextEntry
            value={password}
            onChangeText={setPassword}
          />

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <TouchableOpacity style={styles.button} onPress={handleAdminLogin} disabled={loading}>
            {loading ? (
              <ActivityIndicator color="#111" />
            ) : (
              <Text style={styles.buttonText}>Entrar</Text>
            )}
          </TouchableOpacity>
        </View>
      </SafeAreaView>
      <VersionLabel />
    </KeyboardAvoidingView>
  );
}

function VersionLabel() {
  const updateId = Updates.updateId;
  const label = updateId ? `OTA ${updateId.slice(0, 8)}` : 'v1.0.0';
  return <Text style={{ color: '#aaa', fontSize: 12, textAlign: 'center', paddingVertical: 12 }}>{label}</Text>;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#111',
    alignItems: 'center',
  },
  logo: {
    fontSize: 32,
    fontWeight: '800',
    color: '#fff',
    letterSpacing: 4,
    marginTop: 32,
  },
  subtitle: {
    fontSize: 14,
    color: '#888',
    marginTop: 6,
    marginBottom: 24,
    letterSpacing: 0.5,
  },
  grid: {
    paddingHorizontal: 24,
    paddingBottom: 16,
    rowGap: 12,
  },
  profileCard: {
    backgroundColor: '#1c1c1e',
    borderRadius: 14,
    paddingVertical: 18,
    alignItems: 'center',
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
    overflow: 'hidden',
  },
  avatarText: {
    fontSize: 22,
    fontWeight: '700',
    color: '#111',
  },
  profileName: {
    fontSize: 13,
    color: '#fff',
    fontWeight: '500',
  },
  adminLink: {
    paddingVertical: 20,
    paddingHorizontal: 24,
  },
  adminLinkText: {
    color: '#555',
    fontSize: 13,
  },
  error: {
    color: '#ff4d4f',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 8,
    paddingHorizontal: 24,
  },
  backBtn: {
    alignSelf: 'flex-start',
    marginLeft: 16,
    marginTop: 8,
    padding: 8,
  },
  backBtnText: {
    color: '#e8b04b',
    fontSize: 15,
  },
  bigAvatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 24,
    marginBottom: 12,
    overflow: 'hidden',
  },
  bigAvatarText: {
    fontSize: 34,
    fontWeight: '700',
    color: '#111',
  },
  selectedName: {
    fontSize: 20,
    fontWeight: '700',
    color: '#fff',
    marginBottom: 4,
  },
  pinLabel: {
    fontSize: 13,
    color: '#888',
    marginBottom: 24,
  },
  pinDots: {
    flexDirection: 'row',
    gap: 16,
  },
  dot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#555',
    backgroundColor: 'transparent',
  },
  dotFilled: {
    backgroundColor: '#e8b04b',
    borderColor: '#e8b04b',
  },
  numpad: {
    marginTop: 32,
    gap: 12,
  },
  numpadRow: {
    flexDirection: 'row',
    gap: 16,
  },
  numpadKey: {
    width: 72,
    minHeight: 72,
    borderRadius: 36,
    backgroundColor: '#1c1c1e',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 8,
  },
  numpadKeyEmpty: {
    backgroundColor: 'transparent',
  },
  numpadKeyText: {
    fontSize: 24,
    fontWeight: '500',
    color: '#fff',
  },
  adminCard: {
    width: '85%',
    backgroundColor: '#1c1c1e',
    borderRadius: 16,
    padding: 28,
    alignItems: 'center',
    marginTop: 48,
  },
  input: {
    width: '100%',
    backgroundColor: '#2c2c2e',
    color: '#fff',
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 15,
    marginBottom: 14,
  },
  button: {
    width: '100%',
    backgroundColor: '#e8b04b',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 6,
  },
  buttonText: {
    color: '#111',
    fontWeight: '700',
    fontSize: 15,
    letterSpacing: 0.5,
  },
});
