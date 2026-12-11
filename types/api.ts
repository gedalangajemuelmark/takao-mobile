export interface OrderItem {
  id: number;
  name: string;
  price: number;
  quantity: number;
  notes?: string | null;
  variationName?: string | null;
  categoryName?: string | null;
  modifications?: string | null;
  specialRequest?: string | null;
  ready: boolean;
  served: boolean;
}

export interface Order {
  id: number;
  sessionId?: number | null;
  tableLabel?: string | null;
  status: string;
  orderType: string;
  rush: boolean;
  submittedAt: any;
  items: OrderItem[];
  total: number;
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAddress?: string | null;
  trackingToken?: string | null;
}

export interface RestaurantTable {
  id: number;
  label: string;
  capacity: number;
  zone?: string | null;
  status: string;
  shape?: string | null;
  posX: number;
  posY: number;
  w: number;
  h: number;
  groupId?: number | null;
  groupLabel?: string | null;
  active: boolean;
}

export interface FloorElement {
  id: number;
  label: string;
  elementType: string;
  posX: number;
  posY: number;
  w: number;
  h: number;
  rotation: number;
  zone?: string | null;
  active: boolean;
}

export interface TableSession {
  id: number;
  tableId: number;
  groupId?: number | null;
  status: string;
  activationCode?: string | null;
}

export interface Category {
  id: number;
  name: string;
  displayOrder: number;
  active: boolean;
  parentId: number | null;
  stationId?: number | null;
}

export interface PrinterConfig {
  id: number;
  name: string;
  ipAddress: string;
  port: number;
  enabled: boolean;
  stationId: number | null;
}

export interface MenuItemVariation {
  id: number;
  name: string;
  price: number;
}

export interface MenuItem {
  id: number;
  name: string;
  price: number;
  categoryId: number;
  categoryName: string;
  available: boolean;
  hasVariations: boolean;
  variations: MenuItemVariation[];
  ingredients: string[];
}

export interface CartItem {
  id: number;
  menuItemId: number;
  name: string;
  price: number;
  quantity: number;
  variationId?: number | null;
  variationName?: string | null;
  categoryId?: number | null;
  categoryName?: string | null;
  notes?: string | null;
  modifications?: string | null;
  specialRequest?: string | null;
}

export interface CartState {
  sessionId: number;
  items: CartItem[];
  total: number;
}

export interface PaymentResponse {
  id: number;
  sessionId?: number | null;
  method: string;
  subtotal: number;
  discountAmount: number;
  total: number;
  cashAmount?: number | null;
  changeAmount?: number | null;
  receiptNumber: string;
  paidAt: any;
  tableLabel?: string | null;
  customerName?: string | null;
}

// ── Admin types ───────────────────────────────────────────────────────────────

export interface AnalyticsSummary {
  date: string; revenue: number; paymentCount: number; avgTicket: number;
  orderCount: number; dineInCount: number; takeawayCount: number;
  deliveryCount: number; reservationCovers: number; noShows: number;
}

export interface TopItem {
  menuItemId: number; name: string; variation: string | null;
  quantity: number; revenue: number;
}

export interface Reservation {
  id: number; customerName: string; customerPhone: string;
  customerEmail: string | null; date: string; time: string;
  partySize: number; seatingPreference: string | null; notes: string | null;
  tableId: number | null; tableLabel: string | null;
  status: string; createdAt: any; confirmedAt: any;
}

export interface Staff {
  id: number; name: string; role: string; active: boolean; photo: string | null;
}

export interface StockItem {
  ingredientId: number; name: string; unit: string;
  quantityOnHand: number; alertThreshold: number; costPerUnit: number; lowStock: boolean;
}

export interface ShoppingListItem {
  ingredientId: number; name: string; unit: string;
  quantityOnHand: number; alertThreshold: number; needed: number;
}

export interface StockMovement {
  id: number; ingredientId: number; ingredientName: string;
  type: string; quantity: number; note: string | null; createdAt: any;
}

export interface AppccLog {
  id: number; date: string; logType: string; description: string;
  value: number | null; unit: string | null; recordedBy: string | null;
  status: string; recordedAt: any;
}

export interface SystemConfig {
  businessName: string | null; address: string | null; cifNif: string | null;
  ivaRate: number | null; ivaLabel: string | null; currencyCode: string | null;
  receiptFooter: string | null; rgpdText: string | null; logoData: string | null;
  defaultLanguage: string | null; defaultCountryCode: string | null;
  kitchenMode?: string | null; kdsAlertMinutes?: number | null; kdsArchiveMinutes?: number | null;
}

export interface TelegramStatus {
  configured: boolean; botUsername: string | null; linkedCount: number;
}

export interface TelegramLink {
  id: number; chatId: number; staffName: string; verified: boolean;
}

export interface Bill {
  sessionId?: number | null;
  takeawayOrderId?: number | null;
  tableLabel?: string | null;
  customerName?: string | null;
  orders: Order[];
  subtotal: number;
  paid: boolean;
  payments: any[];
}
