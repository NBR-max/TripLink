import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useRealtime } from '../../lib/realtime';
import StatusBadge from '../../components/StatusBadge';
import FormField from '../../components/FormField';
import TripMap from '../../components/TripMap';

const formatDate = (v) => v ? new Date(`${v}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const formatMoney = (v) => v === null || v === undefined ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v);
const formatWhen = (v) => v ? new Date(String(v).replace(' ', 'T')).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';

export default function RideDetail() {
  const { id } = useParams();
  const { session } = useAuth();
  const { subscribe } = useRealtime();
  const token = session?.token;
  const [ride, setRide] = useState(null);
  const [assignments, setAssignments] = useState({ primaryDriver: null, backupDrivers: [] });
  const [payment, setPayment] = useState(null);
  const [tracking, setTracking] = useState(null);
  const [eta, setEta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showComplete, setShowComplete] = useState(false);
  const [amount, setAmount] = useState('');
  const [completing, setCompleting] = useState(false);

  const load = async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const [rideData, assignmentData, paymentData, trackingData, etaData] = await Promise.all([
        api.getRideById(token, id),
        api.getRideAssignments(token, id),
        api.getRidePayment(token, id).catch(() => null),
        api.getRideTracking(token, id).catch(() => null),
        api.getRideEta(token, id).catch(() => null),
      ]);
      setRide(rideData);
      setAssignments(assignmentData || { primaryDriver: null, backupDrivers: [] });
      setPayment(paymentData || null);
      setTracking(trackingData || null);
      setEta(etaData || null);
    } catch (err) { setError(err.message); }
    finally { if (!silent) setLoading(false); }
  };

  useEffect(() => { if (token) load(); }, [token, id]);

  // Live refresh when an assignment, completion, or payment changes.
  useEffect(() => subscribe('ride:update', () => load({ silent: true })), [token, id]);

  // Live marker without a refetch.
  useEffect(
    () =>
      subscribe('ride:location', (point) => {
        setTracking((current) => {
          if (!current) return current;
          const trail = [
            ...(current.trail || []),
            { lat: point.latitude, lng: point.longitude, recorded_at: point.recorded_at }
          ].slice(-60);
          return {
            ...current,
            latest: {
              lat: point.latitude,
              lng: point.longitude,
              accuracy_m: point.accuracy_m,
              speed_kmph: point.speed_kmph,
              recorded_at: point.recorded_at,
              age_seconds: 0
            },
            trail,
            is_live: true
          };
        });
      }),
    [token, id]
  );

  // Fallback poll if the socket is unavailable.
  useEffect(() => {
    if (!token) return undefined;
    const timer = setInterval(() => {
      api.getRideTracking(token, id).then(setTracking).catch(() => {});
    }, 15000);
    return () => clearInterval(timer);
  }, [token, id]);

  const completeTrip = async (event) => {
    event.preventDefault();
    setCompleting(true); setError('');
    try {
      await api.completeTrip(token, id, { trip_amount: Number(amount) });
      setNotice('Trip completed and payment record updated. You can mark it paid once settled.');
      setShowComplete(false);
      await load({ silent: true });
    } catch (err) { setError(err.message); }
    finally { setCompleting(false); }
  };

  if (loading) return <div className="mt-10 text-center text-slate-500">Loading ride details…</div>;
  if (error && !ride) return <div className="mt-10 text-center"><p className="text-rose-600">{error}</p><Link to="/agency" className="mt-4 inline-block text-sm font-semibold text-teal-700">← Back to dashboard</Link></div>;

  const canComplete = ride && (
    ['assigned', 'in_progress'].includes(ride.status) ||
    (ride.status === 'open' && assignments.primaryDriver)
  );
  const primary = assignments.primaryDriver;
  const backups = assignments.backupDrivers || [];
  const allAssignments = assignments.assignments || [];
  const completedPrimary = allAssignments.find(
    (a) => a.assignment_type === 'primary' && a.status === 'completed'
  ) || null;
  const shownPrimary = primary || completedPrimary;
  const responseCount = ride?.application_count ?? 0;
  const completionRequested = Boolean(ride?.completion_requested_at);
  const awaitingSettlement =
    completionRequested && payment && payment.payment_status !== 'paid';
  const showCompletionBanner =
    completionRequested && payment?.payment_status !== 'paid' && canComplete;

  const pickup =
    tracking?.pickup ||
    (ride?.pickup_lat !== null && ride?.pickup_lat !== undefined
      ? { lat: Number(ride.pickup_lat), lng: Number(ride.pickup_lng) }
      : null);
  const destination =
    tracking?.destination ||
    (ride?.destination_lat !== null && ride?.destination_lat !== undefined
      ? { lat: Number(ride.destination_lat), lng: Number(ride.destination_lng) }
      : null);

  return <>
    <Link to="/agency" className="text-sm font-semibold text-teal-700 hover:text-teal-800">← Back to dashboard</Link>

    {(notice || error) && <div className={`mt-4 rounded-xl p-4 text-sm ${error ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>{error || notice}<button className="float-right font-semibold" onClick={() => { setError(''); setNotice(''); }}>×</button></div>}

    <div className="mt-6 grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
      <section className="panel p-6">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{ride.pickup_location} → {ride.destination}</h1>
            <p className="mt-2 text-sm text-slate-500">Ride #{ride.id} · Published {formatDate(ride.created_at ? String(ride.created_at).slice(0, 10) : ride.pickup_date)}</p>
          </div>
          <StatusBadge status={ride.status} />
        </div>

        {showCompletionBanner && (
          <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-amber-900">Driver marked this trip completed</p>
                <p className="mt-1 text-sm text-amber-800">
                  {primary?.driver_name || 'The primary driver'} requested{' '}
                  {formatMoney(payment?.trip_amount ?? ride.expected_amount)}. Confirm the final
                  amount, then mark the payment paid after settlement.
                </p>
              </div>
              {payment?.payment_status !== 'paid' && canComplete && (
                <button
                  onClick={() => {
                    setAmount(payment?.trip_amount ?? ride.expected_amount ?? '');
                    setShowComplete(true);
                  }}
                  className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700"
                >
                  Review & confirm
                </button>
              )}
            </div>
          </div>
        )}

        {awaitingSettlement && ride.status === 'completed' && (
          <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
            <p className="font-semibold text-emerald-900">Trip completed — payment pending settlement</p>
            <p className="mt-1 text-sm text-emerald-800">
              {shownPrimary?.driver_name || 'The primary driver'} · {formatMoney(payment?.trip_amount)}.
              Mark it paid in <Link to="/agency/payments" className="font-semibold underline">Payments</Link> after the transfer.
            </p>
          </div>
        )}

        <div className="mt-6">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold">Live trip map</h2>
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tracking?.is_live ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
              {tracking?.is_live ? 'Driver live' : 'Waiting for driver location'}
            </span>
          </div>
          <TripMap
            pickup={pickup}
            destination={destination}
            latest={tracking?.latest || null}
            trail={tracking?.trail || []}
            height={300}
          />
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500">
            <span>Last update: {tracking?.latest ? formatWhen(tracking.latest.recorded_at) : '—'}</span>
            <span>Distance to destination: {tracking?.distance_to_destination_km !== null && tracking?.distance_to_destination_km !== undefined ? `${tracking.distance_to_destination_km} km` : '—'}</span>
            <span>GPS points: {tracking?.trail?.length || 0}</span>
          </div>

          {eta && (
            <div className="mt-3 rounded-xl border border-sky-100 bg-sky-50 p-3 text-sm text-sky-900">
              <span className="font-semibold">Advisory ETA: {eta.estimated_minutes} min</span>
              {eta.range_minutes && (
                <span className="ml-2 text-sky-800">likely {eta.range_minutes[0]}–{eta.range_minutes[1]} min</span>
              )}
            </div>
          )}
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <InfoRow label="Pickup date" value={formatDate(ride.pickup_date)} />
          <InfoRow label="Pickup time" value={String(ride.pickup_time || '').slice(0, 5)} />
          <InfoRow label="Vehicle type" value={(ride.vehicle_type_required || '').replace('_', ' ')} />
          <InfoRow label="Employees" value={ride.employee_count} />
          <InfoRow label="Trip type" value={(ride.trip_type || '').replace('_', ' ')} />
          <InfoRow label="Distance" value={ride.trip_distance_km ? `${ride.trip_distance_km} km` : '—'} />
          <InfoRow label="Expected amount" value={formatMoney(ride.expected_amount)} />
          <InfoRow label="Acceptance deadline" value={ride.acceptance_deadline ? new Date(ride.acceptance_deadline).toLocaleString() : '—'} />
        </div>

        {ride.pickup_instructions && (
          <div className="mt-6 rounded-xl bg-slate-50 p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Pickup instructions</p>
            <p className="mt-2 text-sm">{ride.pickup_instructions}</p>
          </div>
        )}

        {canComplete && (
          <div className="mt-6 border-t border-slate-100 pt-5">
            {!showComplete ? (
              <button
                onClick={() => {
                  setAmount(payment?.trip_amount ?? ride.expected_amount ?? '');
                  setShowComplete(true);
                }}
                className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                {completionRequested ? 'Confirm completion & amount' : 'Mark trip as completed'}
              </button>
            ) : (
              <form onSubmit={completeTrip} className="flex flex-wrap items-end gap-3">
                <FormField label="Agreed amount (₹)">
                  <input className="field" type="number" min="0" step="0.01" required value={amount} onChange={e => setAmount(e.target.value)} placeholder="Enter final amount" />
                </FormField>
                <button disabled={completing} className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{completing ? 'Completing…' : 'Complete trip'}</button>
                <button type="button" onClick={() => setShowComplete(false)} className="rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-600">Cancel</button>
              </form>
            )}
          </div>
        )}
      </section>

      <aside className="space-y-5">
        <section className="panel p-5">
          <h2 className="font-semibold">Payment</h2>
          {!payment ? (
            <p className="mt-2 text-sm text-slate-500">
              No payment demand yet. It appears when the driver marks the trip complete, or when you complete it.
            </p>
          ) : (
            <div className="mt-3 space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Status</span>
                <StatusBadge status={payment.payment_status} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Amount</span>
                <span className="font-semibold">{formatMoney(payment.trip_amount)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Raised by</span>
                <span className="capitalize">{payment.requested_by || 'agency'}</span>
              </div>
              {payment.notes && <p className="rounded-lg bg-slate-50 p-2 text-xs text-slate-600">{payment.notes}</p>}
              {payment.payment_status === 'paid' ? (
                <p className="rounded-lg bg-emerald-50 p-2 text-xs font-medium text-emerald-700">
                  Paid {payment.paid_at ? new Date(payment.paid_at).toLocaleString() : ''}. The amount is locked.
                </p>
              ) : (
                <Link to="/agency/payments" className="inline-block text-sm font-semibold text-teal-700 hover:underline">
                  Mark as paid in Payments →
                </Link>
              )}
            </div>
          )}
        </section>

        <section className="panel p-5">
          <h2 className="font-semibold">Driver assignments</h2>
          <p className="mt-1 text-sm text-slate-500">{allAssignments.length === 0 ? 'No drivers have been assigned yet.' : `${allAssignments.length} driver(s) assigned`}</p>

          {shownPrimary && (
            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-emerald-700">
                Primary driver{shownPrimary.status === 'completed' ? ' · completed' : ''}
              </p>
              <p className="mt-2 font-semibold">{shownPrimary.driver_name || `Driver #${shownPrimary.driver_id}`}</p>
              <p className="mt-1 text-sm text-emerald-800">{shownPrimary.driver_phone} · {shownPrimary.registration_number}</p>
              <Link to={`/messages/${ride.id}?counterpart=${shownPrimary.driver_user_id}`} className="mt-2 inline-block text-sm font-semibold text-emerald-800 hover:underline">Message driver →</Link>
            </div>
          )}

          {backups.length > 0 && (
            <div className="mt-4 space-y-2">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Backup drivers</p>
              {backups.map((b, i) => (
                <div key={b.driver_id || i} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="font-medium">{b.driver_name || `Driver #${b.driver_id}`} <span className="text-xs font-normal text-slate-500">#{b.backup_order}</span></p>
                  <p className="text-sm text-slate-600">{b.driver_phone} · {b.registration_number}</p>
                  <Link to={`/messages/${ride.id}?counterpart=${b.driver_user_id}`} className="mt-1 inline-block text-xs font-semibold text-teal-700 hover:underline">Message driver →</Link>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="panel p-5">
          <h2 className="font-semibold">Responses</h2>
          <p className="mt-1 text-sm text-slate-500">{responseCount} driver response(s)</p>
        </section>
      </aside>
    </div>
  </>;
}

function InfoRow({ label, value }) {
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-medium capitalize">{value}</p>
    </div>
  );
}
