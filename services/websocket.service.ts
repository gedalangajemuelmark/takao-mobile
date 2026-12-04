import { Client, IMessage } from '@stomp/stompjs';
import SockJS from 'sockjs-client';
import { WS_URL } from '../constants/api';

let client: Client | null = null;

export function connectWebSocket(token: string, onConnected?: () => void): Client {
  client = new Client({
    webSocketFactory: () => new SockJS(WS_URL) as WebSocket,
    connectHeaders: { Authorization: `Bearer ${token}` },
    reconnectDelay: 5000,
    onConnect: () => {
      onConnected?.();
    },
  });

  client.activate();
  return client;
}

export function disconnectWebSocket(): void {
  client?.deactivate();
  client = null;
}

export function subscribe(destination: string, callback: (msg: IMessage) => void) {
  return client?.subscribe(destination, callback);
}

export function getClient(): Client | null {
  return client;
}
