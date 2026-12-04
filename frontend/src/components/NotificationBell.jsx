// components/NotificationBell.jsx
// Polls the unread count every 20 seconds and shows a small dropdown.
// Notifications are a convenience layer; ride eligibility is computed live.

import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useRealtime } from '../lib/realtime';

const formatWhen = (value) => {
  if (!value) return '';
  return new Date(String(value).replace(' ', 'T')).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export default function NotificationBell() {
  const { session } = useAuth();
  const { subscribe } = useRealtime();
  const navigate = useNavigate();
  const token = session?.token;
  const isDriver = session?.user?.role === 'driver';
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const panel = useRef(null);

  const loadUnread = async () => {
    if (!token) return;
    try {
      const data = await api.getNotificationUnread(token);
      setUnread(data.unread || 0);
    } catch {
      // A notification failure must never break the page.
    }
  };

  const loadItems = async () => {
    if (!token) return;
    try {
      setItems(await api.getNotifications(token));
      setError('');
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadUnread();
    // Polling is only a fallback; a socket event refreshes immediately.
    const timer = setInterval(loadUnread, 30000);
    return () => clearInterval(timer);
  }, [token]);

  useEffect(
    () =>
      subscribe('notification', () => {
        loadUnread();
        if (open) loadItems();
      }),
    [token, open]
  );

  useEffect(() => {
    if (!open) return undefined;
    loadItems();
    const close = (event) => {
      if (panel.current && !panel.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open, token]);

  const openNotification = async (item) => {
    try {
      if (!item.is_read) {
        await api.markNotificationRead(token, item.id);
        setUnread((current) => Math.max(0, current - 1));
        setItems((current) =>
          current.map((row) => (row.id === item.id ? { ...row, is_read: 1 } : row))
        );
      }
      setOpen(false);
      if (isDriver) {
        navigate(item.type === 'message' && item.ride_id ? `/messages/${item.ride_id}` : '/driver');
      } else if (item.ride_id) {
        navigate(`/agency/rides/${item.ride_id}`);
      }
    } catch (err) {
      setError(err.message);
    }
  };

  const markAll = async () => {
    try {
      await api.markAllNotificationsRead(token);
      setUnread(0);
      setItems((current) => current.map((row) => ({ ...row, is_read: 1 })));
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="relative" ref={panel}>
      <button
        onClick={() => setOpen((value) => !value)}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
        aria-label="Notifications"
        aria-expanded={open}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4" aria-hidden="true">
          <path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10.3 21a2 2 0 0 0 3.4 0" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <p className="text-sm font-semibold">Notifications</p>
            <button onClick={markAll} className="text-xs font-semibold text-teal-700 hover:text-teal-800">
              Mark all read
            </button>
          </div>
          {error && <p className="bg-rose-50 px-4 py-2 text-xs text-rose-700">{error}</p>}
          <div className="max-h-96 overflow-y-auto">
            {items.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-500">Nothing yet.</p>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  onClick={() => openNotification(item)}
                  className={`block w-full border-b border-slate-100 px-4 py-3 text-left hover:bg-slate-50 ${
                    item.is_read ? 'opacity-70' : 'bg-teal-50/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-800">{item.title}</p>
                    <span className="shrink-0 text-[10px] text-slate-400">{formatWhen(item.created_at)}</span>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-slate-600">{item.message}</p>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
