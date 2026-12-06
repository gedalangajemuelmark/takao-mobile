import api from './api';
import { StockItem, StockMovement, ShoppingListItem } from '../types/api';

export async function getStockDashboard(): Promise<StockItem[]> {
  return (await api.get('/api/admin/stock/dashboard')).data;
}

export async function logStockMovement(payload: {
  ingredientId: number; type: string; quantity: number; note?: string;
}): Promise<StockMovement> {
  return (await api.post('/api/admin/stock/movements', payload)).data;
}

export async function getShoppingList(): Promise<ShoppingListItem[]> {
  return (await api.get('/api/admin/stock/shopping-list')).data;
}
