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
