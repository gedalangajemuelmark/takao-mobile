import api from './api';
import { FloorElement, Order, RestaurantTable, TableSession } from '../types/api';

export async function getTables(): Promise<RestaurantTable[]> {
  return (await api.get<RestaurantTable[]>('/api/tables')).data;
}

export async function getFloorElements(): Promise<FloorElement[]> {
  return (await api.get<FloorElement[]>('/api/floor-elements')).data;
}

export async function resolveSession(tableId: number): Promise<TableSession | null> {
  try {
    return (await api.get<TableSession>(`/api/sessions/resolve/table/${tableId}`)).data;
  } catch {
    return null;
  }
}

export async function getSessionOrders(sessionId: number): Promise<Order[]> {
  return (await api.get<Order[]>(`/api/waiter/orders/${sessionId}`)).data;
}

export async function markItemServed(orderId: number, itemId: number): Promise<Order> {
  return (await api.patch<Order>(`/api/waiter/orders/${orderId}/items/${itemId}/served`)).data;
}
