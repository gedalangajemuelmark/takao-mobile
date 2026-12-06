import api from './api';
import { Order } from '../types/api';

export async function getTakeawayQueue(): Promise<Order[]> {
  return (await api.get('/api/admin/takeaway/orders')).data;
}

export async function confirmTakeawayOrder(id: number): Promise<Order> {
  return (await api.post(`/api/admin/takeaway/orders/${id}/confirm`)).data;
}

export async function deliverTakeawayOrder(id: number): Promise<Order> {
  return (await api.post(`/api/admin/takeaway/orders/${id}/delivered`)).data;
}
