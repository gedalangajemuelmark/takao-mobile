import api from './api';
import { Bill } from '../types/api';

export async function getDineInBills(): Promise<Bill[]> {
  return (await api.get<Bill[]>('/api/cashier/bills/dine-in')).data;
}

export async function getTakeawayBills(): Promise<Bill[]> {
  return (await api.get<Bill[]>('/api/cashier/bills/takeaway')).data;
}

export async function processPayment(payload: {
  sessionId?: number | null;
  takeawayOrderId?: number | null;
  method: string;
  subtotal: number;
  cashAmount?: number | null;
  cardAmount?: number | null;
}) {
  return (await api.post('/api/cashier/payments', payload)).data;
}
