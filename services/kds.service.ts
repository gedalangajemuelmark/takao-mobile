import api from './api';
import { Order } from '../types/api';

export async function getKitchenOrders(): Promise<Order[]> {
  return (await api.get<Order[]>('/api/kitchen/orders')).data;
}

export async function markKitchenItemReady(orderId: number, itemId: number): Promise<Order> {
  return (await api.patch<Order>(`/api/kitchen/orders/${orderId}/items/${itemId}/ready`)).data;
}

export async function updateKitchenOrderStatus(orderId: number, status: string): Promise<Order> {
  return (await api.patch<Order>(`/api/kitchen/orders/${orderId}/status`, { status })).data;
}
