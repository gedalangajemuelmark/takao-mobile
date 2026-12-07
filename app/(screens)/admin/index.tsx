import { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, FlatList,
  ActivityIndicator, TextInput, Switch, Alert, Modal,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuthStore } from '../../../store/auth.store';
import { logout } from '../../../services/auth.service';
import { getAnalyticsSummary, getTopItems } from '../../../services/analytics.service';
import {
  getReservations, createReservation, confirmReservation,
  cancelReservation, seatReservation, noShowReservation, deleteReservation,
} from '../../../services/reservation.service';
import { getStaff, createStaff, changeStaffPin, deleteStaff } from '../../../services/staff.service';
import { getMenuItems } from '../../../services/menu.service';
import { getStockDashboard, logStockMovement, getShoppingList } from '../../../services/stock.service';
import { getTakeawayQueue, confirmTakeawayOrder, deliverTakeawayOrder } from '../../../services/takeaway.admin.service';
import { getAppccLogs, createAppccLog, deleteAppccLog } from '../../../services/appcc.service';
import { getSettings, updateSettings } from '../../../services/settings.service';
import api from '../../../services/api';
import {
  AnalyticsSummary, TopItem, Reservation, Staff,
  StockItem, ShoppingListItem, AppccLog, SystemConfig,
  TelegramStatus, TelegramLink, Order, MenuItem,
} from '../../../types/api';

type AdminTab = 'analytics' | 'reservations' | 'staff' | 'menu' | 'stock' | 'takeaway' | 'appcc' | 'settings' | 'telegram';

const TABS: { key: AdminTab; label: string }[] = [
  { key: 'analytics',    label: 'Analíticas' },
  { key: 'reservations', label: 'Reservas' },
  { key: 'staff',        label: 'Personal' },
  { key: 'menu',         label: 'Menú' },
  { key: 'stock',        label: 'Stock' },
  { key: 'takeaway',     label: 'Para llevar' },
  { key: 'appcc',        label: 'APPCC' },
  { key: 'settings',     label: 'Ajustes' },
  { key: 'telegram',     label: 'Telegram' },
];

function fmt(n: number, currency = '₱') { return `${currency}${n.toFixed(2)}`; }

function dateStr(d: Date) {
  return d.toISOString().slice(0, 10);
}

function statusColor(s: string) {
  switch (s) {
    case 'CONFIRMED': return '#30d158';
    case 'PENDING':   return '#ff9500';
    case 'SEATED':    return '#0a84ff';
    case 'CANCELLED': return '#ff453a';
    case 'NO_SHOW':   return '#8e8e93';
    case 'COMPLETED': return '#636366';
    default:          return '#888';
  }
}

function roleColor(r: string) {
  switch (r) {
    case 'WAITER':   return '#4a9eff';
    case 'CASHIER':  return '#50c878';
    case 'KITCHEN':  return '#ff6b35';
    case 'MANAGER':  return '#e8b04b';
    case 'DELIVERY': return '#bf5af2';
    default:         return '#888';
  }
}

export default function AdminScreen() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: SW } = useWindowDimensions();

  const [tab, setTab] = useState<AdminTab>('analytics');
  const loaded = useState<Set<AdminTab>>(() => new Set())[0];

  // ── Analytics ──────────────────────────────────────────────────────────────
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [topItems, setTopItems] = useState<TopItem[]>([]);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  const loadAnalytics = useCallback(async () => {
    if (loaded.has('analytics')) return;
    setAnalyticsLoading(true);
    try {
      const today = dateStr(new Date());
      const weekAgo = dateStr(new Date(Date.now() - 7 * 86400000));
      const [s, t] = await Promise.all([
        getAnalyticsSummary(),
        getTopItems(weekAgo, today),
      ]);
      setSummary(s);
      setTopItems(t);
      loaded.add('analytics');
    } catch {}
    setAnalyticsLoading(false);
  }, [loaded]);

  // ── Reservations ───────────────────────────────────────────────────────────
  const [resDate, setResDate] = useState(() => dateStr(new Date()));
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [resLoading, setResLoading] = useState(false);
  const [showNewRes, setShowNewRes] = useState(false);
  const [newRes, setNewRes] = useState({ name: '', phone: '', date: dateStr(new Date()), time: '19:00', size: '2', notes: '' });

  const loadReservations = useCallback(async (date: string) => {
    setResLoading(true);
    try {
      setReservations(await getReservations(date));
    } catch {}
    setResLoading(false);
  }, []);

  async function resAction(id: number, action: 'confirm' | 'seat' | 'cancel' | 'noshow' | 'delete') {
    try {
      if (action === 'delete') {
        await deleteReservation(id);
        setReservations((p) => p.filter((r) => r.id !== id));
      } else {
        const updated = await (
          action === 'confirm' ? confirmReservation(id) :
          action === 'seat'    ? seatReservation(id) :
          action === 'cancel'  ? cancelReservation(id) :
                                 noShowReservation(id)
        );
        setReservations((p) => p.map((r) => r.id === id ? updated : r));
      }
    } catch {}
  }

  async function handleCreateRes() {
    try {
      const r = await createReservation({
        customerName: newRes.name, customerPhone: newRes.phone,
        date: newRes.date, time: newRes.time,
        partySize: parseInt(newRes.size) || 2,
        notes: newRes.notes || null, gdprConsent: true,
      });
      setReservations((p) => [r, ...p]);
      setShowNewRes(false);
      setNewRes({ name: '', phone: '', date: dateStr(new Date()), time: '19:00', size: '2', notes: '' });
    } catch {}
  }

  // ── Staff ──────────────────────────────────────────────────────────────────
  const [staffList, setStaffList] = useState<Staff[]>([]);
  const [staffLoading, setStaffLoading] = useState(false);
  const [showNewStaff, setShowNewStaff] = useState(false);
  const [newStaff, setNewStaff] = useState({ name: '', pin: '', role: 'WAITER' });
  const [pinTarget, setPinTarget] = useState<Staff | null>(null);
  const [newPin, setNewPin] = useState('');

  const loadStaff = useCallback(async () => {
    if (loaded.has('staff')) return;
    setStaffLoading(true);
    try {
      setStaffList(await getStaff());
      loaded.add('staff');
    } catch {}
    setStaffLoading(false);
  }, [loaded]);

  async function handleCreateStaff() {
    try {
      const s = await createStaff(newStaff);
      setStaffList((p) => [s, ...p]);
      setShowNewStaff(false);
      setNewStaff({ name: '', pin: '', role: 'WAITER' });
    } catch {}
  }

  async function handleChangePin() {
    if (!pinTarget || !newPin) return;
    try {
      await changeStaffPin(pinTarget.id, newPin);
      setPinTarget(null);
      setNewPin('');
    } catch {}
  }

  async function handleDeactivate(s: Staff) {
    Alert.alert('Desactivar', `¿Desactivar a ${s.name}?`, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Desactivar', style: 'destructive', onPress: async () => {
        try {
          await deleteStaff(s.id);
          setStaffList((p) => p.map((x) => x.id === s.id ? { ...x, active: false } : x));
        } catch {}
      }},
    ]);
  }

  // ── Menu availability ──────────────────────────────────────────────────────
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [menuSearch, setMenuSearch] = useState('');
  const [togglingId, setTogglingId] = useState<number | null>(null);

  const loadMenu = useCallback(async () => {
    if (loaded.has('menu')) return;
    setMenuLoading(true);
    try {
      const items = await getMenuItems();
      setMenuItems(items.sort((a, b) => a.name.localeCompare(b.name)));
      loaded.add('menu');
    } catch {}
    setMenuLoading(false);
  }, [loaded]);

  async function toggleAvailability(item: MenuItem) {
    setTogglingId(item.id);
    try {
      await api.patch(`/api/menu/items/${item.id}/availability`, { available: !item.available });
      setMenuItems((p) => p.map((x) => x.id === item.id ? { ...x, available: !x.available } : x));
    } catch {}
    setTogglingId(null);
  }

  const filteredMenu = menuItems.filter((i) =>
    !menuSearch || i.name.toLowerCase().includes(menuSearch.toLowerCase())
  );

  // ── Stock ──────────────────────────────────────────────────────────────────
  const [stock, setStock] = useState<StockItem[]>([]);
  const [shopping, setShopping] = useState<ShoppingListItem[]>([]);
  const [stockLoading, setStockLoading] = useState(false);
  const [stockTab, setStockTab] = useState<'dashboard' | 'log' | 'shopping'>('dashboard');
  const [moveIngId, setMoveIngId] = useState('');
  const [moveType, setMoveType] = useState('DELIVERY');
  const [moveQty, setMoveQty] = useState('');
  const [moveNote, setMoveNote] = useState('');
  const [moveLoading, setMoveLoading] = useState(false);

  const loadStock = useCallback(async () => {
    if (loaded.has('stock')) return;
    setStockLoading(true);
    try {
      const [d, s] = await Promise.all([getStockDashboard(), getShoppingList()]);
      setStock(d);
      setShopping(s);
      loaded.add('stock');
    } catch {}
    setStockLoading(false);
  }, [loaded]);

  async function handleLogMove() {
    const id = parseInt(moveIngId);
    const qty = parseFloat(moveQty);
    if (!id || !qty) return;
    setMoveLoading(true);
    try {
      await logStockMovement({ ingredientId: id, type: moveType, quantity: qty, note: moveNote || undefined });
      setMoveIngId(''); setMoveQty(''); setMoveNote('');
      loaded.delete('stock');
      const [d, s] = await Promise.all([getStockDashboard(), getShoppingList()]);
      setStock(d); setShopping(s);
      loaded.add('stock');
    } catch {}
    setMoveLoading(false);
  }

  // ── Takeaway ───────────────────────────────────────────────────────────────
  const [takeawayOrders, setTakeawayOrders] = useState<Order[]>([]);
  const [takeawayLoading, setTakeawayLoading] = useState(false);

  const loadTakeaway = useCallback(async () => {
    setTakeawayLoading(true);
    try {
      setTakeawayOrders(await getTakeawayQueue());
    } catch {}
    setTakeawayLoading(false);
  }, []);

  async function handleTakeawayAction(id: number, action: 'confirm' | 'deliver') {
    try {
      const updated = await (action === 'confirm' ? confirmTakeawayOrder(id) : deliverTakeawayOrder(id));
      setTakeawayOrders((p) => p.map((o) => o.id === id ? updated : o).filter((o) => o.status !== 'DELIVERED'));
    } catch {}
  }

  // ── APPCC ──────────────────────────────────────────────────────────────────
  const [appccLogs, setAppccLogs] = useState<AppccLog[]>([]);
  const [appccLoading, setAppccLoading] = useState(false);
  const [showNewLog, setShowNewLog] = useState(false);
  const [newLog, setNewLog] = useState({ logType: 'TEMPERATURE', description: '', value: '', unit: '°C', status: 'OK', recordedBy: '' });

  const loadAppcc = useCallback(async () => {
    setAppccLoading(true);
    try {
      setAppccLogs(await getAppccLogs());
    } catch {}
    setAppccLoading(false);
  }, []);

  async function handleCreateLog() {
    try {
      const log = await createAppccLog({
        date: dateStr(new Date()),
        logType: newLog.logType,
        description: newLog.description,
        value: newLog.value ? parseFloat(newLog.value) : null,
        unit: newLog.unit || null,
        recordedBy: newLog.recordedBy || null,
        status: newLog.status,
      });
      setAppccLogs((p) => [log, ...p]);
      setShowNewLog(false);
      setNewLog({ logType: 'TEMPERATURE', description: '', value: '', unit: '°C', status: 'OK', recordedBy: '' });
    } catch {}
  }

  async function handleDeleteLog(id: number) {
    try {
      await deleteAppccLog(id);
      setAppccLogs((p) => p.filter((l) => l.id !== id));
    } catch {}
  }

  // ── Settings ───────────────────────────────────────────────────────────────
  const [config, setConfig] = useState<Partial<SystemConfig>>({});
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);

  const loadSettings = useCallback(async () => {
    if (loaded.has('settings')) return;
    setSettingsLoading(true);
    try {
      setConfig(await getSettings());
      loaded.add('settings');
    } catch {}
    setSettingsLoading(false);
  }, [loaded]);

  async function handleSaveSettings() {
    setSettingsSaving(true);
    try {
      const updated = await updateSettings(config);
      setConfig(updated);
    } catch {}
    setSettingsSaving(false);
  }

  // ── Telegram ───────────────────────────────────────────────────────────────
  const [tgStatus, setTgStatus] = useState<TelegramStatus | null>(null);
  const [tgLinks, setTgLinks] = useState<TelegramLink[]>([]);
  const [tgLoading, setTgLoading] = useState(false);

  const loadTelegram = useCallback(async () => {
    if (loaded.has('telegram')) return;
    setTgLoading(true);
    try {
      const [status, links] = await Promise.all([
        api.get('/api/admin/telegram/status').then((r) => r.data),
        api.get('/api/admin/telegram/links').then((r) => r.data),
      ]);
      setTgStatus(status);
      setTgLinks(links);
      loaded.add('telegram');
    } catch {}
    setTgLoading(false);
  }, [loaded]);

  async function handleUnlinkTelegram(id: number) {
    try {
      await api.delete(`/api/admin/telegram/links/${id}`);
      setTgLinks((p) => p.filter((l) => l.id !== id));
      setTgStatus((p) => p ? { ...p, linkedCount: p.linkedCount - 1 } : p);
    } catch {}
  }

  // ── Tab change loader ──────────────────────────────────────────────────────
  useEffect(() => {
    if (tab === 'analytics')    loadAnalytics();
    if (tab === 'reservations') loadReservations(resDate);
    if (tab === 'staff')        loadStaff();
    if (tab === 'menu')         loadMenu();
    if (tab === 'stock')        loadStock();
    if (tab === 'takeaway')     loadTakeaway();
    if (tab === 'appcc')        loadAppcc();
    if (tab === 'settings')     loadSettings();
    if (tab === 'telegram')     loadTelegram();
  }, [tab]);

  async function handleLogout() {
    await logout(); setUser(null); router.replace('/login');
  }

  // ── Render helpers ─────────────────────────────────────────────────────────
  const SummaryCard = ({ label, value, color = '#fff' }: { label: string; value: string; color?: string }) => (
    <View style={s.summaryCard}>
      <Text style={[s.summaryValue, { color }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      <Text style={s.summaryLabel} numberOfLines={2}>{label}</Text>
    </View>
  );

  // ── Section: Analytics ─────────────────────────────────────────────────────
  const analyticsContent = (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 16 + insets.bottom }}>
      {analyticsLoading ? <ActivityIndicator color="#e8b04b" style={{ marginTop: 32 }} /> : (
        <>
          {summary && (
            <>
              <Text style={s.sectionTitle}>Hoy</Text>
              <View style={s.summaryGrid}>
                <SummaryCard label="Ingresos" value={fmt(summary.revenue)} color="#50c878" />
                <SummaryCard label="Pedidos" value={String(summary.orderCount)} />
                <SummaryCard label="Ticket medio" value={fmt(summary.avgTicket)} />
                <SummaryCard label="Comensales" value={String(summary.reservationCovers)} />
              </View>
              <View style={s.summaryGrid}>
                <SummaryCard label="Comedor" value={String(summary.dineInCount)} />
                <SummaryCard label="Para llevar" value={String(summary.takeawayCount)} />
                <SummaryCard label="Pagos" value={String(summary.paymentCount)} />
                <SummaryCard label="No presentados" value={String(summary.noShows)} color={summary.noShows > 0 ? '#ff453a' : '#fff'} />
              </View>
            </>
          )}
          {topItems.length > 0 && (
            <>
              <Text style={s.sectionTitle}>Más vendidos — Últimos 7 días</Text>
              {topItems.map((item, i) => (
                <View key={item.menuItemId} style={s.topItemRow}>
                  <Text style={s.topItemRank}>#{i + 1}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={s.topItemName} numberOfLines={2}>{item.name}{item.variation ? ` (${item.variation})` : ''}</Text>
                  </View>
                  <Text style={s.topItemQty}>{item.quantity}×</Text>
                  <Text style={s.topItemRev}>{fmt(item.revenue)}</Text>
                </View>
              ))}
            </>
          )}
          <TouchableOpacity style={s.refreshBtn} onPress={() => { loaded.delete('analytics'); loadAnalytics(); }}>
            <Text style={s.refreshBtnText}>Actualizar</Text>
          </TouchableOpacity>
        </>
      )}
    </ScrollView>
  );

  // ── Section: Reservations ──────────────────────────────────────────────────
  const shiftDate = (days: number) => {
    const d = new Date(resDate);
    d.setDate(d.getDate() + days);
    const next = dateStr(d);
    setResDate(next);
    loadReservations(next);
  };

  const reservationsContent = (
    <View style={{ flex: 1 }}>
      <View style={s.datePicker}>
        <TouchableOpacity style={s.dateArrow} onPress={() => shiftDate(-1)}><Text style={s.dateArrowText}>‹</Text></TouchableOpacity>
        <Text style={s.dateLabel}>{resDate}</Text>
        <TouchableOpacity style={s.dateArrow} onPress={() => shiftDate(1)}><Text style={s.dateArrowText}>›</Text></TouchableOpacity>
        <TouchableOpacity style={s.newResBtn} onPress={() => setShowNewRes(true)}>
          <Text style={s.newResBtnText}>+ Nueva</Text>
        </TouchableOpacity>
      </View>
      {resLoading ? <ActivityIndicator color="#e8b04b" style={{ marginTop: 32 }} /> : (
        <FlatList
          data={reservations}
          keyExtractor={(r) => String(r.id)}
          contentContainerStyle={{ padding: 12, gap: 10, paddingBottom: 12 + insets.bottom }}
          ListEmptyComponent={<Text style={s.emptyText}>Sin reservas para esta fecha</Text>}
          renderItem={({ item: r }) => (
            <View style={s.resCard}>
              <View style={s.resCardTop}>
                <View style={{ flex: 1 }}>
                  <Text style={s.resName}>{r.customerName}</Text>
                  <Text style={s.resMeta}>{r.time} · {r.partySize} pax{r.tableLabel ? ` · ${r.tableLabel}` : ''}</Text>
                  {r.notes ? <Text style={s.resNotes}>{r.notes}</Text> : null}
                </View>
                <View style={[s.resBadge, { backgroundColor: statusColor(r.status) + '33', borderColor: statusColor(r.status) }]}>
                  <Text style={[s.resBadgeText, { color: statusColor(r.status) }]}>{r.status}</Text>
                </View>
              </View>
              <View style={s.resActions}>
                {r.status === 'PENDING' && (
                  <TouchableOpacity style={[s.resAction, s.resActionGreen]} onPress={() => resAction(r.id, 'confirm')}>
                    <Text style={[s.resActionText, { color: '#30d158' }]}>Confirmar</Text>
                  </TouchableOpacity>
                )}
                {r.status === 'CONFIRMED' && (
                  <TouchableOpacity style={[s.resAction, s.resActionBlue]} onPress={() => resAction(r.id, 'seat')}>
                    <Text style={[s.resActionText, { color: '#0a84ff' }]}>Sentar</Text>
                  </TouchableOpacity>
                )}
                {(r.status === 'PENDING' || r.status === 'CONFIRMED') && (
                  <TouchableOpacity style={[s.resAction, s.resActionOrange]} onPress={() => resAction(r.id, 'noshow')}>
                    <Text style={[s.resActionText, { color: '#ff9500' }]}>No presentado</Text>
                  </TouchableOpacity>
                )}
                {(r.status === 'PENDING' || r.status === 'CONFIRMED') && (
                  <TouchableOpacity style={[s.resAction, s.resActionRed]} onPress={() => resAction(r.id, 'cancel')}>
                    <Text style={[s.resActionText, { color: '#ff453a' }]}>Cancelar</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity style={[s.resAction, s.resActionDel]} onPress={() => resAction(r.id, 'delete')}>
                  <Text style={[s.resActionText, { color: '#636366' }]}>Elim.</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        />
      )}

      {/* New reservation modal */}
      <Modal visible={showNewRes} animationType="slide" transparent onRequestClose={() => setShowNewRes(false)}>
        <View style={s.modalOverlay}>
          <View style={s.modalSheet}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>Nueva Reserva</Text>
              <TouchableOpacity onPress={() => setShowNewRes(false)}><Text style={s.modalClose}>✕</Text></TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }}>
              <TextInput style={s.input} placeholder="Nombre" placeholderTextColor="#444" value={newRes.name} onChangeText={(v) => setNewRes((p) => ({ ...p, name: v }))} />
              <TextInput style={s.input} placeholder="Teléfono" placeholderTextColor="#444" value={newRes.phone} onChangeText={(v) => setNewRes((p) => ({ ...p, phone: v }))} keyboardType="phone-pad" />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput style={[s.input, { flex: 1 }]} placeholder="Fecha (AAAA-MM-DD)" placeholderTextColor="#444" value={newRes.date} onChangeText={(v) => setNewRes((p) => ({ ...p, date: v }))} />
                <TextInput style={[s.input, { flex: 1 }]} placeholder="Hora (HH:MM)" placeholderTextColor="#444" value={newRes.time} onChangeText={(v) => setNewRes((p) => ({ ...p, time: v }))} />
              </View>
              <TextInput style={s.input} placeholder="Comensales" placeholderTextColor="#444" value={newRes.size} onChangeText={(v) => setNewRes((p) => ({ ...p, size: v }))} keyboardType="number-pad" />
              <TextInput style={s.input} placeholder="Notas (opcional)" placeholderTextColor="#444" value={newRes.notes} onChangeText={(v) => setNewRes((p) => ({ ...p, notes: v }))} />
              <TouchableOpacity style={s.saveBtn} onPress={handleCreateRes}>
                <Text style={s.saveBtnText}>Crear reserva</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );

  // ── Section: Staff ─────────────────────────────────────────────────────────
  const ROLES = ['WAITER', 'KITCHEN', 'CASHIER', 'DELIVERY', 'MANAGER'];

  const staffContent = (
    <View style={{ flex: 1 }}>
      <View style={s.staffHeader}>
        <Text style={s.staffCount}>{staffList.length} staff</Text>
        <TouchableOpacity style={s.newStaffBtn} onPress={() => setShowNewStaff(true)}>
          <Text style={s.newStaffBtnText}>+ Añadir</Text>
        </TouchableOpacity>
      </View>
      {staffLoading ? <ActivityIndicator color="#e8b04b" style={{ marginTop: 32 }} /> : (
        <FlatList
          data={staffList}
          keyExtractor={(s) => String(s.id)}
          contentContainerStyle={{ padding: 12, gap: 10, paddingBottom: 12 + insets.bottom }}
          ListEmptyComponent={<Text style={s.emptyText}>Sin personal</Text>}
          renderItem={({ item: member }) => (
            <View style={[s.staffCard, !member.active && s.staffCardInactive]}>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={s.staffName}>{member.name}</Text>
                  {!member.active && <Text style={s.staffInactive}>Inactivo</Text>}
                </View>
                <View style={[s.roleBadge, { borderColor: roleColor(member.role) }]}>
                  <Text style={[s.roleBadgeText, { color: roleColor(member.role) }]}>{member.role}</Text>
                </View>
              </View>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <TouchableOpacity style={s.staffAction} onPress={() => { setPinTarget(member); setNewPin(''); }}>
                  <Text style={s.staffActionText}>PIN</Text>
                </TouchableOpacity>
                {member.active && (
                  <TouchableOpacity style={[s.staffAction, s.staffActionRed]} onPress={() => handleDeactivate(member)}>
                    <Text style={[s.staffActionText, { color: '#ff453a' }]}>Off</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          )}
        />
      )}

      {/* Add staff modal */}
      <Modal visible={showNewStaff} animationType="slide" transparent onRequestClose={() => setShowNewStaff(false)}>
        <View style={s.modalOverlay}>
          <View style={s.modalSheet}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>Añadir Personal</Text>
              <TouchableOpacity onPress={() => setShowNewStaff(false)}><Text style={s.modalClose}>✕</Text></TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }}>
              <TextInput style={s.input} placeholder="Nombre completo" placeholderTextColor="#444" value={newStaff.name} onChangeText={(v) => setNewStaff((p) => ({ ...p, name: v }))} />
              <TextInput style={s.input} placeholder="PIN (4–8 dígitos)" placeholderTextColor="#444" value={newStaff.pin} onChangeText={(v) => setNewStaff((p) => ({ ...p, pin: v }))} keyboardType="number-pad" secureTextEntry />
              <Text style={s.inputLabel}>Rol</Text>
              <View style={s.roleGrid}>
                {ROLES.map((r) => (
                  <TouchableOpacity key={r} style={[s.roleChip, newStaff.role === r && s.roleChipActive]} onPress={() => setNewStaff((p) => ({ ...p, role: r }))}>
                    <Text style={[s.roleChipText, newStaff.role === r && { color: roleColor(r) }]}>{r}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity style={s.saveBtn} onPress={handleCreateStaff}>
                <Text style={s.saveBtnText}>Crear</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Change PIN modal */}
      <Modal visible={!!pinTarget} animationType="slide" transparent onRequestClose={() => setPinTarget(null)}>
        <View style={s.modalOverlay}>
          <View style={[s.modalSheet, { maxHeight: 280 }]}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>Change PIN — {pinTarget?.name}</Text>
              <TouchableOpacity onPress={() => setPinTarget(null)}><Text style={s.modalClose}>✕</Text></TouchableOpacity>
            </View>
            <View style={{ padding: 16, gap: 10 }}>
              <TextInput style={s.input} placeholder="Nuevo PIN" placeholderTextColor="#444" value={newPin} onChangeText={setNewPin} keyboardType="number-pad" secureTextEntry />
              <TouchableOpacity style={s.saveBtn} onPress={handleChangePin}>
                <Text style={s.saveBtnText}>Guardar PIN</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );

  // ── Section: Menu ──────────────────────────────────────────────────────────
  const menuContent = (
    <View style={{ flex: 1 }}>
      <View style={s.menuSearchBar}>
        <TextInput
          style={s.menuSearchInput}
          value={menuSearch}
          onChangeText={setMenuSearch}
          placeholder="Buscar artículos…"
          placeholderTextColor="#555"
        />
      </View>
      {menuLoading ? <ActivityIndicator color="#e8b04b" style={{ marginTop: 32 }} /> : (
        <FlatList
          data={filteredMenu}
          keyExtractor={(i) => String(i.id)}
          contentContainerStyle={{ padding: 12, gap: 8, paddingBottom: 12 + insets.bottom }}
          ListEmptyComponent={<Text style={s.emptyText}>Sin artículos</Text>}
          renderItem={({ item }) => (
            <View style={[s.menuRow, !item.available && s.menuRowOff]}>
              <View style={{ flex: 1 }}>
                <Text style={[s.menuRowName, !item.available && { color: '#555' }]}>{item.name}</Text>
                <Text style={s.menuRowCat}>{item.categoryName}</Text>
              </View>
              {togglingId === item.id
                ? <ActivityIndicator size="small" color="#e8b04b" />
                : <Switch
                    value={item.available}
                    onValueChange={() => toggleAvailability(item)}
                    trackColor={{ false: '#2c2c2e', true: '#30d15844' }}
                    thumbColor={item.available ? '#30d158' : '#636366'}
                  />
              }
            </View>
          )}
        />
      )}
    </View>
  );

  // ── Section: Stock ─────────────────────────────────────────────────────────
  const stockContent = (
    <View style={{ flex: 1 }}>
      <View style={s.subTabRow}>
        {(['dashboard', 'log', 'shopping'] as const).map((t) => (
          <TouchableOpacity key={t} style={[s.subTab, stockTab === t && s.subTabActive]} onPress={() => setStockTab(t)}>
            <Text style={[s.subTabText, stockTab === t && s.subTabTextActive]}>{t.charAt(0).toUpperCase() + t.slice(1)}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {stockLoading ? <ActivityIndicator color="#e8b04b" style={{ marginTop: 32 }} /> : (
        stockTab === 'dashboard' ? (
          <FlatList
            data={stock}
            keyExtractor={(i) => String(i.ingredientId)}
            contentContainerStyle={{ padding: 12, gap: 8, paddingBottom: 12 + insets.bottom }}
            ListEmptyComponent={<Text style={s.emptyText}>Sin datos de stock</Text>}
            renderItem={({ item }) => (
              <View style={[s.stockRow, item.lowStock && s.stockRowLow]}>
                <View style={{ flex: 1 }}>
                  <Text style={s.stockName}>{item.name}</Text>
                  <Text style={s.stockUnit}>{item.quantityOnHand.toFixed(1)} {item.unit} · umbral {item.alertThreshold}</Text>
                </View>
                {item.lowStock && <Text style={s.lowStockBadge}>LOW</Text>}
              </View>
            )}
          />
        ) : stockTab === 'shopping' ? (
          <FlatList
            data={shopping}
            keyExtractor={(i) => String(i.ingredientId)}
            contentContainerStyle={{ padding: 12, gap: 8, paddingBottom: 12 + insets.bottom }}
            ListEmptyComponent={<Text style={s.emptyText}>Nada que pedir</Text>}
            renderItem={({ item }) => (
              <View style={s.stockRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s.stockName}>{item.name}</Text>
                  <Text style={s.stockUnit}>{item.quantityOnHand.toFixed(1)} / {item.alertThreshold} {item.unit}</Text>
                </View>
                <Text style={[s.stockName, { color: '#ff9500' }]}>Pedir {item.needed.toFixed(1)}</Text>
              </View>
            )}
          />
        ) : (
          <ScrollView contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 16 + insets.bottom }}>
            <Text style={s.inputLabel}>ID Ingrediente</Text>
            <TextInput style={s.input} value={moveIngId} onChangeText={setMoveIngId} keyboardType="number-pad" placeholder="ID" placeholderTextColor="#444" />
            <Text style={s.inputLabel}>Tipo</Text>
            <View style={s.roleGrid}>
              {['DELIVERY', 'WASTE', 'ADJUSTMENT'].map((t) => (
                <TouchableOpacity key={t} style={[s.roleChip, moveType === t && s.roleChipActive]} onPress={() => setMoveType(t)}>
                  <Text style={[s.roleChipText, moveType === t && { color: '#e8b04b' }]}>{t}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={s.inputLabel}>Cantidad</Text>
            <TextInput style={s.input} value={moveQty} onChangeText={setMoveQty} keyboardType="decimal-pad" placeholder="0.0" placeholderTextColor="#444" />
            <Text style={s.inputLabel}>Nota (opcional)</Text>
            <TextInput style={s.input} value={moveNote} onChangeText={setMoveNote} placeholder="…" placeholderTextColor="#444" />
            <TouchableOpacity style={[s.saveBtn, moveLoading && { opacity: 0.6 }]} onPress={handleLogMove} disabled={moveLoading}>
              {moveLoading ? <ActivityIndicator color="#111" /> : <Text style={s.saveBtnText}>Registrar movimiento</Text>}
            </TouchableOpacity>
          </ScrollView>
        )
      )}
    </View>
  );

  // ── Section: Takeaway ──────────────────────────────────────────────────────
  const takeawayContent = (
    <View style={{ flex: 1 }}>
      <TouchableOpacity style={s.refreshBtn} onPress={loadTakeaway}><Text style={s.refreshBtnText}>Actualizar</Text></TouchableOpacity>
      {takeawayLoading ? <ActivityIndicator color="#e8b04b" style={{ marginTop: 32 }} /> : (
        <FlatList
          data={takeawayOrders}
          keyExtractor={(o) => String(o.id)}
          contentContainerStyle={{ padding: 12, gap: 10, paddingBottom: 12 + insets.bottom }}
          ListEmptyComponent={<Text style={s.emptyText}>Sin pedidos pendientes</Text>}
          renderItem={({ item: o }) => (
            <View style={s.twCard}>
              <View style={s.twCardTop}>
                <View style={{ flex: 1 }}>
                  <Text style={s.twName}>{o.customerName}</Text>
                  <Text style={s.twMeta}>{o.orderType} · {o.items.length} items · {fmt(o.total)}</Text>
                </View>
                <View style={[s.resBadge, { backgroundColor: statusColor(o.status) + '33', borderColor: statusColor(o.status) }]}>
                  <Text style={[s.resBadgeText, { color: statusColor(o.status) }]}>{o.status}</Text>
                </View>
              </View>
              <View style={s.resActions}>
                {o.status === 'PENDING' && (
                  <TouchableOpacity style={[s.resAction, s.resActionGreen]} onPress={() => handleTakeawayAction(o.id, 'confirm')}>
                    <Text style={[s.resActionText, { color: '#30d158' }]}>Confirmar</Text>
                  </TouchableOpacity>
                )}
                {(o.status === 'CONFIRMED' || o.status === 'READY') && (
                  <TouchableOpacity style={[s.resAction, s.resActionBlue]} onPress={() => handleTakeawayAction(o.id, 'deliver')}>
                    <Text style={[s.resActionText, { color: '#0a84ff' }]}>Entregado</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          )}
        />
      )}
    </View>
  );

  // ── Section: APPCC ─────────────────────────────────────────────────────────
  const appccStatusColor = (s: string) => s === 'OK' ? '#30d158' : s === 'WARNING' ? '#ff9500' : '#ff453a';

  const appccContent = (
    <View style={{ flex: 1 }}>
      <View style={s.staffHeader}>
        <Text style={s.staffCount}>{appccLogs.length} registros recientes</Text>
        <TouchableOpacity style={s.newStaffBtn} onPress={() => setShowNewLog(true)}>
          <Text style={s.newStaffBtnText}>+ Registrar</Text>
        </TouchableOpacity>
      </View>
      {appccLoading ? <ActivityIndicator color="#e8b04b" style={{ marginTop: 32 }} /> : (
        <FlatList
          data={appccLogs}
          keyExtractor={(l) => String(l.id)}
          contentContainerStyle={{ padding: 12, gap: 8, paddingBottom: 12 + insets.bottom }}
          ListEmptyComponent={<Text style={s.emptyText}>Sin registros</Text>}
          renderItem={({ item: log }) => (
            <View style={s.appccRow}>
              <View style={[s.appccStatus, { backgroundColor: appccStatusColor(log.status) }]} />
              <View style={{ flex: 1 }}>
                <Text style={s.appccDesc}>{log.description}</Text>
                <Text style={s.appccMeta}>{log.logType} · {log.date}{log.value != null ? ` · ${log.value}${log.unit ?? ''}` : ''}</Text>
              </View>
              <TouchableOpacity onPress={() => handleDeleteLog(log.id)}>
                <Text style={{ color: '#636366', fontSize: 16 }}>✕</Text>
              </TouchableOpacity>
            </View>
          )}
        />
      )}

      <Modal visible={showNewLog} animationType="slide" transparent onRequestClose={() => setShowNewLog(false)}>
        <View style={s.modalOverlay}>
          <View style={s.modalSheet}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>Nuevo Registro APPCC</Text>
              <TouchableOpacity onPress={() => setShowNewLog(false)}><Text style={s.modalClose}>✕</Text></TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }}>
              <Text style={s.inputLabel}>Tipo</Text>
              <View style={s.roleGrid}>
                {['TEMPERATURE', 'CLEANING', 'OTHER'].map((t) => (
                  <TouchableOpacity key={t} style={[s.roleChip, newLog.logType === t && s.roleChipActive]} onPress={() => setNewLog((p) => ({ ...p, logType: t }))}>
                    <Text style={[s.roleChipText, newLog.logType === t && { color: '#e8b04b' }]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TextInput style={s.input} placeholder="Descripción" placeholderTextColor="#444" value={newLog.description} onChangeText={(v) => setNewLog((p) => ({ ...p, description: v }))} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput style={[s.input, { flex: 1 }]} placeholder="Valor" placeholderTextColor="#444" value={newLog.value} onChangeText={(v) => setNewLog((p) => ({ ...p, value: v }))} keyboardType="decimal-pad" />
                <TextInput style={[s.input, { flex: 1 }]} placeholder="Unidad (°C, …)" placeholderTextColor="#444" value={newLog.unit} onChangeText={(v) => setNewLog((p) => ({ ...p, unit: v }))} />
              </View>
              <TextInput style={s.input} placeholder="Registrado por" placeholderTextColor="#444" value={newLog.recordedBy} onChangeText={(v) => setNewLog((p) => ({ ...p, recordedBy: v }))} />
              <Text style={s.inputLabel}>Estado</Text>
              <View style={s.roleGrid}>
                {['OK', 'WARNING', 'ISSUE'].map((st) => (
                  <TouchableOpacity key={st} style={[s.roleChip, newLog.status === st && s.roleChipActive]} onPress={() => setNewLog((p) => ({ ...p, status: st }))}>
                    <Text style={[s.roleChipText, newLog.status === st && { color: appccStatusColor(st) }]}>{st}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity style={s.saveBtn} onPress={handleCreateLog}>
                <Text style={s.saveBtnText}>Guardar</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );

  // ── Section: Settings ──────────────────────────────────────────────────────
  const settingsContent = (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 16 + insets.bottom }}>
      {settingsLoading ? <ActivityIndicator color="#e8b04b" style={{ marginTop: 32 }} /> : (
        <>
          {[
            ['defaultLanguage', 'Idioma por defecto (en / es / fr)'],
            ['defaultCountryCode', 'Código de país (ES, PH…)'],
            ['currencyCode', 'Código de moneda (EUR, PHP…)'],
            ['businessName', 'Nombre del negocio'],
            ['address', 'Dirección'],
            ['cifNif', 'CIF / NIF'],
            ['ivaRate', 'Tipo IVA (%)'],
            ['ivaLabel', 'Texto IVA'],
            ['receiptFooter', 'Pie de ticket'],
          ].map(([key, label]) => (
            <View key={key} style={{ gap: 4 }}>
              <Text style={s.inputLabel}>{label}</Text>
              <TextInput
                style={s.input}
                value={String((config as any)[key] ?? '')}
                onChangeText={(v) => setConfig((p) => ({ ...p, [key]: v }))}
                placeholderTextColor="#444"
                keyboardType={key === 'ivaRate' ? 'decimal-pad' : 'default'}
              />
            </View>
          ))}
          <TouchableOpacity style={[s.saveBtn, settingsSaving && { opacity: 0.6 }]} onPress={handleSaveSettings} disabled={settingsSaving}>
            {settingsSaving ? <ActivityIndicator color="#111" /> : <Text style={s.saveBtnText}>Guardar ajustes</Text>}
          </TouchableOpacity>
        </>
      )}
    </ScrollView>
  );

  // ── Section: Telegram ──────────────────────────────────────────────────────
  const telegramContent = (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 16 + insets.bottom }}>
      {tgLoading ? <ActivityIndicator color="#e8b04b" style={{ marginTop: 32 }} /> : (
        <>
          {tgStatus && (
            <View style={s.tgStatusCard}>
              <View style={[s.tgDot, { backgroundColor: tgStatus.configured ? '#30d158' : '#ff453a' }]} />
              <View style={{ flex: 1 }}>
                <Text style={s.tgBotName}>{tgStatus.botUsername ?? 'Bot no configurado'}</Text>
                <Text style={s.tgLinked}>{tgStatus.linkedCount} cuentas vinculadas</Text>
              </View>
            </View>
          )}
          <Text style={s.sectionTitle}>Personal vinculado</Text>
          {tgLinks.length === 0
            ? <Text style={s.emptyText}>Sin cuentas vinculadas</Text>
            : tgLinks.map((link) => (
              <View key={link.id} style={s.tgLinkRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s.tgLinkName}>{link.staffName}</Text>
                  <Text style={s.tgLinkMeta}>{link.verified ? '✓ Verificado' : '⏳ Pendiente'}</Text>
                </View>
                <TouchableOpacity style={s.unlinkBtn} onPress={() => handleUnlinkTelegram(link.id)}>
                  <Text style={s.unlinkBtnText}>Desvincular</Text>
                </TouchableOpacity>
              </View>
            ))
          }
        </>
      )}
    </ScrollView>
  );

  // ── Main render ────────────────────────────────────────────────────────────
  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.replace('/role-select')}>
          <Text style={s.back}>← Atrás</Text>
        </TouchableOpacity>
        <Text style={s.headerTitle}>Panel Admin</Text>
        <TouchableOpacity onPress={handleLogout}><Text style={s.logout}>Salir</Text></TouchableOpacity>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.tabBar}
        contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 8, gap: 8, alignItems: 'center' }}>
        {TABS.map((t) => (
          <TouchableOpacity key={t.key} style={[s.tabChip, tab === t.key && s.tabChipActive]} onPress={() => setTab(t.key)}>
            <Text style={[s.tabChipText, tab === t.key && s.tabChipTextActive]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {tab === 'analytics'    && analyticsContent}
      {tab === 'reservations' && reservationsContent}
      {tab === 'staff'        && staffContent}
      {tab === 'menu'         && menuContent}
      {tab === 'stock'        && stockContent}
      {tab === 'takeaway'     && takeawayContent}
      {tab === 'appcc'        && appccContent}
      {tab === 'settings'     && settingsContent}
      {tab === 'telegram'     && telegramContent}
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
  back: { color: '#e8b04b', fontSize: 14 },
  logout: { color: '#555', fontSize: 13 },

  tabBar: { backgroundColor: '#1c1c1e', borderBottomWidth: 1, borderBottomColor: '#2c2c2e', flexGrow: 0 },
  tabChip: {
    paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20,
    backgroundColor: '#252528', borderWidth: 1, borderColor: '#2c2c2e',
  },
  tabChipActive: { backgroundColor: '#2a2200', borderColor: '#e8b04b' },
  tabChipText: { color: '#888', fontSize: 13, fontWeight: '600' },
  tabChipTextActive: { color: '#e8b04b' },

  emptyText: { color: '#555', fontSize: 14, textAlign: 'center', marginTop: 32 },

  // Analytics
  sectionTitle: { color: '#888', fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  summaryGrid: { flexDirection: 'row', gap: 10 },
  summaryCard: {
    flex: 1, backgroundColor: '#1c1c1e', borderRadius: 12, padding: 12,
    alignItems: 'center', borderWidth: 1, borderColor: '#2c2c2e',
  },
  summaryValue: { color: '#fff', fontSize: 20, fontWeight: '800' },
  summaryLabel: { color: '#555', fontSize: 11, marginTop: 2 },
  topItemRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#1c1c1e', borderRadius: 10, padding: 12,
    borderWidth: 1, borderColor: '#2c2c2e',
  },
  topItemRank: { color: '#555', fontSize: 13, width: 28, textAlign: 'center' },
  topItemName: { color: '#fff', fontSize: 14, fontWeight: '600' },
  topItemQty: { color: '#888', fontSize: 13 },
  topItemRev: { color: '#50c878', fontSize: 14, fontWeight: '700', minWidth: 70, textAlign: 'right' },
  refreshBtn: {
    marginHorizontal: 16, marginTop: 4, paddingVertical: 10, borderRadius: 10,
    backgroundColor: '#252528', alignItems: 'center', borderWidth: 1, borderColor: '#2c2c2e',
  },
  refreshBtnText: { color: '#888', fontSize: 13, fontWeight: '600' },

  // Reservations
  datePicker: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10,
    backgroundColor: '#1c1c1e', borderBottomWidth: 1, borderBottomColor: '#2c2c2e', gap: 8,
  },
  dateArrow: { padding: 4 },
  dateArrowText: { color: '#e8b04b', fontSize: 24, fontWeight: '300' },
  dateLabel: { flex: 1, color: '#fff', fontSize: 15, fontWeight: '600', textAlign: 'center' },
  newResBtn: { backgroundColor: '#1a2800', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderColor: '#e8b04b' },
  newResBtnText: { color: '#e8b04b', fontSize: 13, fontWeight: '700' },
  resCard: { backgroundColor: '#1c1c1e', borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#2c2c2e' },
  resCardTop: { flexDirection: 'row', alignItems: 'flex-start', padding: 12, gap: 10 },
  resName: { color: '#fff', fontSize: 15, fontWeight: '700' },
  resMeta: { color: '#888', fontSize: 12, marginTop: 2 },
  resNotes: { color: '#555', fontSize: 11, marginTop: 3, fontStyle: 'italic' },
  resBadge: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3, borderWidth: 1, alignSelf: 'flex-start' },
  resBadgeText: { fontSize: 11, fontWeight: '700' },
  resActions: { flexDirection: 'row', gap: 6, paddingHorizontal: 12, paddingBottom: 10, flexWrap: 'wrap' },
  resAction: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, borderWidth: 1 },
  resActionGreen: { backgroundColor: '#0d2a0d', borderColor: '#30d158' },
  resActionBlue:  { backgroundColor: '#001a2e', borderColor: '#0a84ff' },
  resActionOrange:{ backgroundColor: '#2a1800', borderColor: '#ff9500' },
  resActionRed:   { backgroundColor: '#2a0d0d', borderColor: '#ff453a' },
  resActionDel:   { backgroundColor: '#1a1a1a', borderColor: '#3a3a3c' },
  resActionText:  { fontSize: 12, fontWeight: '700' },

  // Staff
  staffHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 10,
    backgroundColor: '#1c1c1e', borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  staffCount: { color: '#888', fontSize: 13 },
  newStaffBtn: { backgroundColor: '#1a2800', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderColor: '#e8b04b' },
  newStaffBtnText: { color: '#e8b04b', fontSize: 13, fontWeight: '700' },
  staffCard: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#1c1c1e',
    borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#2c2c2e', gap: 10,
  },
  staffCardInactive: { opacity: 0.5 },
  staffName: { color: '#fff', fontSize: 15, fontWeight: '600' },
  staffInactive: { color: '#636366', fontSize: 11, fontWeight: '600' },
  roleBadge: { alignSelf: 'flex-start', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2, borderWidth: 1, marginTop: 4 },
  roleBadgeText: { fontSize: 10, fontWeight: '700' },
  staffAction: {
    paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8,
    backgroundColor: '#252528', borderWidth: 1, borderColor: '#3a3a3c',
  },
  staffActionRed: { backgroundColor: '#1a0a0a', borderColor: '#ff453a' },
  staffActionText: { color: '#888', fontSize: 12, fontWeight: '700' },

  // Role grid (used in staff add + stock log type)
  roleGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  roleChip: {
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8,
    backgroundColor: '#252528', borderWidth: 1, borderColor: '#3a3a3c',
  },
  roleChipActive: { backgroundColor: '#1a1a00', borderColor: '#e8b04b' },
  roleChipText: { color: '#888', fontSize: 13, fontWeight: '600' },

  // Menu availability
  menuSearchBar: { paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#1c1c1e', borderBottomWidth: 1, borderBottomColor: '#2c2c2e' },
  menuSearchInput: {
    backgroundColor: '#252528', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9,
    color: '#fff', fontSize: 14, borderWidth: 1, borderColor: '#3a3a3c',
  },
  menuRow: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#1c1c1e',
    borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#2c2c2e', gap: 10,
  },
  menuRowOff: { opacity: 0.6 },
  menuRowName: { color: '#fff', fontSize: 14, fontWeight: '600' },
  menuRowCat: { color: '#555', fontSize: 12, marginTop: 2 },

  // Stock
  subTabRow: { flexDirection: 'row', backgroundColor: '#1c1c1e', borderBottomWidth: 1, borderBottomColor: '#2c2c2e' },
  subTab: { flex: 1, paddingVertical: 10, alignItems: 'center' },
  subTabActive: { borderBottomWidth: 2, borderBottomColor: '#e8b04b' },
  subTabText: { color: '#888', fontSize: 13, fontWeight: '600' },
  subTabTextActive: { color: '#e8b04b' },
  stockRow: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#1c1c1e',
    borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#2c2c2e', gap: 10,
  },
  stockRowLow: { borderColor: '#ff453a', backgroundColor: '#1a0a0a' },
  stockName: { color: '#fff', fontSize: 14, fontWeight: '600' },
  stockUnit: { color: '#555', fontSize: 12, marginTop: 2 },
  lowStockBadge: { color: '#ff453a', fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },

  // Takeaway
  twCard: { backgroundColor: '#1c1c1e', borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#2c2c2e' },
  twCardTop: { flexDirection: 'row', alignItems: 'flex-start', padding: 12, gap: 10 },
  twName: { color: '#fff', fontSize: 15, fontWeight: '700' },
  twMeta: { color: '#888', fontSize: 12, marginTop: 2 },

  // APPCC
  appccRow: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#1c1c1e',
    borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#2c2c2e', gap: 10,
  },
  appccStatus: { width: 10, height: 10, borderRadius: 5, flexShrink: 0 },
  appccDesc: { color: '#fff', fontSize: 14, fontWeight: '600' },
  appccMeta: { color: '#555', fontSize: 11, marginTop: 2 },

  // Settings
  // (uses shared input styles below)

  // Telegram
  tgStatusCard: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#1c1c1e',
    borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#2c2c2e', gap: 12,
  },
  tgDot: { width: 12, height: 12, borderRadius: 6 },
  tgBotName: { color: '#fff', fontSize: 15, fontWeight: '700' },
  tgLinked: { color: '#888', fontSize: 12, marginTop: 2 },
  tgLinkRow: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#1c1c1e',
    borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#2c2c2e', gap: 10,
  },
  tgLinkName: { color: '#fff', fontSize: 14, fontWeight: '600' },
  tgLinkMeta: { color: '#555', fontSize: 12, marginTop: 2 },
  unlinkBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, backgroundColor: '#1a0a0a', borderWidth: 1, borderColor: '#ff453a' },
  unlinkBtnText: { color: '#ff453a', fontSize: 12, fontWeight: '700' },

  // Shared form styles
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: '#1c1c1e', borderTopLeftRadius: 18, borderTopRightRadius: 18,
    borderTopWidth: 1, borderTopColor: '#2c2c2e', maxHeight: '85%',
  },
  modalHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#2c2c2e',
  },
  modalTitle: { color: '#fff', fontSize: 16, fontWeight: '700' },
  modalClose: { color: '#888', fontSize: 18 },
  inputLabel: { color: '#888', fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  input: {
    backgroundColor: '#252528', borderRadius: 10, borderWidth: 1, borderColor: '#3a3a3c',
    color: '#fff', fontSize: 15, paddingHorizontal: 14, paddingVertical: 12,
  },
  saveBtn: { backgroundColor: '#e8b04b', borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 4 },
  saveBtnText: { color: '#111', fontWeight: '800', fontSize: 15 },
});
