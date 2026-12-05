import { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ActivityIndicator,
  ScrollView, Animated, useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuthStore } from '../../../store/auth.store';
import { logout } from '../../../services/auth.service';
import {
  getTables, getFloorElements, resolveSession, getSessionOrders, markItemServed,
} from '../../../services/waiter.service';
import { useStompSubscription } from '../../../hooks/useStompSubscription';
import { FloorElement, Order, RestaurantTable, TableSession } from '../../../types/api';

type PanelTab = 'orders' | 'actions';
interface WaiterCall { sessionId: number; tableId: number; tableLabel: string; }

function tableColors(status: string, selected: boolean, calling: boolean) {
  if (calling)  return { bg: 'rgba(255,59,48,0.14)', border: '#ff3b30' };
  if (selected) return { bg: 'rgba(232,176,75,0.14)', border: '#e8b04b' };
  if (status === 'OCCUPIED') return { bg: 'rgba(52,199,89,0.1)', border: '#34c759' };
  if (status === 'RESERVED') return { bg: 'rgba(255,149,0,0.1)', border: '#ff9500' };
  return { bg: '#1a1a1a', border: '#2c2c2e' };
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
  const { width: SW, height: SH } = useWindowDimensions();
  const isTablet = SW >= 700;
  const canGoBack = user?.role === 'ADMIN' || user?.role === 'MANAGER';

  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [elements, setElements] = useState<FloorElement[]>([]);
  const [loadingFloor, setLoadingFloor] = useState(true);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });

  const [selectedTable, setSelectedTable] = useState<RestaurantTable | null>(null);
  const [session, setSession] = useState<TableSession | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<PanelTab>('orders');
  const [calls, setCalls] = useState<WaiterCall[]>([]);

  const PANEL_H = SH * 0.65;
  const slideAnim = useRef(new Animated.Value(SH)).current;

  useEffect(() => {
    Promise.all([
      getTables().then((d) => setTables(d.filter((t) => t.active))),
      getFloorElements().then(setElements),
    ]).finally(() => setLoadingFloor(false));
  }, []);

  const handleKitchenOrder = useCallback((o: Order) => {
    setOrders((prev) => {
      const idx = prev.findIndex((x) => x.id === o.id);
      if (idx === -1) return prev;
      const next = [...prev]; next[idx] = o; return next;
    });
  }, []);

  const handleWaiterCall = useCallback((event: any) => {
    const call: WaiterCall = { sessionId: event.sessionId, tableId: event.tableId, tableLabel: event.tableLabel };
    setCalls((prev) => prev.find((c) => c.sessionId === call.sessionId) ? prev : [call, ...prev]);
  }, []);

  useStompSubscription('/topic/kitchen/orders', handleKitchenOrder);
  useStompSubscription('/topic/waiter/calls', handleWaiterCall);

  async function openTable(table: RestaurantTable) {
    setSelectedTable(table);
    setPanelTab('orders');
    setLoadingOrders(true);
    setOrders([]);
    setSession(null);
    setPanelOpen(true);

    if (!isTablet) {
      slideAnim.setValue(PANEL_H);
      Animated.timing(slideAnim, { toValue: 0, duration: 280, useNativeDriver: true }).start();
    }

    const sess = await resolveSession(table.id);
    setSession(sess);
    if (sess) setOrders(await getSessionOrders(sess.id));
    setLoadingOrders(false);
  }

  function closePanel() {
    if (!isTablet) {
      Animated.timing(slideAnim, { toValue: PANEL_H, duration: 220, useNativeDriver: true }).start(() => {
        setPanelOpen(false);
        setSelectedTable(null);
        setSession(null);
        setOrders([]);
      });
    } else {
      setPanelOpen(false);
      setSelectedTable(null);
      setSession(null);
      setOrders([]);
    }
  }

  async function handleServeItem(orderId: number, itemId: number) {
    setOrders((prev) =>
      prev.map((o) => o.id === orderId
        ? { ...o, items: o.items.map((it) => it.id === itemId ? { ...it, served: true } : it) }
        : o));
    try {
      const updated = await markItemServed(orderId, itemId);
      setOrders((prev) => prev.map((o) => o.id === orderId ? updated : o));
    } catch {
      setOrders((prev) =>
        prev.map((o) => o.id === orderId
          ? { ...o, items: o.items.map((it) => it.id === itemId ? { ...it, served: false } : it) }
          : o));
    }
  }

  async function handleLogout() {
    await logout(); setUser(null); router.replace('/login');
  }

  const calledIds = new Set(calls.map((c) => c.tableId));

  // ── Floor positioning (center-based, mirroring web translate(-50%,-50%)) ───
  function tPos(t: RestaurantTable) {
    const { w: cw, h: ch } = canvasSize;
    if (!cw || !ch) return null;
    const tw = (t.w / 100) * cw, th = (t.h / 100) * ch;
    return { left: (t.posX / 100) * cw - tw / 2, top: (t.posY / 100) * ch - th / 2, width: tw, height: th };
  }

  function ePos(e: FloorElement) {
    const { w: cw, h: ch } = canvasSize;
    if (!cw || !ch) return null;
    const ew = (e.w / 100) * cw, eh = (e.h / 100) * ch;
    return { left: (e.posX / 100) * cw - ew / 2, top: (e.posY / 100) * ch - eh / 2, width: ew, height: eh };
  }

  // ── Shared content components ────────────────────────────────────────────────
  const callStrip = calls.length > 0 ? (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.callStrip}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 12, alignItems: 'center' }}>
      {calls.map((call) => (
        <TouchableOpacity key={call.sessionId} style={s.callChip}
          onPress={() => { const t = tables.find((x) => x.id === call.tableId); if (t) openTable(t); }}>
          <Text style={s.callChipText}>🔔 {call.tableLabel}</Text>
          <TouchableOpacity hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            onPress={() => setCalls((prev) => prev.filter((c) => c.sessionId !== call.sessionId))}>
            <Text style={s.callChipX}>✕</Text>
          </TouchableOpacity>
        </TouchableOpacity>
      ))}
    </ScrollView>
  ) : null;

  const floorCanvas = (
    <View style={s.canvas}
      onLayout={(e) => setCanvasSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {loadingFloor && (
        <ActivityIndicator color="#e8b04b" size="large" style={StyleSheet.absoluteFill} />
      )}
      {elements.map((el) => {
        const p = ePos(el);
        if (!p) return null;
        return (
          <View key={el.id} style={[s.floorEl, p]}>
            <Text style={s.floorElLabel} numberOfLines={2}>{el.label}</Text>
          </View>
        );
      })}
      {tables.map((t) => {
        const p = tPos(t);
        if (!p) return null;
        const isCalling = calledIds.has(t.id);
        const isSelected = selectedTable?.id === t.id;
        const inactive = t.status === 'AVAILABLE';
        const { bg, border } = tableColors(t.status, isSelected, isCalling);
        return (
          <TouchableOpacity key={t.id} activeOpacity={0.75}
            style={[s.floorTable, p, {
              backgroundColor: bg, borderColor: border,
              borderRadius: t.shape === 'ROUND' ? 999 : 6,
              opacity: inactive ? 0.35 : 1,
            }]}
            onPress={() => openTable(t)}>
            <Text style={s.floorTableLabel}>{t.label}</Text>
            {isCalling && <Text style={{ fontSize: 10 }}>🔔</Text>}
          </TouchableOpacity>
        );
      })}
    </View>
  );

  const panelContent = (
    <View style={{ flex: 1 }}>
      <View style={s.panelHeader}>
        <Text style={s.panelTitle}>{selectedTable?.label ?? '—'}</Text>
        <TouchableOpacity onPress={closePanel} hitSlop={{ top: 8, bottom: 8, left: 12, right: 12 }}>
          <Text style={s.panelClose}>✕</Text>
        </TouchableOpacity>
      </View>

      <View style={s.panelTabs}>
        {(['orders', 'actions'] as PanelTab[]).map((tab) => (
          <TouchableOpacity key={tab} style={[s.panelTab, panelTab === tab && s.panelTabActive]}
            onPress={() => setPanelTab(tab)}>
            <Text style={[s.panelTabText, panelTab === tab && s.panelTabTextActive]}>
              {tab === 'orders' ? 'Orders' : 'Actions'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {loadingOrders ? (
        <ActivityIndicator color="#e8b04b" style={{ marginTop: 32 }} />
      ) : panelTab === 'orders' ? (
        <ScrollView contentContainerStyle={{ padding: 12, gap: 10 }}>
          {!session ? (
            <Text style={s.panelEmpty}>No active session for this table</Text>
          ) : orders.length === 0 ? (
            <Text style={s.panelEmpty}>No active orders</Text>
          ) : (
            orders
              .filter((o) => !['SERVED', 'CANCELLED'].includes(o.status))
              .sort((a, b) => ({ READY: 0, IN_KITCHEN: 1, PENDING: 2 }[a.status as any] ?? 3) - ({ READY: 0, IN_KITCHEN: 1, PENDING: 2 }[b.status as any] ?? 3))
              .map((order) => (
                <View key={order.id} style={s.orderCard}>
                  <View style={s.orderCardTop}>
                    <Text style={s.orderCardId}>Order #{order.id}</Text>
                    <View style={[s.statusBadge, { backgroundColor: orderStatusColor(order.status) + '33' }]}>
                      <Text style={[s.statusBadgeText, { color: orderStatusColor(order.status) }]}>
                        {order.status.replace('_', ' ')}
                      </Text>
                    </View>
                  </View>
                  {order.items.filter((it) => !it.served).map((item) => (
                    <View key={item.id} style={s.itemRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.itemName}>{item.quantity}× {item.name}{item.variationName ? ` (${item.variationName})` : ''}</Text>
                        {(item.notes || item.modifications || item.specialRequest) ? (
                          <Text style={s.itemNote}>{[item.notes, item.modifications, item.specialRequest].filter(Boolean).join(' · ')}</Text>
                        ) : null}
                      </View>
                      {order.status === 'READY' && (
                        <TouchableOpacity style={s.serveBtn} onPress={() => handleServeItem(order.id, item.id)}>
                          <Text style={s.serveBtnText}>Served</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ))}
                </View>
              ))
          )}
        </ScrollView>
      ) : (
        <View style={{ padding: 16, gap: 12 }}>
          {calledIds.has(selectedTable?.id ?? -1) && (
            <TouchableOpacity style={s.dismissBtn}
              onPress={() => setCalls((prev) => prev.filter((c) => c.tableId !== selectedTable?.id))}>
              <Text style={s.dismissBtnText}>🔔 Dismiss Call Alert</Text>
            </TouchableOpacity>
          )}
          <Text style={s.actionInfo}>
            {session ? `Session #${session.id}` : 'No active session'}
            {selectedTable ? `  ·  ${selectedTable.status}` : ''}
          </Text>
        </View>
      )}
    </View>
  );

  // ── Tablet layout ─────────────────────────────────────────────────────────
  if (isTablet) {
    return (
      <SafeAreaView style={s.container}>
        <View style={s.row}>
          <View style={[s.leftPane, { flex: 0.58 }]}>
            <View style={s.header}>
              {canGoBack
                ? <TouchableOpacity onPress={() => router.replace('/role-select')}><Text style={s.back}>← Back</Text></TouchableOpacity>
                : <View style={{ width: 48 }} />}
              <Text style={s.headerTitle}>Floor</Text>
              <View style={s.headerRight}>
                {calls.length > 0 && <View style={s.callBadge}><Text style={s.callBadgeText}>🔔 {calls.length}</Text></View>}
                <TouchableOpacity onPress={handleLogout}><Text style={s.logout}>Log Out</Text></TouchableOpacity>
              </View>
            </View>
            {callStrip}
            {floorCanvas}
          </View>

          <View style={[s.rightPane, { flex: 0.42 }]}>
            {panelOpen ? panelContent : (
              <View style={s.panelIdle}>
                <Text style={s.panelIdleText}>Tap a table to open it</Text>
              </View>
            )}
          </View>
        </View>
      </SafeAreaView>
    );
  }

  // ── Phone layout ──────────────────────────────────────────────────────────
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        {canGoBack
          ? <TouchableOpacity onPress={() => router.replace('/role-select')}><Text style={s.back}>← Back</Text></TouchableOpacity>
          : <View style={{ width: 48 }} />}
        <Text style={s.headerTitle}>Floor</Text>
        <View style={s.headerRight}>
          {calls.length > 0 && <View style={s.callBadge}><Text style={s.callBadgeText}>🔔 {calls.length}</Text></View>}
          <TouchableOpacity onPress={handleLogout}><Text style={s.logout}>Log Out</Text></TouchableOpacity>
        </View>
      </View>

      {callStrip}
      {floorCanvas}

      {panelOpen && (
        <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={closePanel} />
      )}
      {panelOpen && (
        <Animated.View style={[s.panel, { height: PANEL_H, transform: [{ translateY: slideAnim }] }]}>
          {panelContent}
        </Animated.View>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#111' },
  row: { flex: 1, flexDirection: 'row' },

  // Header
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12,
    backgroundColor: '#1c1c1e', borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  back: { color: '#4a9eff', fontSize: 14 },
  logout: { color: '#555', fontSize: 13 },
  callBadge: { backgroundColor: '#ff9500', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  callBadgeText: { color: '#fff', fontWeight: '700', fontSize: 12 },

  // Call strip
  callStrip: { backgroundColor: '#1c1c1e', borderBottomWidth: 1, borderBottomColor: '#2c2c2e', paddingVertical: 8, maxHeight: 52 },
  callChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#3a2000', borderRadius: 20, borderWidth: 1, borderColor: '#ff9500',
    paddingHorizontal: 10, paddingVertical: 5,
  },
  callChipText: { color: '#ff9500', fontSize: 13, fontWeight: '600' },
  callChipX: { color: '#888', fontSize: 11 },

  // Floor canvas
  canvas: {
    flex: 1, backgroundColor: '#0d0d0d', overflow: 'hidden', position: 'relative',
  },
  floorEl: {
    position: 'absolute', backgroundColor: '#252525', borderRadius: 4,
    justifyContent: 'center', alignItems: 'center', overflow: 'hidden',
  },
  floorElLabel: { color: '#555', fontSize: 9, textAlign: 'center' },
  floorTable: {
    position: 'absolute', borderWidth: 1.5,
    justifyContent: 'center', alignItems: 'center',
  },
  floorTableLabel: { color: '#fff', fontSize: 11, fontWeight: '700' },

  // Panes (tablet)
  leftPane: { flexDirection: 'column', borderRightWidth: 1, borderRightColor: '#2c2c2e' },
  rightPane: { backgroundColor: '#1c1c1e' },
  panelIdle: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  panelIdleText: { color: '#444', fontSize: 15 },

  // Panel (phone bottom sheet)
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.55)' },
  panel: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    backgroundColor: '#1c1c1e', borderTopLeftRadius: 16, borderTopRightRadius: 16,
    borderTopWidth: 1, borderTopColor: '#2c2c2e',
    shadowColor: '#000', shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.3, shadowRadius: 12, elevation: 20,
  },
  panelHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  panelTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  panelClose: { color: '#888', fontSize: 17, fontWeight: '400' },
  panelTabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#2c2c2e' },
  panelTab: { flex: 1, paddingVertical: 11, alignItems: 'center' },
  panelTabActive: { borderBottomWidth: 2, borderBottomColor: '#4a9eff' },
  panelTabText: { color: '#888', fontSize: 14, fontWeight: '600' },
  panelTabTextActive: { color: '#4a9eff' },
  panelEmpty: { color: '#555', fontSize: 14, textAlign: 'center', marginTop: 24 },

  // Orders
  orderCard: {
    backgroundColor: '#111', borderRadius: 10, borderWidth: 1, borderColor: '#2c2c2e', overflow: 'hidden',
  },
  orderCardTop: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  orderCardId: { color: '#888', fontSize: 13, fontWeight: '600' },
  statusBadge: { borderRadius: 4, paddingHorizontal: 8, paddingVertical: 3 },
  statusBadgeText: { fontSize: 11, fontWeight: '700' },
  itemRow: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  itemName: { color: '#fff', fontSize: 14 },
  itemNote: { color: '#888', fontSize: 12, marginTop: 2 },
  serveBtn: {
    backgroundColor: '#1a3a1a', borderRadius: 6, paddingHorizontal: 12, paddingVertical: 6,
    borderWidth: 1, borderColor: '#30d158', marginLeft: 8,
  },
  serveBtnText: { color: '#30d158', fontSize: 12, fontWeight: '700' },

  // Actions tab
  dismissBtn: {
    backgroundColor: '#3a2000', borderRadius: 8, paddingVertical: 12, alignItems: 'center',
    borderWidth: 1, borderColor: '#ff9500',
  },
  dismissBtnText: { color: '#ff9500', fontWeight: '700', fontSize: 14 },
  actionInfo: { color: '#555', fontSize: 13, textAlign: 'center' },
});
