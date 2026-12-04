// lib/realtime.jsx
// One authenticated WebSocket for the whole app.
//
// REST is still the source of truth. Socket events are hints:
//   - "notification" / "ride:update"  -> refetch the page
//   - "message"                       -> append or refetch the conversation
//   - "ride:location"                 -> move the marker immediately
//
// If the socket cannot connect, every page keeps its polling fallback.

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from './auth';

const RealtimeContext = createContext({ connected: false, subscribe: () => () => {} });

const socketUrl = (token) => {
  if (import.meta.env.VITE_WS_URL) {
    return `${import.meta.env.VITE_WS_URL}?token=${encodeURIComponent(token)}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${protocol}://${window.location.host}/ws?token=${encodeURIComponent(token)}`;
};

export function RealtimeProvider({ children }) {
  const { session } = useAuth();
  const token = session?.token;
  const [connected, setConnected] = useState(false);
  const listeners = useRef(new Map());
  const socket = useRef(null);

  useEffect(() => {
    if (!token) {
      setConnected(false);
      return undefined;
    }

    let closed = false;
    let retry = 0;
    let retryTimer;
    let pingTimer;

    const connect = () => {
      const ws = new WebSocket(socketUrl(token));
      socket.current = ws;

      ws.onopen = () => {
        setConnected(true);
        retry = 0;
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        try {
          const { type, data } = JSON.parse(event.data);
          const handlers = listeners.current.get(type);
          if (handlers) handlers.forEach((handler) => handler(data));
        } catch {
          // Ignore a malformed frame.
        }
      };

      ws.onclose = () => {
        setConnected(false);
        clearInterval(pingTimer);
        if (closed) return;
        const delay = Math.min(30000, 1000 * 2 ** retry);
        retry += 1;
        retryTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => ws.close();
    };

    connect();

    return () => {
      closed = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      socket.current?.close();
      socket.current = null;
      setConnected(false);
    };
  }, [token]);

  const subscribe = useCallback((type, handler) => {
    if (!listeners.current.has(type)) listeners.current.set(type, new Set());
    listeners.current.get(type).add(handler);
    return () => listeners.current.get(type)?.delete(handler);
  }, []);

  return (
    <RealtimeContext.Provider value={{ connected, subscribe }}>
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime() {
  return useContext(RealtimeContext);
}
