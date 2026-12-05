import { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, FlatList,
  ActivityIndicator, ScrollView, useWindowDimensions,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { useAuthStore } from '../../../store/auth.store';
import { logout } from '../../../services/auth.service';
import { getKitchenOrders, markKitchenItemReady, updateKitchenOrderStatus } from '../../../services/kds.service';
import { useStompSubscription } from '../../../hooks/useStompSubscription';
import { Order } from '../../../types/api';

function parseDate(dt: any): Date {
  if (Array.isArray(dt)) {
    const [y, mo, d, h = 0, m = 0, s = 0] = dt;
    return new Date(y, mo - 1, d, h, m, s);
  }
  return new Date(dt);
}

function elapsed(dt: any): string {
  const mins = Math.floor((Date.now() - parseDate(dt).getTime()) / 60000);
  if (mins < 1) return '<1m';
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function orderLabel(o: Order): string {
  if (o.tableLabel) return o.tableLabel;
  if (o.orderType === 'DELIVERY') return `Delivery · ${o.customerName ?? ''}`;
  return `Takeaway · ${o.customerName ?? ''}`;
}

const ACTIVE = ['PENDING', 'IN_KITCHEN'];

export default function KdsScreen() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const router = useRouter();
  const { width: SW } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const numCols = SW >= 1024 ? 3 : SW >= 700 ? 2 : 1;
  const canGoBack = user?.role === 'ADMIN' || user?.role === 'MANAGER';

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    getKitchenOrders()
      .then((data) => setOrders(data.filter((o) => ACTIVE.includes(o.status))))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);

  const handleWsOrder = useCallback((o: Order) => {
    setOrders((prev) => {
      if (!ACTIVE.includes(o.status)) return prev.filter((x) => x.id !== o.id);
      const idx = prev.findIndex((x) => x.id === o.id);
      if (idx === -1) {
        // Brand-new order arriving — alert kitchen
        const label = o.tableLabel ?? o.customerName ?? 'New order';
        const itemCount = o.items.length;
        Notifications.scheduleNotificationAsync({
          content: {
            title: 'New order',
            body: `${label} · ${itemCount} item${itemCount !== 1 ? 's' : ''}`,
            sound: true,
          },
          trigger: null,
        });
        return [o, ...prev];
      }
      const next = [...prev];
      next[idx] = o;
      return next;
    });
  }, []);

  useStompSubscription('/topic/kitchen/orders', handleWsOrder);

  async function handleStart(orderId: number) {
    try {
      const updated = await updateKitchenOrderStatus(orderId, 'IN_KITCHEN');
      setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
    } catch {}
  }

  async function handleItemReady(orderId: number, itemId: number) {
    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId
          ? { ...o, items: o.items.map((it) => (it.id === itemId ? { ...it, ready: true } : it)) }
          : o
      )
    );
    try {
      const updated = await markKitchenItemReady(orderId, itemId);
      setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
      if (ACTIVE.includes(updated.status) === false) {
        setOrders((prev) => prev.filter((o) => o.id !== orderId));
      }
    } catch {
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? { ...o, items: o.items.map((it) => (it.id === itemId ? { ...it, ready: false } : it)) }
            : o
        )
      );
    }
  }

  async function handleMarkReady(orderId: number) {
    try {
      const updated = await updateKitchenOrderStatus(orderId, 'READY');
      setOrders((prev) => prev.filter((o) => o.id !== updated.id));
    } catch {}
  }

  async function handleLogout() {
    await logout();
    setUser(null);
    router.replace('/login');
  }

  const sorted = [...orders].sort(
    (a, b) => parseDate(a.submittedAt).getTime() - parseDate(b.submittedAt).getTime()
  );

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        {canGoBack ? (
          <TouchableOpacity onPress={() => router.replace('/role-select')}>
            <Text style={s.back}>← Back</Text>
          </TouchableOpacity>
        ) : <View style={s.headerPlaceholder} />}
        <Text style={s.title}>Kitchen Display</Text>
        <TouchableOpacity onPress={handleLogout}>
          <Text style={s.logout}>Log Out</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <ActivityIndicator color="#e8b04b" size="large" style={{ marginTop: 48 }} />
      ) : sorted.length === 0 ? (
        <View style={s.empty}>
          <Text style={s.emptyText}>No active orders</Text>
        </View>
      ) : (
        <FlatList
          data={sorted}
          keyExtractor={(o) => String(o.id)}
          numColumns={numCols}
          key={numCols}
          contentContainerStyle={{ padding: 12, gap: 12, paddingBottom: 12 + insets.bottom }}
          columnWrapperStyle={numCols > 1 ? { gap: 12 } : undefined}
          renderItem={({ item: o }) => (
            <View style={[s.card, o.rush && s.cardRush, numCols > 1 && { flex: 1 }]}>
              {o.rush && (
                <View style={s.rushBanner}>
                  <Text style={s.rushText}>⚡ RUSH</Text>
                </View>
              )}
              <View style={[s.cardHeader, o.status === 'IN_KITCHEN' ? s.headerBlue : s.headerOrange]}>
                <Text style={s.cardLabel}>{orderLabel(o)}</Text>
                <View style={s.cardMeta}>
                  <Text style={s.cardTime}>{elapsed(o.submittedAt)}</Text>
                  <View style={s.badge}>
                    <Text style={s.badgeText}>
                      {o.status === 'PENDING' ? 'PENDING' : 'IN KITCHEN'}
                    </Text>
                  </View>
                </View>
              </View>

              <View style={s.items}>
                {o.items.map((item) => (
                  <TouchableOpacity
                    key={item.id}
                    style={s.itemRow}
                    onPress={() => o.status === 'IN_KITCHEN' && !item.ready && handleItemReady(o.id, item.id)}
                    activeOpacity={o.status === 'IN_KITCHEN' && !item.ready ? 0.6 : 1}
                  >
                    <View style={[s.checkbox, item.ready && s.checkboxDone]}>
                      {item.ready && <Text style={s.checkmark}>✓</Text>}
                    </View>
                    <View style={s.itemInfo}>
                      <Text style={[s.itemName, item.ready && s.itemDone]}>
                        {item.quantity}× {item.name}
                        {item.variationName ? ` (${item.variationName})` : ''}
                      </Text>
                      {(item.notes || item.modifications || item.specialRequest) ? (
                        <Text style={s.itemNote}>
                          {[item.notes, item.modifications, item.specialRequest].filter(Boolean).join(' · ')}
                        </Text>
                      ) : null}
                    </View>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={s.cardFooter}>
                {o.status === 'PENDING' ? (
                  <TouchableOpacity style={s.btnStart} onPress={() => handleStart(o.id)}>
                    <Text style={s.btnStartText}>Start Cooking</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity style={s.btnReady} onPress={() => handleMarkReady(o.id)}>
                    <Text style={s.btnReadyText}>Mark All Ready</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#111' },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12, backgroundColor: '#1c1c1e',
    borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  headerPlaceholder: { width: 48 },
  title: { color: '#fff', fontSize: 17, fontWeight: '700' },
  back: { color: '#ff6b35', fontSize: 14 },
  logout: { color: '#555', fontSize: 13 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyText: { color: '#555', fontSize: 16 },
  card: {
    backgroundColor: '#1c1c1e', borderRadius: 12,
    overflow: 'hidden', borderWidth: 1, borderColor: '#2c2c2e',
  },
  cardRush: { borderColor: '#ff3b30', borderWidth: 2 },
  rushBanner: { backgroundColor: '#ff3b30', paddingVertical: 4, alignItems: 'center' },
  rushText: { color: '#fff', fontWeight: '800', fontSize: 12, letterSpacing: 1 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12 },
  headerOrange: { backgroundColor: '#3a2800' },
  headerBlue: { backgroundColor: '#00234a' },
  cardLabel: { color: '#fff', fontWeight: '700', fontSize: 16 },
  cardMeta: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTime: { color: '#aaa', fontSize: 13 },
  badge: { backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '600', letterSpacing: 0.5 },
  items: { paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  itemRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  checkbox: {
    width: 22, height: 22, borderRadius: 4, borderWidth: 2, borderColor: '#444',
    justifyContent: 'center', alignItems: 'center', marginTop: 1, flexShrink: 0,
  },
  checkboxDone: { backgroundColor: '#30d158', borderColor: '#30d158' },
  checkmark: { color: '#111', fontSize: 13, fontWeight: '800' },
  itemInfo: { flex: 1 },
  itemName: { color: '#fff', fontSize: 15 },
  itemDone: { color: '#555', textDecorationLine: 'line-through' },
  itemNote: { color: '#888', fontSize: 12, marginTop: 2 },
  cardFooter: { padding: 12, paddingTop: 4 },
  btnStart: {
    backgroundColor: '#e8b04b', borderRadius: 8, paddingVertical: 10, alignItems: 'center',
  },
  btnStartText: { color: '#111', fontWeight: '700', fontSize: 14 },
  btnReady: {
    backgroundColor: '#1a3a1a', borderRadius: 8, paddingVertical: 10, alignItems: 'center',
    borderWidth: 1, borderColor: '#30d158',
  },
  btnReadyText: { color: '#30d158', fontWeight: '700', fontSize: 14 },
});
