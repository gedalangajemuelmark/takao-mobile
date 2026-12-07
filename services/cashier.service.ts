import api from './api';
import { Bill, PaymentResponse } from '../types/api';

export async function getDineInBills(): Promise<Bill[]> {
  return (await api.get<Bill[]>('/api/cashier/bills/dine-in')).data;
}

export async function getTakeawayBills(): Promise<Bill[]> {
  return (await api.get<Bill[]>('/api/cashier/bills/takeaway')).data;
}

export async function getActiveTakeawayOrders(): Promise<Bill[]> {
  return (await api.get<Bill[]>('/api/cashier/bills/takeaway/active')).data;
}

export async function placeTakeawayOrder(payload: {
  customerName: string;
  customerPhone: string;
  orderType: 'TAKEAWAY' | 'DELIVERY';
  deliveryAddress: string | null;
  items: {
    menuItemId: number;
    name: string;
    price: number;
    quantity: number;
    notes: string | null;
    variationId: number | null;
    variationName: string | null;
  }[];
}): Promise<void> {
  await api.post('/api/takeaway/orders', payload);
}

export async function processPayment(payload: {
  sessionId?: number | null;
  takeawayOrderId?: number | null;
  method: string;
  subtotal: number;
  discountType?: string | null;
  discountValue?: number | null;
  cashAmount?: number | null;
  cardAmount?: number | null;
  splitIndex?: number | null;
  splitTotal?: number | null;
}): Promise<PaymentResponse> {
  return (await api.post<PaymentResponse>('/api/cashier/payments', payload)).data;
}
