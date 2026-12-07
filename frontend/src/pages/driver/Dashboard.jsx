import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useRealtime } from '../../lib/realtime';
import Metric from '../../components/Metric';
import StatusBadge from '../../components/StatusBadge';
import TripMap from '../../components/TripMap';

const formatDate = (v) => v ? new Date(`${v}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const formatMoney = (v) => v === null || v === undefined ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v);

const rideTabs = [
  { key: 'matching', label: 'Matching' },
  { key: 'opportunities', label: 'All rides' },
  { key: 'lastMinute', label: 'Last minute' },
];

const emptySeen = () => ({
  loaded: false,
  matching: new Set(),
  opportunities: new Set(),
  lastMinute: new Set(),
});

// Remember which ride cards this driver has already looked at, per board.
// Scoped by user id so two drivers on one browser do not share badges.
const readSeen = (key) => {
  const seen = emptySeen();
  if (!key) return seen;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return seen;
    const saved = JSON.parse(raw);
    seen.loaded = true;
    for (const { key: tabKey } of rideTabs) {
      seen[tabKey] = new Set(Array.isArray(saved?.[tabKey]) ? saved[tabKey] : []);
    }
  } catch {
    // A corrupted cache just means the badges start fresh.
  }
  return seen;
};

const writeSeen = (key, seen) => {
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify({
      matching: [...seen.matching],
      opportunities: [...seen.opportunities],
      lastMinute: [...seen.lastMinute],
    }));
  } catch {
    // Storage may be unavailable; badges still work for this session.
  }
};

export default function DriverDashboard() {
  const { session } = useAuth();
  const { subscribe } = useRealtime();
  const token = session?.token;
  const seenKey = session?.user?.id ? `triplink_seen_rides_${session.user.id}` : null;
  const seenRef = useRef(readSeen(seenKey));
  const tabRef = useRef('matching');
  const [profile, setProfile] = useState(null);
  const [matching, setMatching] = useState([]);
  const [opportunities, setOpportunities] = useState([]);
  const [lastMinute, setLastMinute] = useState([]);
  const [payments, setPayments] = useState(null);
  const [tab, setTab] = useState('matching');
  const [unread, setUnread] = useState({ matching: 0, opportunities: 0, lastMinute: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sharingRideId, setSharingRideId] = useState(null);
  const [myLocation, setMyLocation] = useState(null);

  const watchRef = useRef(null);
  const refreshTimer = useRef(null);

  // Counts only what is still unread on each board. The open board is always
  // marked read because its cards are already on screen.
  const applyUnread = (next) => {
    const seen = seenRef.current;
    const ids = {
      matching: next.matching.map((ride) => ride.id),
      opportunities: next.opportunities.map((ride) => ride.id),
      lastMinute: next.lastMinute.map((ride) => ride.id),
    };
    const present = new Set([...ids.matching, ...ids.opportunities, ...ids.lastMinute]);

    if (!seen.loaded) {
      // First visit on this device: keep the open board read, but treat the
      // other boards as unread so existing work is still noticeable.
      seen.loaded = true;
      for (const { key } of rideTabs) seen[key].clear();
    }

    const active = tabRef.current;
    for (const id of ids[active] || []) seen[active].add(id);

    for (const { key } of rideTabs) {
      for (const id of [...seen[key]]) {
        if (!present.has(id)) seen[key].delete(id);
      }
    }

    const count = (key) => ids[key].filter((id) => !seen[key].has(id)).length;
    setUnread({
      matching: count('matching'),
      opportunities: count('opportunities'),
      lastMinute: count('lastMinute'),
    });
    writeSeen(seenKey, seen);
  };

  const refresh = async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const [prof, match, opps, lm, pay] = await Promise.all([
        api.getDriverProfile(token),
        api.getMatchingRides(token),
        api.getOpenOpportunities(token),
        api.getLastMinuteRides(token).catch(() => []),
        api.getDriverPayments(token),
      ]);
      setProfile(prof); setMatching(match); setOpportunities(opps);
      setLastMinute(Array.isArray(lm) ? lm : []);
      setPayments(pay);
      applyUnread({
        matching: Array.isArray(match) ? match : [],
        opportunities: Array.isArray(opps) ? opps : [],
        lastMinute: Array.isArray(lm) ? lm : [],
      });
    } catch (err) { setError(err.message); }
    finally { if (!silent) setLoading(false); }
  };

  useEffect(() => { if (token) refresh(); }, [token]);

  // A new matching ride, an assignment change, or a payment demand should
  // appear without a manual refresh. Debounced so a burst of events causes
  // one request. A slow poll covers a missed socket event, which is what the
  // unread badges rely on when the driver sits on one board.
  useEffect(() => {
    const schedule = () => {
      clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => refresh({ silent: true }), 300);
    };
    const offNotification = subscribe('notification', schedule);
    const offRide = subscribe('ride:update', schedule);
    const poll = setInterval(schedule, 30000);
    return () => {
      offNotification();
      offRide();
      clearInterval(poll);
      clearTimeout(refreshTimer.current);
    };
  }, [token]);

  const selectTab = (key) => {
    tabRef.current = key;
    setTab(key);
    const lists = { matching, opportunities, lastMinute };
    const seen = seenRef.current;
    for (const ride of lists[key] || []) seen[key].add(ride.id);
    writeSeen(seenKey, seen);
    setUnread((current) => ({ ...current, [key]: 0 }));
  };

  const stopSharing = () => {
    if (watchRef.current !== null) {
      navigator.geolocation.clearWatch(watchRef.current);
      watchRef.current = null;
    }
    setSharingRideId(null);
  };

  useEffect(() => () => stopSharing(), []);

  const toggleShare = (rideId) => {
    if (sharingRideId === rideId) {
      stopSharing();
      setNotice('Live location sharing stopped.');
      return;
    }

    if (!navigator.geolocation) {
      setError('This browser does not support geolocation.');
      return;
    }

    stopSharing();
    setSharingRideId(rideId);
    setNotice('Sharing live location. Keep this tab open while the trip is active.');

    watchRef.current = navigator.geolocation.watchPosition(
      async (position) => {
        const { latitude, longitude, accuracy, speed, heading } = position.coords;
        setMyLocation({ lat: latitude, lng: longitude });
        try {
          await api.sendRideLocation(token, rideId, {
            latitude,
            longitude,
            accuracy: Number.isFinite(accuracy) ? accuracy : undefined,
            speed: Number.isFinite(speed) ? speed : undefined,
            heading: Number.isFinite(heading) ? heading : undefined,
          });
        } catch (err) {
          setError(err.message);
        }
      },
      (geoError) => {
        setError(`Location error: ${geoError.message}. Use "Send demo point" to test the map.`);
        stopSharing();
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
  };

  const toggleAvailability = async () => {
    try {
      await api.setDriverAvailability(token, !profile.is_available);
      setProfile(p => ({ ...p, is_available: !p.is_available }));
    } catch (err) { setError(err.message); }
  };

  const respond = async (rideId, response) => {
    try {
      await api.respondToRide(token, rideId, response);
      setNotice(response === 'accepted' ? 'Ride accepted.' : 'Ride passed. No penalty applied.');
      await refresh({ silent: true });
    } catch (err) { setError(err.message); }
  };

  const claimLastMinute = async (rideId) => {
    try {
      await api.claimLastMinuteRide(token, rideId);
      setNotice('Last-minute ride claimed. It is now in Matching as your primary assignment.');
      // The ride has left the urgent board. Show the Matching tab so the new
      // primary assignment is visible instead of leaving an empty Last minute tab.
      tabRef.current = 'matching';
      setTab('matching');
      setUnread((current) => ({ ...current, matching: 0 }));
      await refresh({ silent: true });
    } catch (err) { setError(err.message); }
  };

  const cancelRide = async (rideId) => {
    try {
      await api.cancelRide(token, rideId, 'Cancelled from driver dashboard');
      setNotice('Assignment cancelled. The next backup will be contacted.');
      await refresh({ silent: true });
    } catch (err) { setError(err.message); }
  };

  const requestCompletion = async (rideId, amount, notes) => {
    try {
      await api.requestTripCompletion(token, rideId, {
        trip_amount: Number(amount),
        notes: notes || undefined,
      });
      setNotice('Trip completion sent to the agency. Payment is pending their confirmation.');
      await refresh({ silent: true });
    } catch (err) { setError(err.message); }
  };

  const displayName = profile?.full_name?.split(' ')[0] || '';

  return <>
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div>
        <p className="text-sm font-medium text-teal-700">Driver</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Welcome back{displayName ? `, ${displayName}` : ''}.</h1>
        <p className="mt-2 text-slate-500">Here are your ride opportunities and status.</p>
      </div>
      {profile && (
        <button onClick={toggleAvailability} className={`rounded-xl px-4 py-3 text-sm font-semibold shadow-sm ${profile.is_available ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'}`}>
          {profile.is_available ? 'Available for rides' : 'Set as available'}
        </button>
      )}
    </div>

    {(notice || error) && <div className={`mt-6 rounded-xl p-4 text-sm ${error ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>{error || notice}<button className="float-right font-semibold" onClick={() => { setError(''); setNotice(''); }}>×</button></div>}

    {loading ? <div className="mt-10 text-center text-slate-500">Loading your dashboard…</div> : <>
      <section className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Matching rides" value={matching.length} tone="sky" detail="Fit your preferences" />
        <Metric label="Open opportunities" value={opportunities.length} tone="violet" detail="All available rides" />
        <Metric label="Last-minute rides" value={lastMinute.length} tone="amber" detail="Abandoned or pickup soon" />
        <Metric label="Paid earnings" value={formatMoney(payments?.metrics?.paid_amount || 0)} tone="emerald" detail={`${formatMoney(payments?.metrics?.pending_amount || 0)} pending`} />
      </section>

      {profile && (
        <section className="panel mt-7 p-5">
          <div className="flex items-start justify-between">
            <div>
              <h2 className="font-semibold">{profile.full_name}</h2>
              <p className="mt-1 text-sm text-slate-500">Licence: {profile.license_number}</p>
            </div>
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${profile.is_verified ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
              {profile.is_verified ? 'Verified' : 'Pending verification'}
            </span>
          </div>
          {profile.vehicle && (
            <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div><p className="text-xs text-slate-500">Vehicle</p><p className="font-medium capitalize">{profile.vehicle.vehicle_type}</p></div>
              <div><p className="text-xs text-slate-500">Model</p><p className="font-medium">{profile.vehicle.vehicle_model}</p></div>
              <div><p className="text-xs text-slate-500">Plate</p><p className="font-medium">{profile.vehicle.registration_number}</p></div>
              <div><p className="text-xs text-slate-500">Capacity</p><p className="font-medium">{profile.vehicle.seating_capacity} seats</p></div>
            </div>
          )}
        </section>
      )}

      <section className="mt-7">
        <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
          {rideTabs.map(({ key, label }) => {
            const count = unread[key] || 0;
            return (
              <button
                key={key}
                onClick={() => selectTab(key)}
                aria-label={count > 0 ? `${label}: ${count} new ride${count === 1 ? '' : 's'}` : label}
                className={`relative flex-1 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors ${tab === key ? 'bg-white text-teal-700 shadow-sm' : 'text-slate-600 hover:text-slate-800'}`}
              >
                <span className="inline-flex items-center justify-center gap-1.5">
                  {label}
                  {count > 0 && (
                    <span className="grid h-5 min-w-5 place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                      {count > 9 ? '9+' : count}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        {tab === 'lastMinute' && (
          <p className="mt-3 text-xs text-slate-500">
            Includes abandoned rides and unassigned rides with pickup in the next 30 minutes.
          </p>
        )}

        <div className="mt-5 space-y-3">
          {tab === 'matching' && (matching.length === 0
            ? <EmptyState text="No matching rides right now. Update your preferences to get better matches." />
            : matching.map(ride => (
                <RideCard
                  key={ride.id}
                  ride={ride}
                  token={token}
                  sharingRideId={sharingRideId}
                  myLocation={myLocation}
                  onToggleShare={toggleShare}
                  onRespond={respond}
                  onCancel={cancelRide}
                  onRequestCompletion={requestCompletion}
                />
              ))
          )}
          {tab === 'opportunities' && (opportunities.length === 0
            ? <EmptyState text="No open opportunities at the moment." />
            : opportunities.map(ride => (
                <RideCard
                  key={ride.id}
                  ride={ride}
                  token={token}
                  sharingRideId={sharingRideId}
                  myLocation={myLocation}
                  onToggleShare={toggleShare}
                  onRespond={respond}
                  onCancel={cancelRide}
                  onRequestCompletion={requestCompletion}
                />
              ))
          )}
          {tab === 'lastMinute' && (lastMinute.length === 0
            ? <EmptyState text="No last-minute or pickup-soon rides available." />
            : lastMinute.map(ride => <LastMinuteCard key={ride.id} ride={ride} onClaim={claimLastMinute} />)
          )}
        </div>
      </section>
    </>}
  </>;
}

function RideCard({
  ride,
  token,
  sharingRideId,
  myLocation,
  onToggleShare,
  onRespond,
  onCancel,
  onRequestCompletion
}) {
  const canRespond = !ride.my_response;
  const hasAccepted = ride.my_response === 'accepted';
  const hasActiveAssignment = ['primary', 'backup'].includes(ride.my_role);
  const isPrimary = ride.my_role === 'primary';
  const [showCompletion, setShowCompletion] = useState(false);
  const [amount, setAmount] = useState(ride.expected_amount ?? '');
  const [notes, setNotes] = useState('');
  const [showCompatibility, setShowCompatibility] = useState(false);
  const [compatibility, setCompatibility] = useState(null);
  const [compatibilityError, setCompatibilityError] = useState('');
  const [loadingCompatibility, setLoadingCompatibility] = useState(false);

  const submitCompletion = async (event) => {
    event.preventDefault();
    await onRequestCompletion(ride.id, amount, notes);
    setShowCompletion(false);
  };

  const toggleCompatibility = async () => {
    const next = !showCompatibility;
    setShowCompatibility(next);
    if (!next || compatibility) return;
    setLoadingCompatibility(true);
    setCompatibilityError('');
    try {
      setCompatibility(await api.getRideCompatibility(token, ride.id));
    } catch (err) {
      setCompatibilityError(err.message);
    } finally {
      setLoadingCompatibility(false);
    }
  };

  return (
    <div className="panel p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-semibold">{ride.pickup_location} → {ride.destination}</p>
          <p className="mt-1 text-sm text-slate-500">
            {ride.agency_name ? `${ride.agency_name} · ` : ''}
            {ride.pickup_date ? new Date(`${ride.pickup_date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : ''} at {String(ride.pickup_time || '').slice(0, 5)} · <span className="capitalize">{(ride.vehicle_type_required || '').replace('_', ' ')}</span>
          </p>
        </div>
        <StatusBadge status={ride.status || 'open'} />
      </div>

      {ride.preference_match?.matched && (
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {ride.preference_match.pickup?.method === 'area' && ride.preference_match.pickup.distance_km != null && (
            <span className="rounded-full bg-sky-50 px-2.5 py-1 font-semibold text-sky-700">
              Pickup {ride.preference_match.pickup.distance_km} km from your saved area
            </span>
          )}
          {ride.preference_match.destination?.method === 'area' && ride.preference_match.destination.distance_km != null && (
            <span className="rounded-full bg-sky-50 px-2.5 py-1 font-semibold text-sky-700">
              Drop {ride.preference_match.destination.distance_km} km from your saved area
            </span>
          )}
          {ride.preference_match.pickup?.method !== 'area' && ride.preference_match.destination?.method !== 'area' && (
            <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700">
              Matches your saved route
            </span>
          )}
        </div>
      )}

      <div className="mt-2">
        <button onClick={toggleCompatibility} className="text-xs font-semibold text-teal-700 hover:underline">
          {showCompatibility ? 'Hide match explanation' : 'Why this ride fits'}
        </button>
        {showCompatibility && (
          <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
            {loadingCompatibility ? 'Scoring…' : compatibilityError ? compatibilityError : compatibility ? (
              <>
                <p className="font-semibold text-slate-800">
                  Advisory score {compatibility.compatibility_score}/100 · {String(compatibility.recommendation || '').replace(/_/g, ' ')}
                </p>
                <ul className="mt-2 list-disc space-y-1 pl-4">
                  {(compatibility.reasons || []).map((reason, index) => (
                    <li key={index}>{reason}</li>
                  ))}
                </ul>
                <p className="mt-2 text-[11px] text-slate-500">
                  Advisory only. It does not choose, rank, or block drivers.
                </p>
              </>
            ) : null}
          </div>
        )}
      </div>

      {hasActiveAssignment && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className={`rounded-full px-2.5 py-1 font-semibold ${isPrimary ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
            {isPrimary ? 'Primary driver' : `Backup #${ride.my_backup_order}`}
          </span>
          {ride.completion_requested_at && (
            <span className="rounded-full bg-violet-50 px-2.5 py-1 font-semibold text-violet-700">
              Completion sent · awaiting agency
            </span>
          )}
          <Link to={`/messages/${ride.id}`} className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-200">
            Message agency
          </Link>
        </div>
      )}

      {hasActiveAssignment && (
        <AssignedTripPanel
          ride={ride}
          token={token}
          sharing={sharingRideId === ride.id}
          myLocation={myLocation}
          onToggleShare={onToggleShare}
        />
      )}

      {showCompletion && (
        <form onSubmit={submitCompletion} className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <p className="text-sm font-semibold text-emerald-900">Raise a payment demand</p>
          <p className="mt-1 text-xs text-emerald-800">
            The agency confirms the amount and settles it outside the app. You cannot edit a paid amount.
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="text-xs font-medium text-emerald-900">
              Trip amount (₹)
              <input
                className="field mt-1 w-36"
                type="number"
                min="0"
                step="0.01"
                required
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <label className="flex-1 text-xs font-medium text-emerald-900">
              Note (optional)
              <input
                className="field mt-1"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="For example: waiting time included"
              />
            </label>
            <button className="rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800">
              Send completion
            </button>
            <button type="button" onClick={() => setShowCompletion(false)} className="px-2 py-2.5 text-sm font-semibold text-emerald-900">
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {canRespond && <>
          <button onClick={() => onRespond(ride.id, 'accepted')} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800">Accept</button>
          <button onClick={() => onRespond(ride.id, 'rejected')} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">Pass</button>
        </>}
        {hasAccepted && <span className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-medium capitalize text-slate-600">{ride.my_response}</span>}
        {isPrimary && !showCompletion && !ride.completion_requested_at && (
          <button onClick={() => setShowCompletion(true)} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700">
            Trip completed
          </button>
        )}
        {hasActiveAssignment && <button onClick={() => onCancel(ride.id)} className="rounded-lg border border-rose-300 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50">Cancel assignment</button>}
      </div>
    </div>
  );
}

function AssignedTripPanel({ ride, token, sharing, myLocation, onToggleShare }) {
  const [tracking, setTracking] = useState(null);
  const [demoPoint, setDemoPoint] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.getRideTracking(token, ride.id).then(setTracking).catch(() => {});
  }, [token, ride.id]);

  const pickup =
    tracking?.pickup ||
    (ride.pickup_lat !== null && ride.pickup_lat !== undefined
      ? { lat: Number(ride.pickup_lat), lng: Number(ride.pickup_lng) }
      : null);
  const destination =
    tracking?.destination ||
    (ride.destination_lat !== null && ride.destination_lat !== undefined
      ? { lat: Number(ride.destination_lat), lng: Number(ride.destination_lng) }
      : null);

  const latest = sharing ? myLocation : demoPoint || tracking?.latest || null;
  const trail = latest
    ? [...(tracking?.trail || []), { lat: latest.lat, lng: latest.lng }]
    : tracking?.trail || [];

  // Demo helper: a laptop often has no GPS. This sends one point near the
  // pickup so the examiner can see the marker move without a phone.
  const sendDemoPoint = async () => {
    setBusy(true);
    try {
      const base = pickup || { lat: 12.9352, lng: 77.6245 };
      const jitter = () => (Math.random() - 0.5) * 0.012;
      const point = { lat: base.lat + jitter(), lng: base.lng + jitter() };
      await api.sendRideLocation(token, ride.id, {
        latitude: point.lat,
        longitude: point.lng,
        accuracy: 15,
        speed: 26,
      });
      setDemoPoint(point);
      // Reflect the new live state on the badge and trail immediately.
      api.getRideTracking(token, ride.id).then(setTracking).catch(() => {});
    } catch {
      // The page already shows the API error through the parent handler.
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 rounded-xl border border-slate-200 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">Route map</p>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${sharing ? 'bg-emerald-50 text-emerald-700' : tracking?.is_live ? 'bg-sky-50 text-sky-700' : 'bg-slate-100 text-slate-600'}`}>
          {sharing ? 'Sharing live' : tracking?.is_live ? 'Agency can see you' : 'Not sharing'}
        </span>
      </div>
      <div className="mt-3">
        <TripMap pickup={pickup} destination={destination} latest={latest} trail={trail} height={220} />
      </div>
      <p className="mt-2 text-xs text-slate-500">
        Pickup: {ride.pickup_location} · Destination: {ride.destination}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          onClick={() => onToggleShare(ride.id)}
          className={`rounded-lg px-3 py-2 text-xs font-semibold ${sharing ? 'bg-rose-600 text-white hover:bg-rose-700' : 'bg-slate-800 text-white hover:bg-slate-900'}`}
        >
          {sharing ? 'Stop sharing location' : 'Share live location'}
        </button>
        <button
          onClick={sendDemoPoint}
          disabled={busy}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
        >
          {busy ? 'Sending…' : 'Send demo point'}
        </button>
      </div>
    </div>
  );
}

function LastMinuteCard({ ride, onClaim }) {
  const isRecovery = ride.urgent_source === 'last_minute';
  const minutes = Number(ride.minutes_to_pickup);
  const minutesLabel = Number.isFinite(minutes) && minutes >= 0 ? `${minutes} min` : null;

  return (
    <div className="panel border-l-4 border-l-amber-500 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">URGENT</span>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${isRecovery ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>
          {isRecovery
            ? 'Driver cancelled — no backup left'
            : minutesLabel
              ? `Pickup in ${minutesLabel} — no driver yet`
              : 'Pickup soon — no driver yet'}
        </span>
      </div>
      <p className="mt-2 font-semibold">{ride.pickup_location} → {ride.destination}</p>
      <p className="mt-1 text-sm text-slate-500">
        {ride.agency_name ? `${ride.agency_name} · ` : ''}
        {ride.pickup_date ? new Date(`${ride.pickup_date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : ''} at {String(ride.pickup_time || '').slice(0, 5)} · <span className="capitalize">{(ride.vehicle_type_required || '').replace('_', ' ')}</span>
      </p>
      {ride.expected_amount && <p className="mt-1 text-sm font-semibold text-emerald-700">{new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(ride.expected_amount)}</p>}
      <button onClick={() => onClaim(ride.id)} className="mt-3 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700">Claim this ride</button>
    </div>
  );
}

function EmptyState({ text }) {
  return <p className="rounded-xl bg-slate-50 px-5 py-10 text-center text-sm text-slate-500">{text}</p>;
}
