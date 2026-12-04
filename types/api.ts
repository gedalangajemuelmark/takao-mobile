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
  groupId?: number | null;
  active: boolean;
}

export interface TableSession {
  id: number;
  tableId: number;
  groupId?: number | null;
  status: string;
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
