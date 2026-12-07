import { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ActivityIndicator,
  ScrollView, Animated, TextInput, KeyboardAvoidingView, Platform,
  useWindowDimensions, Modal, Alert,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuthStore } from '../../../store/auth.store';
import { logout } from '../../../services/auth.service';
import { getDineInBills, getTakeawayBills, processPayment } from '../../../services/cashier.service';
import { getTables, getFloorElements } from '../../../services/waiter.service';
import { getActiveSessions, activateSession, closeSession } from '../../../services/session.service';
import { useStompSubscription } from '../../../hooks/useStompSubscription';
import { bridgeService, sendToPrinter, PrintJob } from '../../../services/bridge.service';
import { Bill, FloorElement, Order, PaymentResponse, RestaurantTable, TableSession } from '../../../types/api';

type MainTab   = 'floor' | 'takeaway';
type PayMethod = 'CASH' | 'CARD' | 'MIXED';
type DiscountType = 'NONE' | 'FLAT' | 'PERCENT';
type PayStep   = 'bill' | 'pay' | 'receipt';

function tableColors(hasBill: boolean, hasSession: boolean, selected: boolean, reserved: boolean) {
  if (selected)    return { bg: 'rgba(232,176,75,0.22)',  border: '#e8b04b' };
  if (hasBill)     return { bg: 'rgba(80,200,120,0.18)',  border: '#50c878' };
  if (hasSession)  return { bg: 'rgba(10,132,255,0.15)',  border: '#0a84ff' };
  if (reserved)    return { bg: 'rgba(255,149,0,0.14)',   border: '#ff9500' };
  return { bg: '#1c2030', border: '#40485e' };
}

export default function CashierScreen() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const router = useRouter();
  const { width: SW, height: SH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isTablet = SW >= 700;
  const canGoBack = user?.role === 'ADMIN' || user?.role === 'MANAGER';

  // Floor
  const [tables, setTables]               = useState<RestaurantTable[]>([]);
  const [elements, setElements]           = useState<FloorElement[]>([]);
  const [dineInBills, setDineInBills]     = useState<Bill[]>([]);
  const [takeawayBills, setTakeawayBills] = useState<Bill[]>([]);
  const [activeSessions, setActiveSessions] = useState<TableSession[]>([]);
  const [loading, setLoading]             = useState(true);
  const [canvasSize, setCanvasSize]       = useState({ w: 0, h: 0 });

  // Selection
  const [mainTab, setMainTab]           = useState<MainTab>('floor');
  const [selectedTable, setSelectedTable] = useState<RestaurantTable | null>(null);
  const [selectedBill, setSelectedBill] = useState<Bill | null>(null);
  const [panelOpen, setPanelOpen]       = useState(false);

  // Payment state machine
  const [payStep, setPayStep]       = useState<PayStep>('bill');
  const [discountType, setDiscountType] = useState<DiscountType>('NONE');
  const [discountValue, setDiscountValue] = useState('');
  const [method, setMethod]         = useState<PayMethod>('CASH');
  const [cashInput, setCashInput]   = useState('');
  const [paying, setPaying]         = useState(false);
  const [payError, setPayError]     = useState('');
  const [receipt, setReceipt]       = useState<PaymentResponse | null>(null);

  // Bridge
  const [bridgeActive, setBridgeActive]     = useState(false);
  const [bridgeLoading, setBridgeLoading]   = useState(false);
  const [bridgeError, setBridgeError]       = useState('');
  const [showBridgeModal, setShowBridgeModal] = useState(false);

  // Table activation / close
  const [activating, setActivating]         = useState(false);
  const [activatedPin, setActivatedPin]     = useState<string | null>(null);
  const [closingTable, setClosingTable]     = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);

  const PANEL_H = SH * 0.76;
  const slideAnim = useRef(new Animated.Value(SH)).current;

  async function fetchAll() {
    setLoading(true);
    try {
      const [t, el, di, ta, sessions] = await Promise.all([
        getTables(), getFloorElements(), getDineInBills(), getTakeawayBills(), getActiveSessions(),
      ]);
      setTables(t.filter((x) => x.active));
      setElements(el);
      setDineInBills(di.filter((b) => !b.paid));
      setTakeawayBills(ta.filter((b) => !b.paid));
      setActiveSessions(sessions);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { fetchAll(); }, []);

  const handleTakeawayWs = useCallback((_o: Order) => {
    getTakeawayBills().then((data) => setTakeawayBills(data.filter((b) => !b.paid)));
  }, []);
  useStompSubscription('/topic/takeaway/orders', handleTakeawayWs);

  // ── Helpers ────────────────────────────────────────────────────────────────
  function billForTable(table: RestaurantTable): Bill | null {
    return dineInBills.find((b) => b.tableLabel === table.label) ?? null;
  }

  function sessionForTable(table: RestaurantTable): TableSession | null {
    return activeSessions.find((s) => s.tableId === table.id) ?? null;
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

  // ── Panel open / close ─────────────────────────────────────────────────────
  function openTablePanel(table: RestaurantTable) {
    const bill = billForTable(table);
    setSelectedTable(table);
    setSelectedBill(bill);
    resetPayFlow();
    setActivatedPin(null);
    setShowCloseConfirm(false);
    setPanelOpen(true);
    if (!isTablet) {
      slideAnim.setValue(PANEL_H);
      Animated.timing(slideAnim, { toValue: 0, duration: 280, useNativeDriver: true }).start();
    }
  }

  function openTakeawayPanel(bill: Bill) {
    setSelectedTable(null);
    setSelectedBill(bill);
    resetPayFlow();
    setActivatedPin(null);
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
        setActivatedPin(null); setShowCloseConfirm(false);
      });
    } else {
      setPanelOpen(false); setSelectedTable(null); setSelectedBill(null);
      setActivatedPin(null); setShowCloseConfirm(false);
    }
  }

  function resetPayFlow() {
    setPayStep('bill');
    setDiscountType('NONE');
    setDiscountValue('');
    setMethod('CASH');
    setCashInput('');
    setPaying(false);
    setPayError('');
    setReceipt(null);
  }

  // ── Activate table ─────────────────────────────────────────────────────────
  async function handleActivate(table: RestaurantTable) {
    if (activating) return;
    setActivating(true);
    try {
      const sess = await activateSession(table.id, null);
      setActiveSessions((prev) => [...prev, sess]);
      setActivatedPin(sess.activationCode ?? null);
    } catch {}
    setActivating(false);
  }

  // ── Close table ────────────────────────────────────────────────────────────
  async function handleCloseTable() {
    const sess = sessionForTable(selectedTable!);
    if (!sess || closingTable) return;
    setClosingTable(true);
    try {
      await closeSession(sess.id);
      setActiveSessions((prev) => prev.filter((s) => s.id !== sess.id));
      setShowCloseConfirm(false);
      closePanel();
    } catch {}
    setClosingTable(false);
  }

  // ── Payment logic ──────────────────────────────────────────────────────────
  const subtotal     = selectedBill?.subtotal ?? 0;
  const discountNum  = parseFloat(discountValue) || 0;
  const discountAmt  = discountType === 'FLAT'    ? Math.min(discountNum, subtotal)
                     : discountType === 'PERCENT' ? subtotal * discountNum / 100
                     : 0;
  const finalTotal   = Math.max(0, subtotal - discountAmt);
  const cashNum      = parseFloat(cashInput) || 0;
  const change       = method === 'CASH' ? Math.max(0, cashNum - finalTotal) : 0;
  const cardAmount   = method === 'MIXED' ? Math.max(0, finalTotal - cashNum)
                     : method === 'CARD'  ? finalTotal : 0;
  const cashAmount   = method === 'MIXED' || method === 'CASH' ? cashNum : 0;

  function canPay(): boolean {
    if (!selectedBill) return false;
    if (method === 'CASH')  return cashNum >= finalTotal;
    if (method === 'CARD')  return true;
    if (method === 'MIXED') return cashNum > 0 && cashNum < finalTotal;
    return false;
  }

  async function handlePay() {
    if (!selectedBill || paying) return;
    setPaying(true); setPayError('');
    try {
      const res = await processPayment({
        sessionId:       selectedBill.sessionId ?? null,
        takeawayOrderId: selectedBill.takeawayOrderId ?? null,
        method,
        subtotal,
        discountType:  discountType !== 'NONE' ? discountType : null,
        discountValue: discountType !== 'NONE' ? discountNum : null,
        cashAmount:    method !== 'CARD' ? cashAmount : null,
        cardAmount:    method !== 'CASH' ? cardAmount : null,
      });
      setReceipt(res);
      setPayStep('receipt');
      if (selectedBill.sessionId) {
        setDineInBills((prev) => prev.filter((b) => b.sessionId !== selectedBill.sessionId));
        // Backend closes the session on payment — sync local state
        setActiveSessions((prev) => prev.filter((s) => s.id !== selectedBill.sessionId));
      } else {
        setTakeawayBills((prev) => prev.filter((b) => b.takeawayOrderId !== selectedBill.takeawayOrderId));
      }
    } catch {
      setPayError('Pago fallido. Inténtalo de nuevo.');
    } finally {
      setPaying(false);
    }
  }

  async function handleLogout() {
    if (bridgeActive) bridgeService.stop();
    await logout(); setUser(null); router.replace('/login');
  }

  async function toggleBridge() {
    if (bridgeLoading) return;
    setBridgeLoading(true);
    setBridgeError('');
    try {
      if (bridgeActive) {
        bridgeService.stop();
        setBridgeActive(false);
      } else {
        await bridgeService.start();
        setBridgeActive(true);
      }
    } catch (e: any) {
      setBridgeError(e?.message ?? 'No se pudo iniciar el bridge');
    } finally {
      setBridgeLoading(false);
    }
  }

  const handleKitchenPrint = useCallback((job: PrintJob) => {
    if (bridgeService.running) sendToPrinter(job);
  }, []);
  useStompSubscription('/topic/kitchen/print', handleKitchenPrint);

  // ── Floor canvas ───────────────────────────────────────────────────────────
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
        const bill       = billForTable(t);
        const hasSession = !!sessionForTable(t);
        const isSelected = selectedTable?.id === t.id;
        const { bg, border } = tableColors(!!bill, hasSession, isSelected, t.status === 'RESERVED');
        return (
          <TouchableOpacity key={t.id} activeOpacity={0.75}
            style={[s.floorTable, p, {
              backgroundColor: bg, borderColor: border,
              borderRadius: t.shape === 'ROUND' ? 999 : 6,
            }]}
            onPress={() => openTablePanel(t)}>
            <Text style={[s.floorTableLabel, { color: bill ? '#50c878' : hasSession ? '#5aacff' : '#90a0c0' }]}
              numberOfLines={1}>{t.label}</Text>
            {!!bill && <Text style={s.floorBillDot}>₱</Text>}
          </TouchableOpacity>
        );
      })}
    </View>
  );

  // ── Payment panel ──────────────────────────────────────────────────────────
  const tableState = selectedTable
    ? (billForTable(selectedTable) ? 'has-bill' : sessionForTable(selectedTable) ? 'ordering' : 'available')
    : null;

  const paymentPanel = (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {/* Panel header */}
      <View style={s.panelHeader}>
        <View style={{ flex: 1 }}>
          <Text style={s.panelTitle}>
            {selectedBill?.tableLabel
              ? `Table ${selectedBill.tableLabel}`
              : selectedBill?.customerName ?? selectedTable?.label ?? 'Bill'}
          </Text>
          <Text style={s.panelSubtitle}>
            {selectedTable
              ? (tableState === 'has-bill' ? 'Con cuenta'
                : tableState === 'ordering' ? 'Sesión abierta'
                : 'Disponible')
              : selectedBill?.takeawayOrderId ? 'Takeaway' : ''}
          </Text>
        </View>
        <TouchableOpacity onPress={closePanel} hitSlop={{ top: 8, bottom: 8, left: 12, right: 12 }}>
          <Text style={s.panelClose}>✕</Text>
        </TouchableOpacity>
      </View>

      {/* Receipt step */}
      {payStep === 'receipt' && receipt ? (
        <ScrollView contentContainerStyle={[s.receiptContainer, { paddingBottom: 24 + insets.bottom }]}>
          <Text style={s.receiptCheck}>✓</Text>
          <Text style={s.receiptTitle}>Pago confirmado</Text>
          <View style={s.receiptBox}>
            <Text style={s.receiptNum}>Receipt #{receipt.receiptNumber}</Text>
            {receipt.discountAmount > 0 && (
              <View style={s.receiptRow}>
                <Text style={s.receiptLabel}>Subtotal</Text>
                <Text style={s.receiptVal}>₱{receipt.subtotal.toFixed(2)}</Text>
              </View>
            )}
            {receipt.discountAmount > 0 && (
              <View style={s.receiptRow}>
                <Text style={s.receiptLabel}>Descuento</Text>
                <Text style={[s.receiptVal, { color: '#ff453a' }]}>−₱{receipt.discountAmount.toFixed(2)}</Text>
              </View>
            )}
            <View style={s.receiptRow}>
              <Text style={[s.receiptLabel, { color: '#fff' }]}>Total pagado</Text>
              <Text style={[s.receiptVal, s.receiptValBig]}>₱{receipt.total.toFixed(2)}</Text>
            </View>
            {(receipt.changeAmount ?? 0) > 0 && (
              <View style={s.receiptRow}>
                <Text style={s.receiptLabel}>Cambio</Text>
                <Text style={[s.receiptVal, { color: '#30d158', fontWeight: '700' }]}>
                  ₱{receipt.changeAmount!.toFixed(2)}
                </Text>
              </View>
            )}
          </View>
          <TouchableOpacity style={s.payBtn} onPress={() => { resetPayFlow(); closePanel(); }}>
            <Text style={s.payBtnText}>Listo</Text>
          </TouchableOpacity>
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 14, gap: 12, paddingBottom: 14 + insets.bottom }} keyboardShouldPersistTaps="handled">

          {/* No bill — available table */}
          {!selectedBill && tableState === 'available' && (
            <View style={{ gap: 12 }}>
              <Text style={s.panelEmpty}>Sin sesión activa para esta mesa</Text>
              <TouchableOpacity
                style={[s.payBtn, activating && { opacity: 0.6 }]}
                onPress={() => selectedTable && handleActivate(selectedTable)}
                disabled={activating}>
                {activating
                  ? <ActivityIndicator color="#111" />
                  : <Text style={s.payBtnText}>Activar mesa</Text>}
              </TouchableOpacity>
              {activatedPin && (
                <View style={s.pinBox}>
                  <Text style={s.pinLabel}>PIN de activación</Text>
                  <Text style={s.pinCode}>{activatedPin}</Text>
                </View>
              )}
            </View>
          )}

          {/* No bill — ordering table or after payment */}
          {!selectedBill && tableState === 'ordering' && (
            <View style={{ gap: 12, marginTop: 8 }}>
              <Text style={s.panelEmpty}>Sesión abierta — sin cuenta aún</Text>
              {!showCloseConfirm ? (
                <TouchableOpacity style={s.closeTableBtn} onPress={() => setShowCloseConfirm(true)}>
                  <Text style={s.closeTableBtnText}>Cerrar mesa</Text>
                </TouchableOpacity>
              ) : (
                <View style={s.confirmBox}>
                  <Text style={s.confirmText}>¿Cerrar esta mesa? Los pedidos pendientes serán cancelados.</Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity style={[s.confirmBtn]} onPress={() => setShowCloseConfirm(false)}>
                      <Text style={s.confirmBtnText}>Cancelar</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[s.confirmBtn, s.confirmBtnRed, closingTable && { opacity: 0.6 }]}
                      onPress={handleCloseTable}
                      disabled={closingTable}>
                      {closingTable
                        ? <ActivityIndicator color="#ff453a" size="small" />
                        : <Text style={[s.confirmBtnText, { color: '#ff453a' }]}>Confirmar</Text>}
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>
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

              {/* Subtotal */}
              <View style={s.totalRow}>
                <Text style={s.totalLabel}>Subtotal</Text>
                <Text style={s.totalAmount}>₱{subtotal.toFixed(2)}</Text>
              </View>

              {/* Discount section */}
              <View style={{ gap: 8 }}>
                <Text style={s.sectionLabel}>Descuento</Text>
                <View style={s.discountRow}>
                  {(['NONE', 'FLAT', 'PERCENT'] as DiscountType[]).map((dt) => (
                    <TouchableOpacity key={dt}
                      style={[s.discBtn, discountType === dt && s.discBtnActive]}
                      onPress={() => { setDiscountType(dt); setDiscountValue(''); }}>
                      <Text style={[s.discBtnText, discountType === dt && s.discBtnTextActive]}>
                        {dt === 'NONE' ? 'Ninguno' : dt === 'FLAT' ? '₱ Resto' : '% Resto'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                {discountType !== 'NONE' && (
                  <TextInput style={s.cashInput} value={discountValue} onChangeText={setDiscountValue}
                    keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor="#444" />
                )}
              </View>

              {/* Final total after discount */}
              {discountAmt > 0 && (
                <View style={{ gap: 4 }}>
                  <View style={s.discountAppliedRow}>
                    <Text style={s.totalLabel}>Discount</Text>
                    <Text style={[s.totalLabel, { color: '#ff453a' }]}>−₱{discountAmt.toFixed(2)}</Text>
                  </View>
                  <View style={s.totalRow}>
                    <Text style={[s.totalLabel, { color: '#fff', fontWeight: '700' }]}>Total</Text>
                    <Text style={s.totalAmount}>₱{finalTotal.toFixed(2)}</Text>
                  </View>
                </View>
              )}

              {/* Go to payment */}
              {payStep === 'bill' && (
                <TouchableOpacity style={s.payBtn} onPress={() => setPayStep('pay')}>
                  <Text style={s.payBtnText}>Proceder al pago →</Text>
                </TouchableOpacity>
              )}

              {/* Payment step */}
              {payStep === 'pay' && (
                <>
                  <View style={s.methodRow}>
                    {(['CASH', 'CARD', 'MIXED'] as PayMethod[]).map((m) => (
                      <TouchableOpacity key={m}
                        style={[s.methodBtn, method === m && s.methodBtnActive]}
                        onPress={() => { setMethod(m); setCashInput(''); setPayError(''); }}>
                        <Text style={[s.methodBtnText, method === m && s.methodBtnTextActive]}>{m}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  {(method === 'CASH' || method === 'MIXED') && (
                    <View style={{ gap: 6 }}>
                      <Text style={s.inputLabel}>
                        {method === 'MIXED' ? 'Efectivo' : 'Efectivo recibido'}
                      </Text>
                      <TextInput style={s.cashInput} value={cashInput} onChangeText={setCashInput}
                        keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor="#444" />
                      {method === 'CASH' && cashNum >= finalTotal && finalTotal > 0 && (
                        <View style={s.changeRow}>
                          <Text style={s.changeLabel}>Cambio</Text>
                          <Text style={s.changeAmt}>₱{change.toFixed(2)}</Text>
                        </View>
                      )}
                      {method === 'MIXED' && cashNum > 0 && cashNum < finalTotal && (
                        <View style={s.changeRow}>
                          <Text style={s.changeLabel}>Cargo tarjeta</Text>
                          <Text style={s.changeAmt}>₱{cardAmount.toFixed(2)}</Text>
                        </View>
                      )}
                    </View>
                  )}

                  {method === 'CARD' && (
                    <View style={s.cardInfo}>
                      <Text style={s.cardInfoText}>Cobrar ₱{finalTotal.toFixed(2)} con tarjeta</Text>
                    </View>
                  )}

                  {!!payError && <Text style={s.errorText}>{payError}</Text>}

                  <TouchableOpacity
                    style={[s.payBtn, !canPay() && s.payBtnDisabled]}
                    onPress={handlePay}
                    disabled={!canPay() || paying}>
                    {paying
                      ? <ActivityIndicator color="#111" />
                      : <Text style={s.payBtnText}>Confirmar pago</Text>}
                  </TouchableOpacity>

                  <TouchableOpacity style={s.backBtn} onPress={() => setPayStep('bill')}>
                    <Text style={s.backBtnText}>← Editar cuenta</Text>
                  </TouchableOpacity>
                </>
              )}
            </>
          )}
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  );

  // ── Floor + takeaway views ─────────────────────────────────────────────────
  const floorView = (
    <View style={{ flex: 1, flexDirection: isTablet ? 'row' : 'column' }}>
      <View style={[s.leftPane, isTablet ? { flex: 0.58 } : { flex: 1 }]}>
        {floorCanvas}
        <View style={s.legend}>
          <View style={s.legendItem}><View style={[s.legendDot, { backgroundColor: '#50c878' }]} /><Text style={s.legendText}>Con cuenta</Text></View>
          <View style={s.legendItem}><View style={[s.legendDot, { backgroundColor: '#0a84ff' }]} /><Text style={s.legendText}>Sesión abierta</Text></View>
          <View style={s.legendItem}><View style={[s.legendDot, { backgroundColor: '#ff9500' }]} /><Text style={s.legendText}>Reservada</Text></View>
        </View>
      </View>
      {isTablet && (
        <View style={[s.rightPane, { flex: 0.42 }]}>
          {panelOpen ? paymentPanel : (
            <View style={s.panelIdle}>
              <Text style={s.panelIdleText}>Toca una mesa para abrirla</Text>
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
        <View style={s.emptyState}><Text style={s.emptyText}>Sin cuentas para llevar pendientes</Text></View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 14, gap: 10, paddingBottom: 14 + insets.bottom }}>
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
                <Text style={s.billCharge}>Cobrar →</Text>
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
          ? <TouchableOpacity onPress={() => router.replace('/role-select')}>
              <Text style={s.back}>← Atrás</Text>
            </TouchableOpacity>
          : <View style={{ width: 48 }} />}
        <Text style={s.headerTitle}>Cajero</Text>
        <TouchableOpacity onPress={handleLogout}><Text style={s.logout}>Salir</Text></TouchableOpacity>
      </View>

      {/* Main tabs */}
      <View style={s.mainTabs}>
        <TouchableOpacity
          style={[s.mainTab, mainTab === 'floor' && s.mainTabActive]}
          onPress={() => { setMainTab('floor'); closePanel(); }}>
          <Text style={[s.mainTabText, mainTab === 'floor' && s.mainTabTextActive]}>
            Sala{dineInBills.length > 0 ? ` (${dineInBills.length})` : ''}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[s.mainTab, mainTab === 'takeaway' && s.mainTabActive]}
          onPress={() => { setMainTab('takeaway'); closePanel(); }}>
          <Text style={[s.mainTabText, mainTab === 'takeaway' && s.mainTabTextActive]}>
            Para llevar{takeawayBills.length > 0 ? ` (${takeawayBills.length})` : ''}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Bridge status bar */}
      <TouchableOpacity style={s.bridgeBar} onPress={() => setShowBridgeModal(true)}>
        <View style={[s.bridgeDot, { backgroundColor: bridgeActive ? '#30d158' : '#3a3a3c' }]} />
        <Text style={[s.bridgeBarText, { color: bridgeActive ? '#30d158' : '#555' }]}>
          {bridgeActive ? 'Bridge activo · Puerto 9090' : 'Bridge inactivo'}
        </Text>
        <Text style={s.bridgeBarCaret}>⚙</Text>
      </TouchableOpacity>

      {mainTab === 'floor' ? floorView : takeawayView}

      {/* Bridge settings modal */}
      <Modal visible={showBridgeModal} transparent animationType="fade" onRequestClose={() => setShowBridgeModal(false)}>
        <TouchableOpacity style={s.modalOverlay} activeOpacity={1} onPress={() => setShowBridgeModal(false)}>
          <View style={s.bridgeModal} onStartShouldSetResponder={() => true}>
            <Text style={s.bridgeModalTitle}>Bridge de Impresión</Text>
            <Text style={s.bridgeModalSub}>
              Cuando el bridge está activo, esta tablet actúa como servidor de impresión en el puerto 9090. Configura la URL del bridge en los demás dispositivos con la IP estática de esta tablet.
            </Text>
            {!!bridgeError && <Text style={s.bridgeModalError}>{bridgeError}</Text>}
            <TouchableOpacity
              style={[s.bridgeToggleBtn, bridgeActive && s.bridgeToggleBtnActive, bridgeLoading && { opacity: 0.6 }]}
              onPress={toggleBridge}
              disabled={bridgeLoading}>
              {bridgeLoading
                ? <ActivityIndicator color={bridgeActive ? '#ff453a' : '#111'} />
                : <Text style={[s.bridgeToggleBtnText, bridgeActive && { color: '#ff453a' }]}>
                    {bridgeActive ? 'Detener bridge' : 'Iniciar bridge'}
                  </Text>}
            </TouchableOpacity>
            <TouchableOpacity style={s.bridgeModalClose} onPress={() => setShowBridgeModal(false)}>
              <Text style={s.bridgeModalCloseText}>Cerrar</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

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

  // Floor
  leftPane: { flexDirection: 'column', borderRightWidth: 1, borderRightColor: '#2c2c2e' },
  rightPane: { backgroundColor: '#1c1c1e' },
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
  floorBillDot: { color: '#50c878', fontSize: 9, fontWeight: '800' },

  legend: {
    flexDirection: 'row', gap: 16, paddingHorizontal: 14, paddingVertical: 8,
    backgroundColor: '#111', borderTopWidth: 1, borderTopColor: '#2c2c2e',
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { color: '#666', fontSize: 11 },

  panelIdle: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  panelIdleText: { color: '#444', fontSize: 15 },

  // Bottom sheet
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.6)' },
  panel: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    backgroundColor: '#1c1c1e', borderTopLeftRadius: 18, borderTopRightRadius: 18,
    borderTopWidth: 1, borderTopColor: '#2c2c2e',
    shadowColor: '#000', shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.35, shadowRadius: 16, elevation: 24,
  },

  // Panel header
  panelHeader: {
    flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  panelTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  panelSubtitle: { color: '#888', fontSize: 12, marginTop: 2 },
  panelClose: { color: '#888', fontSize: 18 },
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
  totalAmount: { color: '#fff', fontSize: 24, fontWeight: '800' },

  // Discount
  sectionLabel: { color: '#888', fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  discountRow: { flexDirection: 'row', gap: 8 },
  discBtn: {
    flex: 1, paddingVertical: 9, borderRadius: 8, alignItems: 'center',
    backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#2c2c2e',
  },
  discBtnActive: { backgroundColor: '#1a1a2e', borderColor: '#4a9eff' },
  discBtnText: { color: '#888', fontWeight: '700', fontSize: 13 },
  discBtnTextActive: { color: '#4a9eff' },
  discountAppliedRow: {
    flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4, paddingHorizontal: 2,
  },

  // Payment method
  methodRow: { flexDirection: 'row', gap: 8 },
  methodBtn: { flex: 1, paddingVertical: 10, borderRadius: 8, alignItems: 'center', backgroundColor: '#1a1a1a', borderWidth: 1, borderColor: '#2c2c2e' },
  methodBtnActive: { backgroundColor: '#0d2b1a', borderColor: '#50c878' },
  methodBtnText: { color: '#888', fontWeight: '700', fontSize: 13 },
  methodBtnTextActive: { color: '#50c878' },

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
  backBtn: { paddingVertical: 10, alignItems: 'center' },
  backBtnText: { color: '#888', fontSize: 14 },

  // Receipt
  receiptContainer: { padding: 24, alignItems: 'center', gap: 16 },
  receiptCheck: { color: '#30d158', fontSize: 48 },
  receiptTitle: { color: '#fff', fontSize: 20, fontWeight: '700' },
  receiptBox: {
    width: '100%', backgroundColor: '#111', borderRadius: 12,
    padding: 16, gap: 10, borderWidth: 1, borderColor: '#2c2c2e',
  },
  receiptNum: { color: '#888', fontSize: 13, textAlign: 'center', marginBottom: 4 },
  receiptRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  receiptLabel: { color: '#888', fontSize: 15 },
  receiptVal: { color: '#fff', fontSize: 15 },
  receiptValBig: { fontSize: 22, fontWeight: '800' },

  // Table activation (in panel)
  pinBox: {
    backgroundColor: '#0d1a0d', borderRadius: 12, padding: 16, alignItems: 'center', gap: 6,
    borderWidth: 1, borderColor: '#30d158',
  },
  pinLabel: { color: '#888', fontSize: 12 },
  pinCode: { color: '#30d158', fontSize: 32, fontWeight: '800', letterSpacing: 6 },

  // Close table
  closeTableBtn: {
    backgroundColor: '#1a0a0a', borderRadius: 10, paddingVertical: 13, alignItems: 'center',
    borderWidth: 1, borderColor: '#ff453a',
  },
  closeTableBtnText: { color: '#ff453a', fontWeight: '700', fontSize: 14 },
  confirmBox: {
    backgroundColor: '#1a0a0a', borderRadius: 12, padding: 14, gap: 10,
    borderWidth: 1, borderColor: '#3a1515',
  },
  confirmText: { color: '#ff8580', fontSize: 13, textAlign: 'center' },
  confirmBtn: {
    flex: 1, backgroundColor: '#252528', borderRadius: 8, paddingVertical: 12,
    alignItems: 'center', borderWidth: 1, borderColor: '#3a3a3c',
  },
  confirmBtnRed: { backgroundColor: '#1a0a0a', borderColor: '#ff453a' },
  confirmBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },

  // Bridge
  bridgeBar: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 7,
    backgroundColor: '#161618', borderBottomWidth: 1, borderBottomColor: '#2c2c2e', gap: 8,
  },
  bridgeDot: { width: 8, height: 8, borderRadius: 4 },
  bridgeBarText: { flex: 1, fontSize: 12 },
  bridgeBarCaret: { color: '#444', fontSize: 14 },
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center', alignItems: 'center', padding: 24,
  },
  bridgeModal: {
    width: '100%', backgroundColor: '#1c1c1e', borderRadius: 16, padding: 24, gap: 14,
  },
  bridgeModalTitle: { color: '#fff', fontSize: 18, fontWeight: '700' },
  bridgeModalSub: { color: '#888', fontSize: 13, lineHeight: 20 },
  bridgeModalError: { color: '#ff453a', fontSize: 13 },
  bridgeToggleBtn: {
    backgroundColor: '#30d158', borderRadius: 10, paddingVertical: 14, alignItems: 'center',
  },
  bridgeToggleBtnActive: { backgroundColor: '#1a0a0a', borderWidth: 1, borderColor: '#ff453a' },
  bridgeToggleBtnText: { color: '#111', fontWeight: '700', fontSize: 15 },
  bridgeModalClose: { paddingVertical: 10, alignItems: 'center' },
  bridgeModalCloseText: { color: '#555', fontSize: 14 },

  // Empty state
  emptyState: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyText: { color: '#555', fontSize: 15 },

  // Takeaway cards
  billCard: {
    backgroundColor: '#1c1c1e', borderRadius: 12, padding: 16,
    flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#2c2c2e',
  },
  billName: { color: '#fff', fontSize: 16, fontWeight: '700' },
  billSub: { color: '#888', fontSize: 13, marginTop: 2 },
  billAmount: { color: '#50c878', fontSize: 18, fontWeight: '700' },
  billCharge: { color: '#555', fontSize: 12, marginTop: 2 },
});
