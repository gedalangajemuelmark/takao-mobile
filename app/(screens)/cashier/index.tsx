import { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ActivityIndicator,
  ScrollView, Animated, TextInput, KeyboardAvoidingView, Platform,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuthStore } from '../../../store/auth.store';
import { logout } from '../../../services/auth.service';
import { getDineInBills, getTakeawayBills, processPayment } from '../../../services/cashier.service';
import { getTables, getFloorElements } from '../../../services/waiter.service';
import { useStompSubscription } from '../../../hooks/useStompSubscription';
import { Bill, FloorElement, Order, RestaurantTable } from '../../../types/api';

type MainTab = 'floor' | 'takeaway';
type PayMethod = 'CASH' | 'CARD' | 'MIXED';

function tableColors(t: RestaurantTable, hasBill: boolean, selected: boolean) {
  if (selected) return { bg: 'rgba(232,176,75,0.14)', border: '#e8b04b' };
  if (hasBill)  return { bg: 'rgba(80,200,120,0.1)', border: '#50c878' };
  if (t.status === 'OCCUPIED') return { bg: 'rgba(10,132,255,0.1)', border: '#0a84ff' };
  if (t.status === 'RESERVED') return { bg: 'rgba(255,149,0,0.08)', border: '#ff9500' };
  return { bg: '#1a1a1a', border: '#2c2c2e' };
}

export default function CashierScreen() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const router = useRouter();
  const { width: SW, height: SH } = useWindowDimensions();
  const isTablet = SW >= 700;
  const canGoBack = user?.role === 'ADMIN' || user?.role === 'MANAGER';

  // Floor
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [elements, setElements] = useState<FloorElement[]>([]);
  const [dineInBills, setDineInBills] = useState<Bill[]>([]);
  const [takeawayBills, setTakeawayBills] = useState<Bill[]>([]);
  const [loading, setLoading] = useState(true);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });

  // Selection
  const [mainTab, setMainTab] = useState<MainTab>('floor');
  const [selectedTable, setSelectedTable] = useState<RestaurantTable | null>(null);
  const [selectedBill, setSelectedBill] = useState<Bill | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);

  // Payment
  const [method, setMethod] = useState<PayMethod>('CASH');
  const [cashInput, setCashInput] = useState('');
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState('');

  const PANEL_H = SH * 0.72;
  const slideAnim = useRef(new Animated.Value(SH)).current;

  async function fetchAll() {
    setLoading(true);
    try {
      const [t, el, di, ta] = await Promise.all([
        getTables(), getFloorElements(), getDineInBills(), getTakeawayBills(),
      ]);
      setTables(t.filter((x) => x.active));
      setElements(el);
      setDineInBills(di.filter((b) => !b.paid));
      setTakeawayBills(ta.filter((b) => !b.paid));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { fetchAll(); }, []);

  const handleTakeawayWs = useCallback((_o: Order) => {
    getTakeawayBills().then((data) => setTakeawayBills(data.filter((b) => !b.paid)));
  }, []);

  useStompSubscription('/topic/takeaway/orders', handleTakeawayWs);

  // ── Floor canvas positioning ──────────────────────────────────────────────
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

  function billForTable(table: RestaurantTable): Bill | null {
    return dineInBills.find((b) => b.tableLabel === table.label) ?? null;
  }

  function openTablePanel(table: RestaurantTable) {
    const bill = billForTable(table);
    setSelectedTable(table);
    setSelectedBill(bill);
    setMethod('CASH');
    setCashInput('');
    setPayError('');
    setPanelOpen(true);
    if (!isTablet) {
      slideAnim.setValue(PANEL_H);
      Animated.timing(slideAnim, { toValue: 0, duration: 280, useNativeDriver: true }).start();
    }
  }

  function openTakeawayPanel(bill: Bill) {
    setSelectedTable(null);
    setSelectedBill(bill);
    setMethod('CASH');
    setCashInput('');
    setPayError('');
    setPanelOpen(true);
    if (!isTablet) {
      slideAnim.setValue(PANEL_H);
      Animated.timing(slideAnim, { toValue: 0, duration: 280, useNativeDriver: true }).start();
    }
  }

  function closePanel() {
    if (!isTablet) {
      Animated.timing(slideAnim, { toValue: PANEL_H, duration: 220, useNativeDriver: true }).start(() => {
        setPanelOpen(false); setSelectedTable(null); setSelectedBill(null);
      });
    } else {
      setPanelOpen(false); setSelectedTable(null); setSelectedBill(null);
    }
  }

  // ── Payment logic ─────────────────────────────────────────────────────────
  const subtotal = selectedBill?.subtotal ?? 0;
  const cashNum = parseFloat(cashInput) || 0;
  const change  = method === 'CASH' ? cashNum - subtotal : 0;
  const cardAmount = method === 'MIXED' ? Math.max(0, subtotal - cashNum) : method === 'CARD' ? subtotal : 0;
  const cashAmount = method === 'CASH' ? cashNum : method === 'MIXED' ? cashNum : 0;

  function canPay() {
    if (!selectedBill) return false;
    if (method === 'CASH') return cashNum >= subtotal;
    if (method === 'CARD') return true;
    if (method === 'MIXED') return cashNum > 0 && cashNum < subtotal;
    return false;
  }

  async function handlePay() {
    if (!selectedBill || paying) return;
    setPaying(true); setPayError('');
    try {
      await processPayment({
        sessionId: selectedBill.sessionId ?? null,
        takeawayOrderId: selectedBill.takeawayOrderId ?? null,
        method, subtotal,
        cashAmount: method !== 'CARD' ? cashAmount : null,
        cardAmount: method !== 'CASH' ? cardAmount : null,
      });
      if (selectedBill.sessionId) {
        setDineInBills((prev) => prev.filter((b) => b.sessionId !== selectedBill.sessionId));
      } else {
        setTakeawayBills((prev) => prev.filter((b) => b.takeawayOrderId !== selectedBill.takeawayOrderId));
      }
      closePanel();
    } catch {
      setPayError('Payment failed. Please try again.');
    } finally {
      setPaying(false);
    }
  }

  async function handleLogout() {
    await logout(); setUser(null); router.replace('/login');
  }

  // ── Floor canvas ──────────────────────────────────────────────────────────
  const floorCanvas = (
    <View style={s.canvas}
      onLayout={(e) => setCanvasSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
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
        const bill = billForTable(t);
        const inactive = t.status === 'AVAILABLE';
        const isSelected = selectedTable?.id === t.id;
        const { bg, border } = tableColors(t, !!bill, isSelected);
        return (
          <TouchableOpacity key={t.id} activeOpacity={0.75}
            style={[s.floorTable, p, {
              backgroundColor: bg, borderColor: border,
              borderRadius: t.shape === 'ROUND' ? 999 : 6,
              opacity: inactive ? 0.3 : 1,
            }]}
            onPress={() => openTablePanel(t)}>
            <Text style={s.floorTableLabel}>{t.label}</Text>
            {!!bill && <Text style={s.floorTableBillDot}>₱</Text>}
          </TouchableOpacity>
        );
      })}
    </View>
  );

  // ── Payment panel content ─────────────────────────────────────────────────
  const paymentPanel = (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={s.panelHeader}>
        <View>
          <Text style={s.panelTitle}>
            {selectedBill?.tableLabel
              ? `Table ${selectedBill.tableLabel}`
              : selectedBill?.customerName ?? 'Bill'}
          </Text>
          <Text style={s.panelSubtitle}>
            {selectedTable ? selectedTable.status : (selectedBill?.takeawayOrderId ? 'Takeaway' : '')}
          </Text>
        </View>
        <TouchableOpacity onPress={closePanel} hitSlop={{ top: 8, bottom: 8, left: 12, right: 12 }}>
          <Text style={s.panelClose}>✕</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={{ padding: 14, gap: 12 }}>
        {/* No bill state */}
        {!selectedBill && (
          <Text style={s.panelEmpty}>
            {selectedTable?.status === 'OCCUPIED'
              ? 'This table has no bill yet'
              : 'No active bill for this table'}
          </Text>
        )}

        {/* Bill items */}
        {selectedBill && (
          <>
            {selectedBill.orders.map((order) => (
              <View key={order.id} style={s.orderCard}>
                <View style={s.orderCardTop}>
                  <Text style={s.orderCardId}>Order #{order.id}</Text>
                  <Text style={s.orderCardTotal}>₱{order.total.toFixed(2)}</Text>
                </View>
                {order.items.map((item) => (
                  <View key={item.id} style={s.itemRow}>
                    <Text style={s.itemName} numberOfLines={1}>
                      {item.quantity}× {item.name}{item.variationName ? ` (${item.variationName})` : ''}
                    </Text>
                    <Text style={s.itemPrice}>₱{(item.price * item.quantity).toFixed(2)}</Text>
                  </View>
                ))}
              </View>
            ))}

            {/* Totals */}
            <View style={s.totalRow}>
              <Text style={s.totalLabel}>Subtotal</Text>
              <Text style={s.totalAmount}>₱{subtotal.toFixed(2)}</Text>
            </View>

            {/* Method buttons */}
            <View style={s.methodRow}>
              {(['CASH', 'CARD', 'MIXED'] as PayMethod[]).map((m) => (
                <TouchableOpacity key={m}
                  style={[s.methodBtn, method === m && s.methodBtnActive]}
                  onPress={() => { setMethod(m); setCashInput(''); setPayError(''); }}>
                  <Text style={[s.methodBtnText, method === m && s.methodBtnTextActive]}>{m}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Cash / Mixed input */}
            {(method === 'CASH' || method === 'MIXED') && (
              <View style={{ gap: 6 }}>
                <Text style={s.inputLabel}>{method === 'MIXED' ? 'Cash Amount' : 'Cash Received'}</Text>
                <TextInput style={s.cashInput} value={cashInput} onChangeText={setCashInput}
                  keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor="#444" />
                {method === 'CASH' && cashNum >= subtotal && (
                  <View style={s.changeRow}>
                    <Text style={s.changeLabel}>Change</Text>
                    <Text style={s.changeAmt}>₱{change.toFixed(2)}</Text>
                  </View>
                )}
                {method === 'MIXED' && cashNum > 0 && cashNum < subtotal && (
                  <View style={s.changeRow}>
                    <Text style={s.changeLabel}>Card charge</Text>
                    <Text style={s.changeAmt}>₱{cardAmount.toFixed(2)}</Text>
                  </View>
                )}
              </View>
            )}

            {method === 'CARD' && (
              <View style={s.cardInfo}>
                <Text style={s.cardInfoText}>Charge ₱{subtotal.toFixed(2)} to card</Text>
              </View>
            )}

            {!!payError && <Text style={s.errorText}>{payError}</Text>}

            <TouchableOpacity style={[s.payBtn, !canPay() && s.payBtnDisabled]}
              onPress={handlePay} disabled={!canPay() || paying}>
              {paying
                ? <ActivityIndicator color="#111" />
                : <Text style={s.payBtnText}>Confirm Payment</Text>}
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );

  // ── Main tabs content ─────────────────────────────────────────────────────
  const floorView = (
    <View style={{ flex: 1, flexDirection: isTablet ? 'row' : 'column' }}>
      <View style={[s.leftPane, isTablet ? { flex: 0.58 } : { flex: 1 }]}>
        {floorCanvas}

        {/* Floor legend */}
        <View style={s.legend}>
          <View style={s.legendItem}><View style={[s.legendDot, { backgroundColor: '#50c878' }]} /><Text style={s.legendText}>Has bill</Text></View>
          <View style={s.legendItem}><View style={[s.legendDot, { backgroundColor: '#0a84ff' }]} /><Text style={s.legendText}>Open tab</Text></View>
          <View style={s.legendItem}><View style={[s.legendDot, { backgroundColor: '#ff9500' }]} /><Text style={s.legendText}>Reserved</Text></View>
        </View>
      </View>

      {isTablet && (
        <View style={[s.rightPane, { flex: 0.42 }]}>
          {panelOpen ? paymentPanel : (
            <View style={s.panelIdle}>
              <Text style={s.panelIdleText}>Tap a table to open it</Text>
            </View>
          )}
        </View>
      )}
    </View>
  );

  const takeawayView = (
    <View style={{ flex: 1 }}>
      {loading ? (
        <ActivityIndicator color="#e8b04b" size="large" style={{ marginTop: 48 }} />
      ) : takeawayBills.length === 0 ? (
        <View style={s.emptyState}>
          <Text style={s.emptyText}>No pending takeaway bills</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 14, gap: 10 }}>
          {takeawayBills.map((bill) => (
            <TouchableOpacity key={String(bill.takeawayOrderId)} style={s.billCard}
              onPress={() => openTakeawayPanel(bill)}>
              <View style={{ flex: 1 }}>
                <Text style={s.billName}>{bill.customerName ?? '—'}</Text>
                <Text style={s.billSub}>
                  {bill.orders.reduce((n, o) => n + o.items.length, 0)} items
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={s.billAmount}>₱{bill.subtotal.toFixed(2)}</Text>
                <Text style={s.billOpen}>Charge →</Text>
              </View>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}
    </View>
  );

  return (
    <SafeAreaView style={s.container}>
      {/* Header */}
      <View style={s.header}>
        {canGoBack
          ? <TouchableOpacity onPress={() => router.replace('/role-select')}><Text style={s.back}>← Back</Text></TouchableOpacity>
          : <View style={{ width: 48 }} />}
        <Text style={s.headerTitle}>Cashier</Text>
        <TouchableOpacity onPress={handleLogout}><Text style={s.logout}>Log Out</Text></TouchableOpacity>
      </View>

      {/* Main tabs */}
      <View style={s.mainTabs}>
        <TouchableOpacity style={[s.mainTab, mainTab === 'floor' && s.mainTabActive]} onPress={() => { setMainTab('floor'); closePanel(); }}>
          <Text style={[s.mainTabText, mainTab === 'floor' && s.mainTabTextActive]}>
            Floor
            {dineInBills.length > 0 && <Text style={s.tabBadge}> {dineInBills.length}</Text>}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.mainTab, mainTab === 'takeaway' && s.mainTabActive]} onPress={() => { setMainTab('takeaway'); closePanel(); }}>
          <Text style={[s.mainTabText, mainTab === 'takeaway' && s.mainTabTextActive]}>
            Takeaway
            {takeawayBills.length > 0 && <Text style={s.tabBadge}> {takeawayBills.length}</Text>}
          </Text>
        </TouchableOpacity>
      </View>

      {mainTab === 'floor' ? floorView : takeawayView}

      {/* Phone bottom sheet */}
      {!isTablet && panelOpen && (
        <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={closePanel} />
      )}
      {!isTablet && panelOpen && (
        <Animated.View style={[s.panel, { height: PANEL_H, transform: [{ translateY: slideAnim }] }]}>
          {paymentPanel}
        </Animated.View>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#111' },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12,
    backgroundColor: '#1c1c1e', borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  back: { color: '#50c878', fontSize: 14 },
  logout: { color: '#555', fontSize: 13 },

  mainTabs: { flexDirection: 'row', backgroundColor: '#1c1c1e', borderBottomWidth: 1, borderBottomColor: '#2c2c2e' },
  mainTab: { flex: 1, paddingVertical: 12, alignItems: 'center' },
  mainTabActive: { borderBottomWidth: 2, borderBottomColor: '#50c878' },
  mainTabText: { color: '#888', fontSize: 14, fontWeight: '600' },
  mainTabTextActive: { color: '#50c878' },
  tabBadge: { color: '#ff9500', fontWeight: '800' },

  // Floor
  leftPane: { flexDirection: 'column', borderRightWidth: 1, borderRightColor: '#2c2c2e' },
  rightPane: { backgroundColor: '#1c1c1e' },
  canvas: { flex: 1, backgroundColor: '#0d0d0d', overflow: 'hidden', position: 'relative' },
  floorEl: { position: 'absolute', backgroundColor: '#252525', borderRadius: 4, justifyContent: 'center', alignItems: 'center', overflow: 'hidden' },
  floorElLabel: { color: '#555', fontSize: 9, textAlign: 'center' },
  floorTable: { position: 'absolute', borderWidth: 1.5, justifyContent: 'center', alignItems: 'center' },
  floorTableLabel: { color: '#fff', fontSize: 11, fontWeight: '700' },
  floorTableBillDot: { color: '#50c878', fontSize: 9, fontWeight: '800' },

  legend: {
    flexDirection: 'row', gap: 16, paddingHorizontal: 14, paddingVertical: 8,
    backgroundColor: '#111', borderTopWidth: 1, borderTopColor: '#2c2c2e',
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { color: '#666', fontSize: 11 },

  // Panes
  panelIdle: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  panelIdleText: { color: '#444', fontSize: 15 },

  // Bottom sheet
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.55)' },
  panel: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    backgroundColor: '#1c1c1e', borderTopLeftRadius: 16, borderTopRightRadius: 16,
    borderTopWidth: 1, borderTopColor: '#2c2c2e',
    shadowColor: '#000', shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.3, shadowRadius: 12, elevation: 20,
  },

  // Panel header
  panelHeader: {
    flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  panelTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  panelSubtitle: { color: '#888', fontSize: 12, marginTop: 2 },
  panelClose: { color: '#888', fontSize: 17 },
  panelEmpty: { color: '#555', fontSize: 14, textAlign: 'center', marginTop: 24 },

  // Bill items
  orderCard: { backgroundColor: '#111', borderRadius: 10, borderWidth: 1, borderColor: '#2c2c2e', overflow: 'hidden' },
  orderCardTop: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#161616',
    borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  orderCardId: { color: '#888', fontSize: 13, fontWeight: '600' },
  orderCardTotal: { color: '#fff', fontSize: 13, fontWeight: '700' },
  itemRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#1a1a1a',
  },
  itemName: { color: '#ccc', fontSize: 13, flex: 1 },
  itemPrice: { color: '#fff', fontSize: 13, marginLeft: 8 },

  // Totals
  totalRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingVertical: 10, paddingHorizontal: 2, borderTopWidth: 1, borderTopColor: '#2c2c2e',
  },
  totalLabel: { color: '#888', fontSize: 15 },
  totalAmount: { color: '#fff', fontSize: 22, fontWeight: '700' },

  // Payment method
  methodRow: { flexDirection: 'row', gap: 8 },
  methodBtn: { flex: 1, paddingVertical: 10, borderRadius: 8, alignItems: 'center', backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#2c2c2e' },
  methodBtnActive: { backgroundColor: '#0d2b1a', borderColor: '#50c878' },
  methodBtnText: { color: '#888', fontWeight: '700', fontSize: 13 },
  methodBtnTextActive: { color: '#50c878' },

  // Cash input
  inputLabel: { color: '#888', fontSize: 13 },
  cashInput: {
    backgroundColor: '#1a1a1a', borderRadius: 8, borderWidth: 1, borderColor: '#2c2c2e',
    color: '#fff', fontSize: 24, fontWeight: '700', paddingHorizontal: 14, paddingVertical: 12,
  },
  changeRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2, paddingVertical: 2 },
  changeLabel: { color: '#888', fontSize: 14 },
  changeAmt: { color: '#50c878', fontSize: 20, fontWeight: '700' },

  cardInfo: { backgroundColor: '#1a1a1a', borderRadius: 8, padding: 16, alignItems: 'center', borderWidth: 1, borderColor: '#0a84ff' },
  cardInfoText: { color: '#0a84ff', fontSize: 15, fontWeight: '600' },

  errorText: { color: '#ff3b30', fontSize: 13, textAlign: 'center' },

  payBtn: { backgroundColor: '#50c878', borderRadius: 10, paddingVertical: 16, alignItems: 'center' },
  payBtnDisabled: { backgroundColor: '#1a3a1a', opacity: 0.5 },
  payBtnText: { color: '#111', fontWeight: '800', fontSize: 16 },

  // Takeaway tab
  emptyState: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyText: { color: '#555', fontSize: 15 },
  billCard: {
    backgroundColor: '#1c1c1e', borderRadius: 12, padding: 16,
    flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#2c2c2e',
  },
  billName: { color: '#fff', fontSize: 16, fontWeight: '700' },
  billSub: { color: '#888', fontSize: 13, marginTop: 2 },
  billAmount: { color: '#50c878', fontSize: 18, fontWeight: '700' },
  billOpen: { color: '#555', fontSize: 12, marginTop: 2 },
});
