import { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ActivityIndicator,
  ScrollView, Animated, TextInput, KeyboardAvoidingView, Platform,
  useWindowDimensions, Modal, FlatList, Alert, Switch, LayoutAnimation, UIManager,
} from 'react-native';

if (Platform.OS === 'android') UIManager.setLayoutAnimationEnabledExperimental?.(true);
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuthStore } from '../../../store/auth.store';
import { logout } from '../../../services/auth.service';
import {
  getDineInBills, getTakeawayBills, getActiveTakeawayOrders,
  placeTakeawayOrder, processPayment,
} from '../../../services/cashier.service';
import { getTables, getFloorElements } from '../../../services/waiter.service';
import { getActiveSessions, activateSession, closeSession, getSessionCode, transferSession } from '../../../services/session.service';
import { getCategories, getMenuItems } from '../../../services/menu.service';
import { addToCart, sendToKitchen } from '../../../services/cart.service';
import { useStompSubscription } from '../../../hooks/useStompSubscription';
import { bridgeService, sendToPrinter, PrintJob } from '../../../services/bridge.service';
import { openCashDrawer, formatReceipt, uint8ToBase64, ReceiptData } from '../../../services/escpos.service';
import { getSettings } from '../../../services/settings.service';
import { SystemConfig } from '../../../types/api';
import * as SecureStore from 'expo-secure-store';
import {
  Bill, FloorElement, Order, PaymentResponse, RestaurantTable,
  TableSession, Category, MenuItem, MenuItemVariation,
} from '../../../types/api';

// ── Types ─────────────────────────────────────────────────────────────────────

type ViewMode    = 'floor' | 'pos';
type TicketStep  = 'building' | 'split-config' | 'payment' | 'receipt';
type PayMethod   = 'CASH' | 'CARD' | 'MIXED';
type DiscountT   = 'FLAT' | 'PERCENT';
type SplitMode   = 'equal' | 'items';
type MainTab     = 'floor' | 'takeaway';
type OrderType   = 'TAKEAWAY' | 'DELIVERY';

interface CartLine {
  menuItemId: number;
  name: string;
  price: number;
  variationId: number | null;
  variationName: string | null;
  quantity: number;
}

interface SplitShare {
  label: string;
  itemIds: number[];
  subtotal: number;
  paid: boolean;
  receipt?: PaymentResponse;
}

interface HWSettings {
  printerIp: string;
  autoPrintReceipt: boolean;
  autoOpenDrawer: boolean;
  receiptCopies: 1 | 2;
}

const DEFAULT_HW: HWSettings = {
  printerIp: '',
  autoPrintReceipt: false,
  autoOpenDrawer: false,
  receiptCopies: 1,
};

// ── Floor colour helpers ──────────────────────────────────────────────────────

function tableColors(hasBill: boolean, hasSession: boolean, selected: boolean) {
  if (selected)    return { bg: 'rgba(232,176,75,0.22)',  border: '#e8b04b' };
  if (hasBill)     return { bg: 'rgba(80,200,120,0.18)',  border: '#50c878' };
  if (hasSession)  return { bg: 'rgba(10,132,255,0.15)',  border: '#0a84ff' };
  return { bg: '#1c2030', border: '#40485e' };
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function CashierScreen() {
  const user       = useAuthStore((s) => s.user);
  const setUser    = useAuthStore((s) => s.setUser);
  const router     = useRouter();
  const { width: SW, height: SH } = useWindowDimensions();
  const insets     = useSafeAreaInsets();
  const isTablet   = SW >= 700;
  const isSide     = isTablet; // side-by-side layout on tablet (any orientation)
  const canGoBack  = user?.role === 'ADMIN' || user?.role === 'MANAGER';

  // ── View state ─────────────────────────────────────────────────────
  const [viewMode,  setViewMode]  = useState<ViewMode>('floor');
  const [mainTab,   setMainTab]   = useState<MainTab>('floor');
  const [ticketStep, setTicketStep] = useState<TicketStep>('building');

  // ── Floor data ─────────────────────────────────────────────────────
  const [tables,         setTables]         = useState<RestaurantTable[]>([]);
  const [elements,       setElements]       = useState<FloorElement[]>([]);
  const [activeSessions, setActiveSessions] = useState<TableSession[]>([]);
  const [dineInBills,    setDineInBills]    = useState<Bill[]>([]);
  const [takeawayBills,  setTakeawayBills]  = useState<Bill[]>([]);
  const [activeTakeaway, setActiveTakeaway] = useState<Bill[]>([]);
  const [loading,        setLoading]        = useState(true);
  const [canvasSize,     setCanvasSize]     = useState({ w: 0, h: 0 });

  // ── Selection ──────────────────────────────────────────────────────
  const [selectedTable,    setSelectedTable]    = useState<RestaurantTable | null>(null);
  const [selectedSession,  setSelectedSession]  = useState<TableSession | null>(null);
  const [selectedBill,     setSelectedBill]     = useState<Bill | null>(null);
  const [isTakeaway,       setIsTakeaway]       = useState(false);
  const [customerName,     setCustomerName]     = useState('');
  const [customerPhone,    setCustomerPhone]    = useState('');
  const [orderType,        setOrderType]        = useState<OrderType>('TAKEAWAY');

  // ── Cart ───────────────────────────────────────────────────────────
  const [cart,          setCart]          = useState<CartLine[]>([]);
  const [cartDrafts,    setCartDrafts]    = useState<Record<string, CartLine[]>>({});
  const [expandedItem,  setExpandedItem]  = useState<number | null>(null);
  const [sending,       setSending]       = useState(false);
  const [sendError,     setSendError]     = useState('');
  const [sendOk,        setSendOk]        = useState(false);

  // ── Menu ───────────────────────────────────────────────────────────
  const [categories,    setCategories]    = useState<Category[]>([]);
  const [menuItems,     setMenuItems]     = useState<MenuItem[]>([]);
  const [selCategory,   setSelCategory]   = useState<number | null>(null);
  const [menuSearch,    setMenuSearch]    = useState('');
  const [menuLoaded,    setMenuLoaded]    = useState(false);
  const [menuLoading,   setMenuLoading]   = useState(false);

  // ── Payment ────────────────────────────────────────────────────────
  const [discountType,     setDiscountType]     = useState<DiscountT | null>(null);
  const [discountValue,    setDiscountValue]    = useState('');
  const [splitMode,        setSplitMode]        = useState<SplitMode | null>(null);
  const [splitCount,       setSplitCount]       = useState(2);
  const [splits,           setSplits]           = useState<SplitShare[]>([]);
  const [splitIdx,         setSplitIdx]         = useState(0);
  const [itemAssign,       setItemAssign]       = useState<Map<number, number>>(new Map());
  const [payMethod,        setPayMethod]        = useState<PayMethod>('CASH');
  const [cashTendered,     setCashTendered]     = useState('');
  const [cashPortion,      setCashPortion]      = useState('');
  const [cardPortion,      setCardPortion]      = useState('');
  const [paying,           setPaying]           = useState(false);
  const [payError,         setPayError]         = useState('');
  const [lastReceipt,      setLastReceipt]      = useState<PaymentResponse | null>(null);

  // ── Table actions ──────────────────────────────────────────────────
  const [activating,       setActivating]       = useState(false);
  const [activatedCode,    setActivatedCode]    = useState<string | null>(null);
  const [closingTable,     setClosingTable]     = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [transferMode,     setTransferMode]     = useState(false);
  const [transferring,     setTransferring]     = useState(false);
  const [showActionsMenu,  setShowActionsMenu]  = useState(false);

  // ── Modals ─────────────────────────────────────────────────────────
  const [showTakeawayModal, setShowTakeawayModal] = useState(false);
  const [bridgeActive,      setBridgeActive]      = useState(false);
  const [bridgeLoading,     setBridgeLoading]     = useState(false);
  const [bridgeError,       setBridgeError]       = useState('');
  const [showBridgeModal,   setShowBridgeModal]   = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [hw,                setHw]                = useState<HWSettings>(DEFAULT_HW);
  const [systemConfig,      setSystemConfig]      = useState<SystemConfig | null>(null);

  // ── Bottom sheet (phone) ───────────────────────────────────────────
  const PANEL_H = SH * 0.76;
  const slideAnim = useRef(new Animated.Value(SH)).current;
  const [panelOpen, setPanelOpen] = useState(false);

  // ── Load data ──────────────────────────────────────────────────────

  async function fetchAll() {
    setLoading(true);
    try {
      const [t, el, sess, di, ta, ata] = await Promise.all([
        getTables(), getFloorElements(), getActiveSessions(),
        getDineInBills(), getTakeawayBills(), getActiveTakeawayOrders().catch(() => []),
      ]);
      setTables(t.filter((x) => x.active));
      setElements(el);
      setActiveSessions(sess);
      setDineInBills(di.filter((b) => !b.paid));
      setTakeawayBills(ta.filter((b) => !b.paid));
      setActiveTakeaway(ata);
    } finally {
      setLoading(false);
    }
  }

  async function refreshBills() {
    const [di, ta, ata] = await Promise.all([
      getDineInBills(), getTakeawayBills(), getActiveTakeawayOrders().catch(() => []),
    ]);
    setDineInBills(di.filter((b) => !b.paid));
    setTakeawayBills(ta.filter((b) => !b.paid));
    setActiveTakeaway(ata);
  }

  async function loadMenu() {
    if (menuLoaded) return;
    setMenuLoading(true);
    try {
      const [cats, items] = await Promise.all([getCategories(), getMenuItems()]);
      const active = cats.filter((c) => c.active && !c.parentId).sort((a, b) => a.displayOrder - b.displayOrder);
      setCategories(cats.filter((c) => c.active).sort((a, b) => a.displayOrder - b.displayOrder));
      setMenuItems(items);
      if (active.length) setSelCategory(active[0].id);
      setMenuLoaded(true);
    } finally {
      setMenuLoading(false);
    }
  }

  useEffect(() => {
    fetchAll(); loadMenu();
    SecureStore.getItemAsync('cashier_hw').then(v => {
      if (v) setHw({ ...DEFAULT_HW, ...JSON.parse(v) });
    });
    getSettings().then(setSystemConfig).catch(() => {});
  }, []);

  // ── WebSocket updates ──────────────────────────────────────────────

  const handleTakeawayWs = useCallback((_o: Order) => { refreshBills(); }, []);
  useStompSubscription('/topic/takeaway/orders', handleTakeawayWs);

  const handleKitchenPrint = useCallback((job: PrintJob) => {
    if (bridgeService.running) sendToPrinter(job);
  }, []);
  useStompSubscription('/topic/kitchen/print', handleKitchenPrint);

  // ── Floor helpers ──────────────────────────────────────────────────

  function sessionForTable(table: RestaurantTable): TableSession | undefined {
    if (table.groupId) return activeSessions.find((s) => s.groupId === table.groupId);
    return activeSessions.find((s) => s.tableId === table.id);
  }

  function billForSession(sessionId: number): Bill | undefined {
    return dineInBills.find((b) => b.sessionId === sessionId);
  }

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

  // ── Table selection ────────────────────────────────────────────────

  function selectTable(table: RestaurantTable) {
    if (activating) return;
    const sess = sessionForTable(table);
    const bill = sess ? billForSession(sess.id) : undefined;

    // Save unsent cart for the current table before switching
    if (selectedTable && cart.length > 0 && !isTakeaway) {
      const key = `table-${selectedTable.id}`;
      setCartDrafts(prev => ({ ...prev, [key]: cart }));
    }

    setSelectedTable(table);
    setSelectedSession(sess ?? null);
    setSelectedBill(bill ?? null);
    setIsTakeaway(false);
    setActivatedCode(null);
    setShowCloseConfirm(false);
    setShowActionsMenu(false);
    setTransferMode(false);
    resetPayFlow();
    setTicketStep('building');

    // Restore saved draft for this table
    const draft = cartDrafts[`table-${table.id}`] ?? [];
    setCart(draft);
    setExpandedItem(null);
    setSendError('');
    setSendOk(false);
    setSending(false);

    if (isSide) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setViewMode('pos');
    if (!isSide) openSheet();
  }

  function selectTakeawayBill(bill: Bill) {
    setSelectedTable(null);
    setSelectedSession(null);
    setSelectedBill(bill);
    setIsTakeaway(true);
    clearCart();
    resetPayFlow();
    setTicketStep('payment');
    if (isSide) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setViewMode('pos');
    if (!isSide) openSheet();
  }

  function clearSelection(discardDraft = false) {
    if (!discardDraft && selectedTable && cart.length > 0 && !isTakeaway) {
      // Auto-save unsent cart as draft so it's restored when coming back
      const key = `table-${selectedTable.id}`;
      setCartDrafts(prev => ({ ...prev, [key]: cart }));
    } else if (discardDraft && selectedTable) {
      const key = `table-${selectedTable.id}`;
      setCartDrafts(prev => { const n = { ...prev }; delete n[key]; return n; });
    }
    setSelectedTable(null);
    setSelectedSession(null);
    setSelectedBill(null);
    setIsTakeaway(false);
    setCustomerName('');
    setCustomerPhone('');
    clearCart();
    resetPayFlow();
    setTicketStep('building');
    if (isSide) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setViewMode('floor');
    setShowActionsMenu(false);
    setTransferMode(false);
    setShowCloseConfirm(false);
    if (!isSide) closeSheet();
  }

  // ── Bottom sheet ───────────────────────────────────────────────────

  function openSheet() {
    setPanelOpen(true);
    slideAnim.setValue(PANEL_H);
    Animated.timing(slideAnim, { toValue: 0, duration: 280, useNativeDriver: true }).start();
  }

  function closeSheet() {
    Animated.timing(slideAnim, { toValue: PANEL_H, duration: 220, useNativeDriver: true }).start(() => {
      setPanelOpen(false);
    });
  }

  // ── Table actions ──────────────────────────────────────────────────

  async function handleActivate() {
    if (!selectedTable || activating) return;
    setActivating(true);
    try {
      const sess = await activateSession(selectedTable.id, selectedTable.groupId ?? null);
      setActiveSessions((prev) => [...prev, sess]);
      setSelectedSession(sess);
      setActivatedCode(sess.activationCode ?? null);
    } catch {}
    setActivating(false);
  }

  async function handleShowCode() {
    if (!selectedSession) return;
    const code = await getSessionCode(selectedSession.id).catch(() => null);
    if (code) setActivatedCode(code);
    setShowActionsMenu(false);
  }

  async function handleCloseTable() {
    if (!selectedSession || closingTable) return;
    setClosingTable(true);
    try {
      await closeSession(selectedSession.id);
      setActiveSessions((prev) => prev.filter((s) => s.id !== selectedSession.id));
      clearSelection(true); // discard draft — session is gone
      refreshBills();
    } catch {}
    setClosingTable(false);
  }

  async function handleTransfer(target: RestaurantTable) {
    if (!selectedSession || transferring) return;
    setTransferring(true);
    try {
      const updated = await transferSession(selectedSession.id, target.id, target.groupId ?? null);
      setActiveSessions((prev) => prev.map((s) => s.id === updated.id ? updated : s));
      setSelectedTable(target);
      setTransferMode(false);
    } catch {}
    setTransferring(false);
  }

  const freeTablesForTransfer = tables.filter(
    (t) => t.id !== selectedTable?.id && !sessionForTable(t)
  );

  // ── Menu helpers ───────────────────────────────────────────────────

  const parentCats = categories
    .filter((c) => !c.parentId)
    .sort((a, b) => a.displayOrder - b.displayOrder);

  const subcatsOf = (parentId: number) =>
    categories.filter((c) => c.parentId === parentId).sort((a, b) => a.displayOrder - b.displayOrder);

  const filteredItems: MenuItem[] = (() => {
    const q = menuSearch.trim().toLowerCase();
    if (q) return menuItems.filter((i) => i.name.toLowerCase().includes(q) && i.available);
    if (!selCategory) return menuItems.filter((i) => i.available);
    const subcatIds = subcatsOf(selCategory).map((s) => s.id);
    return menuItems.filter((i) =>
      i.available &&
      (i.categoryId === selCategory || subcatIds.includes(i.categoryId))
    );
  })();

  // ── Cart helpers ───────────────────────────────────────────────────

  const canAddItems = !!(selectedSession && !isTakeaway) || isTakeaway;

  function cartQty(menuItemId: number, variationId: number | null = null) {
    return cart
      .filter((c) => c.menuItemId === menuItemId && c.variationId === variationId)
      .reduce((s, c) => s + c.quantity, 0);
  }

  function addItem(item: MenuItem, variation?: MenuItemVariation) {
    if (!canAddItems || !item.available) return;
    const vid   = variation?.id ?? null;
    const vname = variation?.name ?? null;
    const price = variation ? variation.price : item.price;
    const name  = vname ? `${item.name} (${vname})` : item.name;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.menuItemId === item.id && c.variationId === vid);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: copy[idx].quantity + 1 };
        return copy;
      }
      return [...prev, { menuItemId: item.id, name, price, variationId: vid, variationName: vname, quantity: 1 }];
    });
    if (variation) setExpandedItem(null);
  }

  function removeItem(menuItemId: number, variationId: number | null) {
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.menuItemId === menuItemId && c.variationId === variationId);
      if (idx < 0) return prev;
      const copy = [...prev];
      if (copy[idx].quantity > 1) {
        copy[idx] = { ...copy[idx], quantity: copy[idx].quantity - 1 };
      } else {
        copy.splice(idx, 1);
      }
      return copy;
    });
  }

  function clearCart() {
    setCart([]);
    setExpandedItem(null);
    setSendError('');
    setSendOk(false);
    setSending(false);
  }

  const cartTotal = cart.reduce((s, c) => s + c.price * c.quantity, 0);
  const ticketSubtotal = (selectedBill?.subtotal ?? 0) + cartTotal;

  // ── Send to kitchen ────────────────────────────────────────────────

  async function handleSendToKitchen() {
    if (!cart.length || sending) return;
    setSending(true);
    setSendError('');

    if (isTakeaway) {
      try {
        await placeTakeawayOrder({
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          orderType,
          deliveryAddress: null,
          items: cart.map((c) => ({
            menuItemId: c.menuItemId,
            name: c.name,
            price: c.price,
            quantity: c.quantity,
            notes: null,
            variationId: c.variationId,
            variationName: c.variationName,
          })),
        });
        clearCart();
        setSendOk(true);
        refreshBills();
      } catch (e: any) {
        setSendError('No se pudo enviar el pedido.');
      } finally {
        setSending(false);
      }
      return;
    }

    if (!selectedSession) { setSending(false); return; }
    try {
      await Promise.all(
        cart.flatMap((line) =>
          Array.from({ length: line.quantity }, () =>
            addToCart(selectedSession.id, {
              menuItemId: line.menuItemId,
              name: line.name,
              price: line.price,
              variationId: line.variationId,
              variationName: line.variationName,
              modifications: null,
              specialRequest: null,
            })
          )
        )
      );
      await sendToKitchen(selectedSession.id);
      if (selectedTable) {
        setCartDrafts(prev => { const n = { ...prev }; delete n[`table-${selectedTable.id}`]; return n; });
      }
      clearCart();
      setSendOk(true);
      refreshBills();
    } catch {
      setSendError('Error al enviar a cocina.');
    } finally {
      setSending(false);
    }
  }

  // ── Takeaway modal ─────────────────────────────────────────────────

  function openTakeawayModal() {
    setCustomerName('');
    setCustomerPhone('');
    setOrderType('TAKEAWAY');
    setShowTakeawayModal(true);
  }

  function confirmTakeaway() {
    if (!customerName.trim()) return;
    setShowTakeawayModal(false);
    setIsTakeaway(true);
    setSelectedTable(null);
    setSelectedSession(null);
    setSelectedBill(null);
    clearCart();
    resetPayFlow();
    setTicketStep('building');
    if (isSide) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setViewMode('pos');
    if (!isSide) openSheet();
  }

  // ── Payment helpers ────────────────────────────────────────────────

  const discountNum    = parseFloat(discountValue) || 0;
  const billSubtotal   = selectedBill?.subtotal ?? 0;
  const discountAmt    = discountType === 'FLAT'
    ? Math.min(discountNum, billSubtotal)
    : discountType === 'PERCENT'
      ? billSubtotal * discountNum / 100
      : 0;
  const totalAfterDiscount = Math.max(0, billSubtotal - discountAmt);

  const currentSplit   = splits[splitIdx] ?? null;
  const cashNum        = parseFloat(cashTendered) || 0;
  const cashPortNum    = parseFloat(cashPortion) || 0;
  const cardPortNum    = parseFloat(cardPortion) || 0;
  const changeAmt      = payMethod === 'CASH'
    ? Math.max(0, cashNum - (currentSplit?.subtotal ?? 0))
    : payMethod === 'MIXED'
      ? Math.max(0, cashPortNum + cardPortNum - (currentSplit?.subtotal ?? 0))
      : 0;

  function canPay() {
    if (!currentSplit) return false;
    const t = currentSplit.subtotal;
    if (payMethod === 'CASH')  return cashNum >= t;
    if (payMethod === 'CARD')  return true;
    if (payMethod === 'MIXED') return cashPortNum > 0 && cashPortNum < t && cashPortNum + cardPortNum >= t;
    return false;
  }

  function startPayment() {
    setTicketStep('split-config');
    setSplitMode(null);
    setSplitCount(2);
    setItemAssign(new Map());
  }

  function confirmFullPay() {
    setSplits([{ label: 'Pago completo', itemIds: [], subtotal: totalAfterDiscount, paid: false }]);
    setSplitIdx(0);
    resetPayFields();
    setTicketStep('payment');
  }

  function confirmEqualSplit() {
    const per = totalAfterDiscount / splitCount;
    const arr: SplitShare[] = Array.from({ length: splitCount }, (_, i) => ({
      label: `Persona ${i + 1}`, itemIds: [],
      subtotal: Math.round(per * 100) / 100, paid: false,
    }));
    const sum = arr.slice(0, -1).reduce((s, x) => s + x.subtotal, 0);
    arr[arr.length - 1].subtotal = Math.round((totalAfterDiscount - sum) * 100) / 100;
    setSplits(arr);
    setSplitIdx(0);
    resetPayFields();
    setTicketStep('payment');
  }

  function confirmItemSplit() {
    if (!selectedBill) return;
    const arr: SplitShare[] = Array.from({ length: splitCount }, (_, i) => ({
      label: `Persona ${i + 1}`, itemIds: [], subtotal: 0, paid: false,
    }));
    for (const order of selectedBill.orders) {
      for (const item of order.items) {
        const p = itemAssign.get(item.id) ?? 0;
        const lineTotal = Math.round(item.price * item.quantity * 100) / 100;
        if (p > 0 && p <= splitCount) {
          arr[p - 1].itemIds.push(item.id);
          arr[p - 1].subtotal = Math.round((arr[p - 1].subtotal + lineTotal) * 100) / 100;
        } else {
          arr[0].subtotal = Math.round((arr[0].subtotal + lineTotal) * 100) / 100;
        }
      }
    }
    setSplits(arr);
    setSplitIdx(0);
    resetPayFields();
    setTicketStep('payment');
  }

  function cycleItemAssign(itemId: number) {
    const cur = itemAssign.get(itemId) ?? 0;
    const next = cur >= splitCount ? 0 : cur + 1;
    const m = new Map(itemAssign);
    if (next === 0) m.delete(itemId); else m.set(itemId, next);
    setItemAssign(m);
  }

  async function submitPayment() {
    if (!selectedBill || !currentSplit || paying) return;
    setPaying(true);
    setPayError('');
    try {
      const receipt = await processPayment({
        sessionId:       selectedBill.sessionId ?? null,
        takeawayOrderId: selectedBill.takeawayOrderId ?? null,
        method:          payMethod,
        subtotal:        currentSplit.subtotal,
        discountType:    splits.length === 1 ? discountType : null,
        discountValue:   splits.length === 1 && discountType ? discountNum : null,
        cashAmount:      payMethod !== 'CARD'
          ? (payMethod === 'CASH' ? cashNum : cashPortNum)
          : null,
        cardAmount:      payMethod !== 'CASH'
          ? (payMethod === 'CARD' ? currentSplit.subtotal : cardPortNum)
          : null,
        splitIndex: splits.length > 1 ? splitIdx + 1 : null,
        splitTotal: splits.length > 1 ? splits.length : null,
      });
      const updated = splits.map((s, i) =>
        i === splitIdx ? { ...s, paid: true, receipt } : s
      );
      setSplits(updated);
      setLastReceipt(receipt);
      if (hw.autoOpenDrawer && (payMethod === 'CASH' || payMethod === 'MIXED')) kickDrawer();
      if (hw.autoPrintReceipt) printReceipt(receipt);
      const next = updated.findIndex((s, i) => i > splitIdx && !s.paid);
      if (next >= 0) {
        setSplitIdx(next);
        resetPayFields();
      } else {
        setTicketStep('receipt');
        refreshBills();
      }
    } catch {
      setPayError('Pago fallido. Inténtalo de nuevo.');
    } finally {
      setPaying(false);
    }
  }

  function resetPayFlow() {
    setDiscountType(null);
    setDiscountValue('');
    setSplitMode(null);
    setSplitCount(2);
    setSplits([]);
    setSplitIdx(0);
    setItemAssign(new Map());
    setLastReceipt(null);
    resetPayFields();
  }

  function resetPayFields() {
    setPayMethod('CASH');
    setCashTendered('');
    setCashPortion('');
    setCardPortion('');
    setPayError('');
  }

  // ── Bridge ─────────────────────────────────────────────────────────

  async function toggleBridge() {
    if (bridgeLoading) return;
    setBridgeLoading(true);
    setBridgeError('');
    try {
      if (bridgeActive) { bridgeService.stop(); setBridgeActive(false); }
      else { await bridgeService.start(); setBridgeActive(true); }
    } catch (e: any) {
      setBridgeError(e?.message ?? 'Error al iniciar el bridge');
    } finally { setBridgeLoading(false); }
  }

  function saveHW(next: HWSettings) {
    setHw(next);
    SecureStore.setItemAsync('cashier_hw', JSON.stringify(next));
  }

  function kickDrawer() {
    if (!hw.printerIp.trim()) return;
    sendToPrinter({ printerIp: hw.printerIp.trim(), data: openCashDrawer() });
  }

  function printReceipt(receipt: PaymentResponse) {
    if (!hw.printerIp.trim()) return;
    const data: ReceiptData = {
      businessName:  systemConfig?.businessName ?? 'TAKAO',
      tableLabel:    receipt.tableLabel ?? receipt.customerName ?? '-',
      datetime:      new Date().toLocaleString('es-ES'),
      items:         aggregatedBillItems.map(i => ({ name: i.name, quantity: i.quantity, price: i.price })),
      subtotal:      receipt.total,
      discountAmount: receipt.discountAmount > 0 ? receipt.discountAmount : undefined,
      ivaRate:       systemConfig?.ivaRate ?? 10,
      ivaLabel:      systemConfig?.ivaLabel ?? 'IVA 10%',
      method:        receipt.method,
      cashTendered:  receipt.cashAmount,
      changeAmount:  receipt.changeAmount,
      receiptFooter: systemConfig?.receiptFooter ?? undefined,
      receiptNumber: receipt.receiptNumber,
    };
    const bytes = formatReceipt(data);
    const b64   = uint8ToBase64(bytes);
    for (let i = 0; i < hw.receiptCopies; i++) {
      sendToPrinter({ printerIp: hw.printerIp.trim(), data: b64 });
    }
  }

  async function handleLogout() {
    if (bridgeActive) bridgeService.stop();
    await logout(); setUser(null); router.replace('/login');
  }

  // ── Aggregated bill items ──────────────────────────────────────────

  const aggregatedBillItems = (() => {
    if (!selectedBill) return [];
    const map = new Map<string, { name: string; price: number; quantity: number }>();
    for (const order of selectedBill.orders) {
      for (const item of order.items) {
        const key = `${item.name}__${item.price}`;
        const ex = map.get(key);
        if (ex) ex.quantity += item.quantity;
        else map.set(key, { name: item.name, price: item.price, quantity: item.quantity });
      }
    }
    return Array.from(map.values());
  })();

  const allBillItems = selectedBill?.orders.flatMap((o) => o.items) ?? [];

  // ── Floor canvas ───────────────────────────────────────────────────

  const floorCanvas = (
    <View
      style={s.canvas}
      onLayout={(e) => setCanvasSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
    >
      {loading && <ActivityIndicator color="#e8b04b" size="large" style={StyleSheet.absoluteFill} />}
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
        const sess = sessionForTable(t);
        const bill = sess ? billForSession(sess.id) : undefined;
        const isSel = selectedTable?.id === t.id;
        const draftCount = cartDrafts[`table-${t.id}`]?.length ?? 0;
        const { bg, border } = tableColors(!!bill, !!sess, isSel);
        return (
          <TouchableOpacity
            key={t.id} activeOpacity={0.75}
            style={[s.floorTable, p, {
              backgroundColor: bg, borderColor: border,
              borderRadius: t.shape === 'ROUND' ? 999 : 6,
            }]}
            onPress={() => selectTable(t)}
          >
            <Text style={[s.floorTableLabel, { color: bill ? '#50c878' : sess ? '#5aacff' : '#90a0c0' }]}
              numberOfLines={1}>{t.label}</Text>
            {!!bill && <Text style={s.floorBillDot}>₱</Text>}
            {draftCount > 0 && !isSel && (
              <View style={s.draftBadge}><Text style={s.draftBadgeText}>{draftCount}</Text></View>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );

  // ── Floor legend ───────────────────────────────────────────────────

  const floorLegend = (
    <View style={s.legend}>
      <View style={s.legendItem}><View style={[s.legendDot, { backgroundColor: '#50c878' }]} /><Text style={s.legendText}>Con cuenta</Text></View>
      <View style={s.legendItem}><View style={[s.legendDot, { backgroundColor: '#0a84ff' }]} /><Text style={s.legendText}>Sesión abierta</Text></View>
    </View>
  );

  // ── Takeaway queue ─────────────────────────────────────────────────

  const takeawayView = (
    <View style={{ flex: 1 }}>
      {loading
        ? <ActivityIndicator color="#e8b04b" size="large" style={{ marginTop: 48 }} />
        : takeawayBills.length === 0
          ? <View style={s.emptyState}><Text style={s.emptyText}>Sin cuentas para llevar pendientes</Text></View>
          : (
            <ScrollView contentContainerStyle={{ padding: 14, gap: 10, paddingBottom: 14 + insets.bottom }}>
              {takeawayBills.map((bill) => (
                <TouchableOpacity
                  key={String(bill.takeawayOrderId)}
                  style={s.billCard}
                  onPress={() => selectTakeawayBill(bill)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={s.billName}>{bill.customerName ?? '—'}</Text>
                    <Text style={s.billSub}>{bill.orders.reduce((n, o) => n + o.items.length, 0)} items</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={s.billAmount}>₱{bill.subtotal.toFixed(2)}</Text>
                    <Text style={s.billCharge}>Cobrar →</Text>
                  </View>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )
      }
    </View>
  );

  // ── Left panel content ─────────────────────────────────────────────

  const leftPanel = (
    <View style={[s.leftPane, { flex: isSide && viewMode === 'pos' ? 0.58 : 1 }]}>
      {viewMode === 'floor' ? (
        <>
          {/* Main tabs */}
          <View style={s.mainTabs}>
            <TouchableOpacity
              style={[s.mainTab, mainTab === 'floor' && s.mainTabActive]}
              onPress={() => { setMainTab('floor'); clearSelection(); }}
            >
              <Text style={[s.mainTabText, mainTab === 'floor' && s.mainTabTextActive]}>
                Sala{dineInBills.length > 0 ? ` (${dineInBills.length})` : ''}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[s.mainTab, mainTab === 'takeaway' && s.mainTabActive]}
              onPress={() => { setMainTab('takeaway'); clearSelection(); }}
            >
              <Text style={[s.mainTabText, mainTab === 'takeaway' && s.mainTabTextActive]}>
                Para llevar{takeawayBills.length > 0 ? ` (${takeawayBills.length})` : ''}
              </Text>
            </TouchableOpacity>
          </View>

          {mainTab === 'floor' ? (
            <View style={{ flex: 1, flexDirection: 'column' }}>
              {floorCanvas}
              {floorLegend}
            </View>
          ) : takeawayView}
        </>
      ) : (
        /* Menu panel */
        <View style={{ flex: 1 }}>
          {menuLoading
            ? <ActivityIndicator color="#e8b04b" style={{ marginTop: 48 }} />
            : (
              <>
                {/* Category bar */}
                <ScrollView
                  horizontal showsHorizontalScrollIndicator={false}
                  style={s.catBar} contentContainerStyle={{ gap: 8, paddingHorizontal: 14 }}
                >
                  {parentCats.map((cat) => (
                    <TouchableOpacity
                      key={cat.id}
                      style={[s.catBtn, selCategory === cat.id && s.catBtnActive]}
                      onPress={() => { setSelCategory(cat.id); setMenuSearch(''); }}
                    >
                      <Text style={[s.catBtnText, selCategory === cat.id && s.catBtnTextActive]}>{cat.name}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>

                {/* Search */}
                <View style={s.searchRow}>
                  <TextInput
                    style={s.searchInput}
                    placeholder="Buscar artículo..."
                    placeholderTextColor="#555"
                    value={menuSearch}
                    onChangeText={setMenuSearch}
                  />
                  {!!menuSearch && (
                    <TouchableOpacity style={s.searchClear} onPress={() => setMenuSearch('')}>
                      <Text style={{ color: '#888', fontSize: 15 }}>✕</Text>
                    </TouchableOpacity>
                  )}
                </View>

                {/* Item grid */}
                <FlatList
                  data={filteredItems}
                  keyExtractor={(item) => String(item.id)}
                  numColumns={isTablet ? 3 : 2}
                  key={isTablet ? 'grid3' : 'grid2'}
                  contentContainerStyle={s.itemGrid}
                  columnWrapperStyle={{ gap: 10 }}
                  renderItem={({ item }) => (
                    <View style={[s.itemCard, { flex: 1 }]}>
                      <TouchableOpacity
                        style={s.itemCardBtn}
                        onPress={() => item.hasVariations ? setExpandedItem(expandedItem === item.id ? null : item.id) : addItem(item)}
                        disabled={!canAddItems}
                        activeOpacity={0.7}
                      >
                        <Text style={s.itemName} numberOfLines={3}>{item.name}</Text>
                        <Text style={s.itemPrice}>
                          {item.hasVariations
                            ? `desde ₱${(item.variations[0]?.price ?? item.price).toFixed(2)}`
                            : `₱${item.price.toFixed(2)}`}
                        </Text>
                        {!item.hasVariations && cartQty(item.id) > 0 && (
                          <View style={s.itemBadge}><Text style={s.itemBadgeText}>{cartQty(item.id)}</Text></View>
                        )}
                        {item.hasVariations && <Text style={s.itemVarHint}>▾</Text>}
                      </TouchableOpacity>
                      {item.hasVariations && expandedItem === item.id && (
                        <View style={s.varList}>
                          {item.variations.map((v) => (
                            <TouchableOpacity
                              key={v.id} style={s.varBtn}
                              onPress={() => addItem(item, v)} disabled={!canAddItems}
                            >
                              <Text style={s.varBtnText}>{v.name}</Text>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                {cartQty(item.id, v.id) > 0 && (
                                  <View style={s.itemBadge}><Text style={s.itemBadgeText}>{cartQty(item.id, v.id)}</Text></View>
                                )}
                                <Text style={s.varPrice}>₱{v.price.toFixed(2)}</Text>
                              </View>
                            </TouchableOpacity>
                          ))}
                        </View>
                      )}
                    </View>
                  )}
                />
              </>
            )
          }
        </View>
      )}
    </View>
  );

  // ── Ticket panel ───────────────────────────────────────────────────

  const noSelection = !selectedTable && !selectedSession && !isTakeaway && !selectedBill;

  const ticketContent = (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Ticket header */}
      {noSelection ? (
        <View style={s.panelIdle}>
          <Text style={s.panelIdleText}>Selecciona una mesa para comenzar</Text>
        </View>
      ) : (
        <>
          <View style={s.panelHeader}>
            <View style={{ flex: 1 }}>
              <Text style={s.panelTitle}>
                {isTakeaway
                  ? customerName
                  : selectedBill?.tableLabel ?? selectedTable?.label ?? 'Mesa'}
              </Text>
              <Text style={s.panelSubtitle}>
                {isTakeaway
                  ? (orderType === 'DELIVERY' ? 'Delivery' : 'Para llevar')
                  : selectedSession
                    ? (selectedBill ? 'Con cuenta' : 'Sesión activa')
                    : 'Disponible'}
              </Text>
            </View>

            {/* Table actions menu */}
            {!isTakeaway && selectedSession && (
              <View style={{ position: 'relative' }}>
                <TouchableOpacity onPress={() => setShowActionsMenu((v) => !v)} style={s.actionsToggle}>
                  <Text style={s.actionsToggleText}>⋮</Text>
                </TouchableOpacity>
                {showActionsMenu && (
                  <View style={s.actionsDropdown}>
                    <TouchableOpacity style={s.actionItem} onPress={handleShowCode}>
                      <Text style={s.actionItemText}>🔑 Ver PIN</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={s.actionItem} onPress={() => { setTransferMode(true); setShowActionsMenu(false); }}>
                      <Text style={s.actionItemText}>⇄ Transferir mesa</Text>
                    </TouchableOpacity>
                    {!selectedBill && (
                      <TouchableOpacity style={[s.actionItem, { borderTopWidth: 1, borderTopColor: '#3a3a3c' }]}
                        onPress={() => { setShowCloseConfirm(true); setShowActionsMenu(false); }}>
                        <Text style={[s.actionItemText, { color: '#ff453a' }]}>✕ Cerrar mesa</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </View>
            )}

            <TouchableOpacity
              onPress={() => clearSelection()}
              hitSlop={{ top: 8, bottom: 8, left: 12, right: 12 }}
            >
              <Text style={s.panelClose}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* Activation code */}
          {!!activatedCode && (
            <View style={s.pinBox}>
              <Text style={s.pinLabel}>PIN de activación</Text>
              <Text style={s.pinCode}>{activatedCode}</Text>
              <TouchableOpacity onPress={() => setActivatedCode(null)}>
                <Text style={{ color: '#888', fontSize: 12, marginTop: 4 }}>Ocultar</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Close table confirm */}
          {showCloseConfirm && (
            <View style={s.confirmBox}>
              <Text style={s.confirmText}>¿Cerrar la mesa {selectedTable?.label}? Se cancelarán los pedidos pendientes.</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                <TouchableOpacity style={s.confirmBtn} onPress={() => setShowCloseConfirm(false)}>
                  <Text style={s.confirmBtnText}>Cancelar</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[s.confirmBtn, s.confirmBtnRed, closingTable && { opacity: 0.5 }]} onPress={handleCloseTable} disabled={closingTable}>
                  {closingTable ? <ActivityIndicator color="#ff453a" size="small" /> : <Text style={[s.confirmBtnText, { color: '#ff453a' }]}>Confirmar</Text>}
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Transfer mode */}
          {transferMode && (
            <View style={s.transferPanel}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <Text style={s.transferTitle}>Seleccionar mesa destino</Text>
                <TouchableOpacity onPress={() => setTransferMode(false)}><Text style={{ color: '#888' }}>✕</Text></TouchableOpacity>
              </View>
              {freeTablesForTransfer.length === 0
                ? <Text style={s.emptyText}>No hay mesas libres</Text>
                : (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {freeTablesForTransfer.map((t) => (
                      <TouchableOpacity key={t.id} style={s.transferTableBtn} onPress={() => handleTransfer(t)} disabled={transferring}>
                        <Text style={s.transferTableBtnText}>{t.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )
              }
            </View>
          )}

          {/* Activate table */}
          {!selectedSession && !isTakeaway && (
            <View style={s.activatePanel}>
              <Text style={s.panelEmpty}>Mesa sin sesión activa</Text>
              <TouchableOpacity
                style={[s.payBtn, activating && { opacity: 0.6 }]}
                onPress={handleActivate} disabled={activating}
              >
                {activating ? <ActivityIndicator color="#111" /> : <Text style={s.payBtnText}>Activar mesa</Text>}
              </TouchableOpacity>
            </View>
          )}

          {/* Building + receipt steps */}
          {(selectedSession || isTakeaway) && ticketStep !== 'payment' && ticketStep !== 'receipt' && (
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ padding: 14, gap: 10, paddingBottom: 14 + insets.bottom }}
              keyboardShouldPersistTaps="handled"
            >
              {/* Previously sent items */}
              {aggregatedBillItems.map((item, i) => (
                <View key={i} style={s.sentLine}>
                  <Text style={s.sentLineQty}>{item.quantity}×</Text>
                  <Text style={s.sentLineName} numberOfLines={1}>{item.name}</Text>
                  <Text style={s.sentLinePrice}>₱{(item.price * item.quantity).toFixed(2)}</Text>
                </View>
              ))}
              {aggregatedBillItems.length > 0 && cart.length > 0 && (
                <View style={s.newRoundDivider}><Text style={s.newRoundText}>Nueva ronda</Text></View>
              )}

              {/* Current cart */}
              {sendOk ? (
                <View style={s.orderSentBanner}>
                  <Text style={{ color: '#30d158', fontWeight: '700' }}>✓ Enviado a cocina</Text>
                  <TouchableOpacity onPress={() => setSendOk(false)}>
                    <Text style={{ color: '#e8b04b', fontSize: 13 }}>Añadir más</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  {cart.length === 0 && !aggregatedBillItems.length && (
                    <Text style={s.panelEmpty}>Toca un artículo para añadir</Text>
                  )}
                  {cart.map((line, i) => (
                    <View key={i} style={s.cartLine}>
                      <Text style={s.cartLineQty}>{line.quantity}×</Text>
                      <Text style={s.cartLineName} numberOfLines={1}>{line.name}</Text>
                      <Text style={s.cartLinePrice}>₱{(line.price * line.quantity).toFixed(2)}</Text>
                      <TouchableOpacity style={s.cartLineRemove} onPress={() => removeItem(line.menuItemId, line.variationId)}>
                        <Text style={{ color: '#ff453a', fontSize: 16 }}>−</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </>
              )}

              {!!sendError && <Text style={s.errorText}>{sendError}</Text>}
            </ScrollView>
          )}

          {/* Payment step */}
          {ticketStep === 'split-config' && (
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ padding: 14, gap: 12, paddingBottom: 14 + insets.bottom }}
            >
              <TouchableOpacity onPress={() => setTicketStep('building')}>
                <Text style={s.backLink}>← Volver</Text>
              </TouchableOpacity>
              <Text style={s.splitTitle}>Dividir cuenta</Text>
              <Text style={s.splitTotal}>Total: ₱{totalAfterDiscount.toFixed(2)}</Text>

              {/* Discount */}
              <View style={{ gap: 8 }}>
                <Text style={s.sectionLabel}>Descuento</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {(['FLAT', 'PERCENT'] as DiscountT[]).map((dt) => (
                    <TouchableOpacity
                      key={dt}
                      style={[s.discBtn, discountType === dt && s.discBtnActive]}
                      onPress={() => { setDiscountType(discountType === dt ? null : dt); setDiscountValue(''); }}
                    >
                      <Text style={[s.discBtnText, discountType === dt && s.discBtnTextActive]}>
                        {dt === 'FLAT' ? '₱ Fijo' : '% Porcentaje'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                {!!discountType && (
                  <TextInput
                    style={s.cashInput}
                    value={discountValue}
                    onChangeText={setDiscountValue}
                    keyboardType="decimal-pad"
                    placeholder="0.00"
                    placeholderTextColor="#444"
                  />
                )}
                {discountAmt > 0 && (
                  <Text style={{ color: '#ff453a', fontSize: 13 }}>Descuento: −₱{discountAmt.toFixed(2)}</Text>
                )}
              </View>

              {/* Split mode */}
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  style={[s.splitModeBtn, splitMode === 'equal' && s.splitModeBtnActive]}
                  onPress={() => setSplitMode('equal')}
                >
                  <Text style={[s.splitModeBtnText, splitMode === 'equal' && { color: '#e8b04b' }]}>👥 Partes iguales</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.splitModeBtn, splitMode === 'items' && s.splitModeBtnActive]}
                  onPress={() => setSplitMode('items')}
                >
                  <Text style={[s.splitModeBtnText, splitMode === 'items' && { color: '#e8b04b' }]}>🍽️ Por artículos</Text>
                </TouchableOpacity>
              </View>

              {(splitMode === 'equal' || splitMode === 'items') && (
                <View style={s.splitCountRow}>
                  <Text style={{ color: '#fff', fontSize: 15 }}>Personas</Text>
                  <View style={s.splitCountCtrl}>
                    <TouchableOpacity onPress={() => setSplitCount((n) => Math.max(2, n - 1))} style={s.splitCountBtn}>
                      <Text style={s.splitCountBtnText}>−</Text>
                    </TouchableOpacity>
                    <Text style={s.splitCountVal}>{splitCount}</Text>
                    <TouchableOpacity onPress={() => setSplitCount((n) => n + 1)} style={s.splitCountBtn}>
                      <Text style={s.splitCountBtnText}>+</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {splitMode === 'equal' && (
                <Text style={{ color: '#888', fontSize: 14, textAlign: 'center' }}>
                  ₱{(totalAfterDiscount / splitCount).toFixed(2)} por persona
                </Text>
              )}

              {splitMode === 'items' && allBillItems.map((item) => (
                <TouchableOpacity key={item.id} style={s.itemAssignRow} onPress={() => cycleItemAssign(item.id)}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: '#fff', fontSize: 13 }}>{item.quantity}× {item.name}</Text>
                  </View>
                  <View style={[s.itemAssignChip, !itemAssign.get(item.id) && s.itemAssignChipUnset]}>
                    <Text style={s.itemAssignChipText}>
                      {itemAssign.get(item.id) ? `P${itemAssign.get(item.id)}` : '—'}
                    </Text>
                  </View>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}

          {ticketStep === 'payment' && currentSplit && (
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ padding: 14, gap: 12, paddingBottom: 14 + insets.bottom }}
              keyboardShouldPersistTaps="handled"
            >
              <TouchableOpacity onPress={() => { setTicketStep('split-config'); resetPayFields(); }}>
                <Text style={s.backLink}>← Volver</Text>
              </TouchableOpacity>
              {splits.length > 1 && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {splits.map((sp, i) => (
                    <View key={i} style={[s.splitChip, sp.paid && s.splitChipPaid, i === splitIdx && s.splitChipActive]}>
                      <Text style={{ color: sp.paid ? '#30d158' : i === splitIdx ? '#e8b04b' : '#888', fontSize: 12 }}>
                        {sp.label}: ₱{sp.subtotal.toFixed(2)}{sp.paid ? ' ✓' : ''}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
              <Text style={s.payAmountDisplay}>₱{currentSplit.subtotal.toFixed(2)}</Text>
              <View style={s.methodRow}>
                {(['CASH', 'CARD', 'MIXED'] as PayMethod[]).map((m) => (
                  <TouchableOpacity
                    key={m}
                    style={[s.methodBtn, payMethod === m && s.methodBtnActive]}
                    onPress={() => { setPayMethod(m); setCashTendered(''); setCashPortion(''); setCardPortion(''); }}
                  >
                    <Text style={[s.methodBtnText, payMethod === m && s.methodBtnTextActive]}>
                      {m === 'CASH' ? 'Efectivo' : m === 'CARD' ? 'Tarjeta' : 'Mixto'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              {payMethod === 'CASH' && (
                <View style={{ gap: 8 }}>
                  <Text style={s.inputLabel}>Efectivo recibido</Text>
                  <TextInput style={s.cashInput} value={cashTendered} onChangeText={setCashTendered} keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor="#444" />
                  {cashNum >= currentSplit.subtotal && currentSplit.subtotal > 0 && (
                    <View style={s.changeRow}>
                      <Text style={s.changeLabel}>Cambio</Text>
                      <Text style={s.changeAmt}>₱{changeAmt.toFixed(2)}</Text>
                    </View>
                  )}
                </View>
              )}
              {payMethod === 'CARD' && (
                <View style={s.cardInfo}>
                  <Text style={s.cardInfoText}>Cobrar ₱{currentSplit.subtotal.toFixed(2)} con tarjeta</Text>
                </View>
              )}
              {payMethod === 'MIXED' && (
                <View style={{ gap: 8 }}>
                  <Text style={s.inputLabel}>Efectivo</Text>
                  <TextInput style={s.cashInput} value={cashPortion} onChangeText={setCashPortion} keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor="#444" />
                  <Text style={s.inputLabel}>Tarjeta</Text>
                  <TextInput style={s.cashInput} value={cardPortion} onChangeText={setCardPortion} keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor="#444" />
                  {changeAmt > 0 && (
                    <View style={s.changeRow}><Text style={s.changeLabel}>Cambio</Text><Text style={s.changeAmt}>₱{changeAmt.toFixed(2)}</Text></View>
                  )}
                </View>
              )}
              {!!payError && <Text style={s.errorText}>{payError}</Text>}
            </ScrollView>
          )}

          {ticketStep === 'receipt' && lastReceipt && (
            <ScrollView
              contentContainerStyle={[s.receiptContainer, { paddingBottom: 24 + insets.bottom }]}
            >
              <Text style={s.receiptCheck}>✓</Text>
              <Text style={s.receiptTitle}>Pago confirmado</Text>
              <View style={s.receiptBox}>
                <Text style={s.receiptNum}>Recibo #{lastReceipt.receiptNumber}</Text>
                {lastReceipt.discountAmount > 0 && (
                  <>
                    <View style={s.receiptRow}>
                      <Text style={s.receiptLabel}>Subtotal</Text>
                      <Text style={s.receiptVal}>₱{lastReceipt.subtotal.toFixed(2)}</Text>
                    </View>
                    <View style={s.receiptRow}>
                      <Text style={s.receiptLabel}>Descuento</Text>
                      <Text style={[s.receiptVal, { color: '#ff453a' }]}>−₱{lastReceipt.discountAmount.toFixed(2)}</Text>
                    </View>
                  </>
                )}
                <View style={s.receiptRow}>
                  <Text style={[s.receiptLabel, { color: '#fff' }]}>Total pagado</Text>
                  <Text style={[s.receiptVal, s.receiptValBig]}>₱{lastReceipt.total.toFixed(2)}</Text>
                </View>
                {(lastReceipt.changeAmount ?? 0) > 0 && (
                  <View style={s.receiptRow}>
                    <Text style={s.receiptLabel}>Cambio</Text>
                    <Text style={[s.receiptVal, { color: '#30d158', fontWeight: '700' }]}>₱{lastReceipt.changeAmount!.toFixed(2)}</Text>
                  </View>
                )}
                <View style={s.receiptRow}>
                  <Text style={s.receiptLabel}>Método</Text>
                  <Text style={s.receiptVal}>{lastReceipt.method}</Text>
                </View>
              </View>
              <TouchableOpacity style={s.payBtn} onPress={() => { resetPayFlow(); clearSelection(); refreshBills(); }}>
                <Text style={s.payBtnText}>Listo</Text>
              </TouchableOpacity>
            </ScrollView>
          )}

          {/* Ticket footer */}
          {(selectedSession || isTakeaway) && ticketStep !== 'split-config' && ticketStep !== 'payment' && ticketStep !== 'receipt' && (
            <View style={[s.ticketFooter, { paddingBottom: insets.bottom + 8 }]}>
              {selectedBill && (
                <View style={s.ticketTotalRow}>
                  <Text style={s.totalLabel}>Subtotal</Text>
                  <Text style={s.totalAmount}>₱{ticketSubtotal.toFixed(2)}</Text>
                </View>
              )}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {!sendOk && cart.length > 0 && (
                  <TouchableOpacity
                    style={[s.kitchenBtn, sending && { opacity: 0.6 }]}
                    onPress={handleSendToKitchen} disabled={sending}
                  >
                    {sending
                      ? <ActivityIndicator color="#111" size="small" />
                      : <Text style={s.kitchenBtnText}>{isTakeaway ? 'Enviar pedido' : 'Enviar a cocina'}</Text>}
                  </TouchableOpacity>
                )}
                {selectedBill && !isTakeaway && (
                  <TouchableOpacity style={s.chargeBtn} onPress={startPayment}>
                    <Text style={s.chargeBtnText}>Cobrar</Text>
                  </TouchableOpacity>
                )}
                {isTakeaway && selectedBill && (
                  <TouchableOpacity style={s.chargeBtn} onPress={startPayment}>
                    <Text style={s.chargeBtnText}>Cobrar</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          )}

          {/* Payment footer */}
          {ticketStep === 'split-config' && (
            <View style={[s.ticketFooter, { paddingBottom: insets.bottom + 8 }]}>
              <TouchableOpacity style={s.payBtn} onPress={confirmFullPay}>
                <Text style={s.payBtnText}>Pago único</Text>
              </TouchableOpacity>
              {splitMode === 'equal' && (
                <TouchableOpacity style={[s.payBtn, { backgroundColor: '#e8b04b', marginTop: 8 }]} onPress={confirmEqualSplit}>
                  <Text style={s.payBtnText}>Dividir por igual</Text>
                </TouchableOpacity>
              )}
              {splitMode === 'items' && (
                <TouchableOpacity style={[s.payBtn, { backgroundColor: '#e8b04b', marginTop: 8 }]} onPress={confirmItemSplit}>
                  <Text style={s.payBtnText}>Confirmar división</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {ticketStep === 'payment' && currentSplit && (
            <View style={[s.ticketFooter, { paddingBottom: insets.bottom + 8 }]}>
              <TouchableOpacity
                style={[s.payBtn, (!canPay() || paying) && s.payBtnDisabled]}
                onPress={submitPayment} disabled={!canPay() || paying}
              >
                {paying ? <ActivityIndicator color="#111" /> : <Text style={s.payBtnText}>Confirmar pago</Text>}
              </TouchableOpacity>
            </View>
          )}
        </>
      )}
    </KeyboardAvoidingView>
  );

  // ── Right panel (ticket) ───────────────────────────────────────────

  const rightPanel = (
    <View style={[s.rightPane, isSide ? { flex: 0.42 } : StyleSheet.absoluteFill]}>
      {ticketContent}
    </View>
  );

  // ── Main render ────────────────────────────────────────────────────

  return (
    <SafeAreaView style={s.container}>
      {/* Header */}
      <View style={s.header}>
        {canGoBack
          ? <TouchableOpacity onPress={() => router.replace('/role-select')}>
              <Text style={s.back}>← Atrás</Text>
            </TouchableOpacity>
          : <View style={{ width: 48 }} />}

        <View style={{ flex: 1, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 8 }}>
          {viewMode === 'pos' && (
            <TouchableOpacity onPress={() => clearSelection()}>
              <Text style={s.headerFloorLink}>← Plano</Text>
            </TouchableOpacity>
          )}
          <Text style={s.headerTitle}>
            {viewMode === 'pos'
              ? (isTakeaway ? customerName : selectedTable?.label ?? 'Cajero')
              : 'Cajero'}
          </Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {viewMode === 'floor' && (
            <TouchableOpacity style={s.newOrderBtn} onPress={openTakeawayModal}>
              <Text style={s.newOrderBtnText}>+ Para llevar</Text>
            </TouchableOpacity>
          )}
          {!!hw.printerIp.trim() && (
            <TouchableOpacity style={s.drawerBtn} onPress={kickDrawer}>
              <Text style={s.drawerBtnText}>⊟ Cajón</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={() => setShowSettingsModal(true)}>
            <Text style={s.settingsIcon}>⚙</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setShowBridgeModal(true)}>
            <View style={[s.bridgeDotSmall, { backgroundColor: bridgeActive ? '#30d158' : '#3a3a3c' }]} />
          </TouchableOpacity>
          <TouchableOpacity onPress={handleLogout}>
            <Text style={s.logout}>Salir</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Body */}
      <View style={[s.body, { flexDirection: isSide ? 'row' : 'column' }]}>
        {leftPanel}
        {isSide && viewMode === 'pos' && rightPanel}
      </View>

      {/* Phone bottom sheet */}
      {!isSide && panelOpen && (
        <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={() => clearSelection()} />
      )}
      {!isSide && panelOpen && (
        <Animated.View style={[s.panel, { height: PANEL_H, transform: [{ translateY: slideAnim }] }]}>
          {ticketContent}
        </Animated.View>
      )}

      {/* Takeaway modal */}
      <Modal visible={showTakeawayModal} transparent animationType="fade" onRequestClose={() => setShowTakeawayModal(false)}>
        <TouchableOpacity style={s.modalOverlay} activeOpacity={1} onPress={() => setShowTakeawayModal(false)}>
          <View style={s.modalBox} onStartShouldSetResponder={() => true}>
            <Text style={s.modalTitle}>Nuevo pedido para llevar</Text>
            <TextInput
              style={s.modalInput}
              placeholder="Nombre del cliente"
              placeholderTextColor="#666"
              value={customerName}
              onChangeText={setCustomerName}
            />
            <TextInput
              style={s.modalInput}
              placeholder="Teléfono (opcional)"
              placeholderTextColor="#666"
              keyboardType="phone-pad"
              value={customerPhone}
              onChangeText={setCustomerPhone}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {(['TAKEAWAY', 'DELIVERY'] as OrderType[]).map((t) => (
                <TouchableOpacity
                  key={t}
                  style={[s.typeBtn, orderType === t && s.typeBtnActive]}
                  onPress={() => setOrderType(t)}
                >
                  <Text style={[s.typeBtnText, orderType === t && s.typeBtnTextActive]}>
                    {t === 'TAKEAWAY' ? '🥡 Para llevar' : '🛵 Delivery'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
              <TouchableOpacity style={[s.modalBtn, { backgroundColor: '#2c2c2e', flex: 1 }]} onPress={() => setShowTakeawayModal(false)}>
                <Text style={[s.modalBtnText, { color: '#888' }]}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.modalBtn, { flex: 1 }, !customerName.trim() && { opacity: 0.4 }]}
                onPress={confirmTakeaway} disabled={!customerName.trim()}
              >
                <Text style={s.modalBtnText}>Continuar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Bridge modal */}
      <Modal visible={showBridgeModal} transparent animationType="fade" onRequestClose={() => setShowBridgeModal(false)}>
        <TouchableOpacity style={s.modalOverlay} activeOpacity={1} onPress={() => setShowBridgeModal(false)}>
          <View style={s.modalBox} onStartShouldSetResponder={() => true}>
            <Text style={s.modalTitle}>Bridge de Impresión</Text>
            <Text style={{ color: '#888', fontSize: 13, lineHeight: 20, marginBottom: 12 }}>
              Cuando el bridge está activo, esta tablet actúa como servidor de impresión en el puerto 9090.
            </Text>
            {!!bridgeError && <Text style={s.errorText}>{bridgeError}</Text>}
            <TouchableOpacity
              style={[s.payBtn, bridgeActive && { backgroundColor: '#1a0a0a', borderWidth: 1, borderColor: '#ff453a' }, bridgeLoading && { opacity: 0.6 }]}
              onPress={toggleBridge} disabled={bridgeLoading}
            >
              {bridgeLoading
                ? <ActivityIndicator color={bridgeActive ? '#ff453a' : '#111'} />
                : <Text style={[s.payBtnText, bridgeActive && { color: '#ff453a' }]}>
                    {bridgeActive ? 'Detener bridge' : 'Iniciar bridge'}
                  </Text>}
            </TouchableOpacity>
            <TouchableOpacity style={{ marginTop: 12, alignItems: 'center' }} onPress={() => setShowBridgeModal(false)}>
              <Text style={{ color: '#555', fontSize: 14 }}>Cerrar</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Settings modal */}
      <Modal visible={showSettingsModal} transparent animationType="fade" onRequestClose={() => setShowSettingsModal(false)}>
        <TouchableOpacity style={s.modalOverlay} activeOpacity={1} onPress={() => setShowSettingsModal(false)}>
          <View style={s.modalBox} onStartShouldSetResponder={() => true}>
            <Text style={s.modalTitle}>Configuración de hardware</Text>

            <Text style={s.settingsSectionLabel}>Impresora de recibos</Text>
            <TextInput
              style={[s.modalInput, { marginBottom: 16 }]}
              placeholder="IP de la impresora (ej. 192.168.1.100)"
              placeholderTextColor="#555"
              keyboardType="numeric"
              value={hw.printerIp}
              onChangeText={v => saveHW({ ...hw, printerIp: v })}
            />

            <View style={s.settingsRow}>
              <View style={{ flex: 1 }}>
                <Text style={s.settingsRowLabel}>Imprimir recibo automáticamente</Text>
                <Text style={s.settingsRowSub}>Al confirmar cada pago</Text>
              </View>
              <Switch
                value={hw.autoPrintReceipt}
                onValueChange={v => saveHW({ ...hw, autoPrintReceipt: v })}
                trackColor={{ false: '#3a3a3c', true: '#1a4a2a' }}
                thumbColor={hw.autoPrintReceipt ? '#30d158' : '#888'}
              />
            </View>

            <View style={s.settingsRow}>
              <View style={{ flex: 1 }}>
                <Text style={s.settingsRowLabel}>Abrir cajón automáticamente</Text>
                <Text style={s.settingsRowSub}>En pagos en efectivo o mixtos</Text>
              </View>
              <Switch
                value={hw.autoOpenDrawer}
                onValueChange={v => saveHW({ ...hw, autoOpenDrawer: v })}
                trackColor={{ false: '#3a3a3c', true: '#1a4a2a' }}
                thumbColor={hw.autoOpenDrawer ? '#30d158' : '#888'}
              />
            </View>

            <View style={s.settingsRow}>
              <Text style={[s.settingsRowLabel, { flex: 1 }]}>Copias de recibo</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {([1, 2] as const).map(n => (
                  <TouchableOpacity
                    key={n}
                    style={[s.copiesBtn, hw.receiptCopies === n && s.copiesBtnActive]}
                    onPress={() => saveHW({ ...hw, receiptCopies: n })}
                  >
                    <Text style={[s.copiesBtnText, hw.receiptCopies === n && s.copiesBtnTextActive]}>{n}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <TouchableOpacity style={{ marginTop: 16, alignItems: 'center' }} onPress={() => setShowSettingsModal(false)}>
              <Text style={{ color: '#555', fontSize: 14 }}>Cerrar</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  container:    { flex: 1, backgroundColor: '#111' },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12,
    backgroundColor: '#1c1c1e', borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  headerTitle:    { color: '#fff', fontSize: 17, fontWeight: '700' },
  headerFloorLink:{ color: '#e8b04b', fontSize: 14, marginRight: 4 },
  back:           { color: '#50c878', fontSize: 14 },
  logout:         { color: '#555', fontSize: 13 },
  newOrderBtn:    { backgroundColor: '#1c2030', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderColor: '#40485e' },
  newOrderBtnText:{ color: '#e8b04b', fontSize: 12, fontWeight: '600' },
  drawerBtn:      { backgroundColor: '#1c2030', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderColor: '#40485e' },
  drawerBtnText:  { color: '#ccc', fontSize: 12, fontWeight: '600' },
  settingsIcon:   { color: '#888', fontSize: 18, paddingHorizontal: 4 },
  settingsSectionLabel: { color: '#aaa', fontSize: 12, fontWeight: '700', letterSpacing: 0.5, marginBottom: 6, textTransform: 'uppercase' },
  settingsRow:    { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#2c2c2e' },
  settingsRowLabel: { color: '#fff', fontSize: 14, fontWeight: '600' },
  settingsRowSub: { color: '#666', fontSize: 12, marginTop: 2 },
  copiesBtn:      { width: 40, height: 36, borderRadius: 8, backgroundColor: '#2c2c2e', justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: '#3a3a3c' },
  copiesBtnActive:{ backgroundColor: '#1a3a1a', borderColor: '#30d158' },
  copiesBtnText:  { color: '#888', fontSize: 15, fontWeight: '700' },
  copiesBtnTextActive: { color: '#30d158' },
  bridgeDotSmall: { width: 8, height: 8, borderRadius: 4 },

  body:           { flex: 1 },
  leftPane:       { flexDirection: 'column', borderRightWidth: 1, borderRightColor: '#2c2c2e' },
  rightPane:      { backgroundColor: '#1c1c1e', flex: 1 },

  // Main tabs
  mainTabs: { flexDirection: 'row', backgroundColor: '#1c1c1e', borderBottomWidth: 1, borderBottomColor: '#2c2c2e' },
  mainTab:  { flex: 1, paddingVertical: 12, alignItems: 'center' },
  mainTabActive:     { borderBottomWidth: 2, borderBottomColor: '#50c878' },
  mainTabText:       { color: '#888', fontSize: 14, fontWeight: '600' },
  mainTabTextActive: { color: '#50c878' },

  // Floor canvas
  canvas:  { flex: 1, backgroundColor: '#0d0f18', overflow: 'hidden' },
  floorEl: { position: 'absolute', backgroundColor: '#20232e', borderRadius: 4, justifyContent: 'center', alignItems: 'center', overflow: 'hidden', borderWidth: 1, borderColor: '#2a2d3a' },
  floorElLabel:    { color: '#4a5068', fontSize: 9, textAlign: 'center' },
  floorTable:      { position: 'absolute', borderWidth: 2, justifyContent: 'center', alignItems: 'center', gap: 2 },
  floorTableLabel: { fontSize: 12, fontWeight: '700', textAlign: 'center' },
  floorBillDot:    { color: '#50c878', fontSize: 9, fontWeight: '800' },
  draftBadge:      { position: 'absolute', top: -5, right: -5, backgroundColor: '#e8b04b', borderRadius: 8, minWidth: 16, height: 16, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 3 },
  draftBadgeText:  { color: '#111', fontSize: 9, fontWeight: '800' },
  legend:          { flexDirection: 'row', gap: 16, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#111', borderTopWidth: 1, borderTopColor: '#2c2c2e' },
  legendItem:      { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot:       { width: 8, height: 8, borderRadius: 4 },
  legendText:      { color: '#666', fontSize: 11 },

  // Menu
  catBar:         { paddingVertical: 10, maxHeight: 56, flexGrow: 0 },
  catBtn:         { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, backgroundColor: '#1c1c1e', borderWidth: 1, borderColor: '#2c2c2e' },
  catBtnActive:   { backgroundColor: '#1a2040', borderColor: '#4a9eff' },
  catBtnText:     { color: '#888', fontSize: 13, fontWeight: '600' },
  catBtnTextActive:{ color: '#4a9eff' },
  searchRow:      { flexDirection: 'row', alignItems: 'center', marginHorizontal: 14, marginBottom: 8 },
  searchInput:    { flex: 1, backgroundColor: '#1c1c1e', color: '#fff', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, borderWidth: 1, borderColor: '#2c2c2e' },
  searchClear:    { paddingLeft: 10 },
  itemGrid:       { paddingHorizontal: 14, paddingBottom: 20, gap: 10 },
  itemCard:       { backgroundColor: '#1c1c1e', borderRadius: 10, overflow: 'hidden', borderWidth: 1, borderColor: '#2c2c2e' },
  itemCardBtn:    { padding: 12 },
  itemName:       { color: '#fff', fontSize: 13, fontWeight: '600', marginBottom: 4 },
  itemPrice:      { color: '#888', fontSize: 12 },
  itemBadge:      { position: 'absolute', top: 8, right: 8, backgroundColor: '#e8b04b', borderRadius: 10, minWidth: 20, minHeight: 20, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 4, paddingVertical: 2 },
  itemBadgeText:  { color: '#111', fontSize: 11, fontWeight: '800' },
  itemVarHint:    { color: '#555', fontSize: 10, marginTop: 2 },
  varList:        { borderTopWidth: 1, borderTopColor: '#2c2c2e' },
  varBtn:         { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#1a1a1a' },
  varBtnText:     { color: '#ccc', fontSize: 13 },
  varPrice:       { color: '#888', fontSize: 12 },

  // Ticket panel
  panelHeader:    { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#2c2c2e' },
  panelTitle:     { color: '#fff', fontSize: 17, fontWeight: '700' },
  panelSubtitle:  { color: '#888', fontSize: 12, marginTop: 2 },
  panelClose:     { color: '#888', fontSize: 18 },
  panelEmpty:     { color: '#555', fontSize: 14, textAlign: 'center', marginTop: 24, marginBottom: 12 },
  panelIdle:      { flex: 1, justifyContent: 'center', alignItems: 'center' },
  panelIdleText:  { color: '#444', fontSize: 15 },

  actionsToggle:    { padding: 8 },
  actionsToggleText:{ color: '#888', fontSize: 20, fontWeight: '700' },
  actionsDropdown:  { position: 'absolute', right: 0, top: 32, backgroundColor: '#2c2c2e', borderRadius: 10, minWidth: 180, zIndex: 100, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8, elevation: 10 },
  actionItem:       { paddingVertical: 13, paddingHorizontal: 16 },
  actionItemText:   { color: '#fff', fontSize: 14 },

  // Cart lines
  sentLine:        { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, opacity: 0.45 },
  sentLineQty:     { color: '#888', fontSize: 13, width: 28 },
  sentLineName:    { color: '#888', fontSize: 13, flex: 1 },
  sentLinePrice:   { color: '#888', fontSize: 13 },
  newRoundDivider: { paddingVertical: 6 },
  newRoundText:    { color: '#40485e', fontSize: 12, textAlign: 'center' },
  cartLine:        { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#1a1a1a' },
  cartLineQty:     { color: '#fff', fontSize: 14, fontWeight: '700', width: 28 },
  cartLineName:    { color: '#fff', fontSize: 14, flex: 1 },
  cartLinePrice:   { color: '#888', fontSize: 13, marginRight: 8 },
  cartLineRemove:  { minWidth: 28, minHeight: 28, justifyContent: 'center', alignItems: 'center', padding: 4 },
  orderSentBanner: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#0d1a0d', borderRadius: 10, padding: 14, borderWidth: 1, borderColor: '#30d158' },

  // Ticket footer
  ticketFooter: { backgroundColor: '#1c1c1e', padding: 14, borderTopWidth: 1, borderTopColor: '#2c2c2e', gap: 8 },
  ticketTotalRow:{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  totalLabel:   { color: '#888', fontSize: 15 },
  totalAmount:  { color: '#fff', fontSize: 24, fontWeight: '800' },

  kitchenBtn:     { flex: 1, backgroundColor: '#1a2040', borderRadius: 10, paddingVertical: 14, alignItems: 'center', borderWidth: 1, borderColor: '#4a9eff' },
  kitchenBtnText: { color: '#4a9eff', fontWeight: '700', fontSize: 14 },
  chargeBtn:      { flex: 1, backgroundColor: '#50c878', borderRadius: 10, paddingVertical: 14, alignItems: 'center' },
  chargeBtnText:  { color: '#111', fontWeight: '800', fontSize: 15 },
  payBtn:         { backgroundColor: '#50c878', borderRadius: 10, paddingVertical: 14, alignItems: 'center' },
  payBtnDisabled: { backgroundColor: '#1a3a1a', opacity: 0.5 },
  payBtnText:     { color: '#111', fontWeight: '800', fontSize: 15 },

  // Payment
  backLink:        { color: '#e8b04b', fontSize: 14, marginBottom: 4 },
  splitTitle:      { color: '#fff', fontSize: 17, fontWeight: '700' },
  splitTotal:      { color: '#888', fontSize: 14 },
  sectionLabel:    { color: '#888', fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  discBtn:         { flex: 1, paddingVertical: 9, borderRadius: 8, alignItems: 'center', backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#2c2c2e' },
  discBtnActive:   { backgroundColor: '#1a1a2e', borderColor: '#4a9eff' },
  discBtnText:     { color: '#888', fontWeight: '700', fontSize: 13 },
  discBtnTextActive:{ color: '#4a9eff' },
  splitModeBtn:    { flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#2c2c2e', alignItems: 'center' },
  splitModeBtnActive:{ backgroundColor: '#1a180a', borderColor: '#e8b04b' },
  splitModeBtnText:{ color: '#888', fontSize: 13, fontWeight: '600' },
  splitCountRow:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  splitCountCtrl:  { flexDirection: 'row', alignItems: 'center', gap: 16 },
  splitCountBtn:   { width: 36, minHeight: 36, backgroundColor: '#2c2c2e', borderRadius: 18, justifyContent: 'center', alignItems: 'center', paddingVertical: 4 },
  splitCountBtnText:{ color: '#fff', fontSize: 20, fontWeight: '700' },
  splitCountVal:   { color: '#fff', fontSize: 20, fontWeight: '700', minWidth: 30, textAlign: 'center' },
  itemAssignRow:   { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#1a1a1a' },
  itemAssignChip:  { minWidth: 32, minHeight: 32, borderRadius: 16, backgroundColor: '#e8b04b', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 6, paddingVertical: 4 },
  itemAssignChipUnset:{ backgroundColor: '#2c2c2e' },
  itemAssignChipText:{ color: '#111', fontSize: 12, fontWeight: '800' },
  splitChip:       { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#2c2c2e' },
  splitChipActive: { borderColor: '#e8b04b' },
  splitChipPaid:   { borderColor: '#30d158' },
  payAmountDisplay:{ color: '#fff', fontSize: 36, fontWeight: '800', textAlign: 'center', paddingVertical: 8 },
  methodRow:       { flexDirection: 'row', gap: 8 },
  methodBtn:       { flex: 1, paddingVertical: 10, borderRadius: 8, alignItems: 'center', backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#2c2c2e' },
  methodBtnActive: { backgroundColor: '#0d2b1a', borderColor: '#50c878' },
  methodBtnText:   { color: '#888', fontWeight: '700', fontSize: 13 },
  methodBtnTextActive:{ color: '#50c878' },
  inputLabel:      { color: '#888', fontSize: 13 },
  cashInput:       { backgroundColor: '#1a1a1a', borderRadius: 8, borderWidth: 1, borderColor: '#2c2c2e', color: '#fff', fontSize: 24, fontWeight: '700', paddingHorizontal: 14, paddingVertical: 12 },
  changeRow:       { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2 },
  changeLabel:     { color: '#888', fontSize: 14 },
  changeAmt:       { color: '#50c878', fontSize: 20, fontWeight: '700' },
  cardInfo:        { backgroundColor: '#1a1a1a', borderRadius: 8, padding: 16, alignItems: 'center', borderWidth: 1, borderColor: '#0a84ff' },
  cardInfoText:    { color: '#0a84ff', fontSize: 15, fontWeight: '600' },
  errorText:       { color: '#ff3b30', fontSize: 13, textAlign: 'center' },

  // Receipt
  receiptContainer:{ padding: 24, alignItems: 'center', gap: 16 },
  receiptCheck:    { color: '#30d158', fontSize: 48 },
  receiptTitle:    { color: '#fff', fontSize: 20, fontWeight: '700' },
  receiptBox:      { width: '100%', backgroundColor: '#111', borderRadius: 12, padding: 16, gap: 10, borderWidth: 1, borderColor: '#2c2c2e' },
  receiptNum:      { color: '#888', fontSize: 13, textAlign: 'center', marginBottom: 4 },
  receiptRow:      { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  receiptLabel:    { color: '#888', fontSize: 15 },
  receiptVal:      { color: '#fff', fontSize: 15 },
  receiptValBig:   { fontSize: 22, fontWeight: '800' },

  // Table actions
  activatePanel:  { padding: 16, alignItems: 'center', gap: 12 },
  confirmBox:     { margin: 14, backgroundColor: '#1a0a0a', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#3a1515' },
  confirmText:    { color: '#ff8580', fontSize: 13, textAlign: 'center' },
  confirmBtn:     { flex: 1, backgroundColor: '#252528', borderRadius: 8, paddingVertical: 12, alignItems: 'center', borderWidth: 1, borderColor: '#3a3a3c' },
  confirmBtnRed:  { backgroundColor: '#1a0a0a', borderColor: '#ff453a' },
  confirmBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  pinBox:         { margin: 14, backgroundColor: '#0d1a0d', borderRadius: 12, padding: 16, alignItems: 'center', gap: 4, borderWidth: 1, borderColor: '#30d158' },
  pinLabel:       { color: '#888', fontSize: 12 },
  pinCode:        { color: '#30d158', fontSize: 32, fontWeight: '800', letterSpacing: 6 },
  transferPanel:  { margin: 14, backgroundColor: '#1a1a1a', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#2c2c2e' },
  transferTitle:  { color: '#fff', fontSize: 14, fontWeight: '700' },
  transferTableBtn:    { backgroundColor: '#1c2030', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderColor: '#40485e' },
  transferTableBtnText:{ color: '#fff', fontSize: 14, fontWeight: '600' },

  // Bottom sheet
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.6)' },
  panel:    { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: '#1c1c1e', borderTopLeftRadius: 18, borderTopRightRadius: 18, borderTopWidth: 1, borderTopColor: '#2c2c2e', shadowColor: '#000', shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.35, shadowRadius: 16, elevation: 24 },

  // Takeaway cards
  emptyState: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyText:  { color: '#555', fontSize: 15 },
  billCard:   { backgroundColor: '#1c1c1e', borderRadius: 12, padding: 16, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#2c2c2e' },
  billName:   { color: '#fff', fontSize: 16, fontWeight: '700' },
  billSub:    { color: '#888', fontSize: 13, marginTop: 2 },
  billAmount: { color: '#50c878', fontSize: 18, fontWeight: '700' },
  billCharge: { color: '#555', fontSize: 12, marginTop: 2 },

  // Modals
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  modalBox:     { width: '100%', backgroundColor: '#1c1c1e', borderRadius: 16, padding: 24, gap: 14 },
  modalTitle:   { color: '#fff', fontSize: 18, fontWeight: '700' },
  modalInput:   { backgroundColor: '#2c2c2e', color: '#fff', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15 },
  typeBtn:      { flex: 1, paddingVertical: 10, borderRadius: 8, backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#2c2c2e', alignItems: 'center' },
  typeBtnActive:{ backgroundColor: '#1a1a2e', borderColor: '#4a9eff' },
  typeBtnText:  { color: '#888', fontSize: 13, fontWeight: '600' },
  typeBtnTextActive:{ color: '#4a9eff' },
  modalBtn:     { backgroundColor: '#50c878', borderRadius: 10, paddingVertical: 14, alignItems: 'center' },
  modalBtnText: { color: '#111', fontWeight: '700', fontSize: 15 },
});
