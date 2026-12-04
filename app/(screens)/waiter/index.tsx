import { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, FlatList,
  ActivityIndicator, ScrollView, Dimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuthStore } from '../../../store/auth.store';
import { logout } from '../../../services/auth.service';
import { getTables, resolveSession, getSessionOrders, markItemServed } from '../../../services/waiter.service';
import { useStompSubscription } from '../../../hooks/useStompSubscription';
import { Order, RestaurantTable, TableSession } from '../../../types/api';

const { width } = Dimensions.get('window');
const COLS = 3;
const CARD = (width - 32 - (COLS - 1) * 10) / COLS;

type View = 'tables' | 'detail';
interface WaiterCall { sessionId: number; tableId: number; tableLabel: string; }

function statusColor(status: string) {
  if (status === 'OCCUPIED') return '#0a84ff';
  if (status === 'RESERVED') return '#ff9500';
  return '#3a3a3c';
}

function orderStatusColor(status: string) {
  if (status === 'READY') return '#30d158';
  if (status === 'IN_KITCHEN') return '#0a84ff';
  if (status === 'PENDING') return '#ff9500';
  return '#555';
}

export default function WaiterScreen() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const router = useRouter();
  const canGoBack = user?.role === 'ADMIN' || user?.role === 'MANAGER';

  const [view, setView] = useState<View>('tables');
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [loadingTables, setLoadingTables] = useState(true);
  const [selectedTable, setSelectedTable] = useState<RestaurantTable | null>(null);
  const [session, setSession] = useState<TableSession | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [calls, setCalls] = useState<WaiterCall[]>([]);

  useEffect(() => {
    getTables()
      .then((data) => setTables(data.filter((t) => t.active)))
      .finally(() => setLoadingTables(false));
  }, []);

  const handleKitchenOrder = useCallback((o: Order) => {
    setOrders((prev) => {
      const idx = prev.findIndex((x) => x.id === o.id);
      if (idx === -1) return prev;
      const next = [...prev];
      next[idx] = o;
      return next;
    });
  }, []);

  const handleWaiterCall = useCallback((event: any) => {
    const call: WaiterCall = {
      sessionId: event.sessionId,
      tableId: event.tableId,
      tableLabel: event.tableLabel,
    };
    setCalls((prev) => {
      if (prev.find((c) => c.sessionId === call.sessionId)) return prev;
      return [call, ...prev];
    });
  }, []);

  useStompSubscription('/topic/kitchen/orders', handleKitchenOrder);
  useStompSubscription('/topic/waiter/calls', handleWaiterCall);

  async function openTable(table: RestaurantTable) {
    if (table.status !== 'OCCUPIED') return;
    setSelectedTable(table);
    setView('detail');
    setLoadingOrders(true);
    setOrders([]);
    const sess = await resolveSession(table.id);
    setSession(sess);
    if (sess) {
      const data = await getSessionOrders(sess.id);
      setOrders(data);
    }
    setLoadingOrders(false);
  }

  function goBack() {
    setView('tables');
    setSelectedTable(null);
    setSession(null);
    setOrders([]);
  }

  async function handleServeItem(orderId: number, itemId: number) {
    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId
          ? { ...o, items: o.items.map((it) => (it.id === itemId ? { ...it, served: true } : it)) }
          : o
      )
    );
    try {
      const updated = await markItemServed(orderId, itemId);
      setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
    } catch {
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? { ...o, items: o.items.map((it) => (it.id === itemId ? { ...it, served: false } : it)) }
            : o
        )
      );
    }
  }

  async function handleLogout() {
    await logout();
    setUser(null);
    router.replace('/login');
  }

  const hasReadyOrder = (tableId: number) => {
    if (selectedTable?.id === tableId && view === 'detail') {
      return orders.some((o) => o.status === 'READY');
    }
    return false;
  };

  const calledTableIds = new Set(calls.map((c) => c.tableId));

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        {view === 'detail' ? (
          <TouchableOpacity onPress={goBack}>
            <Text style={s.back}>← Tables</Text>
          </TouchableOpacity>
        ) : canGoBack ? (
          <TouchableOpacity onPress={() => router.replace('/role-select')}>
            <Text style={s.back}>← Back</Text>
          </TouchableOpacity>
        ) : <View style={s.headerPlaceholder} />}

        <Text style={s.title}>
          {view === 'detail' && selectedTable ? selectedTable.label : 'Tables'}
        </Text>

        <View style={s.headerRight}>
          {calls.length > 0 && (
            <View style={s.callBadge}>
              <Text style={s.callBadgeText}>🔔 {calls.length}</Text>
            </View>
          )}
          <TouchableOpacity onPress={handleLogout}>
            <Text style={s.logout}>Log Out</Text>
          </TouchableOpacity>
        </View>
      </View>

      {calls.length > 0 && (
        <View style={s.callBanner}>
          <Text style={s.callBannerText}>
            🔔 Table {calls[0].tableLabel} is calling
          </Text>
          <TouchableOpacity onPress={() => setCalls((prev) => prev.slice(1))}>
            <Text style={s.callDismiss}>Dismiss</Text>
          </TouchableOpacity>
        </View>
      )}

      {view === 'tables' && (
        loadingTables ? (
          <ActivityIndicator color="#e8b04b" size="large" style={{ marginTop: 48 }} />
        ) : (
          <FlatList
            data={tables}
            keyExtractor={(t) => String(t.id)}
            numColumns={COLS}
            contentContainerStyle={{ padding: 16, rowGap: 10 }}
            columnWrapperStyle={{ gap: 10 }}
            renderItem={({ item: t }) => (
              <TouchableOpacity
                style={[s.tableCard, { width: CARD }, t.status !== 'OCCUPIED' && s.tableCardDim]}
                onPress={() => openTable(t)}
                activeOpacity={t.status === 'OCCUPIED' ? 0.7 : 0.9}
              >
                <View style={[s.tableCircle, { backgroundColor: statusColor(t.status) }]}>
                  <Text style={s.tableCircleText}>{t.label}</Text>
                </View>
                <Text style={s.tableStatus}>{t.status}</Text>
                {calledTableIds.has(t.id) && <Text style={s.tableCall}>🔔</Text>}
              </TouchableOpacity>
            )}
          />
        )
      )}

      {view === 'detail' && (
        loadingOrders ? (
          <ActivityIndicator color="#e8b04b" size="large" style={{ marginTop: 48 }} />
        ) : orders.length === 0 ? (
          <View style={s.empty}>
            <Text style={s.emptyText}>No active orders for this table</Text>
          </View>
        ) : (
          <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
            {orders
              .filter((o) => !['SERVED', 'CANCELLED'].includes(o.status))
              .sort((a, b) => {
                const rank = { READY: 0, IN_KITCHEN: 1, PENDING: 2 };
                return (rank[a.status as keyof typeof rank] ?? 3) - (rank[b.status as keyof typeof rank] ?? 3);
              })
              .map((order) => (
                <View key={order.id} style={s.orderCard}>
                  <View style={s.orderHeader}>
                    <Text style={s.orderId}>Order #{order.id}</Text>
                    <View style={[s.orderBadge, { backgroundColor: orderStatusColor(order.status) + '33' }]}>
                      <Text style={[s.orderBadgeText, { color: orderStatusColor(order.status) }]}>
                        {order.status.replace('_', ' ')}
                      </Text>
                    </View>
                  </View>
                  {order.items
                    .filter((it) => !it.served)
                    .map((item) => (
                      <View key={item.id} style={s.itemRow}>
                        <View style={s.itemLeft}>
                          <Text style={s.itemName}>
                            {item.quantity}× {item.name}
                            {item.variationName ? ` (${item.variationName})` : ''}
                          </Text>
                          {(item.notes || item.modifications || item.specialRequest) ? (
                            <Text style={s.itemNote}>
                              {[item.notes, item.modifications, item.specialRequest].filter(Boolean).join(' · ')}
                            </Text>
                          ) : null}
                        </View>
                        {order.status === 'READY' && (
                          <TouchableOpacity
                            style={s.serveBtn}
                            onPress={() => handleServeItem(order.id, item.id)}
                          >
                            <Text style={s.serveBtnText}>Served</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    ))}
                </View>
              ))}
          </ScrollView>
        )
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
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { color: '#fff', fontSize: 17, fontWeight: '700' },
  back: { color: '#4a9eff', fontSize: 14 },
  logout: { color: '#555', fontSize: 13 },
  callBadge: {
    backgroundColor: '#ff9500', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2,
  },
  callBadgeText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  callBanner: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#3a2000', paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: '#ff9500',
  },
  callBannerText: { color: '#ff9500', fontWeight: '600', fontSize: 14 },
  callDismiss: { color: '#888', fontSize: 13 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyText: { color: '#555', fontSize: 16 },
  tableCard: {
    backgroundColor: '#1c1c1e', borderRadius: 12, paddingVertical: 14,
    alignItems: 'center', borderWidth: 1, borderColor: '#2c2c2e',
  },
  tableCardDim: { opacity: 0.4 },
  tableCircle: {
    width: 44, height: 44, borderRadius: 22,
    justifyContent: 'center', alignItems: 'center', marginBottom: 6,
  },
  tableCircleText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  tableStatus: { color: '#888', fontSize: 10, letterSpacing: 0.5, textTransform: 'uppercase' },
  tableCall: { fontSize: 14, marginTop: 4 },
  orderCard: {
    backgroundColor: '#1c1c1e', borderRadius: 12,
    borderWidth: 1, borderColor: '#2c2c2e', overflow: 'hidden',
  },
  orderHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: 12, borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  orderId: { color: '#888', fontSize: 13, fontWeight: '600' },
  orderBadge: { borderRadius: 4, paddingHorizontal: 8, paddingVertical: 3 },
  orderBadgeText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },
  itemRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 12, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  itemLeft: { flex: 1 },
  itemName: { color: '#fff', fontSize: 14 },
  itemNote: { color: '#888', fontSize: 12, marginTop: 2 },
  serveBtn: {
    backgroundColor: '#1a3a1a', borderRadius: 6, paddingHorizontal: 12, paddingVertical: 6,
    borderWidth: 1, borderColor: '#30d158', marginLeft: 8,
  },
  serveBtnText: { color: '#30d158', fontSize: 12, fontWeight: '700' },
});
