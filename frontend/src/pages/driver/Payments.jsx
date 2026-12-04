import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useRealtime } from '../../lib/realtime';
import StatusBadge from '../../components/StatusBadge';

const formatMoney = (v) => v === null || v === undefined ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v);
const formatDate = (v) => v ? new Date(`${v}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export default function DriverPayments() {
  const { session } = useAuth();
  const { subscribe } = useRealtime();
  const token = session?.token;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    api.getDriverPayments(token)
      .then(setData)
      .catch(err => setError(err.message))
      .finally(() => { if (!silent) setLoading(false); });
  };

  useEffect(() => { if (token) load(); }, [token]);

  // When the agency confirms or settles a payment, show it immediately.
  useEffect(() => {
    let timer;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => load({ silent: true }), 300);
    };
    const off = subscribe('ride:update', schedule);
    return () => { off(); clearTimeout(timer); };
  }, [token]);

  const metrics = data?.metrics || {};
  const payments = data?.payments || data?.tripHistory || [];

  return <>
    <div>
      <p className="text-sm font-medium text-teal-700">Earnings</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">Payment history</h1>
      <p className="mt-2 text-slate-500">Track your completed trips and payment status.</p>
    </div>

    {error && <div className="mt-4 rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{error}</div>}

    {loading ? <div className="mt-10 text-center text-slate-500">Loading payments…</div> : <>
      <section className="mt-7 grid gap-4 sm:grid-cols-3">
        <SummaryCard label="Total earned" value={formatMoney(metrics.total_earned || metrics.total_paid_amount)} tone="emerald" />
        <SummaryCard label="Pending" value={formatMoney(metrics.total_pending || metrics.total_pending_amount)} tone="amber" />
        <SummaryCard label="Completed trips" value={metrics.total_trips || payments.length} tone="sky" />
      </section>

      <section className="panel mt-7 overflow-hidden">
        <div className="border-b border-slate-100 p-5">
          <h2 className="font-semibold">Trip history</h2>
          <p className="mt-1 text-sm text-slate-500">{payments.length} payment record(s)</p>
        </div>
        {payments.length === 0 ? (
          <div className="px-5 py-12 text-center text-sm text-slate-500">No completed trips yet. Accept rides to start earning.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Route</th>
                  <th className="px-5 py-3 font-medium">Date</th>
                  <th className="px-5 py-3 font-medium">Amount</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.map(p => (
                  <tr key={p.payment_id || p.id}>
                    <td className="px-5 py-4">
                      <p className="font-medium text-slate-800">{p.pickup_location}</p>
                      <p className="text-xs text-slate-500">to {p.destination}</p>
                    </td>
                    <td className="px-5 py-4">{formatDate(p.pickup_date || (p.completed_at ? String(p.completed_at).slice(0, 10) : null))}</td>
                    <td className="px-5 py-4 font-semibold">{formatMoney(p.trip_amount || p.amount)}</td>
                    <td className="px-5 py-4"><StatusBadge status={p.payment_status || p.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>}
  </>;
}

function SummaryCard({ label, value, tone }) {
  const tones = { amber: 'bg-amber-50 text-amber-700', emerald: 'bg-emerald-50 text-emerald-700', sky: 'bg-sky-50 text-sky-700' };
  return (
    <div className="panel p-5">
      <div className={`inline-flex rounded-lg px-2.5 py-1 text-xs font-semibold ${tones[tone]}`}>{label}</div>
      <p className="mt-3 text-2xl font-semibold tracking-tight">{value}</p>
    </div>
  );
}
