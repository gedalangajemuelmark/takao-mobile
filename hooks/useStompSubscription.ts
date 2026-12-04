import { useEffect, useRef } from 'react';
import { Client } from '@stomp/stompjs';
import * as SecureStore from 'expo-secure-store';
import { API_BASE_URL } from '../constants/api';

const WS_BROKER = API_BASE_URL
  .replace('https://', 'wss://')
  .replace('http://', 'ws://') + '/ws/websocket';

export function useStompSubscription(topic: string, onMessage: (data: any) => void) {
  const callbackRef = useRef(onMessage);
  useEffect(() => { callbackRef.current = onMessage; });

  useEffect(() => {
    let mounted = true;
    let client: Client | null = null;

    SecureStore.getItemAsync('jwt_token').then((token) => {
      if (!mounted) return;
      client = new Client({
        brokerURL: WS_BROKER,
        connectHeaders: token ? { Authorization: `Bearer ${token}` } : {},
        reconnectDelay: 5000,
        onConnect: () => {
          if (!mounted) return;
          client!.subscribe(topic, (frame) => {
            if (!mounted) return;
            try { callbackRef.current(JSON.parse(frame.body)); } catch {}
          });
        },
      });
      client.activate();
    });

    return () => {
      mounted = false;
      client?.deactivate();
    };
  }, [topic]);
}
