import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import FormField from '../../components/FormField';

const vehicleTypes = ['sedan', 'suv', 'hatchback', 'van', 'mini_bus'];
const shiftOptions = ['morning', 'afternoon', 'evening', 'night', 'any'];
const shiftLabel = (value) => (value === 'any' ? 'Any shift' : `${value} shift`);

export default function Preferences() {
  const { session } = useAuth();
  const token = session?.token;
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [form, setForm] = useState({ preferred_pickup_location: '', preferred_destination: '', preferred_shift: 'morning', max_distance_km: '', match_radius_km: 10 });

  const load = async () => {
    setLoading(true);
    try { setProfile(await api.getDriverProfile(token)); }
    catch (err) { setError(err.message); }
    finally { setLoading(false); }
  };

  useEffect(() => { if (token) load(); }, [token]);

  const addPreference = async (e) => {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      const result = await api.addDriverPreference(token, {
        ...form,
        max_distance_km: form.max_distance_km ? Number(form.max_distance_km) : null,
        match_radius_km: Number(form.match_radius_km) || 10,
      });
      setNotice(result?.geocoded
        ? `Preference added. Area matching is on: a ride within ${form.match_radius_km || 10} km of your saved places will notify you, even if the words differ.`
        : 'Preference added. The address could not be located, so only text matching is active. Use “Refresh area matching” to retry.');
      setShowForm(false);
      setForm({ preferred_pickup_location: '', preferred_destination: '', preferred_shift: 'morning', max_distance_km: '', match_radius_km: 10 });
      await load();
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  const refreshGeocodes = async () => {
    setRefreshing(true); setError(''); setNotice('');
    try {
      const result = await api.geocodeDriverPreferences(token, true);
      setNotice(result?.geocoded > 0
        ? `Area matching refreshed for ${result.geocoded} of ${result.total} preference(s).`
        : 'No saved address could be located. Check the spelling or try again when online.');
      await load();
    } catch (err) { setError(err.message); }
    finally { setRefreshing(false); }
  };

  const deletePreference = async (id) => {
    try {
      await api.deleteDriverPreference(token, id);
      setNotice('Preference removed.');
      await load();
    } catch (err) { setError(err.message); }
  };

  const preferences = profile?.preferences || [];

  return <>
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div>
        <p className="text-sm font-medium text-teal-700">Preferences</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Route preferences</h1>
      </div>
      <div className="flex flex-wrap gap-2">
        <button onClick={refreshGeocodes} disabled={refreshing} className="rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
          {refreshing ? 'Locating…' : 'Refresh area matching'}
        </button>
        <button onClick={() => setShowForm(true)} className="rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-teal-800">+ Add preference</button>
      </div>
    </div>

    {(notice || error) && <div className={`mt-4 rounded-xl p-4 text-sm ${error ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>{error || notice}<button className="float-right font-semibold" onClick={() => { setError(''); setNotice(''); }}>×</button></div>}

    {loading ? <div className="mt-10 text-center text-slate-500">Loading preferences…</div> : (
      <section className="mt-7 space-y-4">
        {preferences.length === 0 ? (
          <div className="panel px-5 py-16 text-center">
            <p className="font-medium">No preferences set</p>
            <p className="mt-1 text-sm text-slate-500">Add your first route preference to start receiving matched rides.</p>
            <button onClick={() => setShowForm(true)} className="mt-4 text-sm font-semibold text-teal-700">Add preference →</button>
          </div>
        ) : (
          preferences.map(pref => (
            <div key={pref.id} className="panel flex items-start justify-between gap-4 p-5">
              <div>
                <p className="font-semibold">{pref.preferred_pickup_location} → {pref.preferred_destination}</p>
                <div className="mt-2 flex flex-wrap gap-2 text-sm">
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium capitalize text-slate-600">{shiftLabel(pref.preferred_shift)}</span>
                  {pref.max_distance_km && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">Max {pref.max_distance_km} km</span>}
                  {(pref.preferred_pickup_lat != null || pref.preferred_destination_lat != null) ? (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                      Area matching · within {pref.match_radius_km || 10} km
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">
                      Text matching only · address not located
                    </span>
                  )}
                </div>
              </div>
              <button onClick={() => deletePreference(pref.id)} className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600" title="Remove preference">×</button>
            </div>
          ))
        )}
      </section>
    )}

    {showForm && (
      <div className="fixed inset-0 z-40 overflow-y-auto bg-slate-950/40 p-4">
        <div className="mx-auto my-10 max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
          <div className="flex items-start justify-between">
            <div><h2 className="text-xl font-semibold">Add route preference</h2><p className="mt-1 text-sm text-slate-500">Rides matching this preference will appear first.</p></div>
            <button onClick={() => setShowForm(false)} className="rounded-lg p-2 text-xl text-slate-500 hover:bg-slate-100">×</button>
          </div>
          <form onSubmit={addPreference} className="mt-5 space-y-4">
            <FormField label="Preferred pickup location"><input className="field" required value={form.preferred_pickup_location} onChange={e => setForm({ ...form, preferred_pickup_location: e.target.value })} /></FormField>
            <FormField label="Preferred destination"><input className="field" required value={form.preferred_destination} onChange={e => setForm({ ...form, preferred_destination: e.target.value })} /></FormField>
            <FormField label="Preferred shift">
              <select className="field capitalize" value={form.preferred_shift} onChange={e => setForm({ ...form, preferred_shift: e.target.value })}>
                {shiftOptions.map(s => <option key={s} value={s}>{shiftLabel(s)}</option>)}
              </select>
              <p className="mt-1 text-xs text-slate-500">
                Choose “Any shift” to receive ride opportunities in every time window.
              </p>
            </FormField>
            <FormField label="Max distance (km, optional)"><input className="field" type="number" min="1" value={form.max_distance_km} onChange={e => setForm({ ...form, max_distance_km: e.target.value })} /></FormField>
            <FormField label="Area match radius (km)">
              <input className="field" type="number" min="1" max="50" value={form.match_radius_km} onChange={e => setForm({ ...form, match_radius_km: e.target.value })} />
              <p className="mt-1 text-xs text-slate-500">
                A ride within this distance of your saved pickup or destination counts as a match, even when the place names differ. Default 10 km.
              </p>
            </FormField>
            <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
              <button type="button" onClick={() => setShowForm(false)} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
              <button disabled={saving} className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">{saving ? 'Adding…' : 'Add preference'}</button>
            </div>
          </form>
        </div>
      </div>
    )}
  </>;
}
