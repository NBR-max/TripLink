// pages/Messages.jsx
// Ride-scoped conversation. New messages arrive over the shared WebSocket;
// a 20-second poll remains as a fallback when the socket is unavailable.
// A conversation is always: one ride + one agency + one driver.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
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

const formatDate = (value) =>
  value
    ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
      })
    : '';

export default function Messages() {
  const { session } = useAuth();
  const { subscribe } = useRealtime();
  const token = session?.token;
  const myUserId = session?.user?.id;
  const navigate = useNavigate();
  const { rideId } = useParams();
  const [searchParams] = useSearchParams();
  const counterpartFromUrl = searchParams.get('counterpart');

  const [threads, setThreads] = useState([]);
  const [conversation, setConversation] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const bottom = useRef(null);

  const selected = useMemo(() => {
    if (!threads.length) return null;
    if (!rideId) return threads[0];
    return (
      threads.find(
        (thread) =>
          String(thread.ride_id) === String(rideId) &&
          (!counterpartFromUrl ||
            String(thread.counterpart_user_id) === String(counterpartFromUrl))
      ) ||
      threads.find((thread) => String(thread.ride_id) === String(rideId)) ||
      threads[0]
    );
  }, [threads, rideId, counterpartFromUrl]);

  const loadThreads = async () => {
    try {
      const data = await api.getMessageThreads(token);
      setThreads(data);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const loadConversation = async (thread) => {
    if (!thread) return;
    try {
      const data = await api.getConversation(
        token,
        thread.ride_id,
        thread.counterpart_user_id
      );
      setConversation(data);
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    if (!token) return undefined;
    loadThreads();
    // Fallback only. Socket events call loadThreads immediately.
    const timer = setInterval(loadThreads, 20000);
    return () => clearInterval(timer);
  }, [token]);

  useEffect(() => {
    if (!token || !selected) return undefined;
    loadConversation(selected);
    const timer = setInterval(() => loadConversation(selected), 20000);
    return () => clearInterval(timer);
  }, [token, selected?.ride_id, selected?.counterpart_user_id]);

  useEffect(() => {
    return subscribe('message', (event) => {
      loadThreads();
      if (selected && Number(event?.rideId) === Number(selected.ride_id)) {
        loadConversation(selected);
      }
    });
  }, [token, selected?.ride_id, selected?.counterpart_user_id]);

  useEffect(() => {
    if (bottom.current) {
      bottom.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [conversation?.messages?.length]);

  const choose = (thread) => {
    navigate(
      `/messages/${thread.ride_id}?counterpart=${thread.counterpart_user_id}`
    );
  };

  const send = async (event) => {
    event.preventDefault();
    if (!selected || !text.trim()) return;
    setSending(true);
    setError('');
    try {
      await api.sendMessage(
        token,
        selected.ride_id,
        text.trim(),
        selected.counterpart_user_id
      );
      setText('');
      setNotice('Message sent.');
      await loadConversation(selected);
      await loadThreads();
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return <div className="mt-10 text-center text-slate-500">Loading conversations…</div>;
  }

  return (
    <>
      <div>
        <p className="text-sm font-medium text-teal-700">Communication</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Ride messages</h1>
        <p className="mt-2 text-slate-500">
          Every conversation is tied to one ride. New messages arrive live; polling is the fallback.
        </p>
      </div>

      {(notice || error) && (
        <div
          className={`mt-4 rounded-xl p-4 text-sm ${
            error ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
          }`}
        >
          {error || notice}
          <button
            className="float-right font-semibold"
            onClick={() => {
              setError('');
              setNotice('');
            }}
          >
            ×
          </button>
        </div>
      )}

      {threads.length === 0 ? (
        <div className="panel mt-7 px-5 py-16 text-center">
          <p className="font-medium">No conversations yet</p>
          <p className="mt-1 text-sm text-slate-500">
            A conversation opens when a driver is assigned to one of your rides.
          </p>
        </div>
      ) : (
        <section className="panel mt-7 grid overflow-hidden lg:grid-cols-[0.8fr_1.2fr]">
          <div className="max-h-[32rem] divide-y divide-slate-100 overflow-y-auto border-b border-slate-100 lg:border-b-0 lg:border-r">
            {threads.map((thread) => {
              const active =
                selected &&
                selected.ride_id === thread.ride_id &&
                selected.counterpart_user_id === thread.counterpart_user_id;
              return (
                <button
                  key={`${thread.ride_id}-${thread.counterpart_user_id}`}
                  onClick={() => choose(thread)}
                  className={`block w-full px-5 py-4 text-left hover:bg-slate-50 ${
                    active ? 'bg-teal-50' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{thread.counterpart_name}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {thread.pickup_location} → {thread.destination}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-400">
                        Ride #{thread.ride_id} · {formatDate(thread.pickup_date)} at{' '}
                        {String(thread.pickup_time || '').slice(0, 5)}
                      </p>
                    </div>
                    {thread.unread_count > 0 && (
                      <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                        {thread.unread_count}
                      </span>
                    )}
                  </div>
                  {thread.last_message && (
                    <p className="mt-2 truncate text-xs text-slate-500">
                      {thread.last_message}
                    </p>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex min-h-[28rem] flex-col">
            {!selected || !conversation ? (
              <p className="p-5 text-sm text-slate-500">Choose a conversation.</p>
            ) : (
              <>
                <div className="border-b border-slate-100 px-5 py-4">
                  <p className="font-semibold">{conversation.counterpart.name}</p>
                  <p className="mt-0.5 text-sm text-slate-500">
                    {conversation.ride.pickup_location} → {conversation.ride.destination} ·
                    Ride #{conversation.ride.id}
                  </p>
                </div>

                <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
                  {conversation.messages.length === 0 ? (
                    <p className="py-10 text-center text-sm text-slate-500">
                      No messages yet. Say hello.
                    </p>
                  ) : (
                    conversation.messages.map((message) => {
                      const mine = Number(message.sender_id) === Number(myUserId);
                      return (
                        <div
                          key={message.id}
                          className={`flex ${mine ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[80%] rounded-2xl px-4 py-2 text-sm ${
                              mine
                                ? 'bg-teal-700 text-white'
                                : 'bg-slate-100 text-slate-800'
                            }`}
                          >
                            <p className="whitespace-pre-wrap">{message.content}</p>
                            <p
                              className={`mt-1 text-[10px] ${
                                mine ? 'text-teal-100' : 'text-slate-400'
                              }`}
                            >
                              {formatWhen(message.sent_at)}
                            </p>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={bottom} />
                </div>

                <form onSubmit={send} className="border-t border-slate-100 p-4">
                  <div className="flex gap-2">
                    <input
                      className="field"
                      value={text}
                      onChange={(event) => setText(event.target.value)}
                      placeholder="Write a message…"
                      maxLength={2000}
                    />
                    <button
                      disabled={sending || !text.trim()}
                      className="rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                    >
                      {sending ? 'Sending…' : 'Send'}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </section>
      )}
    </>
  );
}
