'use client';

import { useEffect, useState } from 'react';
import { io, type Socket } from 'socket.io-client';

function getWsUrl(): string {
  if (typeof window !== 'undefined') {
    return process.env.NEXT_PUBLIC_WS_URL || `${window.location.protocol}//${window.location.hostname}:5001`;
  }
  return process.env.NEXT_PUBLIC_WS_URL || 'http://localhost:5001';
}

export function useAgentSocket(campaignId?: string | null) {
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<{ event: string; payload: unknown } | null>(null);

  useEffect(() => {
    const socket: Socket = io(`${getWsUrl()}/agents`, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      autoConnect: true,
    });

    socket.on('connect', () => {
      setConnected(true);
      socket.emit('subscribe_dashboard');
      if (campaignId) {
        socket.emit('subscribe_campaign', campaignId);
      }
    });

    socket.on('disconnect', () => setConnected(false));

    socket.on('campaign:progress', (payload) =>
      setLastEvent({ event: 'campaign:progress', payload }),
    );
    socket.on('campaign:completed', (payload) =>
      setLastEvent({ event: 'campaign:completed', payload }),
    );
    socket.on('campaign:failed', (payload) =>
      setLastEvent({ event: 'campaign:failed', payload }),
    );
    socket.on('dashboard:updated', (payload) =>
      setLastEvent({ event: 'dashboard:updated', payload }),
    );
    socket.on('lead:status_changed', (payload) =>
      setLastEvent({ event: 'lead:status_changed', payload }),
    );

    return () => {
      if (campaignId) {
        socket.emit('unsubscribe_campaign', campaignId);
      }
      socket.disconnect();
    };
  }, [campaignId]);

  return { connected, lastEvent };
}
