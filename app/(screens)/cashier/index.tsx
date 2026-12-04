import { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, FlatList,
  ActivityIndicator, ScrollView, TextInput, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuthStore } from '../../../store/auth.store';
import { logout } from '../../../services/auth.service';
import { getDineInBills, getTakeawayBills, processPayment } from '../../../services/cashier.service';
import { useStompSubscription } from '../../../hooks/useStompSubscription';
import { Bill, Order } from '../../../types/api';

type Tab = 'dine-in' | 'takeaway';
type Screen = 'list' | 'detail';
type PayMethod = 'CASH' | 'CARD' | 'MIXED';

function billTitle(bill: Bill): string {
  if (bill.tableLabel) return `Table ${bill.tableLabel}`;
  if (bill.customerName) return bill.customerName;
  return 'Unknown';
}

function billSubtitle(bill: Bill): string {
  const count = bill.orders.reduce((n, o) => n + o.items.length, 0);
  return `${count} item${count !== 1 ? 's' : ''}`;
}

export default function CashierScreen() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const router = useRouter();
  const canGoBack = user?.role === 'ADMIN' || user?.role === 'MANAGER';

  const [tab, setTab] = useState<Tab>('dine-in');
  const [screen, setScreen] = useState<Screen>('list');
  const [dineInBills, setDineInBills] = useState<Bill[]>([]);
  const [takeawayBills, setTakeawayBills] = useState<Bill[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedBill, setSelectedBill] = useState<Bill | null>(null);

  const [method, setMethod] = useState<PayMethod>('CASH');
  const [cashInput, setCashInput] = useState('');
  const [paying, setPaying] = useState(false);

  async function fetchBills() {
    setLoading(true);
    try {
      const [di, ta] = await Promise.all([getDineInBills(), getTakeawayBills()]);
      setDineInBills(di.filter((b) => !b.paid));
      setTakeawayBills(ta.filter((b) => !b.paid));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { fetchBills(); }, []);

  const handleTakeawayWs = useCallback((_order: Order) => {
    getTakeawayBills().then((data) => setTakeawayBills(data.filter((b) => !b.paid)));
  }, []);

  useStompSubscription('/topic/takeaway/orders', handleTakeawayWs);

  function openBill(bill: Bill) {
    setSelectedBill(bill);
    setMethod('CASH');
    setCashInput('');
    setScreen('detail');
  }

  function goBack() {
    setScreen('list');
    setSelectedBill(null);
  }

  const subtotal = selectedBill?.subtotal ?? 0;
  const cashNum = parseFloat(cashInput) || 0;
  const change = method === 'CASH' ? cashNum - subtotal : 0;
  const cardAmount = method === 'MIXED' ? Math.max(0, subtotal - cashNum) : method === 'CARD' ? subtotal : 0;
  const cashAmount = method === 'CASH' ? cashNum : method === 'MIXED' ? cashNum : 0;

  function canPay(): boolean {
    if (!selectedBill) return false;
    if (method === 'CASH') return cashNum >= subtotal;
    if (method === 'CARD') return true;
    if (method === 'MIXED') return cashNum > 0 && cashNum < subtotal;
    return false;
  }

  async function handlePay() {
    if (!selectedBill || paying) return;
    setPaying(true);
    try {
      await processPayment({
        sessionId: selectedBill.sessionId ?? null,
        takeawayOrderId: selectedBill.takeawayOrderId ?? null,
        method,
        subtotal,
        cashAmount: method !== 'CARD' ? cashAmount : null,
        cardAmount: method !== 'CASH' ? cardAmount : null,
      });
      if (tab === 'dine-in') {
        setDineInBills((prev) => prev.filter((b) => b.sessionId !== selectedBill.sessionId));
      } else {
        setTakeawayBills((prev) => prev.filter((b) => b.takeawayOrderId !== selectedBill.takeawayOrderId));
      }
      goBack();
    } catch {
      // keep modal open so cashier can retry
    } finally {
      setPaying(false);
    }
  }

  async function handleLogout() {
    await logout();
    setUser(null);
    router.replace('/login');
  }

  const activeBills = tab === 'dine-in' ? dineInBills : takeawayBills;

  if (screen === 'detail' && selectedBill) {
    return (
      <SafeAreaView style={s.container}>
        <View style={s.header}>
          <TouchableOpacity onPress={goBack}>
            <Text style={s.back}>← Bills</Text>
          </TouchableOpacity>
          <Text style={s.title}>{billTitle(selectedBill)}</Text>
          <TouchableOpacity onPress={handleLogout}>
            <Text style={s.logout}>Log Out</Text>
          </TouchableOpacity>
        </View>

        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
            {selectedBill.orders.map((order) => (
              <View key={order.id} style={s.orderCard}>
                <View style={s.orderHeader}>
                  <Text style={s.orderId}>Order #{order.id}</Text>
                  <Text style={s.orderTotal}>₱{order.total.toFixed(2)}</Text>
                </View>
                {order.items.map((item) => (
                  <View key={item.id} style={s.itemRow}>
                    <Text style={s.itemName}>{item.quantity}× {item.name}{item.variationName ? ` (${item.variationName})` : ''}</Text>
                    <Text style={s.itemPrice}>₱{(item.price * item.quantity).toFixed(2)}</Text>
                  </View>
                ))}
              </View>
            ))}

            <View style={s.totalRow}>
              <Text style={s.totalLabel}>Subtotal</Text>
              <Text style={s.totalAmount}>₱{subtotal.toFixed(2)}</Text>
            </View>

            <View style={s.methodRow}>
              {(['CASH', 'CARD', 'MIXED'] as PayMethod[]).map((m) => (
                <TouchableOpacity
                  key={m}
                  style={[s.methodBtn, method === m && s.methodBtnActive]}
                  onPress={() => { setMethod(m); setCashInput(''); }}
                >
                  <Text style={[s.methodBtnText, method === m && s.methodBtnTextActive]}>{m}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {(method === 'CASH' || method === 'MIXED') && (
              <View style={s.inputSection}>
                <Text style={s.inputLabel}>
                  {method === 'MIXED' ? 'Cash Amount' : 'Cash Received'}
                </Text>
                <TextInput
                  style={s.input}
                  value={cashInput}
                  onChangeText={setCashInput}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  placeholderTextColor="#555"
                />
                {method === 'CASH' && cashNum >= subtotal && (
                  <View style={s.changeRow}>
                    <Text style={s.changeLabel}>Change</Text>
                    <Text style={s.changeAmount}>₱{change.toFixed(2)}</Text>
                  </View>
                )}
                {method === 'MIXED' && cashNum > 0 && cashNum < subtotal && (
                  <View style={s.changeRow}>
                    <Text style={s.changeLabel}>Card Charge</Text>
                    <Text style={s.changeAmount}>₱{cardAmount.toFixed(2)}</Text>
                  </View>
                )}
              </View>
            )}

            {method === 'CARD' && (
              <View style={s.cardInfo}>
                <Text style={s.cardInfoText}>Charge ₱{subtotal.toFixed(2)} to card</Text>
              </View>
            )}

            <TouchableOpacity
              style={[s.payBtn, !canPay() && s.payBtnDisabled]}
              onPress={handlePay}
              disabled={!canPay() || paying}
            >
              {paying ? (
                <ActivityIndicator color="#111" />
              ) : (
                <Text style={s.payBtnText}>Confirm Payment</Text>
              )}
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        {canGoBack ? (
          <TouchableOpacity onPress={() => router.replace('/role-select')}>
            <Text style={s.back}>← Back</Text>
          </TouchableOpacity>
        ) : <View style={s.headerPlaceholder} />}
        <Text style={s.title}>Cashier</Text>
        <TouchableOpacity onPress={handleLogout}>
          <Text style={s.logout}>Log Out</Text>
        </TouchableOpacity>
      </View>

      <View style={s.tabs}>
        <TouchableOpacity
          style={[s.tab, tab === 'dine-in' && s.tabActive]}
          onPress={() => setTab('dine-in')}
        >
          <Text style={[s.tabText, tab === 'dine-in' && s.tabTextActive]}>Dine-In</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[s.tab, tab === 'takeaway' && s.tabActive]}
          onPress={() => setTab('takeaway')}
        >
          <Text style={[s.tabText, tab === 'takeaway' && s.tabTextActive]}>Takeaway</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <ActivityIndicator color="#e8b04b" size="large" style={{ marginTop: 48 }} />
      ) : activeBills.length === 0 ? (
        <View style={s.empty}>
          <Text style={s.emptyText}>No pending bills</Text>
        </View>
      ) : (
        <FlatList
          data={activeBills}
          keyExtractor={(b) => String(b.sessionId ?? b.takeawayOrderId)}
          contentContainerStyle={{ padding: 16, gap: 10 }}
          renderItem={({ item: bill }) => (
            <TouchableOpacity style={s.billCard} onPress={() => openBill(bill)}>
              <View style={s.billLeft}>
                <Text style={s.billTitle}>{billTitle(bill)}</Text>
                <Text style={s.billSub}>{billSubtitle(bill)}</Text>
              </View>
              <View style={s.billRight}>
                <Text style={s.billAmount}>₱{bill.subtotal.toFixed(2)}</Text>
                <Text style={s.billOpen}>Open →</Text>
              </View>
            </TouchableOpacity>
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
  back: { color: '#50c878', fontSize: 14 },
  logout: { color: '#555', fontSize: 13 },
  tabs: {
    flexDirection: 'row', backgroundColor: '#1c1c1e',
    borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  tab: { flex: 1, paddingVertical: 12, alignItems: 'center' },
  tabActive: { borderBottomWidth: 2, borderBottomColor: '#50c878' },
  tabText: { color: '#888', fontSize: 14, fontWeight: '600' },
  tabTextActive: { color: '#50c878' },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyText: { color: '#555', fontSize: 16 },
  billCard: {
    backgroundColor: '#1c1c1e', borderRadius: 12, padding: 16,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderWidth: 1, borderColor: '#2c2c2e',
  },
  billLeft: { flex: 1 },
  billTitle: { color: '#fff', fontSize: 16, fontWeight: '700' },
  billSub: { color: '#888', fontSize: 13, marginTop: 2 },
  billRight: { alignItems: 'flex-end' },
  billAmount: { color: '#50c878', fontSize: 18, fontWeight: '700' },
  billOpen: { color: '#555', fontSize: 12, marginTop: 2 },
  orderCard: {
    backgroundColor: '#1c1c1e', borderRadius: 12,
    borderWidth: 1, borderColor: '#2c2c2e', overflow: 'hidden',
  },
  orderHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    padding: 12, borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
    backgroundColor: '#161616',
  },
  orderId: { color: '#888', fontSize: 13, fontWeight: '600' },
  orderTotal: { color: '#fff', fontSize: 14, fontWeight: '700' },
  itemRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 12, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  itemName: { color: '#ccc', fontSize: 14, flex: 1 },
  itemPrice: { color: '#fff', fontSize: 14, marginLeft: 8 },
  totalRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingVertical: 12, paddingHorizontal: 4,
    borderTopWidth: 1, borderTopColor: '#2c2c2e',
  },
  totalLabel: { color: '#888', fontSize: 15 },
  totalAmount: { color: '#fff', fontSize: 22, fontWeight: '700' },
  methodRow: { flexDirection: 'row', gap: 8 },
  methodBtn: {
    flex: 1, paddingVertical: 10, borderRadius: 8, alignItems: 'center',
    backgroundColor: '#1c1c1e', borderWidth: 1, borderColor: '#2c2c2e',
  },
  methodBtnActive: { backgroundColor: '#0d2b1a', borderColor: '#50c878' },
  methodBtnText: { color: '#888', fontWeight: '700', fontSize: 13 },
  methodBtnTextActive: { color: '#50c878' },
  inputSection: { gap: 8 },
  inputLabel: { color: '#888', fontSize: 13 },
  input: {
    backgroundColor: '#1c1c1e', borderRadius: 8, borderWidth: 1, borderColor: '#2c2c2e',
    color: '#fff', fontSize: 24, fontWeight: '700', paddingHorizontal: 16, paddingVertical: 12,
  },
  changeRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 4, paddingVertical: 4,
  },
  changeLabel: { color: '#888', fontSize: 14 },
  changeAmount: { color: '#50c878', fontSize: 20, fontWeight: '700' },
  cardInfo: {
    backgroundColor: '#1c1c1e', borderRadius: 8, padding: 16, alignItems: 'center',
    borderWidth: 1, borderColor: '#0a84ff',
  },
  cardInfoText: { color: '#0a84ff', fontSize: 16, fontWeight: '600' },
  payBtn: {
    backgroundColor: '#50c878', borderRadius: 10, paddingVertical: 16, alignItems: 'center',
  },
  payBtnDisabled: { backgroundColor: '#1a3a1a', opacity: 0.5 },
  payBtnText: { color: '#111', fontWeight: '800', fontSize: 16 },
});
