import { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ActivityIndicator,
  ScrollView, FlatList, Animated, TextInput, Modal,
  useWindowDimensions, LayoutAnimation, Platform, UIManager,
} from 'react-native';

if (Platform.OS === 'android') UIManager.setLayoutAnimationEnabledExperimental?.(true);
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { useAuthStore } from '../../../store/auth.store';
import { logout } from '../../../services/auth.service';
import { getTables, getFloorElements, getSessionOrders, markItemServed } from '../../../services/waiter.service';
import { getPublicConfig } from '../../../services/settings.service';
import { getActiveSessions, activateSession, closeSession, getSessionCode } from '../../../services/session.service';
import { getCategories, getMenuItems } from '../../../services/menu.service';
import { getCart, addToCart, updateCartItem, removeCartItem, sendToKitchen } from '../../../services/cart.service';
import {
  getWaiterBridgeUrl, setWaiterBridgeUrl,
  fetchAndCachePrinters, getCachedPrinters, printKitchenTickets,
} from '../../../services/waiter-print.service';
import { useStompSubscription } from '../../../hooks/useStompSubscription';
import {
  Category, CartState, FloorElement, MenuItem, MenuItemVariation,
  Order, RestaurantTable, TableSession, PrinterConfig,
} from '../../../types/api';

type PanelTab = 'cart' | 'orders' | 'menu' | 'actions';
interface WaiterCall { sessionId: number; tableId: number; tableLabel: string; }

function tableColors(hasSession: boolean, selected: boolean, calling: boolean, reserved: boolean) {
  if (calling)  return { bg: 'rgba(255,69,58,0.22)',  border: '#ff453a', label: '#ff8580' };
  if (selected) return { bg: 'rgba(232,176,75,0.22)', border: '#e8b04b', label: '#e8b04b' };
  if (hasSession) return { bg: 'rgba(48,209,88,0.18)', border: '#30d158', label: '#30d158' };
  if (reserved) return { bg: 'rgba(255,159,10,0.15)', border: '#ff9f0a', label: '#ff9f0a' };
  return { bg: '#1c2030', border: '#40485e', label: '#90a0c0' };
}

function orderStatusColor(status: string) {
  if (status === 'READY')      return '#30d158';
  if (status === 'IN_KITCHEN') return '#0a84ff';
  if (status === 'PENDING')    return '#ff9500';
  return '#555';
}

export default function WaiterScreen() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const router = useRouter();
  const { width: SW, height: SH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isTablet = SW >= 700;
  const canGoBack = user?.role === 'ADMIN' || user?.role === 'MANAGER';
  const PANEL_H = SH;
  const slideAnim = useRef(new Animated.Value(SH)).current;

  // Floor
  const [tables, setTables]               = useState<RestaurantTable[]>([]);
  const [elements, setElements]           = useState<FloorElement[]>([]);
  const [activeSessions, setActiveSessions] = useState<TableSession[]>([]);
  const [loadingFloor, setLoadingFloor]   = useState(true);
  const [canvasSize, setCanvasSize]       = useState({ w: 0, h: 0 });
  const [calls, setCalls]                 = useState<WaiterCall[]>([]);

  // Panel
  const [selectedTable, setSelectedTable] = useState<RestaurantTable | null>(null);
  const [panelOpen, setPanelOpen]         = useState(false);
  const [panelTab, setPanelTab]           = useState<PanelTab>('cart');

  // Cart tab
  const [cart, setCart]           = useState<CartState | null>(null);
  const [cartLoading, setCartLoading] = useState(false);
  const [sending, setSending]     = useState(false);
  const [kitchenSent, setKitchenSent] = useState(false);

  // Orders tab
  const [orders, setOrders]           = useState<Order[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);

  // Menu tab
  const [categories, setCategories]   = useState<Category[]>([]);
  const [menuItems, setMenuItems]     = useState<MenuItem[]>([]);
  const [menuLoaded, setMenuLoaded]   = useState(false);
  const [selectedCatId, setSelectedCatId] = useState<number | null>(null);
  const [menuSearch, setMenuSearch]   = useState('');
  const [variationItem, setVariationItem] = useState<MenuItem | null>(null);

  const [kitchenMode, setKitchenMode]     = useState('KDS');

  // Bridge printing
  const [bridgeUrl,       setBridgeUrl]       = useState('');
  const [bridgeUrlInput,  setBridgeUrlInput]  = useState('');
  const [printerConfigs,  setPrinterConfigs]  = useState<PrinterConfig[]>([]);
  const [showBridgeModal, setShowBridgeModal] = useState(false);

  // Actions tab
  const [activating, setActivating]     = useState(false);
  const [activatedPin, setActivatedPin] = useState<string | null>(null);
  const [closing, setClosing]           = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);

  // ── Load floor ─────────────────────────────────────────────────────────────
  useEffect(() => {
    getPublicConfig().then((c) => setKitchenMode(c.kitchenMode ?? 'KDS')).catch(() => {});
    Promise.all([
      getTables().then((d) => setTables(d.filter((t) => t.active))),
      getFloorElements().then(setElements),
      getActiveSessions().then(setActiveSessions),
    ]).finally(() => setLoadingFloor(false));

    // Load bridge settings
    getWaiterBridgeUrl().then(url => { setBridgeUrl(url); setBridgeUrlInput(url); });
    getCachedPrinters().then(setPrinterConfigs);
    fetchAndCachePrinters().then(setPrinterConfigs).catch(() => {});
  }, []);

  // ── WebSocket ──────────────────────────────────────────────────────────────
  const handleKitchenOrder = useCallback((o: Order) => {
    setOrders((prev) => {
      const idx = prev.findIndex((x) => x.id === o.id);
      if (idx === -1) return prev;
      const next = [...prev]; next[idx] = o; return next;
    });
  }, []);

  const handleWaiterCall = useCallback((event: any) => {
    const call: WaiterCall = { sessionId: event.sessionId, tableId: event.tableId, tableLabel: event.tableLabel };
    setCalls((prev) => {
      if (prev.find((c) => c.sessionId === call.sessionId)) return prev;
      Notifications.scheduleNotificationAsync({
        content: { title: 'Mesa llamando', body: `${call.tableLabel} pide asistencia`, sound: true },
        trigger: null,
      });
      return [call, ...prev];
    });
  }, []);

  useStompSubscription('/topic/kitchen/orders', handleKitchenOrder);
  useStompSubscription('/topic/waiter/calls', handleWaiterCall);

  // ── Computed ───────────────────────────────────────────────────────────────
  const calledIds = new Set(calls.map((c) => c.tableId));
  const selectedSession = activeSessions.find((s) => s.tableId === selectedTable?.id) ?? null;

  const filteredMenu = menuItems.filter((item) => {
    if (!item.available) return false;
    const q = menuSearch.trim().toLowerCase();
    if (q) return item.name.toLowerCase().includes(q);
    if (selectedCatId !== null) return item.categoryId === selectedCatId;
    return true;
  });

  type MenuListRow =
    | { type: 'header'; category: string; key: string }
    | { type: 'item'; item: MenuItem; key: string };

  const menuListData: MenuListRow[] = (() => {
    if (selectedCatId !== null || menuSearch.trim()) {
      return filteredMenu.map((item) => ({ type: 'item' as const, item, key: String(item.id) }));
    }
    const groups = new Map<string, MenuItem[]>();
    for (const item of filteredMenu) {
      const cat = item.categoryName ?? 'Other';
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat)!.push(item);
    }
    const rows: MenuListRow[] = [];
    Array.from(groups.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .forEach(([category, items]) => {
        rows.push({ type: 'header', category, key: `h-${category}` });
        items
          .sort((a, b) => a.name.localeCompare(b.name))
          .forEach((item) => rows.push({ type: 'item', item, key: String(item.id) }));
      });
    return rows;
  })();

  // ── Panel ──────────────────────────────────────────────────────────────────
  async function openTable(table: RestaurantTable) {
    if (!isTablet) {
      slideAnim.setValue(PANEL_H);
      Animated.timing(slideAnim, { toValue: 0, duration: 280, useNativeDriver: true }).start();
    } else {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
    setSelectedTable(table);
    setPanelTab('cart');
    setPanelOpen(true);
    setCart(null);
    setOrders([]);
    setActivatedPin(null);
    setShowCloseConfirm(false);
    setKitchenSent(false);

    const sess = activeSessions.find((s) => s.tableId === table.id);
    if (sess) {
      setCartLoading(true);
      try { setCart(await getCart(sess.id)); } catch {}
      setCartLoading(false);
    }
  }

  function closePanel() {
    if (!isTablet) {
      Animated.timing(slideAnim, { toValue: PANEL_H, duration: 220, useNativeDriver: true }).start(() => {
        setPanelOpen(false); setSelectedTable(null);
      });
    } else {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setPanelOpen(false); setSelectedTable(null);
    }
    setCart(null); setOrders([]);
    setActivatedPin(null); setShowCloseConfirm(false);
  }

  async function handleSwitchTab(tab: PanelTab) {
    setPanelTab(tab);
    const sess = activeSessions.find((s) => s.tableId === selectedTable?.id);
    if ((tab === 'orders' || tab === 'actions') && sess) {
      setOrdersLoading(true);
      try { setOrders(await getSessionOrders(sess.id)); } catch {}
      setOrdersLoading(false);
    }
    if (tab === 'menu' && !menuLoaded) {
      try {
        const [cats, items] = await Promise.all([getCategories(), getMenuItems()]);
        setCategories(cats.filter((c) => c.active));
        setMenuItems(items);
        setMenuLoaded(true);
      } catch {}
    }
  }

  // ── Cart operations ────────────────────────────────────────────────────────
  async function handleAddToCart(item: MenuItem, variation?: MenuItemVariation) {
    if (!selectedSession) return;
    try {
      const c = await addToCart(selectedSession.id, {
        menuItemId: item.id,
        name: item.name,
        price: variation?.price ?? item.price,
        variationId: variation?.id ?? null,
        variationName: variation?.name ?? null,
        modifications: null,
        specialRequest: null,
      });
      setCart(c);
    } catch {}
    setVariationItem(null);
  }

  async function handleQtyChange(cartItemId: number, currentQty: number, delta: number) {
    if (!selectedSession) return;
    const newQty = currentQty + delta;
    try {
      const c = newQty <= 0
        ? await removeCartItem(selectedSession.id, cartItemId)
        : await updateCartItem(selectedSession.id, cartItemId, newQty);
      setCart(c);
    } catch {}
  }

  async function handleSendToKitchen() {
    if (!selectedSession || sending) return;
    setSending(true);
    try {
      const itemsToPrint = cart?.items ?? [];
      await sendToKitchen(selectedSession.id);

      // Fire kitchen ticket printing via bridge when in PRINT_ONLY mode
      if (kitchenMode === 'PRINT_ONLY' && bridgeUrl && selectedTable && itemsToPrint.length) {
        printKitchenTickets(
          selectedTable.label,
          selectedSession.id,
          itemsToPrint,
          categories,
          printerConfigs,
          bridgeUrl,
        ).catch(() => {});
      }

      const sessId = selectedSession.id;
      setKitchenSent(true);
      setCart({ sessionId: sessId, items: [], total: 0 });
      setTimeout(async () => {
        setKitchenSent(false);
        setPanelTab('orders');
        setOrdersLoading(true);
        try { setOrders(await getSessionOrders(sessId)); } catch {}
        setOrdersLoading(false);
      }, 1500);
    } catch {}
    setSending(false);
  }

  // ── Serve operations ───────────────────────────────────────────────────────
  async function handleServeItem(orderId: number, itemId: number) {
    setOrders((prev) => prev.map((o) => o.id === orderId
      ? { ...o, items: o.items.map((it) => it.id === itemId ? { ...it, served: true } : it) }
      : o));
    try {
      const updated = await markItemServed(orderId, itemId);
      setOrders((prev) => prev.map((o) => o.id === orderId ? updated : o));
    } catch {
      setOrders((prev) => prev.map((o) => o.id === orderId
        ? { ...o, items: o.items.map((it) => it.id === itemId ? { ...it, served: false } : it) }
        : o));
    }
  }

  // ── Session actions ────────────────────────────────────────────────────────
  async function handleActivate() {
    if (!selectedTable || activating) return;
    setActivating(true);
    try {
      const sess = await activateSession(selectedTable.id, null);
      setActiveSessions((prev) => [...prev, sess]);
      setActivatedPin(sess.activationCode ?? null);
      setCart({ sessionId: sess.id, items: [], total: 0 });
    } catch {}
    setActivating(false);
  }

  async function handleShowPin() {
    if (!selectedSession) return;
    try {
      setActivatedPin(await getSessionCode(selectedSession.id));
    } catch {}
  }

  async function handleCloseSession() {
    if (!selectedSession || closing) return;
    setClosing(true);
    try {
      await closeSession(selectedSession.id);
      setActiveSessions((prev) => prev.filter((s) => s.id !== selectedSession.id));
      setShowCloseConfirm(false);
      closePanel();
    } catch {}
    setClosing(false);
  }

  async function handleLogout() {
    await logout(); setUser(null); router.replace('/login');
  }

  // ── Floor positioning ──────────────────────────────────────────────────────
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

  // ── Shared components ──────────────────────────────────────────────────────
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
      {loadingFloor && <ActivityIndicator color="#e8b04b" size="large" style={StyleSheet.absoluteFill} />}
      {elements.map((el) => {
        const p = ePos(el); if (!p) return null;
        return (
          <View key={el.id} style={[s.floorEl, p]}>
            <Text style={s.floorElLabel} numberOfLines={2}>{el.label}</Text>
          </View>
        );
      })}
      {tables.map((t) => {
        const p = tPos(t); if (!p) return null;
        const isCalling  = calledIds.has(t.id);
        const isSelected = selectedTable?.id === t.id;
        const hasSession = activeSessions.some((s) => s.tableId === t.id);
        const { bg, border, label } = tableColors(hasSession, isSelected, isCalling, t.status === 'RESERVED');
        return (
          <TouchableOpacity key={t.id} activeOpacity={0.75}
            style={[s.floorTable, p, {
              backgroundColor: bg, borderColor: border,
              borderRadius: t.shape === 'ROUND' ? 999 : 6,
            }]}
            onPress={() => openTable(t)}>
            <Text style={[s.floorTableLabel, { color: label }]} numberOfLines={1}>{t.label}</Text>
            {isCalling && <Text style={s.floorCallIcon}>🔔</Text>}
          </TouchableOpacity>
        );
      })}
    </View>
  );

  // ── Panel tab contents ─────────────────────────────────────────────────────
  const cartContent = (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10, paddingBottom: 12 + insets.bottom }} keyboardShouldPersistTaps="handled">
      {!selectedSession ? (
        <View style={s.emptyState}>
          <Text style={s.emptyText}>Sin sesión activa</Text>
          <Text style={s.emptyHint}>Activa la mesa desde la pestaña Acciones</Text>
        </View>
      ) : cartLoading ? (
        <ActivityIndicator color="#e8b04b" style={{ marginTop: 32 }} />
      ) : !cart || cart.items.length === 0 ? (
        <View style={s.emptyState}>
          <Text style={s.emptyText}>Pedido vacío</Text>
          <Text style={s.emptyHint}>Añade artículos desde la pestaña Carta</Text>
        </View>
      ) : (
        <>
          {cart.items.map((item) => (
            <View key={item.id} style={s.cartRow}>
              <View style={{ flex: 1 }}>
                <Text style={s.cartItemName} numberOfLines={2}>
                  {item.name}{item.variationName ? ` (${item.variationName})` : ''}
                </Text>
                {(item.modifications || item.specialRequest) ? (
                  <Text style={s.cartItemNote}>
                    {[item.modifications, item.specialRequest].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
                <Text style={s.cartItemPrice}>₱{(item.price * item.quantity).toFixed(2)}</Text>
              </View>
              <View style={s.qtyControl}>
                <TouchableOpacity style={s.qtyBtn}
                  onPress={() => handleQtyChange(item.id, item.quantity, -1)}>
                  <Text style={s.qtyBtnText}>−</Text>
                </TouchableOpacity>
                <Text style={s.qtyNum}>{item.quantity}</Text>
                <TouchableOpacity style={s.qtyBtn}
                  onPress={() => handleQtyChange(item.id, item.quantity, 1)}>
                  <Text style={s.qtyBtnText}>+</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
          <View style={s.cartTotal}>
            <Text style={s.cartTotalLabel}>Total</Text>
            <Text style={s.cartTotalAmt}>₱{cart.total.toFixed(2)}</Text>
          </View>
          {kitchenSent ? (
            <View style={s.sentBanner}><Text style={s.sentText}>✓ ¡Enviado a cocina!</Text></View>
          ) : (
            <TouchableOpacity
              style={[s.sendBtn, sending && { opacity: 0.6 }]}
              onPress={handleSendToKitchen}
              disabled={sending}>
              {sending
                ? <ActivityIndicator color="#111" size="small" />
                : <Text style={s.sendBtnText}>Enviar a cocina</Text>}
            </TouchableOpacity>
          )}
        </>
      )}
    </ScrollView>
  );

  const ordersContent = (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10, paddingBottom: 12 + insets.bottom }}>
      {!selectedSession ? (
        <Text style={s.emptyText}>Sin sesión activa</Text>
      ) : ordersLoading ? (
        <ActivityIndicator color="#e8b04b" style={{ marginTop: 32 }} />
      ) : orders.filter((o) => !['SERVED', 'CANCELLED'].includes(o.status)).length === 0 ? (
        <Text style={s.emptyText}>Sin pedidos activos</Text>
      ) : (
        orders
          .filter((o) => !['SERVED', 'CANCELLED'].includes(o.status))
          .sort((a, b) => {
            const rank: Record<string, number> = { READY: 0, IN_KITCHEN: 1, PENDING: 2 };
            return (rank[a.status] ?? 3) - (rank[b.status] ?? 3);
          })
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
                <View key={item.id} style={s.orderItem}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.orderItemName} numberOfLines={2}>
                      {item.quantity}× {item.name}{item.variationName ? ` (${item.variationName})` : ''}
                    </Text>
                    {(item.notes || item.modifications || item.specialRequest) && (
                      <Text style={s.orderItemNote}>
                        {[item.notes, item.modifications, item.specialRequest].filter(Boolean).join(' · ')}
                      </Text>
                    )}
                  </View>
                  {(order.status === 'READY' || kitchenMode === 'PRINT_ONLY') && (
                    <TouchableOpacity style={s.serveBtn}
                      onPress={() => handleServeItem(order.id, item.id)}>
                      <Text style={s.serveBtnText}>Servido</Text>
                    </TouchableOpacity>
                  )}
                </View>
              ))}
            </View>
          ))
      )}
    </ScrollView>
  );

  const parentCats = categories.filter((c) => !c.parentId).sort((a, b) => a.displayOrder - b.displayOrder);

  const menuContent = (
    <View style={{ flex: 1 }}>
      <View style={s.menuSearchBar}>
        <TextInput
          style={s.menuSearchInput}
          value={menuSearch}
          onChangeText={setMenuSearch}
          placeholder="Search items…"
          placeholderTextColor="#555"
          clearButtonMode="while-editing"
        />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.catScroll}
        contentContainerStyle={{ gap: 8, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'center' }}>
        <TouchableOpacity style={[s.catChip, selectedCatId === null && s.catChipActive]}
          onPress={() => setSelectedCatId(null)}>
          <Text style={[s.catChipText, selectedCatId === null && s.catChipTextActive]}>Todo</Text>
        </TouchableOpacity>
        {parentCats.map((cat) => (
          <TouchableOpacity key={cat.id}
            style={[s.catChip, selectedCatId === cat.id && s.catChipActive]}
            onPress={() => setSelectedCatId(selectedCatId === cat.id ? null : cat.id)}>
            <Text style={[s.catChipText, selectedCatId === cat.id && s.catChipTextActive]}>
              {cat.name}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      {!menuLoaded ? (
        <ActivityIndicator color="#e8b04b" style={{ marginTop: 32 }} />
      ) : (
        <FlatList
          data={menuListData}
          keyExtractor={(row) => row.key}
          contentContainerStyle={{ padding: 12, gap: 8, paddingBottom: 12 + insets.bottom }}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item: row }) => {
            if (row.type === 'header') {
              return <Text style={s.menuCatHeader}>{row.category}</Text>;
            }
            const { item } = row;
            const cartQty = cart?.items
              .filter((c) => c.menuItemId === item.id)
              .reduce((sum, c) => sum + c.quantity, 0) ?? 0;
            return (
              <View style={s.menuItem}>
                <View style={{ flex: 1 }}>
                  <Text style={s.menuItemName} numberOfLines={2}>{item.name}</Text>
                  {selectedCatId === null && item.categoryName ? null : (
                    item.categoryName ? <Text style={s.menuItemCat}>{item.categoryName}</Text> : null
                  )}
                </View>
                <View style={s.menuItemRight}>
                  <Text style={s.menuItemPrice}>₱{item.price.toFixed(2)}</Text>
                  <TouchableOpacity
                    style={[s.addBtn, (!selectedSession || !item.available) && s.addBtnDim]}
                    disabled={!selectedSession || !item.available}
                    onPress={() => {
                      if (!selectedSession) return;
                      if (item.hasVariations && item.variations?.length > 0) {
                        setVariationItem(item);
                      } else {
                        handleAddToCart(item);
                      }
                    }}>
                    <Text style={s.addBtnText}>
                      {cartQty > 0 ? `${cartQty} ✓` : '+ Añadir'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          }}
          ListEmptyComponent={<Text style={s.emptyText}>Sin artículos</Text>}
        />
      )}
    </View>
  );

  const actionsContent = (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 16 + insets.bottom }}>
      {calledIds.has(selectedTable?.id ?? -1) && (
        <TouchableOpacity style={s.dismissBtn}
          onPress={() => setCalls((prev) => prev.filter((c) => c.tableId !== selectedTable?.id))}>
          <Text style={s.dismissBtnText}>🔔 Descartar aviso</Text>
        </TouchableOpacity>
      )}

      {!selectedSession ? (
        <>
          <Text style={s.actionInfo}>Sin sesión activa para {selectedTable?.label}</Text>
          <TouchableOpacity
            style={[s.actionBtn, s.actionBtnGreen, activating && { opacity: 0.6 }]}
            onPress={handleActivate}
            disabled={activating}>
            {activating
              ? <ActivityIndicator color="#111" size="small" />
              : <Text style={[s.actionBtnText, { color: '#111' }]}>Activar mesa</Text>}
          </TouchableOpacity>
        </>
      ) : (
        <>
          <Text style={s.actionInfo}>Session #{selectedSession.id} · {selectedTable?.label}</Text>
          <TouchableOpacity style={s.actionBtn} onPress={handleShowPin}>
            <Text style={s.actionBtnText}>Mostrar PIN</Text>
          </TouchableOpacity>
          {!showCloseConfirm ? (
            <TouchableOpacity style={[s.actionBtn, s.actionBtnRed]}
              onPress={() => setShowCloseConfirm(true)}>
              <Text style={[s.actionBtnText, s.actionBtnTextRed]}>Cerrar sesión</Text>
            </TouchableOpacity>
          ) : (
            <View style={s.confirmBox}>
              <Text style={s.confirmText}>¿Cerrar sesión? Esta acción no se puede deshacer.</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity style={[s.actionBtn, { flex: 1 }]}
                  onPress={() => setShowCloseConfirm(false)}>
                  <Text style={s.actionBtnText}>Cancelar</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.actionBtn, s.actionBtnRed, { flex: 1 }, closing && { opacity: 0.6 }]}
                  onPress={handleCloseSession}
                  disabled={closing}>
                  {closing
                    ? <ActivityIndicator color="#ff453a" size="small" />
                    : <Text style={[s.actionBtnText, s.actionBtnTextRed]}>Confirmar</Text>}
                </TouchableOpacity>
              </View>
            </View>
          )}
        </>
      )}

      {activatedPin && (
        <View style={s.pinBox}>
          <Text style={s.pinLabel}>PIN de activación</Text>
          <Text style={s.pinCode}>{activatedPin}</Text>
        </View>
      )}
    </ScrollView>
  );

  const cartBadge = (cart?.items.length ?? 0) > 0 ? cart!.items.length : null;
  const tabLabels: Record<PanelTab, string> = {
    cart: `Pedido${cartBadge ? ` (${cartBadge})` : ''}`,
    orders: 'Comanda',
    menu: 'Carta',
    actions: 'Acciones',
  };

  const panelContent = (
    <View style={{ flex: 1 }}>
      <View style={s.panelHeader}>
        <Text style={s.panelTitle}>{selectedTable?.label ?? '—'}</Text>
        <TouchableOpacity onPress={closePanel} hitSlop={{ top: 8, bottom: 8, left: 12, right: 12 }}>
          <Text style={s.panelClose}>✕</Text>
        </TouchableOpacity>
      </View>

      <View style={s.tabBar}>
        {(['cart', 'orders', 'menu', 'actions'] as PanelTab[]).map((tab) => (
          <TouchableOpacity key={tab} style={[s.tab, panelTab === tab && s.tabActive]}
            onPress={() => handleSwitchTab(tab)}>
            <Text style={[s.tabText, panelTab === tab && s.tabTextActive]}>{tabLabels[tab]}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={{ flex: 1 }}>
        {panelTab === 'cart'    ? cartContent
          : panelTab === 'orders' ? ordersContent
          : panelTab === 'menu'   ? menuContent
          : actionsContent}
      </View>
    </View>
  );

  const bridgeModal = (
    <Modal visible={showBridgeModal} transparent animationType="fade" onRequestClose={() => setShowBridgeModal(false)}>
      <TouchableOpacity style={s.modalOverlay} activeOpacity={1} onPress={() => setShowBridgeModal(false)}>
        <TouchableOpacity activeOpacity={1} style={s.modalBox} onPress={() => {}}>
          <Text style={s.modalTitle}>Impresión via Bridge</Text>
          <Text style={[s.modalSub, { marginBottom: 12 }]}>
            URL del tablet donde corre el bridge (ej. http://192.168.1.x:9090)
          </Text>
          <TextInput
            style={s.bridgeInput}
            value={bridgeUrlInput}
            onChangeText={setBridgeUrlInput}
            placeholder="http://192.168.1.x:9090"
            placeholderTextColor="#555"
            autoCapitalize="none"
            keyboardType="url"
          />
          {printerConfigs.length > 0 && (
            <Text style={[s.modalSub, { marginTop: 10 }]}>
              {printerConfigs.filter(p => p.enabled && p.stationId != null).length} impresora(s) de cocina configuradas
            </Text>
          )}
          <TouchableOpacity
            style={s.sendBtn}
            onPress={async () => {
              const url = bridgeUrlInput.trim();
              setBridgeUrl(url);
              await setWaiterBridgeUrl(url);
              setShowBridgeModal(false);
            }}>
            <Text style={s.sendBtnText}>Guardar</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.modalCancel} onPress={() => setShowBridgeModal(false)}>
            <Text style={s.modalCancelText}>Cancelar</Text>
          </TouchableOpacity>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );

  const variationModal = variationItem ? (
    <Modal transparent animationType="fade" visible>
      <View style={s.modalOverlay}>
        <View style={s.modalBox}>
          <Text style={s.modalTitle}>{variationItem.name}</Text>
          <Text style={s.modalSub}>Elige una variación</Text>
          {variationItem.variations.map((v) => (
            <TouchableOpacity key={v.id} style={s.varRow}
              onPress={() => handleAddToCart(variationItem, v)}>
              <Text style={s.varName}>{v.name}</Text>
              <Text style={s.varPrice}>₱{v.price.toFixed(2)}</Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={s.modalCancel} onPress={() => setVariationItem(null)}>
            <Text style={s.modalCancelText}>Cancelar</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  ) : null;

  const header = (
    <View style={s.header}>
      {canGoBack
        ? <TouchableOpacity onPress={() => router.replace('/role-select')}>
            <Text style={s.back}>← Atrás</Text>
          </TouchableOpacity>
        : <View style={{ width: 48 }} />}
      <Text style={s.headerTitle}>Sala</Text>
      <View style={s.headerRight}>
        {calls.length > 0 && (
          <View style={s.callBadge}><Text style={s.callBadgeText}>🔔 {calls.length}</Text></View>
        )}
        <TouchableOpacity onPress={() => { setBridgeUrlInput(bridgeUrl); setShowBridgeModal(true); }}>
          <View style={[s.bridgeDot, { backgroundColor: bridgeUrl ? '#30d158' : '#3a3a3c' }]} />
        </TouchableOpacity>
        <TouchableOpacity onPress={handleLogout}><Text style={s.logout}>Salir</Text></TouchableOpacity>
      </View>
    </View>
  );

  // ── Tablet layout ──────────────────────────────────────────────────────────
  if (isTablet) {
    return (
      <SafeAreaView style={s.container}>
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <View style={[s.leftPane, { flex: panelOpen ? 0.58 : 1 }]}>
            {header}
            {callStrip}
            {floorCanvas}
          </View>
          {panelOpen && (
            <View style={[s.rightPane, { flex: 0.42 }]}>
              {panelContent}
            </View>
          )}
        </View>
        {variationModal}
        {bridgeModal}
      </SafeAreaView>
    );
  }

  // ── Phone layout ───────────────────────────────────────────────────────────
  return (
    <SafeAreaView style={s.container}>
      {header}
      {callStrip}
      {floorCanvas}
      {panelOpen && <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={closePanel} />}
      {panelOpen && (
        <Animated.View style={[s.panel, { transform: [{ translateY: slideAnim }] }]}>
          {panelContent}
        </Animated.View>
      )}
      {variationModal}
      {bridgeModal}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#111' },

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
  bridgeDot: { width: 10, height: 10, borderRadius: 5 },
  bridgeInput: { width: '100%', backgroundColor: '#2c2c2e', color: '#fff', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14, marginBottom: 4 },

  // Call strip
  callStrip: {
    backgroundColor: '#1c1c1e', borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
    paddingVertical: 8, maxHeight: 68,
  },
  callChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#3a2000', borderRadius: 20, borderWidth: 1, borderColor: '#ff9500',
    paddingHorizontal: 10, paddingVertical: 5,
  },
  callChipText: { color: '#ff9500', fontSize: 13, fontWeight: '600' },
  callChipX: { color: '#888', fontSize: 11 },

  // Floor canvas
  canvas: { flex: 1, backgroundColor: '#0d0f18', overflow: 'hidden' },
  floorEl: {
    position: 'absolute', backgroundColor: '#20232e', borderRadius: 4,
    justifyContent: 'center', alignItems: 'center', overflow: 'hidden',
    borderWidth: 1, borderColor: '#2a2d3a',
  },
  floorElLabel: { color: '#4a5068', fontSize: 9, textAlign: 'center' },
  floorTable: {
    position: 'absolute', borderWidth: 2,
    justifyContent: 'center', alignItems: 'center', gap: 2,
  },
  floorTableLabel: { fontSize: 12, fontWeight: '700', textAlign: 'center' },
  floorCallIcon: { fontSize: 10 },

  // Panes (tablet)
  leftPane: { flexDirection: 'column', borderRightWidth: 1, borderRightColor: '#2c2c2e' },
  rightPane: { backgroundColor: '#1c1c1e' },
  panelIdle: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  panelIdleText: { color: '#444', fontSize: 15 },

  // Panel (phone bottom sheet)
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.6)' },
  panel: {
    position: 'absolute', top: 0, bottom: 0, left: 0, right: 0,
    backgroundColor: '#1c1c1e',
  },
  panelHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  panelTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  panelClose: { color: '#888', fontSize: 18 },

  // Tab bar
  tabBar: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#2c2c2e' },
  tab: { flex: 1, paddingVertical: 10, alignItems: 'center' },
  tabActive: { borderBottomWidth: 2, borderBottomColor: '#4a9eff' },
  tabText: { color: '#666', fontSize: 12, fontWeight: '600' },
  tabTextActive: { color: '#4a9eff' },

  // Empty states
  emptyState: { paddingTop: 32, alignItems: 'center', gap: 8 },
  emptyText: { color: '#555', fontSize: 14, textAlign: 'center', marginTop: 24 },
  emptyHint: { color: '#3a3a3a', fontSize: 12, textAlign: 'center' },

  // Cart
  cartRow: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#111', borderRadius: 10, padding: 12,
    borderWidth: 1, borderColor: '#2c2c2e', gap: 10,
  },
  cartItemName: { color: '#fff', fontSize: 14, fontWeight: '600' },
  cartItemNote: { color: '#888', fontSize: 12, marginTop: 2 },
  cartItemPrice: { color: '#888', fontSize: 13, marginTop: 4 },
  qtyControl: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  qtyBtn: {
    width: 32, minHeight: 32, borderRadius: 8, backgroundColor: '#2c2c2e',
    justifyContent: 'center', alignItems: 'center', paddingVertical: 4,
  },
  qtyBtnText: { color: '#fff', fontSize: 18, lineHeight: 22, fontWeight: '600' },
  qtyNum: { color: '#fff', fontSize: 15, fontWeight: '700', minWidth: 24, textAlign: 'center' },
  cartTotal: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#2c2c2e', marginTop: 4,
  },
  cartTotalLabel: { color: '#888', fontSize: 15 },
  cartTotalAmt: { color: '#fff', fontSize: 22, fontWeight: '800' },
  sentBanner: {
    backgroundColor: '#1a3a1a', borderRadius: 10, paddingVertical: 14, alignItems: 'center',
    borderWidth: 1, borderColor: '#30d158',
  },
  sentText: { color: '#30d158', fontWeight: '800', fontSize: 15 },
  sendBtn: {
    backgroundColor: '#e8b04b', borderRadius: 10, paddingVertical: 14, alignItems: 'center',
  },
  sendBtnText: { color: '#111', fontWeight: '800', fontSize: 15 },

  // Orders
  orderCard: {
    backgroundColor: '#111', borderRadius: 10, borderWidth: 1, borderColor: '#2c2c2e', overflow: 'hidden',
  },
  orderCardTop: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 12, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  orderCardId: { color: '#888', fontSize: 13, fontWeight: '600' },
  statusBadge: { borderRadius: 4, paddingHorizontal: 8, paddingVertical: 3 },
  statusBadgeText: { fontSize: 11, fontWeight: '700' },
  orderItem: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 12, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: '#1c1c1c',
  },
  orderItemName: { color: '#fff', fontSize: 14 },
  orderItemNote: { color: '#888', fontSize: 12, marginTop: 2 },
  serveBtn: {
    backgroundColor: '#1a3a1a', borderRadius: 6, paddingHorizontal: 12, paddingVertical: 6,
    borderWidth: 1, borderColor: '#30d158', marginLeft: 8,
  },
  serveBtnText: { color: '#30d158', fontSize: 12, fontWeight: '700' },

  // Menu
  menuSearchBar: {
    paddingHorizontal: 12, paddingTop: 10, paddingBottom: 2,
    backgroundColor: '#1c1c1e',
  },
  menuSearchInput: {
    backgroundColor: '#111', borderRadius: 10, borderWidth: 1, borderColor: '#2c2c2e',
    color: '#fff', fontSize: 14, paddingHorizontal: 12, paddingVertical: 9,
  },
  catScroll: { backgroundColor: '#1c1c1e', maxHeight: 68, borderBottomWidth: 1, borderBottomColor: '#2c2c2e' },
  catChip: {
    paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20,
    backgroundColor: '#252528', borderWidth: 1, borderColor: '#2c2c2e',
  },
  catChipActive: { backgroundColor: '#0d2240', borderColor: '#4a9eff' },
  catChipText: { color: '#888', fontSize: 13, fontWeight: '600' },
  catChipTextActive: { color: '#4a9eff' },
  menuItem: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#111', borderRadius: 10, padding: 12,
    borderWidth: 1, borderColor: '#2c2c2e',
  },
  menuCatHeader: {
    color: '#555', fontSize: 11, fontWeight: '800', letterSpacing: 1,
    textTransform: 'uppercase', paddingTop: 8, paddingBottom: 4,
    borderBottomWidth: 1, borderBottomColor: '#2c2c2e', marginBottom: 2,
  },
  menuItemName: { color: '#fff', fontSize: 14, fontWeight: '600' },
  menuItemCat: { color: '#555', fontSize: 12, marginTop: 2 },
  menuItemRight: { alignItems: 'flex-end', gap: 6 },
  menuItemPrice: { color: '#aaa', fontSize: 13 },
  addBtn: {
    backgroundColor: '#0d2240', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6,
    borderWidth: 1, borderColor: '#4a9eff',
  },
  addBtnDim: { opacity: 0.4 },
  addBtnText: { color: '#4a9eff', fontSize: 12, fontWeight: '700' },

  // Actions
  actionInfo: { color: '#666', fontSize: 13, textAlign: 'center', paddingVertical: 4 },
  actionBtn: {
    backgroundColor: '#252528', borderRadius: 10, paddingVertical: 13, alignItems: 'center',
    borderWidth: 1, borderColor: '#3a3a3c',
  },
  actionBtnGreen: { backgroundColor: '#30d158', borderColor: '#30d158' },
  actionBtnRed: { backgroundColor: '#1a0a0a', borderColor: '#ff453a' },
  actionBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  actionBtnTextRed: { color: '#ff453a' },
  confirmBox: {
    backgroundColor: '#1a0a0a', borderRadius: 12, padding: 14, gap: 10,
    borderWidth: 1, borderColor: '#3a1515',
  },
  confirmText: { color: '#ff8580', fontSize: 13, textAlign: 'center' },
  dismissBtn: {
    backgroundColor: '#3a2000', borderRadius: 10, paddingVertical: 13, alignItems: 'center',
    borderWidth: 1, borderColor: '#ff9500',
  },
  dismissBtnText: { color: '#ff9500', fontWeight: '700', fontSize: 14 },
  pinBox: {
    backgroundColor: '#0d1a0d', borderRadius: 12, padding: 16, alignItems: 'center', gap: 6,
    borderWidth: 1, borderColor: '#30d158',
  },
  pinLabel: { color: '#888', fontSize: 12 },
  pinCode: { color: '#30d158', fontSize: 32, fontWeight: '800', letterSpacing: 6 },

  // Variation modal
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center', alignItems: 'center', padding: 24,
  },
  modalBox: {
    backgroundColor: '#1c1c1e', borderRadius: 16, padding: 20, width: '100%', maxWidth: 380, gap: 4,
    borderWidth: 1, borderColor: '#2c2c2e',
  },
  modalTitle: { color: '#fff', fontSize: 17, fontWeight: '700', marginBottom: 4 },
  modalSub: { color: '#888', fontSize: 13, marginBottom: 10 },
  varRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingVertical: 14, paddingHorizontal: 4,
    borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  varName: { color: '#fff', fontSize: 15 },
  varPrice: { color: '#e8b04b', fontSize: 15, fontWeight: '600' },
  modalCancel: {
    marginTop: 8, paddingVertical: 12, alignItems: 'center',
    backgroundColor: '#252528', borderRadius: 10,
  },
  modalCancelText: { color: '#888', fontSize: 14, fontWeight: '600' },
});
