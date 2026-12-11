import * as SecureStore from 'expo-secure-store';
import api from './api';
import { Category, CartItem, PrinterConfig } from '../types/api';
import { formatKitchenTicket, uint8ToBase64, KitchenTicketItem } from './escpos.service';

const BRIDGE_URL_KEY = 'waiter_bridge_url';
const PRINTERS_KEY   = 'waiter_printers';

export async function getWaiterBridgeUrl(): Promise<string> {
  return (await SecureStore.getItemAsync(BRIDGE_URL_KEY)) ?? '';
}

export async function setWaiterBridgeUrl(url: string): Promise<void> {
  await SecureStore.setItemAsync(BRIDGE_URL_KEY, url.replace(/\/$/, ''));
}

export async function fetchAndCachePrinters(): Promise<PrinterConfig[]> {
  const data = (await api.get<PrinterConfig[]>('/api/admin/printer-configs')).data;
  await SecureStore.setItemAsync(PRINTERS_KEY, JSON.stringify(data));
  return data;
}

export async function getCachedPrinters(): Promise<PrinterConfig[]> {
  try {
    const raw = await SecureStore.getItemAsync(PRINTERS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export async function printKitchenTickets(
  tableLabel: string,
  orderId: number | string,
  cartItems: CartItem[],
  categories: Category[],
  printers: PrinterConfig[],
  bridgeUrl: string,
): Promise<void> {
  if (!bridgeUrl || !printers.length || !cartItems.length) return;

  const catMap = new Map(categories.map(c => [c.id, c]));
  const byStation = new Map<number, KitchenTicketItem[]>();

  for (const item of cartItems) {
    const cat = item.categoryId ? catMap.get(item.categoryId) : null;
    const stationId = cat?.stationId;
    if (stationId == null) continue;
    if (!byStation.has(stationId)) byStation.set(stationId, []);
    byStation.get(stationId)!.push({
      name: item.name,
      categoryId: cat!.id,
      categoryName: cat!.name,
      variationName: item.variationName,
      quantity: item.quantity,
      notes: item.notes,
      modifications: item.modifications,
      specialRequest: item.specialRequest,
    });
  }

  if (!byStation.size) return;

  const datetime = new Date().toLocaleString('es-ES');
  const sends: Promise<void>[] = [];

  for (const printer of printers) {
    if (!printer.enabled || printer.stationId == null) continue;
    const items = byStation.get(printer.stationId);
    if (!items?.length) continue;

    const ticket = formatKitchenTicket(tableLabel, orderId, items, datetime);
    const data   = uint8ToBase64(ticket);

    sends.push(
      fetch(`${bridgeUrl}/print`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ printerIp: printer.ipAddress, port: printer.port ?? 9100, data }),
      })
        .then(() => {})
        .catch(e => { console.error(`[WaiterPrint] ${printer.name}: ${e.message}`); })
    );
  }

  await Promise.all(sends);
}
