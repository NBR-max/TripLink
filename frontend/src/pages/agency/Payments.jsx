import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useRealtime } from '../../lib/realtime';
import StatusBadge from '../../components/StatusBadge';

const formatMoney = (v) => v === null || v === undefined ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v);
const formatDate = (v) => v ? new Date(`${v}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export default function AgencyPayments() {
  const { session } = useAuth();
  const { subscribe } = useRealtime();
  const token = session?.token;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [updating, setUpdating] = useState(null);

  const load = async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try { setData(await api.getAgencyPayments(token)); }
    catch (err) { setError(err.message); }
    finally { if (!silent) setLoading(false); }
  };

  useEffect(() => { if (token) load(); }, [token]);

  // A driver raising a demand, or a payment status change, refreshes the list.
  useEffect(() => {
    let timer;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => load({ silent: true }), 300);
    };
    const off = subscribe('ride:update', schedule);
    return () => { off(); clearTimeout(timer); };
  }, [token]);

  const toggleStatus = async (paymentId, currentStatus) => {
    // A paid record is locked. The amount cannot be edited or reverted.
    if (currentStatus === 'paid') return;
    const newStatus = 'paid';
    setUpdating(paymentId);
    try {
      await api.updatePaymentStatus(token, paymentId, newStatus);
      setNotice(`Payment marked as ${newStatus}.`);
      await load();
    } catch (err) { setError(err.message); }
    finally { setUpdating(null); }
  };

  const metrics = data?.metrics || {};
  const payments = data?.paymentHistory || data?.payments || [];

  return <>
    <div>
      <p className="text-sm font-medium text-teal-700">Financials</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">Payment management</h1>
      <p className="mt-2 text-slate-500">Track and update payment status for completed trips.</p>
    </div>

    {(notice || error) && <div className={`mt-4 rounded-xl p-4 text-sm ${error ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>{error || notice}<button className="float-right font-semibold" onClick={() => { setError(''); setNotice(''); }}>×</button></div>}

    {loading ? <div className="mt-10 text-center text-slate-500">Loading payment data…</div> : <>
      <section className="mt-7 grid gap-4 sm:grid-cols-3">
        <SummaryCard label="Total pending" value={formatMoney(metrics.total_pending_amount)} tone="amber" />
        <SummaryCard label="Total paid" value={formatMoney(metrics.total_paid_amount)} tone="emerald" />
        <SummaryCard label="Total trips" value={metrics.total_trips || metrics.total_completed_rides || 0} tone="sky" />
      </section>

      <section className="panel mt-7 overflow-hidden">
        <div className="border-b border-slate-100 p-5">
          <h2 className="font-semibold">All payments</h2>
          <p className="mt-1 text-sm text-slate-500">{payments.length} payment record(s)</p>
        </div>
        {payments.length === 0 ? (
          <div className="px-5 py-12 text-center text-sm text-slate-500">No payments yet. Complete a trip to create a payment record.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Driver</th>
                  <th className="px-5 py-3 font-medium">Route</th>
                  <th className="px-5 py-3 font-medium">Date</th>
                  <th className="px-5 py-3 font-medium">Amount</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.map(p => (
                  <tr key={p.payment_id || p.id}>
                    <td className="px-5 py-4 font-medium">{p.driver_name || `Driver #${p.driver_id}`}</td>
                    <td className="px-5 py-4">
                      <p className="text-slate-800">{p.pickup_location}</p>
                      <p className="text-xs text-slate-500">to {p.destination}</p>
                    </td>
                    <td className="px-5 py-4">{formatDate(p.pickup_date || (p.completed_at ? String(p.completed_at).slice(0, 10) : null))}</td>
                    <td className="px-5 py-4 font-semibold">
                      {formatMoney(p.trip_amount || p.amount)}
                      {p.requested_by === 'driver' && (
                        <span className="ml-2 rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-700">
                          Driver demand
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-4"><StatusBadge status={p.payment_status || p.status} /></td>
                    <td className="px-5 py-4">
                      <button
                        disabled={updating === (p.payment_id || p.id) || (p.payment_status || p.status) === 'paid'}
                        onClick={() => toggleStatus(p.payment_id || p.id, p.payment_status || p.status)}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 disabled:opacity-60"
                      >
                        {(p.payment_status || p.status) === 'paid' ? 'Paid (locked)' : 'Mark paid'}
                      </button>
                    </td>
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
