import api from './api';
import { Category, MenuItem } from '../types/api';

export async function getCategories(): Promise<Category[]> {
  return (await api.get<Category[]>('/api/menu/categories')).data;
}

export async function getMenuItems(): Promise<MenuItem[]> {
  return (await api.get<MenuItem[]>('/api/menu/items')).data;
}
