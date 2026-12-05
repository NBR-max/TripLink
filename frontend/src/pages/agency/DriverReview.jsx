import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useRealtime } from '../../lib/realtime';

export default function DriverReview() {
  const { session } = useAuth();
  const { subscribe } = useRealtime();
  const token = session?.token;
  const [searchParams] = useSearchParams();
  const focusId = searchParams.get('focus');
  const [drivers, setDrivers] = useState([]);
  const [selected, setSelected] = useState(null);
  const [profile, setProfile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const previewUrl = useRef(null);

  const loadDrivers = async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try { setDrivers(await api.getDriversForReview(token)); }
    catch (err) { setError(err.message); }
    finally { if (!silent) setLoading(false); }
  };

  useEffect(() => { if (token) loadDrivers(); }, [token]);

  const closePreview = () => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = null;
    setPreview(null);
  };

  useEffect(() => () => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
  }, []);

  // A driver may upload a new file while this page is open.
  useEffect(
    () =>
      subscribe('verification:update', () => {
        loadDrivers({ silent: true });
        if (selected) {
          api.getDriverForReview(token, selected.id).then(setProfile).catch(() => {});
        }
      }),
    [token, selected?.id]
  );

  const open = async (driver) => {
    setError(''); setSelected(driver); setProfile(null); setNotes('');
    closePreview();
    try { setProfile(await api.getDriverForReview(token, driver.id)); }
    catch (err) { setError(err.message); }
  };

  // Deep link from the dashboard verification queue.
  useEffect(() => {
    if (!focusId || !drivers.length || selected) return;
    const target = drivers.find((driver) => String(driver.id) === String(focusId));
    if (target) open(target);
  }, [drivers, focusId]);

  const openDocument = async (document) => {
    try {
      const url = await api.downloadDocument(token, document.id);
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = url;
      setPreview({ url, name: document.document_type });
    } catch (err) { setError(err.message); }
  };

  const statusLabel = (status) =>
    status === 'approved' ? 'Approved by you'
      : status === 'rejected' ? 'Rejected by you'
        : status === 'pending' ? 'Awaiting your review'
          : 'Not reviewed by you';

  const formatDate = (value) => {
    if (!value) return '—';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return String(value);
    return parsed.toLocaleDateString(undefined, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  const daysUntil = (value) => {
    if (!value) return null;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    return Math.ceil((parsed.getTime() - Date.now()) / 86400000);
  };

  const expiryTone = (days) => {
    if (days === null) return 'bg-slate-100 text-slate-600';
    if (days < 0) return 'bg-rose-50 text-rose-700';
    if (days <= 30) return 'bg-amber-50 text-amber-700';
    return 'bg-emerald-50 text-emerald-700';
  };

  const review = async (status) => {
    if (!selected) return;
    setSaving(true);
    try {
      await api.reviewDriver(token, selected.id, status, notes);
      setSelected(null); setProfile(null); setNotes('');
      closePreview();
      await loadDrivers();
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  return <>
    <div>
      <p className="text-sm font-medium text-teal-700">Driver management</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">Driver verification</h1>
      <p className="mt-2 text-slate-500">Documents are shared, but each agency decides independently. Your decision affects only your rides.</p>
    </div>

    {error && <div className="mt-4 rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{error}<button className="float-right font-semibold" onClick={() => setError('')}>×</button></div>}

    {loading ? <div className="mt-10 text-center text-slate-500">Loading drivers…</div> : (
      <section className="panel mt-7 overflow-hidden">
        <div className="grid lg:grid-cols-[0.9fr_1.1fr]">
          <div className="divide-y divide-slate-100">
            {drivers.length === 0 ? (
              <p className="p-5 text-sm text-slate-500">No driver profiles are available for review.</p>
            ) : (
              drivers.map(driver => (
                <button key={driver.id} onClick={() => open(driver)} className={`block w-full px-5 py-4 text-left hover:bg-slate-50 ${selected?.id === driver.id ? 'bg-teal-50' : ''}`}>
                  <div className="flex justify-between gap-3">
                    <span className="font-medium">{driver.full_name}</span>
                    <span className={driver.my_status === 'approved' ? 'text-emerald-700' : driver.my_status === 'rejected' ? 'text-rose-700' : 'text-amber-700'}>
                      {statusLabel(driver.my_status)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {driver.document_count || 0} document(s) · approved by {driver.approved_agency_count || 0} agency(ies)
                  </p>
                </button>
              ))
            )}
          </div>

          <div className="border-t border-slate-100 p-5 lg:border-l lg:border-t-0">
            {!selected ? (
              <p className="text-sm text-slate-500">Choose a driver to view their uploaded documents.</p>
            ) : !profile ? (
              <p className="text-sm text-slate-500">Loading documents…</p>
            ) : <>
              <h3 className="font-semibold">{profile.full_name}</h3>
              <p className="mt-1 text-sm text-slate-500">Licence no. {profile.license_number || '—'}</p>
              <p className="mt-1 text-xs font-medium text-slate-500">{statusLabel(profile.my_verification?.status)}</p>
              <p className="mt-2 text-xs text-slate-500">
                OCR fields are advisory. Check them against the file before approving.
              </p>
              <div className="mt-4 space-y-2">
                {profile.documents.map(doc => {
                  const days = daysUntil(doc.extracted_expiry_date);
                  const scanned = doc.ocr_status === 'processed' || doc.ocr_status === 'confirmed';
                  return (
                    <div key={doc.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <button onClick={() => openDocument(doc)} className="text-left text-teal-700 hover:underline">
                          <span className="capitalize">{doc.document_type.replace('_', ' ')}</span>
                          <span className="ml-2 text-xs capitalize text-slate-500">{doc.verification_status}</span>
                        </button>
                        <button onClick={() => openDocument(doc)} className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200">
                          Preview
                        </button>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        {scanned ? (
                          <>
                            {doc.extracted_document_number && (
                              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-slate-700">
                                {doc.extracted_document_number}
                              </span>
                            )}
                            {doc.extracted_expiry_date && (
                              <span className={`rounded-full px-2 py-0.5 font-semibold ${expiryTone(days)}`}>
                                Expiry {formatDate(doc.extracted_expiry_date)}
                              </span>
                            )}
                            {doc.ocr_confidence != null && (
                              <span className="text-slate-400">
                                OCR {Math.round(Number(doc.ocr_confidence))}%
                              </span>
                            )}
                            {doc.ocr_status === 'confirmed' && (
                              <span className="text-emerald-700">Confirmed by driver</span>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-500">
                            {doc.ocr_status === 'pending'
                              ? 'Scanning…'
                              : doc.ocr_status === 'unavailable'
                                ? 'OCR unavailable for this file'
                                : doc.ocr_status === 'failed'
                                  ? 'OCR could not read this file'
                                  : 'No scan available'}
                          </span>
                        )}
                      </div>

                      {scanned && !doc.extracted_document_number && !doc.extracted_expiry_date && (
                        <p className="mt-1 text-xs text-slate-500">
                          Text was read, but no document number or expiry date was detected.
                        </p>
                      )}

                      {days !== null && days <= 30 && (
                        <p className="mt-1 text-xs font-medium text-amber-700">
                          This document is expired or expires soon. Check it before approving.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {preview && (
                <div className="mt-4">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Preview · {preview.name.replace('_', ' ')}
                    </p>
                    <div className="flex gap-2">
                      <button onClick={() => window.open(preview.url, '_blank', 'noopener,noreferrer')} className="text-xs font-semibold text-teal-700">Open ↗</button>
                      <button onClick={closePreview} className="text-xs font-semibold text-slate-500">Close</button>
                    </div>
                  </div>
                  <iframe
                    src={preview.url}
                    title="Driver document preview"
                    className="mt-2 h-80 w-full rounded-lg border border-slate-200 bg-slate-50"
                  />
                </div>
              )}
              <label className="mt-4 block">
                <span className="field-label">Review note (optional)</span>
                <textarea className="field min-h-20" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Optional reason or confirmation" />
              </label>
              <div className="mt-4 flex gap-3">
                <button disabled={saving} onClick={() => review('approved')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">Approve driver</button>
                <button disabled={saving} onClick={() => review('rejected')} className="rounded-lg border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-700 disabled:opacity-60">Reject</button>
              </div>
            </>}
          </div>
        </div>
      </section>
    )}
  </>;
}
