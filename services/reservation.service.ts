import api from './api';
import { Reservation } from '../types/api';

export async function getReservations(date: string): Promise<Reservation[]> {
  return (await api.get('/api/admin/reservations', { params: { date } })).data;
}

export async function createReservation(payload: {
  customerName: string; customerPhone: string; customerEmail?: string | null;
  date: string; time: string; partySize: number;
  seatingPreference?: string | null; notes?: string | null; gdprConsent?: boolean;
}): Promise<Reservation> {
  return (await api.post('/api/admin/reservations', payload)).data;
}

export async function confirmReservation(id: number): Promise<Reservation> {
  return (await api.post(`/api/admin/reservations/${id}/confirm`)).data;
}

export async function cancelReservation(id: number): Promise<Reservation> {
  return (await api.post(`/api/admin/reservations/${id}/cancel`)).data;
}

export async function seatReservation(id: number): Promise<Reservation> {
  return (await api.post(`/api/admin/reservations/${id}/seat`)).data;
}

export async function noShowReservation(id: number): Promise<Reservation> {
  return (await api.post(`/api/admin/reservations/${id}/no-show`)).data;
}

export async function deleteReservation(id: number): Promise<void> {
  await api.delete(`/api/admin/reservations/${id}`);
}
