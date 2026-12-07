import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import FormField from '../../components/FormField';
import { prepareDocument } from '../../lib/document-file';

const vehicleTypes = ['sedan', 'suv', 'hatchback', 'van', 'mini_bus'];
const currentYear = new Date().getFullYear();

// An agency cannot approve a driver until both of these files exist.
const compulsoryDocumentTypes = [
  { value: 'driving_license', label: 'Driving licence' },
  { value: 'vehicle_registration', label: 'Vehicle registration (RC)' },
];

const optionalDocumentTypes = [
  { value: 'insurance', label: 'Insurance certificate' },
  { value: 'identity_proof', label: 'Identity proof' },
];

const emptyVehicle = {
  vehicle_type: 'sedan',
  vehicle_make: '',
  vehicle_model: '',
  vehicle_year: currentYear,
  registration_number: '',
  seating_capacity: 4,
  license_number: '',
};

// One upload block per document type. Keeping a file choice and button per
// block means a driver can upload the licence and the RC in the same visit
// instead of switching a dropdown between uploads.
function DocumentUploadBlock({ token, type, label, required, document, formatDate, onUploaded }) {
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  const upload = async (event) => {
    event.preventDefault();
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      // Phones often send large camera photos; shrink them before the base64
      // upload so a normal document photo stays well under the 8 MB limit.
      const prepared = await prepareDocument(file);
      if (!['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'].includes(prepared.type)) {
        throw new Error(
          'This image format is not supported. Use JPG, PNG, or PDF — on an iPhone choose “Most Compatible” in Camera settings.'
        );
      }

      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(prepared);
      });

      const uploaded = await api.uploadDriverDocument(token, {
        document_type: type,
        file_name: prepared.name,
        mime_type: prepared.type,
        file_data: base64,
      });

      setFile(null);
      if (inputRef.current) inputRef.current.value = '';
      onUploaded(uploaded);
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  };

  const status = document?.verification_status;
  const badge = !document
    ? required
      ? { text: 'Not uploaded', tone: 'bg-rose-50 text-rose-700' }
      : { text: 'Optional', tone: 'bg-slate-100 text-slate-600' }
    : status === 'verified'
      ? { text: 'Verified', tone: 'bg-emerald-50 text-emerald-700' }
      : status === 'rejected'
        ? { text: 'Rejected', tone: 'bg-rose-50 text-rose-700' }
        : { text: 'Pending review', tone: 'bg-amber-50 text-amber-700' };

  return (
    <div
      className={`rounded-xl border p-4 ${
        required && !document ? 'border-rose-200 bg-rose-50/30' : 'border-slate-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">
          {label}
          {required && <span className="ml-1 text-rose-600" aria-hidden="true">*</span>}
        </p>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${badge.tone}`}>
          {badge.text}
        </span>
      </div>

      {document ? (
        <p className="mt-1 text-xs text-slate-500">
          Uploaded {formatDate(document.uploaded_at)}
          {document.review_notes ? ` · ${document.review_notes}` : ''}
        </p>
      ) : (
        <p className="mt-1 text-xs text-slate-500">
          {required
            ? 'Required — an agency cannot approve you until this is uploaded.'
            : 'Optional supporting document.'}
        </p>
      )}

      {document?.extracted_document_number || document?.extracted_expiry_date ? (
        <p className="mt-1 text-xs text-slate-500">
          {document.extracted_document_number || 'No number detected'}
          {document.extracted_expiry_date
            ? ` · expires ${formatDate(document.extracted_expiry_date)}`
            : ''}
        </p>
      ) : null}

      <form onSubmit={upload} className="mt-3 space-y-2">
        <input
          ref={inputRef}
          className="field"
          type="file"
          accept="application/pdf,image/*"
          aria-label={`${label} file`}
          onChange={(e) => setFile(e.target.files?.[0] || null)}
        />
        <button
          disabled={uploading || !file}
          className="w-full rounded-xl border border-teal-700 px-4 py-2 text-sm font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-60"
        >
          {uploading
            ? 'Uploading…'
            : `${document ? 'Re-upload' : 'Upload'} ${label.charAt(0).toLowerCase()}${label.slice(1)}`}
        </button>
      </form>

      {error && <p className="mt-2 text-xs text-rose-600">{error}</p>}
    </div>
  );
}


export default function Verification() {
  const { session } = useAuth();
  const token = session?.token;
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [vehicleForm, setVehicleForm] = useState(emptyVehicle);
  const [savingVehicle, setSavingVehicle] = useState(false);
  const [editingDocId, setEditingDocId] = useState(null);
  const [ocrDraft, setOcrDraft] = useState({ document_number: '', expiry_date: '' });
  const [ocrBusyId, setOcrBusyId] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      const data = await api.getDriverProfile(token);
      setProfile(data);
      if (data.vehicle) {
        setVehicleForm({
          vehicle_type: data.vehicle.vehicle_type || 'sedan',
          vehicle_make: data.vehicle.vehicle_make || '',
          vehicle_model: data.vehicle.vehicle_model || '',
          vehicle_year: data.vehicle.vehicle_year || currentYear,
          registration_number: data.vehicle.registration_number || '',
          seating_capacity: data.vehicle.seating_capacity || 4,
          license_number: data.license_number || '',
        });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token) load();
  }, [token]);

  const saveVehicle = async (event) => {
    event.preventDefault();
    setSavingVehicle(true);
    setError('');
    try {
      await api.saveVehicle(token, {
        ...vehicleForm,
        vehicle_year: Number(vehicleForm.vehicle_year),
        seating_capacity: Number(vehicleForm.seating_capacity),
      });
      setNotice('Vehicle details saved.');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingVehicle(false);
    }
  };

  const handleDocumentUploaded = async (uploaded) => {
    const scan = uploaded?.ocr;
    setNotice(
      scan?.status === 'processed'
        ? 'Document uploaded and scanned. Please check the detected details.'
        : 'Document uploaded. Every agency must review the new file again.'
    );
    await load();
  };

  const openDocument = async (documentId) => {
    try {
      const url = await api.downloadDocument(token, documentId);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(err.message);
    }
  };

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

  const expiryBadge = (doc) => {
    if (!doc.extracted_expiry_date) return null;
    const expiry = new Date(doc.extracted_expiry_date);
    if (Number.isNaN(expiry.getTime())) return null;
    const days = Math.ceil((expiry.getTime() - Date.now()) / 86400000);
    const tone =
      days < 0
        ? 'bg-rose-50 text-rose-700'
        : days <= 30
          ? 'bg-amber-50 text-amber-700'
          : 'bg-emerald-50 text-emerald-700';
    const label =
      days < 0
        ? `Expired ${Math.abs(days)}d ago`
        : days === 0
          ? 'Expires today'
          : days <= 90
            ? `Expires in ${days}d`
            : `Expires ${formatDate(doc.extracted_expiry_date)}`;
    return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{label}</span>;
  };

  const startCorrection = (doc) => {
    setEditingDocId(doc.id);
    setOcrDraft({
      document_number: doc.extracted_document_number || '',
      expiry_date: doc.extracted_expiry_date ? String(doc.extracted_expiry_date).slice(0, 10) : '',
    });
  };

  const saveCorrection = async (documentId) => {
    setOcrBusyId(documentId);
    setError('');
    try {
      await api.confirmDocumentOcr(token, documentId, {
        document_number: ocrDraft.document_number,
        expiry_date: ocrDraft.expiry_date || null,
      });
      setNotice('Document details confirmed.');
      setEditingDocId(null);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setOcrBusyId(null);
    }
  };

  const rescanDocument = async (documentId) => {
    setOcrBusyId(documentId);
    setError('');
    try {
      const result = await api.reprocessDocumentOcr(token, documentId);
      setNotice(
        result?.status === 'processed'
          ? 'Document re-scanned. Please check the detected details.'
          : 'Scan is still unavailable. You can enter the details manually.'
      );
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setOcrBusyId(null);
    }
  };

  if (loading) {
    return <div className="mt-10 text-center text-slate-500">Loading profile…</div>;
  }

  const documents = profile?.documents || [];
  const approvals = profile?.agency_approvals || [];
  const documentsByType = Object.fromEntries(
    documents.map((document) => [document.document_type, document])
  );
  const compulsoryUploaded = compulsoryDocumentTypes.filter(
    ({ value }) => documentsByType[value]
  ).length;
  const expiringDocs = documents.filter((doc) => {
    if (!doc.extracted_expiry_date) return false;
    const days = (new Date(doc.extracted_expiry_date).getTime() - Date.now()) / 86400000;
    return days <= 30;
  });

  return (
    <>
      <div>
        <p className="text-sm font-medium text-teal-700">Account</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Verification</h1>
        <p className="mt-2 text-slate-500">
          Documents are shared once. Each agency approves you separately, and only
          approved agencies appear in your Matching list.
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

      <div className="mt-7 grid gap-7 lg:grid-cols-2">
        <section className="panel p-6">
          <h2 className="text-lg font-semibold">Vehicle details</h2>
          <p className="mt-1 text-sm text-slate-500">
            A larger vehicle may serve a smaller requirement. Seats must cover the employee count.
          </p>
          <form onSubmit={saveVehicle} className="mt-5 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Vehicle type">
                <select
                  className="field capitalize"
                  value={vehicleForm.vehicle_type}
                  onChange={(e) => setVehicleForm({ ...vehicleForm, vehicle_type: e.target.value })}
                >
                  {vehicleTypes.map((type) => (
                    <option key={type} value={type}>{type.replace('_', ' ')}</option>
                  ))}
                </select>
              </FormField>
              <FormField label="Seating capacity">
                <input
                  className="field"
                  type="number"
                  min="1"
                  max="50"
                  required
                  value={vehicleForm.seating_capacity}
                  onChange={(e) => setVehicleForm({ ...vehicleForm, seating_capacity: e.target.value })}
                />
              </FormField>
              <FormField label="Make">
                <input
                  className="field"
                  required
                  value={vehicleForm.vehicle_make}
                  onChange={(e) => setVehicleForm({ ...vehicleForm, vehicle_make: e.target.value })}
                  placeholder="Maruti Suzuki"
                />
              </FormField>
              <FormField label="Model">
                <input
                  className="field"
                  required
                  value={vehicleForm.vehicle_model}
                  onChange={(e) => setVehicleForm({ ...vehicleForm, vehicle_model: e.target.value })}
                  placeholder="Dzire"
                />
              </FormField>
              <FormField label="Year">
                <input
                  className="field"
                  type="number"
                  min="1990"
                  max={currentYear + 1}
                  required
                  value={vehicleForm.vehicle_year}
                  onChange={(e) => setVehicleForm({ ...vehicleForm, vehicle_year: e.target.value })}
                />
              </FormField>
              <FormField label="Registration number">
                <input
                  className="field"
                  required
                  value={vehicleForm.registration_number}
                  onChange={(e) => setVehicleForm({ ...vehicleForm, registration_number: e.target.value })}
                  placeholder="KA01AB1234"
                />
              </FormField>
            </div>
            <FormField label="Driving licence number">
              <input
                className="field"
                value={vehicleForm.license_number}
                onChange={(e) => setVehicleForm({ ...vehicleForm, license_number: e.target.value })}
                placeholder="KA0120180001234"
              />
            </FormField>
            <button
              disabled={savingVehicle}
              className="w-full rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {savingVehicle ? 'Saving…' : 'Save vehicle'}
            </button>
          </form>
        </section>

        <section className="space-y-5">
          <div className="panel p-6">
            <h2 className="text-lg font-semibold">Upload documents</h2>
            <p className="mt-1 text-sm text-slate-500">
              Both compulsory documents are needed before an agency can approve you.
              Insurance and identity proof are optional. Re-uploading any file resets
              every agency’s decision to pending, because they approved the old file.
            </p>

            <div
              className={`mt-4 rounded-lg p-3 text-sm ${
                compulsoryUploaded === compulsoryDocumentTypes.length
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-800'
              }`}
            >
              {compulsoryUploaded === compulsoryDocumentTypes.length
                ? 'Both compulsory documents are uploaded. Each agency still reviews them separately.'
                : `${compulsoryUploaded} of ${compulsoryDocumentTypes.length} compulsory documents uploaded.`}
            </div>

            <div className="mt-4 space-y-3">
              {compulsoryDocumentTypes.map(({ value, label }) => (
                <DocumentUploadBlock
                  key={value}
                  token={token}
                  type={value}
                  label={label}
                  required
                  document={documentsByType[value]}
                  formatDate={formatDate}
                  onUploaded={handleDocumentUploaded}
                />
              ))}
            </div>

            <div className="mt-6 border-t border-slate-200 pt-4">
              <p className="text-sm font-semibold text-slate-700">Optional documents</p>
              <p className="mt-1 text-xs text-slate-500">
                These do not block approval, but an agency may ask for them.
              </p>
              <div className="mt-3 space-y-3">
                {optionalDocumentTypes.map(({ value, label }) => (
                  <DocumentUploadBlock
                    key={value}
                    token={token}
                    type={value}
                    label={label}
                    document={documentsByType[value]}
                    formatDate={formatDate}
                    onUploaded={handleDocumentUploaded}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="panel p-6">
            <h2 className="text-lg font-semibold">Uploaded documents</h2>
            {expiringDocs.length > 0 && (
              <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                <p className="font-semibold">
                  {expiringDocs.length} document(s) need attention
                </p>
                <p className="mt-1 text-xs">
                  {expiringDocs
                    .map(
                      (doc) =>
                        `${doc.document_type.replace('_', ' ')} (${formatDate(doc.extracted_expiry_date)})`
                    )
                    .join(' · ')}
                </p>
              </div>
            )}
            {documents.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No documents uploaded yet.</p>
            ) : (
              <div className="mt-3 space-y-3">
                {documents.map((doc) => (
                  <div key={doc.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        onClick={() => openDocument(doc.id)}
                        className="text-left font-medium capitalize text-teal-700 hover:underline"
                      >
                        {doc.document_type.replace('_', ' ')}
                      </button>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                          doc.verification_status === 'verified'
                            ? 'bg-emerald-50 text-emerald-700'
                            : doc.verification_status === 'rejected'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {doc.verification_status}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      {doc.ocr_status === 'processed' || doc.ocr_status === 'confirmed' ? (
                        <>
                          {doc.extracted_document_number && (
                            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-slate-700">
                              {doc.extracted_document_number}
                            </span>
                          )}
                          {expiryBadge(doc)}
                          {doc.ocr_confidence != null && (
                            <span className="text-slate-400">
                              OCR {Math.round(Number(doc.ocr_confidence))}%
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-slate-500">
                          {doc.ocr_status === 'pending' ? 'Scanning…' : 'Scan unavailable'}
                        </span>
                      )}

                      {(doc.ocr_status !== 'processed' && doc.ocr_status !== 'confirmed') && (
                        <button
                          type="button"
                          onClick={() => rescanDocument(doc.id)}
                          disabled={ocrBusyId === doc.id}
                          className="font-semibold text-teal-700 disabled:opacity-60"
                        >
                          {ocrBusyId === doc.id
                            ? 'Scanning…'
                            : doc.ocr_status === 'pending'
                              ? 'Scan now'
                              : 'Re-scan'}
                        </button>
                      )}

                      {(doc.ocr_status === 'processed' || doc.ocr_status === 'confirmed') && (
                        <button
                          type="button"
                          onClick={() => startCorrection(doc)}
                          className="font-semibold text-teal-700"
                        >
                          Correct
                        </button>
                      )}
                    </div>

                    {doc.ocr_status === 'confirmed' && (
                      <p className="mt-1 text-xs text-emerald-700">
                        Details confirmed by you.
                      </p>
                    )}

                    {editingDocId === doc.id && (
                      <div className="mt-3 grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
                        <label className="text-xs font-medium text-slate-600">
                          Document number
                          <input
                            className="field mt-1"
                            value={ocrDraft.document_number}
                            onChange={(e) =>
                              setOcrDraft({ ...ocrDraft, document_number: e.target.value })
                            }
                            placeholder="KA0120180001234"
                          />
                        </label>
                        <label className="text-xs font-medium text-slate-600">
                          Expiry date
                          <input
                            className="field mt-1"
                            type="date"
                            value={ocrDraft.expiry_date}
                            onChange={(e) =>
                              setOcrDraft({ ...ocrDraft, expiry_date: e.target.value })
                            }
                          />
                        </label>
                        <div className="flex gap-2 sm:col-span-2">
                          <button
                            type="button"
                            disabled={ocrBusyId === doc.id}
                            onClick={() => saveCorrection(doc.id)}
                            className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                          >
                            {ocrBusyId === doc.id ? 'Saving…' : 'Save details'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingDocId(null)}
                            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="panel p-6">
            <h2 className="text-lg font-semibold">Agency decisions</h2>
            {approvals.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No agency has reviewed you yet.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {approvals.map((approval) => (
                  <div key={approval.agency_id} className="flex items-center justify-between rounded-lg border border-slate-200 p-3 text-sm">
                    <span className="font-medium">{approval.company_name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        approval.status === 'approved'
                          ? 'bg-emerald-50 text-emerald-700'
                          : approval.status === 'rejected'
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {approval.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
