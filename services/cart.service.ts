import api from './api';
import { CartState } from '../types/api';

export async function getCart(sessionId: number): Promise<CartState> {
  return (await api.get<CartState>(`/api/cart/${sessionId}`)).data;
}

export async function addToCart(
  sessionId: number,
  payload: {
    menuItemId: number;
    name: string;
    price: number;
    variationId: number | null;
    variationName: string | null;
    modifications: string | null;
    specialRequest: string | null;
  },
): Promise<CartState> {
  return (await api.post<CartState>(`/api/waiter/cart/${sessionId}/add`, { ...payload, notes: '' })).data;
}

export async function updateCartItem(
  sessionId: number,
  cartItemId: number,
  quantity: number,
): Promise<CartState> {
  return (await api.patch<CartState>(`/api/waiter/cart/${sessionId}/update/${cartItemId}`, { quantity })).data;
}

export async function removeCartItem(sessionId: number, cartItemId: number): Promise<CartState> {
  return (await api.delete<CartState>(`/api/waiter/cart/${sessionId}/remove/${cartItemId}`)).data;
}

export async function sendToKitchen(sessionId: number): Promise<void> {
  await api.post(`/api/waiter/orders/${sessionId}`, {});
}
