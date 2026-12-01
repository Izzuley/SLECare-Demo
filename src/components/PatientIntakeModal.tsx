import { useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload, UserPlus, X } from "lucide-react";

import {
  addCohortPatient,
  cohortImportTemplateUrl,
  commitCohortImport,
  IntakeApiError,
  previewCohortImport,
} from "../services/api";
import type { CohortImportPreview, DashboardPayload, IntakeFieldError } from "../types";

type IntakeTab = "single" | "bulk";

const initialForm: Record<string, string> = {
  patient_reference: "",
  active_ln_year: "",
  ln_class: "",
  age_at_induction: "",
  remission_12_months: "Unknown",
  ckd_24_months: "Unknown",
  relapse_24_months: "Unknown",
  proteinuria_baseline: "",
  proteinuria_3_months: "",
  proteinuria_6_months: "",
  proteinuria_12_months: "",
  proteinuria_18_months: "",
  proteinuria_24_months: "",
  creatinine_baseline: "",
  creatinine_24_months: "",
};

const fieldLabels: Record<string, string> = {
  patient_reference: "Patient reference",
  active_ln_year: "Active-LN year",
  ln_class: "LN class",
  age_at_induction: "Age at induction",
  remission_12_months: "Remission at 12 months",
  ckd_24_months: "CKD at 24 months",
  relapse_24_months: "Relapse within 24 months",
  proteinuria_baseline: "Baseline proteinuria",
  proteinuria_3_months: "Proteinuria at 3 months",
  proteinuria_6_months: "Proteinuria at 6 months",
  proteinuria_12_months: "Proteinuria at 12 months",
  proteinuria_18_months: "Proteinuria at 18 months",
  proteinuria_24_months: "Proteinuria at 24 months",
  creatinine_baseline: "Baseline creatinine",
  creatinine_24_months: "Creatinine at 24 months",
};

function FieldError({ field, errors }: { field: string; errors: IntakeFieldError[] }) {
  const error = errors.find((item) => item.field === field);
  return error ? <p className="mt-1 text-xs font-medium text-rose-700">{error.message}</p> : null;
}

function OutcomeSelect({
  field,
  label,
  value,
  onChange,
}: {
  field: string;
  label: string;
  value: string;
  onChange: (field: string, value: string) => void;
}) {
  return (
    <label>
      <span className="label normal-case tracking-normal">{label}</span>
      <select className="input mt-1.5" value={value} onChange={(event) => onChange(field, event.target.value)}>
        <option>Unknown</option><option>Yes</option><option>No</option>
      </select>
    </label>
  );
}

export function PatientIntakeModal({
  open,
  onClose,
  onDashboardUpdate,
}: {
  open: boolean;
  onClose: () => void;
  onDashboardUpdate: (dashboard: DashboardPayload) => void;
}) {
  const [tab, setTab] = useState<IntakeTab>("single");
  const [form, setForm] = useState(initialForm);
  const [fieldErrors, setFieldErrors] = useState<IntakeFieldError[]>([]);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<CohortImportPreview | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [busy, onClose, open]);

  const previewErrors = useMemo(() => preview?.errors.slice(0, 8) ?? [], [preview]);
  if (!open) return null;

  function updateForm(field: string, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => current.filter((item) => item.field !== field));
    setError("");
    setSuccess("");
  }

  function handleError(caught: unknown) {
    if (caught instanceof IntakeApiError) {
      setFieldErrors(caught.errors);
      setError(caught.message);
    } else {
      setError(caught instanceof Error ? caught.message : "Patient intake could not be completed.");
    }
  }

  async function submitSingle(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setSuccess("");
    setFieldErrors([]);
    try {
      const payload = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, value.trim() || null]));
      const result = await addCohortPatient(payload);
      onDashboardUpdate(result.dashboard);
      setForm(initialForm);
      setSuccess(`${result.episode.patientId} was added as Not assessed.`);
    } catch (caught) {
      handleError(caught);
    } finally {
      setBusy(false);
    }
  }

  async function reviewFile() {
    if (!file) {
      setError("Choose a CSV or XLSX file first.");
      return;
    }
    setBusy(true);
    setError("");
    setSuccess("");
    setPreview(null);
    try {
      setPreview(await previewCohortImport(file));
    } catch (caught) {
      handleError(caught);
    } finally {
      setBusy(false);
    }
  }

  async function importPatients() {
    if (!preview?.previewToken) return;
    setBusy(true);
    setError("");
    try {
      const result = await commitCohortImport(preview.previewToken);
      onDashboardUpdate(result.dashboard);
      setSuccess(`${result.addedCount} patient episode${result.addedCount === 1 ? "" : "s"} added as Not assessed.`);
      setFile(null);
      setPreview(null);
    } catch (caught) {
      handleError(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4" role="dialog" aria-modal="true" aria-labelledby="patient-intake-title">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
          <div>
            <h2 id="patient-intake-title" className="text-xl font-semibold text-ink">Add patients</h2>
            <p className="mt-1 text-sm text-slate-500">Add fictional LN episodes to this demo session.</p>
          </div>
          <button className="rounded-md p-2 text-slate-500 hover:bg-slate-100" onClick={onClose} disabled={busy} aria-label="Close patient intake"><X size={20} /></button>
        </div>

        <div className="border-b border-slate-200 px-6 pt-4">
          <div className="flex gap-5" role="tablist" aria-label="Patient intake method">
            <button role="tab" aria-selected={tab === "single"} className={`border-b-2 pb-3 text-sm font-semibold ${tab === "single" ? "border-clinical text-clinical" : "border-transparent text-slate-500"}`} onClick={() => { setTab("single"); setError(""); setSuccess(""); }}><span className="inline-flex items-center gap-2"><UserPlus size={16} /> Add one patient</span></button>
            <button role="tab" aria-selected={tab === "bulk"} className={`border-b-2 pb-3 text-sm font-semibold ${tab === "bulk" ? "border-clinical text-clinical" : "border-transparent text-slate-500"}`} onClick={() => { setTab("bulk"); setError(""); setSuccess(""); }}><span className="inline-flex items-center gap-2"><FileSpreadsheet size={16} /> Import spreadsheet</span></button>
          </div>
        </div>

        <div className="overflow-y-auto px-6 py-5">
          {success && <div className="mb-5 flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800"><CheckCircle2 className="mt-0.5 shrink-0" size={17} /> {success}</div>}
          {error && <div className="mb-5 flex items-start gap-2 whitespace-pre-line rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"><AlertCircle className="mt-0.5 shrink-0" size={17} /> {error}</div>}

          {tab === "single" ? (
            <form id="single-patient-form" onSubmit={submitSingle} className="space-y-6">
              <div>
                <h3 className="text-sm font-semibold text-ink">Required episode details</h3>
                <div className="mt-3 grid gap-4 md:grid-cols-3">
                  <label>
                    <span className="label normal-case tracking-normal">Anonymised patient reference</span>
                    <input className="input mt-1.5" value={form.patient_reference} onChange={(event) => updateForm("patient_reference", event.target.value)} placeholder="e.g. STUDY-219" />
                    <FieldError field="patient_reference" errors={fieldErrors} />
                  </label>
                  <label>
                    <span className="label normal-case tracking-normal">Active-LN year</span>
                    <input className="input mt-1.5" type="number" min="1900" max="2100" value={form.active_ln_year} onChange={(event) => updateForm("active_ln_year", event.target.value)} placeholder="2026" />
                    <FieldError field="active_ln_year" errors={fieldErrors} />
                  </label>
                  <label>
                    <span className="label normal-case tracking-normal">LN class</span>
                    <select className="input mt-1.5" value={form.ln_class} onChange={(event) => updateForm("ln_class", event.target.value)}>
                      <option value="">Select class</option><option value="III">Class III</option><option value="IV">Class IV</option><option value="III + V">Class III + V</option><option value="IV + V">Class IV + V</option>
                    </select>
                    <FieldError field="ln_class" errors={fieldErrors} />
                  </label>
                </div>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-ink">Recorded outcomes <span className="font-normal text-slate-500">(optional)</span></h3>
                <div className="mt-3 grid gap-4 md:grid-cols-3">
                  <OutcomeSelect field="remission_12_months" label="Remission by 12 months" value={form.remission_12_months} onChange={updateForm} />
                  <OutcomeSelect field="ckd_24_months" label="CKD by 24 months" value={form.ckd_24_months} onChange={updateForm} />
                  <OutcomeSelect field="relapse_24_months" label="Relapse within 24 months" value={form.relapse_24_months} onChange={updateForm} />
                </div>
              </div>

              <details className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <summary className="cursor-pointer text-sm font-semibold text-ink">Optional age and kidney markers</summary>
                <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {Object.entries(fieldLabels).filter(([field]) => field === "age_at_induction" || field.startsWith("proteinuria_") || field.startsWith("creatinine_")).map(([field, label]) => (
                    <label key={field}>
                      <span className="label normal-case tracking-normal">{label}</span>
                      <input className="input mt-1.5" type="number" min="0" step="any" value={form[field]} onChange={(event) => updateForm(field, event.target.value)} />
                      <FieldError field={field} errors={fieldErrors} />
                    </label>
                  ))}
                </div>
              </details>
            </form>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-col gap-4 rounded-lg border border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-ink">Use the accepted column format</h3>
                  <p className="mt-1 text-sm text-slate-500">CSV or XLSX · maximum 500 rows and 2 MB</p>
                </div>
                <a className="secondary-button" href={cohortImportTemplateUrl()} download><Download size={16} /> Download CSV template</a>
              </div>
              <label className="block rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 p-8 text-center hover:border-teal-400">
                <Upload className="mx-auto text-clinical" size={28} />
                <span className="mt-3 block text-sm font-semibold text-ink">Choose a patient spreadsheet</span>
                <span className="mt-1 block text-xs text-slate-500">The file is checked before anything is added.</span>
                <input className="sr-only" type="file" accept=".csv,.xlsx" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setPreview(null); setError(""); setSuccess(""); }} />
                {file && <span className="mt-3 block text-sm font-medium text-clinical">{file.name}</span>}
              </label>
              <button className="secondary-button" onClick={reviewFile} disabled={!file || busy}>{busy ? <Loader2 className="animate-spin" size={16} /> : <FileSpreadsheet size={16} />} Review file</button>

              {preview && (
                <div className={`rounded-lg border p-5 ${preview.valid ? "border-emerald-200 bg-emerald-50" : "border-rose-200 bg-rose-50"}`}>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div><p className="text-xs font-semibold uppercase text-slate-500">Rows found</p><p className="mt-1 text-2xl font-semibold text-ink">{preview.totalRows}</p></div>
                    <div><p className="text-xs font-semibold uppercase text-slate-500">Valid rows</p><p className="mt-1 text-2xl font-semibold text-emerald-700">{preview.validRows}</p></div>
                    <div><p className="text-xs font-semibold uppercase text-slate-500">Duplicates</p><p className="mt-1 text-2xl font-semibold text-ink">{preview.duplicateRows}</p></div>
                  </div>
                  {preview.valid ? (
                    <p className="mt-4 text-sm font-medium text-emerald-800">Ready to import. All rows will be added together.</p>
                  ) : (
                    <div className="mt-4">
                      <p className="text-sm font-semibold text-rose-800">Nothing will be imported until every row is valid.</p>
                      <ul className="mt-2 space-y-1 text-sm text-rose-800">
                        {previewErrors.map((item, index) => <li key={`${item.row}-${item.field}-${index}`}>Row {item.row} · {fieldLabels[item.field] ?? item.field}: {item.message}</li>)}
                      </ul>
                      {preview.errors.length > previewErrors.length && <p className="mt-2 text-xs text-rose-700">Plus {preview.errors.length - previewErrors.length} more errors.</p>}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4">
          <p className="text-xs text-slate-500">Use fictional records only. The source workbook is never changed.</p>
          <div className="flex gap-2">
            <button className="secondary-button" onClick={onClose} disabled={busy}>Close</button>
            {tab === "single" ? (
              <button className="primary-button" type="submit" form="single-patient-form" disabled={busy}>{busy ? <Loader2 className="animate-spin" size={16} /> : <UserPlus size={16} />} Add patient</button>
            ) : (
              <button className="primary-button" onClick={importPatients} disabled={busy || !preview?.valid || !preview.previewToken}>{busy ? <Loader2 className="animate-spin" size={16} /> : <Upload size={16} />} Import all valid rows</button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
