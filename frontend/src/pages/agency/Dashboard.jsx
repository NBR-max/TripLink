import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useRealtime } from '../../lib/realtime';
import Metric from '../../components/Metric';
import FormField from '../../components/FormField';

const vehicleTypes = ['sedan', 'suv', 'hatchback', 'van', 'mini_bus'];
const formatDate = (v) => v ? new Date(`${v}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const formatMoney = (v) => v === null || v === undefined ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v);

const statusClass = {
  open: 'bg-sky-50 text-sky-700 ring-sky-200',
  assigned: 'bg-violet-50 text-violet-700 ring-violet-200',
  in_progress: 'bg-amber-50 text-amber-700 ring-amber-200',
  completed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  cancelled: 'bg-rose-50 text-rose-700 ring-rose-200',
  expired: 'bg-slate-100 text-slate-600 ring-slate-200',
};

const emptyRide = {
  pickup_location: '', destination: '', pickup_date: '', pickup_time: '', reporting_time: '',
  trip_distance_km: '', trip_type: 'one_way', vehicle_type_required: 'sedan', employee_count: 1,
  expected_amount: '', pickup_instructions: '', acceptance_deadline: '',
};

export default function AgencyDashboard() {
  const { session } = useAuth();
  const { subscribe } = useRealtime();
  const token = session?.token;
  const [profile, setProfile] = useState(null);
  const [rides, setRides] = useState([]);
  const [payments, setPayments] = useState(null);
  const [reviewQueue, setReviewQueue] = useState([]);
  const [forecast, setForecast] = useState(null);
  const [forecastError, setForecastError] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [showRideForm, setShowRideForm] = useState(false);
  const [loading, setLoading] = useState(true);

  const hydrate = async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const [me, agencyRides, agencyPayments, drivers] = await Promise.all([
        api.getMe(token),
        api.getAgencyRides(token),
        api.getAgencyPayments(token),
        api.getDriversForReview(token).catch(() => []),
      ]);
      setProfile(me.profile);
      setRides(agencyRides);
      setPayments(agencyPayments);
      setReviewQueue(
        (drivers || []).filter(
          (driver) =>
            driver.document_count > 0 &&
            ['pending', 'not_reviewed'].includes(driver.my_status)
        )
      );
    } catch (err) { setError(err.message); }
    finally { if (!silent) setLoading(false); }
  };

  useEffect(() => { if (token) hydrate(); }, [token]);

  // Drivers uploading documents, ride changes and payments all refresh the
  // dashboard without a manual reload.
  useEffect(() => {
    let timer;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => hydrate({ silent: true }), 350);
    };
    const offVerification = subscribe('verification:update', schedule);
    const offRide = subscribe('ride:update', schedule);
    const offNotification = subscribe('notification', schedule);
    return () => {
      offVerification();
      offRide();
      offNotification();
      clearTimeout(timer);
    };
  }, [token]);

  const summary = useMemo(() => ({
    open: rides.filter(r => r.status === 'open' && !r.primary_driver_name).length,
    assigned: rides.filter(r => ['assigned', 'in_progress'].includes(r.status) || r.primary_driver_name).length,
    completed: rides.filter(r => r.status === 'completed').length,
    pending: payments?.metrics?.total_pending_amount ?? 0,
  }), [rides, payments]);

  const publishRide = async (form) => {
    try {
      const result = await api.publishRide(token, {
        ...form,
        employee_count: Number(form.employee_count),
        trip_distance_km: form.trip_distance_km ? Number(form.trip_distance_km) : null,
        expected_amount: form.expected_amount ? Number(form.expected_amount) : null,
        acceptance_deadline: form.acceptance_deadline.replace('T', ' '),
      });
      const areaNote = result.areaMatchedCount > 0
        ? ` ${result.areaMatchedCount} matched by saved GPS area.`
        : '';
      setNotice(`Ride #${result.rideId} published. ${result.matchingDriverCount} matching driver(s) notified.${areaNote}`);
      setShowRideForm(false);
      setRides(await api.getAgencyRides(token));
    } catch (err) { setError(err.message); }
  };

  const requestForecast = async (target) => {
    setForecastError('');
    try {
      setForecast(await api.forecastDemand(token, target));
    } catch (err) {
      setForecast(null);
      setForecastError(err.message);
    }
  };

  const displayName = profile?.contact_person || session?.user?.profile?.contact_person || '';

  return <>
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div>
        <p className="text-sm font-medium text-teal-700">Overview</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Good morning{displayName ? `, ${displayName.split(' ')[0]}` : ''}.</h1>
        <p className="mt-2 text-slate-500">Here is the state of your transport operations.</p>
      </div>
      <button onClick={() => setShowRideForm(true)} className="rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-teal-800">+ Publish a ride</button>
    </div>

    {(notice || error) && <div className={`mt-6 rounded-xl p-4 text-sm ${error ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>{error || notice}<button className="float-right font-semibold" onClick={() => { setError(''); setNotice(''); }}>×</button></div>}

    {loading ? <div className="mt-10 text-center text-slate-500">Loading your agency data…</div> : <>
      <section className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Open requirements" value={summary.open} tone="sky" detail="Awaiting driver response" />
        <Metric label="Active allocations" value={summary.assigned} tone="violet" detail="Assigned or in progress" />
        <Metric label="Completed trips" value={summary.completed} tone="emerald" detail="Across your account" />
        <Metric label="Pending payments" value={formatMoney(summary.pending)} tone="amber" detail="Awaiting external settlement" />
      </section>

      <section className="mt-7 grid gap-7 xl:grid-cols-[1.55fr_0.9fr]">
        <RideTable rides={rides} onPublish={() => setShowRideForm(true)} />
        <div className="space-y-7">
          <VerificationQueue drivers={reviewQueue} />
          <ForecastPanel onForecast={requestForecast} forecast={forecast} error={forecastError} />
        </div>
      </section>
    </>}

    {showRideForm && <RideForm onClose={() => setShowRideForm(false)} onSubmit={publishRide} />}
  </>;
}

function RideTable({ rides, onPublish }) {
  return (
    <section className="panel overflow-hidden">
      <div className="flex items-center justify-between p-5">
        <div>
          <h2 className="font-semibold">Recent ride requirements</h2>
          <p className="mt-1 text-sm text-slate-500">Your latest published transport requests.</p>
        </div>
        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">{rides.length} total</span>
      </div>
      {rides.length === 0 ? (
        <div className="border-t border-slate-100 px-5 py-16 text-center">
          <p className="font-medium">No rides published yet</p>
          <p className="mt-1 text-sm text-slate-500">Create your first transport requirement to begin.</p>
          <button onClick={onPublish} className="mt-4 text-sm font-semibold text-teal-700">Publish a ride →</button>
        </div>
      ) : (
        <div className="overflow-x-auto border-t border-slate-100">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Route</th>
                <th className="px-5 py-3 font-medium">Pickup</th>
                <th className="px-5 py-3 font-medium">Vehicle</th>
                <th className="px-5 py-3 font-medium">Responses</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rides.slice(0, 10).map(ride => (
                <tr key={ride.id}>
                  <td className="px-5 py-4">
                    <p className="font-medium text-slate-800">{ride.pickup_location}</p>
                    <p className="mt-0.5 text-slate-500">to {ride.destination}</p>
                  </td>
                  <td className="px-5 py-4">
                    <p>{formatDate(ride.pickup_date)}</p>
                    <p className="mt-0.5 text-slate-500">{String(ride.pickup_time).slice(0, 5)}</p>
                  </td>
                  <td className="px-5 py-4 capitalize">{ride.vehicle_type_required.replace('_', ' ')}</td>
                  <td className="px-5 py-4">{ride.application_count ?? 0}</td>
                  <td className="px-5 py-4">
                    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${statusClass[ride.status] || statusClass.open}`}>{ride.status.replace('_', ' ')}</span>
                  </td>
                  <td className="px-5 py-4">
                    <Link to={`/agency/rides/${ride.id}`} className="text-sm font-semibold text-teal-700 hover:text-teal-800">View →</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function VerificationQueue({ drivers }) {
  return (
    <aside className="panel p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Verification queue</h2>
          <p className="mt-1 text-sm text-slate-500">Documents uploaded while approval is pending.</p>
        </div>
        <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">
          {drivers.length} waiting
        </span>
      </div>

      {drivers.length === 0 ? (
        <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
          Nothing to review right now. New uploads appear here immediately.
        </p>
      ) : (
        <div className="mt-4 space-y-2">
          {drivers.slice(0, 4).map((driver) => (
            <Link
              key={driver.id}
              to={`/agency/drivers?focus=${driver.id}`}
              className="flex items-center justify-between rounded-xl border border-slate-200 p-3 hover:bg-slate-50"
            >
              <div>
                <p className="text-sm font-medium">{driver.full_name}</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {driver.document_count} document(s)
                  {driver.pending_document_count > 0 ? ` · ${driver.pending_document_count} pending` : ''}
                </p>
              </div>
              <span className="text-xs font-semibold text-teal-700">Review →</span>
            </Link>
          ))}
          {drivers.length > 4 && (
            <Link to="/agency/drivers" className="block pt-1 text-xs font-semibold text-teal-700">
              View all {drivers.length} →
            </Link>
          )}
        </div>
      )}
    </aside>
  );
}

const tomorrowInput = () => {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const formatCount = (value) => {
  const number = Number(value) || 0;
  return Number.isInteger(number) ? String(number) : number.toFixed(1);
};

const confidenceTone = {
  high: 'bg-emerald-400/15 text-emerald-300 ring-emerald-400/30',
  medium: 'bg-amber-400/15 text-amber-300 ring-amber-400/30',
  low: 'bg-slate-400/15 text-slate-300 ring-slate-400/30',
  insufficient: 'bg-rose-400/15 text-rose-300 ring-rose-400/30',
};

function ForecastPanel({ onForecast, forecast, error }) {
  const [form, setForm] = useState({
    pickup_date: tomorrowInput(),
    pickup_time: '09:00',
    pickup_location: '',
    destination: '',
    vehicle_type_required: 'sedan',
  });
  const [loading, setLoading] = useState(false);
  const submit = async (e) => { e.preventDefault(); setLoading(true); await onForecast(form); setLoading(false); };
  return (
    <aside className="panel h-fit p-5">
      <div className="flex items-center gap-2">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-teal-50 text-sm">✦</span>
        <div><h2 className="font-semibold">Demand outlook</h2><p className="text-sm text-slate-500">Explainable planning, advisory only</p></div>
      </div>
      <form onSubmit={submit} className="mt-5 space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Pickup date"><input className="field" type="date" required value={form.pickup_date} onChange={e => setForm({ ...form, pickup_date: e.target.value })} /></FormField>
          <FormField label="Time"><input className="field" type="time" required value={form.pickup_time} onChange={e => setForm({ ...form, pickup_time: e.target.value })} /></FormField>
        </div>
        <FormField label="Pickup location"><input className="field" required value={form.pickup_location} onChange={e => setForm({ ...form, pickup_location: e.target.value })} /></FormField>
        <FormField label="Destination"><input className="field" required value={form.destination} onChange={e => setForm({ ...form, destination: e.target.value })} /></FormField>
        <FormField label="Vehicle type">
          <select className="field capitalize" value={form.vehicle_type_required} onChange={e => setForm({ ...form, vehicle_type_required: e.target.value })}>
            {vehicleTypes.map(t => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
          </select>
        </FormField>
        <button disabled={loading} className="w-full rounded-xl border border-teal-700 px-4 py-2.5 text-sm font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-60">{loading ? 'Forecasting…' : 'Generate forecast'}</button>
      </form>
      {error && <p className="mt-3 rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
      {forecast && <ForecastResult forecast={forecast} />}
    </aside>
  );
}

function ForecastResult({ forecast }) {
  const expected = Number(forecast.forecasted_ride_count) || 0;
  const [low, high] = forecast.forecast_range || [0, 0];
  const hasDemand = expected > 0;
  const profile = forecast.weekday_profile || [];
  const maxExpected = Math.max(1, ...profile.map((day) => Number(day.expected) || 0));
  const recommendation = forecast.recommendation || {};
  const already = forecast.already_scheduled || { total: 0, same_route: 0, same_slot: 0 };
  const shortfall = recommendation.shortfall;
  const sourceNote = forecast.source === 'local_fallback'
    ? 'AI service offline — built-in baseline'
    : 'Advisory only';

  return (
    <div className="mt-5 rounded-xl bg-slate-950 p-4 text-white">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-wide text-slate-400">EXPECTED REQUIREMENTS</p>
          <p className="mt-1 text-3xl font-semibold">{formatCount(expected)}</p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize ring-1 ${confidenceTone[forecast.confidence] || confidenceTone.low}`}>
          {forecast.confidence} confidence
        </span>
      </div>

      {hasDemand ? (
        <p className="mt-1 text-xs text-slate-300">Likely range {formatCount(low)}–{formatCount(high)} rides</p>
      ) : (
        <p className="mt-1 text-xs text-slate-300">Not enough comparable history yet</p>
      )}
      <p className="mt-1 text-[11px] text-slate-400">{forecast.confidence_reason}</p>

      {!hasDemand && (
        <div className="mt-3 rounded-lg bg-white/5 p-3 text-[11px] leading-5 text-slate-300">
          <p>{recommendation.message || 'Publish and complete a few rides to build a baseline.'}</p>
          <p className="mt-1 text-slate-400">Try a route or weekday that already appears in your history.</p>
        </div>
      )}

      {hasDemand && (
        <>
          <div className="mt-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Demand by weekday</p>
            <div className="mt-2 grid grid-cols-7 gap-1">
              {profile.map((day) => {
                const height = Math.max(4, Math.round(((Number(day.expected) || 0) / maxExpected) * 100));
                const isTarget = day.weekday === forecast.target_weekday;
                return (
                  <div key={day.weekday} className="text-center" title={`${day.label}: ${formatCount(day.expected)} expected`}>
                    <div className="flex h-14 items-end justify-center overflow-hidden rounded bg-white/5">
                      <div className={`w-full rounded-t ${isTarget ? 'bg-teal-400' : 'bg-teal-700'}`} style={{ height: `${height}%` }} />
                    </div>
                    <p className={`mt-1 text-[10px] ${isTarget ? 'font-semibold text-teal-300' : 'text-slate-400'}`}>{day.label}</p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 rounded-lg bg-white/5 p-3 text-[11px] leading-5 text-slate-300">
            <p>
              Already scheduled on this date: <strong className="text-white">{already.total}</strong>
              {already.same_route > 0 && <> · {already.same_route} on this route</>}
            </p>
            {already.same_slot > 0 && (
              <p>Same route and shift: <strong className="text-white">{already.same_slot}</strong> · {formatCount(forecast.remaining_expected)} more expected</p>
            )}
            <p className={`mt-1 ${shortfall > 0 ? 'text-amber-300' : 'text-emerald-300'}`}>{recommendation.message}</p>
          </div>

          {forecast.top_routes?.length > 0 && (
            <div className="mt-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Busiest routes · 6 weeks</p>
              <ul className="mt-2 space-y-1.5">
                {forecast.top_routes.map((route, index) => (
                  <li key={`${route.pickup}-${route.destination}-${index}`} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="truncate text-slate-300">{route.pickup} → {route.destination}</span>
                    <span className="shrink-0 font-semibold text-white">{route.ride_count}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {forecast.comparable_days?.length > 0 && (
            <div className="mt-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Comparable days</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {forecast.comparable_days.map((day) => (
                  <span key={day.date} className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-slate-200">
                    {day.label} · {day.ride_count}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <p className="mt-4 text-[11px] leading-5 text-slate-400">Based on {forecast.basis}. {sourceNote}.</p>
    </div>
  );
}

function RideForm({ onClose, onSubmit }) {
  const [form, setForm] = useState(emptyRide);
  const [saving, setSaving] = useState(false);
  const update = (field, value) => setForm(c => ({ ...c, [field]: value }));
  const submit = async (e) => { e.preventDefault(); setSaving(true); await onSubmit(form); setSaving(false); };
  return (
    <div className="fixed inset-0 z-40 overflow-y-auto bg-slate-950/40 p-4">
      <div className="mx-auto my-4 max-w-3xl rounded-2xl bg-white shadow-2xl sm:my-10">
        <div className="flex items-start justify-between border-b border-slate-200 p-6">
          <div><h2 className="text-xl font-semibold">Publish ride requirement</h2><p className="mt-1 text-sm text-slate-500">Matching drivers are notified simultaneously, by saved route text or GPS area.</p></div>
          <button onClick={onClose} className="rounded-lg p-2 text-xl text-slate-500 hover:bg-slate-100">×</button>
        </div>
        <form onSubmit={submit} className="space-y-5 p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Pickup location"><input className="field" required value={form.pickup_location} onChange={e => update('pickup_location', e.target.value)} /></FormField>
            <FormField label="Destination"><input className="field" required value={form.destination} onChange={e => update('destination', e.target.value)} /></FormField>
            <FormField label="Pickup date"><input className="field" type="date" required value={form.pickup_date} onChange={e => update('pickup_date', e.target.value)} /></FormField>
            <FormField label="Pickup time"><input className="field" type="time" required value={form.pickup_time} onChange={e => update('pickup_time', e.target.value)} /></FormField>
            <FormField label="Reporting time (optional)"><input className="field" type="time" value={form.reporting_time} onChange={e => update('reporting_time', e.target.value)} /></FormField>
            <FormField label="Acceptance deadline"><input className="field" type="datetime-local" required value={form.acceptance_deadline} onChange={e => update('acceptance_deadline', e.target.value)} /></FormField>
            <FormField label="Vehicle type">
              <select className="field capitalize" value={form.vehicle_type_required} onChange={e => update('vehicle_type_required', e.target.value)}>
                {vehicleTypes.map(t => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
              </select>
            </FormField>
            <FormField label="Employee count"><input className="field" type="number" min="1" required value={form.employee_count} onChange={e => update('employee_count', e.target.value)} /></FormField>
            <FormField label="Trip distance (km)"><input className="field" type="number" min="0" step="0.1" value={form.trip_distance_km} onChange={e => update('trip_distance_km', e.target.value)} /></FormField>
            <FormField label="Expected amount (₹)"><input className="field" type="number" min="0" step="0.01" value={form.expected_amount} onChange={e => update('expected_amount', e.target.value)} /></FormField>
          </div>
          <FormField label="Trip type">
            <select className="field" value={form.trip_type} onChange={e => update('trip_type', e.target.value)}>
              <option value="one_way">One way</option>
              <option value="round_trip">Round trip</option>
            </select>
          </FormField>
          <FormField label="Pickup instructions (optional)"><textarea className="field min-h-24" value={form.pickup_instructions} onChange={e => update('pickup_instructions', e.target.value)} placeholder="Employee pickup notes, gate number, contact instructions…" /></FormField>
          <div className="flex justify-end gap-3 border-t border-slate-100 pt-5">
            <button type="button" onClick={onClose} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
            <button disabled={saving} className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">{saving ? 'Publishing…' : 'Publish ride'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
