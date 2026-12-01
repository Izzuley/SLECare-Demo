import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  ClipboardCopy,
  Download,
  FileText,
  FlaskConical,
  Gauge,
  LineChart as LineChartIcon,
  Loader2,
  Orbit,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Stethoscope,
  Users,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { loadDashboard, loadNotifications, predictPatient, researchBundleUrl, simulatePatient } from "./services/api";
import { defaultManualPredictionInputs, missingValueHelp, parseManualPredictionInputs, predictionInputOptions, requiredPredictionFeatures, selectedPredictionFeatures } from "./services/manualPrediction";
import type { PredictionTarget } from "./services/manualPrediction";
import { LoginPage } from "./components/LoginPage";
import { CohortOverviewModule } from "./components/CohortOverview";
import { NotificationCenter } from "./components/NotificationCenter";
import { TwinsModule } from "./components/TwinsModule";
import { WorkspaceHeader } from "./components/WorkspaceHeader";
import type {
  DashboardPayload,
  ModuleName,
  PatientRow,
  PresentationNotification,
  PresentationUser,
  RiskCategory,
  RiskOutcome,
  RiskResult,
  ReviewPriority,
  SimulationDelta,
  SimulationResult,
} from "./types";

const SESSION_KEY = "slecare.demo.presentation.session";

function readPresentationUser(): PresentationUser | null {
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      const value = storage.getItem(SESSION_KEY);
      if (value) {
        return JSON.parse(value) as PresentationUser;
      }
    } catch {
      // A blocked/corrupt browser store should fall back to the sign-in screen.
    }
  }
  return null;
}

const navIcons = [Users, Stethoscope, ShieldAlert, LineChartIcon, BarChart3, FileText, Orbit];
const palette = ["#0f766e", "#2563eb", "#b45309", "#7c3aed", "#64748b"];
const importantFields = [
  "CREAT BASELINE",
  "ALBUMIN BASELINE",
  "C4 PRETX",
  "CHRONIC INDEX",
  "ACTIVE INDEX",
  "GLOBAL SCLEROSIS",
  "MONTH INTERVAL TO INDUCTION TX",
  "UPCI PRE TX",
  "CKD",
  "LA",
  "RACE",
  "ACE/ARB",
];

// Clinically adjustable continuous variables, mirrors backend MODIFIABLE_FEATURES.
const modifiableFields = [
  "CREAT BASELINE",
  "ALBUMIN BASELINE",
  "C4 PRETX",
  "CHRONIC INDEX",
  "ACTIVE INDEX",
  "GLOBAL SCLEROSIS",
  "MONTH INTERVAL TO INDUCTION TX",
];

function pct(value: number) {
  return `${Math.round(value * 100)}%`;
}

function toNumber(value: number | string | null): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

// Quote/escape a CSV field and neutralize spreadsheet formula injection: a cell
// beginning with = + - @ (or tab/CR) is executed as a formula by Excel/Sheets.
function csvCell(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function riskClass(category: RiskCategory) {
  if (category === "High") return "bg-rose-50 text-rose-700 border-rose-200";
  if (category === "Moderate") return "bg-amber-50 text-amber-700 border-amber-200";
  return "bg-emerald-50 text-emerald-700 border-emerald-200";
}

function StatCard({ label, value, detail }: { label: string; value: string | number; detail: string }) {
  return (
    <div className="panel p-5">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-3xl font-semibold text-ink">{value}</p>
      <p className="mt-2 text-sm text-slate-600">{detail}</p>
    </div>
  );
}

function OutcomeCard({ outcome }: { outcome: RiskOutcome }) {
  return (
    <div className="panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-slate-500">{outcome.targetEvent}</p>
          <h3 className="mt-1 text-2xl font-semibold text-ink">{outcome.probability.toFixed(2)}</h3>
        </div>
        <span className={`rounded-full border px-3 py-1 text-sm font-semibold ${riskClass(outcome.riskCategory)}`}>
          {outcome.riskCategory}
        </span>
      </div>
      <div className="mt-4 h-2 rounded-full bg-slate-100">
        <div className="h-2 rounded-full bg-clinical" style={{ width: `${Math.round(outcome.probability * 100)}%` }} />
      </div>
    </div>
  );
}

function ReviewPriorityCard({ priority }: { priority: ReviewPriority }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Secondary workflow signal</p>
          <h3 className="mt-1 text-lg font-semibold text-ink">Review priority</h3>
        </div>
        <span className={`rounded-full border px-3 py-1 text-sm font-semibold ${riskClass(priority.band)}`}>
          {priority.band}
        </span>
      </div>
      <p className="mt-2 text-sm text-slate-700">
        Triggered by the higher {priority.triggerOutcome} model score ({priority.score.toFixed(2)}). The CKD and
        delayed-remission score bands above remain separate classifications.
      </p>
      <p className="mt-2 text-xs text-slate-500">{priority.disclaimer}</p>
    </div>
  );
}

function RiskDrivers({ result }: { result: RiskResult }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {result.outcomes.map((outcome) => (
        <div key={outcome.target} className="panel p-5">
          <h3 className="text-lg font-semibold text-ink">{outcome.target} local explanation</h3>
          <p className="mt-1 text-sm text-slate-600">Local SHAP drivers are model associations for this patient, not causation.</p>
          <div className="mt-4 space-y-3">
            {outcome.topRiskDrivers.slice(0, 4).map((driver) => (
              <div key={`${outcome.target}-${driver.feature}`} className="rounded-md border border-slate-200 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-ink">{driver.displayName}</p>
                    <p className="text-sm text-slate-600">{driver.clinicalMeaning}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700">
                    +{Math.abs(driver.shapValue).toFixed(3)}
                  </span>
                </div>
              </div>
            ))}
          </div>
          {outcome.protectiveFactors.length > 0 && (
            <div className="mt-4">
              <p className="text-sm font-semibold text-slate-600">Protective contributors</p>
              <p className="mt-1 text-sm text-slate-600">
                {outcome.protectiveFactors
                  .slice(0, 3)
                  .map((driver) => driver.displayName)
                  .join(", ")}
              </p>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function DeltaCard({ delta }: { delta: SimulationDelta }) {
  const reduced = delta.direction === "reduced";
  const increased = delta.direction === "increased";
  const badgeClass = reduced
    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
    : increased
      ? "bg-rose-50 text-rose-700 border-rose-200"
      : "bg-slate-50 text-slate-600 border-slate-200";
  const sign = delta.deltaPercentagePoints > 0 ? "+" : "";
  return (
    <div className="panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold text-slate-500">{delta.targetEvent}</p>
        <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${badgeClass}`}>
          {sign}{delta.deltaPercentagePoints} pp
        </span>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <div className="flex-1">
          <p className="text-xs uppercase tracking-wide text-slate-400">Baseline</p>
          <p className="text-2xl font-semibold text-ink">{pct(delta.baselineProbability)}</p>
          <span className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-xs font-semibold ${riskClass(delta.baselineCategory)}`}>
            {delta.baselineCategory}
          </span>
        </div>
        <ArrowRight className="shrink-0 text-slate-400" size={22} />
        <div className="flex-1">
          <p className="text-xs uppercase tracking-wide text-slate-400">Simulated</p>
          <p className="text-2xl font-semibold text-ink">{pct(delta.simulatedProbability)}</p>
          <span className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-xs font-semibold ${riskClass(delta.simulatedCategory)}`}>
            {delta.simulatedCategory}
          </span>
        </div>
      </div>
      <div className="mt-4 space-y-2">
        <div className="h-2 rounded-full bg-slate-100">
          <div className="h-2 rounded-full bg-slate-400" style={{ width: `${Math.round(delta.baselineProbability * 100)}%` }} />
        </div>
        <div className="h-2 rounded-full bg-slate-100">
          <div className={`h-2 rounded-full ${reduced ? "bg-emerald-500" : increased ? "bg-rose-500" : "bg-clinical"}`} style={{ width: `${Math.round(delta.simulatedProbability * 100)}%` }} />
        </div>
      </div>
    </div>
  );
}

function WhatIfExplorer({ selectedPatient }: { selectedPatient: PatientRow }) {
  const editable = useMemo(
    () => modifiableFields.filter((field) => selectedPatient.clinicalInputs[field] != null),
    [selectedPatient],
  );
  const [simInputs, setSimInputs] = useState<Record<string, number>>({});
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const seed: Record<string, number> = {};
    for (const field of editable) {
      seed[field] = toNumber(selectedPatient.clinicalInputs[field]);
    }
    setSimInputs(seed);
    setResult(null);
    setError("");
  }, [selectedPatient, editable]);

  const dirty = useMemo(
    () => editable.some((field) => simInputs[field] !== toNumber(selectedPatient.clinicalInputs[field])),
    [editable, simInputs, selectedPatient],
  );

  function setField(field: string, value: number) {
    setSimInputs((current) => ({ ...current, [field]: value }));
  }

  function reset() {
    const seed: Record<string, number> = {};
    for (const field of editable) {
      seed[field] = toNumber(selectedPatient.clinicalInputs[field]);
    }
    setSimInputs(seed);
    setResult(null);
    setError("");
  }

  async function runSimulation() {
    setBusy(true);
    setError("");
    try {
      setResult(await simulatePatient(selectedPatient.episodeId, simInputs, selectedPatient.inputs));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Simulation failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal size={18} className="text-clinical" />
            <h2 className="text-lg font-semibold text-ink">Model Sensitivity Explorer</h2>
          </div>
          <div className="flex gap-2">
            <button className="secondary-button" onClick={reset} disabled={busy || !dirty}>
              <RotateCcw size={16} /> Reset
            </button>
            <button className="primary-button" onClick={runSimulation} disabled={busy || !dirty}>
              {busy ? <Loader2 className="animate-spin" size={18} /> : <FlaskConical size={18} />}
              Simulate
            </button>
          </div>
        </div>
        <p className="mt-2 text-sm text-slate-600">
          Explore how selected clinical inputs influence the CKD and delayed-remission model scores.
        </p>
        <div className="mt-5 grid gap-5 md:grid-cols-2">
          {editable.map((field) => {
            const baseline = toNumber(selectedPatient.clinicalInputs[field]);
            const current = simInputs[field] ?? baseline;
            const sliderMax = Math.max(Math.round((baseline || 1) * 2 * 10) / 10, baseline + 1, 1);
            const step = sliderMax <= 5 ? 0.1 : 1;
            const changed = current !== baseline;
            return (
              <div key={field} className="rounded-md border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="label">{field}</span>
                  <input
                    className="input w-24 py-1 text-right"
                    type="number"
                    step={step}
                    value={current}
                    onChange={(event) => setField(field, Number(event.target.value))}
                  />
                </div>
                <input
                  className="mt-3 w-full accent-clinical"
                  type="range"
                  min={0}
                  max={sliderMax}
                  step={step}
                  value={Math.min(current, sliderMax)}
                  onChange={(event) => setField(field, Number(event.target.value))}
                />
                <p className="mt-1 text-xs text-slate-500">
                  Baseline {baseline}
                  {changed && <span className="ml-1 font-semibold text-clinical">· now {current}</span>}
                </p>
              </div>
            );
          })}
        </div>
        {error && <p className="mt-4 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      </div>

      {result && (
        <>
          <div className="grid gap-5 lg:grid-cols-2">
            {result.deltas.map((delta) => <DeltaCard key={delta.target} delta={delta} />)}
          </div>
          <div className="panel p-5">
            <div className="flex items-center gap-2">
              <Sparkles size={18} className="text-clinical" />
              <h3 className="text-lg font-semibold text-ink">Updated explanation (simulated scenario)</h3>
            </div>
            <p className="mt-3 text-slate-700">{result.simulated.llmExplanation.summary}</p>
          </div>
          <RiskDrivers result={result.simulated} />
          <p className="rounded-md border border-teal-100 bg-teal-50 p-3 text-xs text-teal-900">{result.safetyNote}</p>
        </>
      )}
    </div>
  );
}

/* Removed from the clinical workflow. The neutral sensitivity explorer remains. */
/*
function RemovedLegacyDriverPrototype({ selectedPatient }: { selectedPatient: PatientRow }) {
  const [result, setResult] = useState<DriverEngineResult | null>(null);
  const [target, setTarget] = useState<"CKD" | "Delayed remission">("CKD");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setResult(null);
    setError("");
  }, [selectedPatient]);

  async function runAnalysis() {
    setBusy(true);
    setError("");
    try {
      setResult(await loadTopDrivers(selectedPatient.id, selectedPatient.inputs));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Driver analysis failed.");
    } finally {
      setBusy(false);
    }
  }

  const drivers = result ? result.rankings[target] : [];
  const topDriver: ModifiableDriver | null = result ? result.topDriver[target] : null;
  const chartData = drivers.map((driver) => ({ name: driver.displayName, value: driver.riskReductionPct }));

  return (
    <div className="panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Trophy size={18} className="text-clinical" />
          <h2 className="text-lg font-semibold text-ink">Removed legacy simulation</h2>
        </div>
        <div className="flex items-center gap-2">
          {result && (
            <div className="segmented">
              <button className={target === "CKD" ? "selected" : ""} onClick={() => setTarget("CKD")}>CKD</button>
              <button className={target === "Delayed remission" ? "selected" : ""} onClick={() => setTarget("Delayed remission")}>
                Delayed remission
              </button>
            </div>
          )}
          <button className="primary-button" onClick={runAnalysis} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" size={18} /> : <TrendingDown size={18} />}
            {result ? "Re-run" : "Find drivers"}
          </button>
        </div>
      </div>
      <p className="mt-2 text-sm text-slate-600">
        This discarded prototype compared candidate values with a cohort reference and the prediction was
        re-run. Variables are ranked by predicted risk reduction. Model associations only — not treatment advice.
      </p>
      {error && <p className="mt-4 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}

      {result && (
        drivers.length === 0 ? (
          <p className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
            No modifiable variable produced a predicted reduction in {target.toLowerCase()} risk for this patient within
            the cohort-based analytical range.
          </p>
        ) : (
          <div className="mt-5 space-y-5">
            {topDriver && (
              <div className="rounded-lg border border-teal-200 bg-teal-50 p-5">
                <div className="flex items-center gap-2 text-teal-800">
                  <Trophy size={18} />
                  <p className="text-xs font-semibold uppercase tracking-wide">Legacy comparison</p>
                </div>
                <h3 className="mt-2 text-2xl font-semibold text-ink">{topDriver.displayName}</h3>
                <p className="mt-1 text-sm text-slate-700">
                  Associated predicted improvement: <span className="font-semibold">{topDriver.riskReductionPct}% reduction</span> in {target.toLowerCase()} risk.
                </p>
                <p className="mt-1 text-sm text-slate-600">
                  Confidence: <span className="font-semibold">{topDriver.confidence}</span> · {topDriver.perturbation}
                </p>
                <p className="mt-2 text-xs text-teal-900">Analytical model-based simulation only. Not a treatment recommendation.</p>
              </div>
            )}

            <div>
              <h3 className="text-sm font-semibold text-slate-600">Ranked modifiable factors (predicted % risk reduction)</h3>
              <div className="mt-3 h-64">
                <ResponsiveContainer>
                  <BarChart data={chartData} layout="vertical" margin={{ left: 24, right: 24 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                    <XAxis type="number" unit="%" />
                    <YAxis type="category" dataKey="name" width={150} tick={{ fontSize: 12 }} />
                    <Tooltip formatter={(value: number) => [`${value}%`, "Risk reduction"]} />
                    <Bar dataKey="value" radius={[0, 6, 6, 0]}>
                      {chartData.map((_, index) => (
                        <Cell key={index} fill={index < 3 ? medalColors[index] : "#0f766e"} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Rank</th>
                    <th className="px-4 py-3">Variable</th>
                    <th className="px-4 py-3">Baseline → comparison</th>
                    <th className="px-4 py-3">Predicted reduction</th>
                    <th className="px-4 py-3">Confidence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {drivers.map((driver) => (
                    <tr key={driver.feature} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <span className="font-semibold" style={{ color: driver.rank <= 3 ? medalColors[driver.rank - 1] : "#0f172a" }}>
                          {driver.rank <= 3 ? ["🥇", "🥈", "🥉"][driver.rank - 1] : driver.rank}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-semibold text-ink">{driver.displayName}</td>
                      <td className="px-4 py-3 text-slate-600">{driver.baselineValue} → {driver.comparisonValue}</td>
                      <td className="px-4 py-3 font-semibold text-emerald-700">−{driver.riskReductionPct} pp</td>
                      <td className="px-4 py-3 text-slate-600">{driver.confidence}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="rounded-md border border-teal-100 bg-teal-50 p-3 text-xs text-teal-900">{result.safetyNote}</p>
          </div>
        )
      )}
    </div>
  );
}

function ReviewPriorityCard({ priority }: { priority: ReviewPriority }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Secondary workflow signal</p>
          <h3 className="mt-1 text-lg font-semibold text-ink">Review priority</h3>
        </div>
        <span className={`rounded-full border px-3 py-1 text-sm font-semibold ${riskClass(priority.band)}`}>
          {priority.band}
        </span>
      </div>
      <p className="mt-2 text-sm text-slate-700">
        Triggered by the higher {priority.triggerOutcome} model score ({priority.score.toFixed(2)}). The CKD and
        delayed-remission score bands above remain separate classifications.
      </p>
      <p className="mt-2 text-xs text-slate-500">{priority.disclaimer}</p>
    </div>
  );
}
*/

function PatientRiskAssessment({
  data,
  selectedPatient,
  setSelectedPatientId,
}: {
  data: DashboardPayload;
  selectedPatient: PatientRow;
  setSelectedPatientId: (id: string) => void;
}) {
  const [inputs, setInputs] = useState<Record<string, number | string | null>>(selectedPatient.inputs);
  const [result, setResult] = useState<RiskResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"sample" | "manual">("sample");
  const [manualTarget, setManualTarget] = useState<PredictionTarget>("ckd");
  const [manualRef, setManualRef] = useState("");
  const [manualInputs, setManualInputs] = useState<Record<string, string>>(
    () => defaultManualPredictionInputs(requiredPredictionFeatures(data.featureLists)),
  );

  useEffect(() => {
    setInputs(selectedPatient.inputs);
    setResult(null);
    setError("");
  }, [selectedPatient]);

  const fields = useMemo(
    () => importantFields.filter((field) => field in selectedPatient.clinicalInputs),
    [selectedPatient],
  );
  const manualFeatures = useMemo(
    () => selectedPredictionFeatures(data.featureLists, manualTarget), [data.featureLists, manualTarget],
  );

  function chooseMode(next: "sample" | "manual") {
    setMode(next);
    setResult(null);
    setError("");
  }

  async function runPrediction() {
    setError("");
    setResult(null);
    let patientRef = selectedPatient.id;
    let predictionInputs = inputs;
    if (mode === "manual") {
      patientRef = manualRef.trim();
      if (!patientRef) {
        setError("Enter an anonymised patient reference before generating a prediction.");
        return;
      }
      const parsed = parseManualPredictionInputs(manualFeatures, manualInputs);
      if (parsed.missing.length || parsed.invalid.length) {
        setError(`Complete all ${manualFeatures.length} ${manualTarget === "ckd" ? "CKD" : "delayed-remission"} model inputs. ${parsed.missing.length} missing; ${parsed.invalid.length} invalid.`);
        return;
      }
      predictionInputs = parsed.inputs;
    }
    setBusy(true);
    try {
      setResult(await predictPatient(patientRef, predictionInputs, mode === "manual" ? manualTarget : undefined));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Prediction failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-6">
      <div className="section-heading">
        <div>
          <h1>Patient Risk Assessment</h1>
          <p>Patient-specific CKD and delayed-remission model scores with local SHAP explanation.</p>
        </div>
        <button onClick={runPrediction} className="primary-button" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" size={18} /> : <Gauge size={18} />}
          Generate
        </button>
      </div>
      <div className="panel p-5">
        <div className="flex flex-wrap gap-2" aria-label="Assessment source">
          <button type="button" className={mode === "sample" ? "primary-button" : "secondary-button"} aria-pressed={mode === "sample"} onClick={() => chooseMode("sample")}>Sample patient</button>
          <button type="button" className={mode === "manual" ? "primary-button" : "secondary-button"} aria-pressed={mode === "manual"} onClick={() => chooseMode("manual")}>New patient</button>
        </div>
        {mode === "sample" ? (
          <>
            <label className="label mt-5" htmlFor="patient-select">Sample patient</label>
            <select
              id="patient-select"
              className="input mt-2"
              value={selectedPatient.id}
              onChange={(event) => setSelectedPatientId(event.target.value)}
            >
              {data.patients.map((patient) => (
                <option key={patient.id} value={patient.id}>{patient.displayId}</option>
              ))}
            </select>
            <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {fields.map((field) => (
                <label key={field} className="block">
                  <span className="label">{field}{field === "RACE" || field === "GENDER" ? " (coded value)" : ""}</span>
                  <input className="input mt-1 bg-slate-50" value={String(selectedPatient.clinicalInputs[field] ?? "Unavailable")} readOnly />
                </label>
              ))}
            </div>
            <p className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
              These 12 visible clinical values are a summary. Both predictions use their full model-ready inputs from the selected episode.
            </p>
          </>
        ) : (
          <div className="mt-5 space-y-5">
            <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              Use fictional values in the units shown below. This demo assessment stays outside the cohort.
            </p>
            <fieldset>
              <legend className="label mb-2">Model to predict</legend>
              <div className="flex flex-wrap gap-2">
                {(["ckd", "remission"] as const).map((target) => (
                  <label key={target} className="flex items-center gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm">
                    <input type="radio" name="manual-target" value={target} checked={manualTarget === target} onChange={() => { setManualTarget(target); setResult(null); setError(""); }} />
                    {target === "ckd" ? "CKD" : "Delayed remission"}
                  </label>
                ))}
              </div>
              <p className="mt-2 text-xs text-slate-600">{manualFeatures.length} selected features for this model.</p>
            </fieldset>
            <label className="block max-w-md">
              <span className="label">Fictional patient reference</span>
              <input className="input mt-1" value={manualRef} onChange={(event) => setManualRef(event.target.value)} placeholder="e.g. Research case 001" autoComplete="off" />
            </label>
            <div className="grid gap-4 md:grid-cols-2">
              {manualFeatures.map((field) => {
                const options = predictionInputOptions(field);
                const flag = field === "CRESCENT" ? "CRESCENT_MISSING" : field === "GLOBAL SCLEROSIS" ? "GLOBAL SCLEROSIS_MISSING" : null;
                const usesMissingValue = flag !== null && manualInputs[flag] === "1";
                return (
                  <label key={field} className="block">
                    <span className="label">{field === "CKD" ? "Baseline CKD marker" : field} <span className="font-normal text-slate-500">{options ? "· Categorical" : "· Numerical"}</span></span>
                    {options ? (
                      <select className="input mt-1" value={manualInputs[field] ?? ""} onChange={(event) => setManualInputs((current) => ({ ...current, [field]: event.target.value }))} required>
                        <option value="">Select a value</option>
                        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    ) : (
                      <input className="input mt-1" type="number" step="any" value={usesMissingValue ? "0" : manualInputs[field] ?? ""} disabled={usesMissingValue} onChange={(event) => setManualInputs((current) => ({ ...current, [field]: event.target.value }))} aria-required={!usesMissingValue} autoComplete="off" />
                    )}
                    {missingValueHelp(field, manualFeatures) && <span className="mt-1 block text-xs text-slate-500">{missingValueHelp(field, manualFeatures)}</span>}
                    {usesMissingValue && <span className="mt-1 block text-xs text-slate-500">Source measurement marked missing; 0 will be sent to the model.</span>}
                  </label>
                );
              })}
            </div>
            <button type="button" className="secondary-button" onClick={() => { setManualInputs(defaultManualPredictionInputs(requiredPredictionFeatures(data.featureLists))); setResult(null); setError(""); }}>Reset defaults</button>
          </div>
        )}
        {result && result.inputValidation.warnings.length > 0 && (
          <p className="mt-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            {result.inputValidation.warnings[0]}
          </p>
        )}
        {error && <p className="mt-4 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      </div>
      {result && result.predictionKind === "full" ? (
        <>
          <div>
            <h2 className="text-lg font-semibold text-ink">{result.outcomes.length === 2 ? "Independent outcome classifications" : "Selected model score"}</h2>
            <p className="mt-1 text-sm text-slate-600">
              {result.outcomes.length === 2 ? "CKD and delayed remission are classified separately because they are different clinical outcomes." : "This is the selected CatBoost outcome only."}
            </p>
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            {result.outcomes.map((outcome) => <OutcomeCard key={outcome.target} outcome={outcome} />)}
          </div>
          {result.reviewPriority && <ReviewPriorityCard priority={result.reviewPriority} />}
          <div className="panel p-5">
            <div className="flex items-center gap-2">
              <Sparkles size={18} className="text-clinical" />
              <h2 className="text-lg font-semibold text-ink">Clinician-friendly explanation</h2>
            </div>
            <p className="mt-3 text-slate-700">{result.llmExplanation.summary}</p>
            <p className="mt-3 text-sm font-semibold text-slate-600">{result.llmExplanation.safetyNote}</p>
          </div>
          <RiskDrivers result={result} />
        </>
      ) : (
        <div className="panel p-5">
          <h2 className="text-lg font-semibold text-ink">Assessment ready</h2>
          <p className="mt-2 text-sm text-slate-600">
            {mode === "sample" ? "Select an episode, then generate both outcome scores and their patient-specific local explanations." : "Choose a model, enter its required values, and generate its score and local explanation."}
          </p>
        </div>
      )}
      {mode === "sample" && <WhatIfExplorer selectedPatient={selectedPatient} />}
    </section>
  );
}

function HighRiskPatients({ patients, onSelectAssessment, onSelectTimeline }: {
  patients: PatientRow[];
  onSelectAssessment: (id: string) => void;
  onSelectTimeline: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [priorityBand, setPriorityBand] = useState<"All" | RiskCategory>("High");
  const [triggeringOutcome, setTriggeringOutcome] = useState<"All outcomes" | "CKD" | "Delayed remission">("All outcomes");
  const [page, setPage] = useState(0);
  const pageSize = 15;
  const highPriorityCount = patients.filter((patient) => patient.reviewPriority.band === "High").length;

  const sorted = useMemo(() => {
    return [...patients]
      .filter((patient) => priorityBand === "All" || patient.reviewPriority.band === priorityBand)
      .filter((patient) => triggeringOutcome === "All outcomes" || patient.reviewPriority.triggerOutcome === triggeringOutcome)
      .filter((patient) => patient.displayId.toLowerCase().includes(query.toLowerCase()))
      .sort((a, b) => b.reviewPriority.score - a.reviewPriority.score || b.reviewPriority.meanScore - a.reviewPriority.meanScore);
  }, [patients, query, priorityBand, triggeringOutcome]);

  // Return to the first page whenever the filter set changes.
  useEffect(() => {
    setPage(0);
  }, [query, priorityBand, triggeringOutcome]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const visible = sorted.slice(safePage * pageSize, safePage * pageSize + pageSize);
  const rangeStart = sorted.length === 0 ? 0 : safePage * pageSize + 1;
  const rangeEnd = Math.min(sorted.length, (safePage + 1) * pageSize);

  return (
    <section className="space-y-6">
      <div className="panel p-5">
        <div className="grid gap-5 xl:grid-cols-[1fr_220px_260px] xl:items-end">
          <div>
            <h1 className="text-3xl font-semibold text-ink">Today&apos;s priority queue</h1>
            <div className="mt-4 flex flex-wrap items-center gap-4">
              <p className="text-5xl font-semibold leading-none text-rose-700">{highPriorityCount}</p>
              <p className="text-lg font-semibold uppercase tracking-wide text-rose-700">High priority</p>
              <span className="hidden h-12 w-px bg-slate-200 sm:block" />
              <p className="max-w-md text-sm text-slate-600">
                Start here. Patients are ordered by the highest CKD or delayed-remission model score.
              </p>
            </div>
          </div>
          <label>
            <span className="label">Priority</span>
            <select className="input mt-1" aria-label="Filter priority" value={priorityBand} onChange={(event) => setPriorityBand(event.target.value as typeof priorityBand)}>
              <option>High</option>
              <option>Moderate</option>
              <option>Low</option>
              <option>All</option>
            </select>
          </label>
          <label>
            <span className="label">Triggering outcome</span>
            <select className="input mt-1" aria-label="Filter triggering outcome" value={triggeringOutcome} onChange={(event) => setTriggeringOutcome(event.target.value as typeof triggeringOutcome)}>
              <option>All outcomes</option>
              <option>CKD</option>
              <option>Delayed remission</option>
            </select>
          </label>
        </div>
        <label className="relative mt-5 block">
          <Search className="pointer-events-none absolute left-3 top-3 text-slate-400" size={18} />
          <input className="input pl-10" placeholder="Search sample or patient ID" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
      </div>
      <div className="panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-[880px] divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Patient</th>
                <th className="px-4 py-3">Today&apos;s priority</th>
                <th className="px-4 py-3">CKD score band</th>
                <th className="px-4 py-3">Delayed-remission score band</th>
                <th className="px-4 py-3">Main reason</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map((patient) => {
                const ckd = patient.prediction.outcomes[0];
                const remission = patient.prediction.outcomes[1];
                return (
                  <tr key={patient.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-ink">{patient.displayId}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-wide ${riskClass(patient.reviewPriority.band)}`}>
                        {patient.reviewPriority.band} priority
                      </span>
                      <p className="mt-1 text-xs text-slate-500">Triggered by {patient.reviewPriority.triggerOutcome}</p>
                    </td>
                    <td className="px-4 py-3"><span className={`rounded-full border px-2 py-1 text-xs font-semibold ${riskClass(ckd.riskCategory)}`}>{ckd.riskCategory}</span><span className="ml-2 text-slate-500">{ckd.probability.toFixed(2)}</span></td>
                    <td className="px-4 py-3"><span className={`rounded-full border px-2 py-1 text-xs font-semibold ${riskClass(remission.riskCategory)}`}>{remission.riskCategory}</span><span className="ml-2 text-slate-500">{remission.probability.toFixed(2)}</span></td>
                    <td className="max-w-sm px-4 py-3 text-slate-600">{patient.reviewPriority.mainReason}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-2 2xl:flex-row">
                        <button className="secondary-button" onClick={() => onSelectAssessment(patient.id)}>Assessment</button>
                        <button className="secondary-button" onClick={() => onSelectTimeline(patient.id)}>Timeline</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                    No patients match the current search and risk filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {sorted.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
            <span>
              Showing <span className="font-semibold text-ink">{rangeStart}–{rangeEnd}</span> of{" "}
              <span className="font-semibold text-ink">{sorted.length}</span> patients
            </span>
            <div className="flex items-center gap-2">
              <button
                className="secondary-button"
                onClick={() => setPage((current) => Math.max(0, current - 1))}
                disabled={safePage === 0}
              >
                Previous
              </button>
              <span className="px-1 text-xs text-slate-500">
                Page {safePage + 1} / {pageCount}
              </span>
              <button
                className="secondary-button"
                onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
                disabled={safePage >= pageCount - 1}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function PatientTimeline({ selectedPatient, patients, setSelectedPatientId }: {
  selectedPatient: PatientRow;
  patients: PatientRow[];
  setSelectedPatientId: (id: string) => void;
}) {
  return (
    <section className="space-y-6">
      <div className="section-heading">
        <div>
          <h1>Patient Timeline</h1>
          <p>Longitudinal review of biopsy timing, induction interval, creatinine, UPCI, and recorded outcomes.</p>
        </div>
      </div>
      <div className="panel p-5">
        <label className="label" htmlFor="timeline-select">Patient</label>
        <select id="timeline-select" className="input mt-2" value={selectedPatient.id} onChange={(event) => setSelectedPatientId(event.target.value)}>
          {patients.map((patient) => <option key={patient.id} value={patient.id}>{patient.displayId}</option>)}
        </select>
        <div className="mt-5 grid gap-4 md:grid-cols-4">
          <StatCard label="Biopsy date" value={selectedPatient.biopsyDate?.slice(0, 10) ?? "Unavailable"} detail="From raw cohort workbook." />
          <StatCard label="Active LN year" value={selectedPatient.yearActiveLn ?? "Unavailable"} detail="Recorded year field." />
          <StatCard label="Induction interval" value={`${selectedPatient.inductionIntervalMonths ?? "NA"} mo`} detail="Month interval to induction treatment." />
          <StatCard label="Latest creatinine marker" value={selectedPatient.latestMarker ?? "NA"} detail="24-month creatinine where present." />
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <TrendPanel title="UPCI progression" dataKey="upci" patient={selectedPatient} />
        <TrendPanel title="Creatinine progression" dataKey="creatinine" patient={selectedPatient} />
      </div>
      <div className="panel p-5">
        <h2 className="text-lg font-semibold text-ink">Recorded clinical events</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {selectedPatient.timelineEvents.map((event) => (
            <div key={`${event.kind}-${event.month ?? event.date}`} className="rounded-md border border-slate-200 bg-white p-4">
              <p className="text-sm font-semibold text-ink">{event.label}</p>
              <p className="mt-1 text-sm text-slate-600">
                {event.date ? event.date.slice(0, 10) : event.month != null ? `${event.month} month` : "Timing unavailable"}
              </p>
              <p className="mt-2 text-xs uppercase tracking-wide text-slate-500">{event.status}</p>
            </div>
          ))}
        </div>
      </div>
      <div className="panel p-5">
        <h2 className="text-lg font-semibold text-ink">Timeline notes</h2>
        <p className="mt-2 text-sm text-slate-600">
          Some intermediate creatinine timepoints are not available in the source file, so this view uses baseline and 24-month creatinine with UPCI follow-up points.
          No treatment recommendation is generated.
        </p>
      </div>
    </section>
  );
}

function TrendPanel({ title, dataKey, patient }: { title: string; dataKey: "upci" | "creatinine"; patient: PatientRow }) {
  return (
    <div className="panel p-5">
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      <div className="mt-4 h-72">
        <ResponsiveContainer>
          <LineChart data={patient.timeline}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" />
            <YAxis />
            <Tooltip />
            <Line type="monotone" dataKey={dataKey} stroke="#0f766e" strokeWidth={3} connectNulls dot={{ r: 4 }} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function GlobalRiskDrivers({ data }: { data: DashboardPayload }) {
  const [target, setTarget] = useState<"ckd" | "remission">("ckd");
  const assets = data.shapAssets[target];
  return (
    <section className="space-y-6">
      <div className="section-heading">
        <div>
          <h1>Global Risk Drivers</h1>
          <p>SHAP values from held-out synthetic episodes show how each demo model uses its inputs.</p>
        </div>
        <div className="segmented">
          <button className={target === "ckd" ? "selected" : ""} onClick={() => setTarget("ckd")}>CKD</button>
          <button className={target === "remission" ? "selected" : ""} onClick={() => setTarget("remission")}>Delayed remission</button>
        </div>
      </div>
      <div className="panel p-5">
        <h2 className="text-lg font-semibold text-ink">Global SHAP bar plot</h2>
        <img className="mt-4 max-h-[560px] w-full rounded-md border border-slate-200 object-contain" src={assets.barPlot} alt={`${target} global SHAP bar plot`} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        {assets.dependencePlots.map((plot) => (
          <div key={plot.src} className="panel p-5">
            <h3 className="font-semibold text-ink">{plot.title}</h3>
            <img className="mt-3 w-full rounded-md border border-slate-200 object-contain" src={plot.src} alt={`${plot.title} SHAP dependence plot`} />
          </div>
        ))}
      </div>
    </section>
  );
}

function ResearchExport({ data }: { data: DashboardPayload }) {
  const highRiskCount = data.patients.filter((patient) => patient.reviewPriority.band === "High").length;
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const text = `SLECare synthetic demo summary

Cohort: ${data.cohort.rawRecords} raw LN records; ${data.cohort.ckdModelReadyRecords} CKD model-ready records; ${data.cohort.remissionModelReadyRecords} remission model-ready records.
Outcome distributions are based on available non-missing targets in the cleaned CSV files.
High-priority review list: ${highRiskCount} dual-linked episodes have at least one CatBoost model score in the High band.
Global SHAP review: See the held-out synthetic-cohort plots and the ranking in the research bundle.
Interpretation: These scores demonstrate the workflow and require clinical validation before any clinical use.`;

  async function copySummary() {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopyState("copied");
    } catch {
      setCopyState("error");
    }
    window.setTimeout(() => setCopyState("idle"), 2000);
  }

  function downloadCsv() {
    const header = ["patient", "ckd_model_score", "ckd_score_band", "delayed_remission_model_score", "delayed_remission_score_band", "review_priority", "review_priority_trigger", "reason"].map(csvCell).join(",");
    const rows = [header].concat(
      data.patients.map((patient) => {
        const ckd = patient.prediction.outcomes[0];
        const remission = patient.prediction.outcomes[1];
        return [patient.id, ckd.probability, ckd.riskCategory, remission.probability, remission.riskCategory, patient.reviewPriority.band, patient.reviewPriority.triggerOutcome, patient.reviewPriority.mainReason]
          .map(csvCell)
          .join(",");
      }),
    );
    const blob = new Blob([rows.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "slecare-risk-summary.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="space-y-6">
      <div className="section-heading">
        <div>
          <h1>Research Export</h1>
          <p>Export-ready summaries for abstracts, reports, posters, and research review.</p>
        </div>
        <div className="flex gap-2">
          <button className="secondary-button" onClick={copySummary}>
            <ClipboardCopy size={17} />
            {copyState === "copied" ? "Copied" : copyState === "error" ? "Copy failed" : "Copy"}
          </button>
          <a className="primary-button" href={researchBundleUrl()} download>
            <Download size={17} /> Research ZIP
          </a>
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <StatCard label="High-priority episodes" value={highRiskCount} detail="Either outcome score is in the High band." />
        <StatCard label="CKD SHAP plots" value={4} detail="One bar plot and three dependence plots." />
        <StatCard label="Remission SHAP plots" value={5} detail="One bar plot and four dependence plots." />
      </div>
      <div className="panel p-5">
        <h2 className="text-lg font-semibold text-ink">Export-ready summary</h2>
        <pre className="mt-4 whitespace-pre-wrap rounded-md border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-700">{text}</pre>
      </div>
    </section>
  );
}

export default function App() {
  const [user, setUser] = useState<PresentationUser | null>(() => readPresentationUser());
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [active, setActive] = useState<ModuleName>("Cohort Overview");
  const [selectedPatientId, setSelectedPatientId] = useState("");
  const [error, setError] = useState("");
  const [retryToken, setRetryToken] = useState(0);
  const [notifications, setNotifications] = useState<PresentationNotification[]>([]);
  const [notificationDisclosure, setNotificationDisclosure] = useState("");
  const [notificationOpen, setNotificationOpen] = useState(false);
  const selectedPatient = useMemo(() => data?.patients.find((patient) => patient.id === selectedPatientId) ?? data?.patients[0], [data, selectedPatientId]);

  useEffect(() => {
    if (!user) return;
    setError("");
    loadDashboard()
      .then((payload) => {
        setData(payload);
        setSelectedPatientId((current) => current || payload.patients[0]?.id || "");
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to load dashboard."));
    loadNotifications()
      .then((feed) => {
        setNotifications(feed.notifications);
        setNotificationDisclosure(feed.disclosure);
      })
      .catch(() => {
        setNotifications([]);
        setNotificationDisclosure("Notification preview is temporarily unavailable; clinical modules remain accessible.");
      });
  }, [user, retryToken]);

  function signIn(nextUser: PresentationUser, remember: boolean) {
    window.localStorage.removeItem(SESSION_KEY);
    window.sessionStorage.removeItem(SESSION_KEY);
    (remember ? window.localStorage : window.sessionStorage).setItem(SESSION_KEY, JSON.stringify(nextUser));
    setUser(nextUser);
  }

  function signOut() {
    window.localStorage.removeItem(SESSION_KEY);
    window.sessionStorage.removeItem(SESSION_KEY);
    setUser(null);
    setData(null);
    setNotifications([]);
    setNotificationOpen(false);
  }

  if (!user) return <LoginPage onSignIn={signIn} />;

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-100 p-6">
        <div className="panel max-w-lg p-6">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-50 text-rose-700"><ShieldAlert size={21} /></div>
          <h1 className="mt-4 text-xl font-semibold text-ink">Workspace temporarily unavailable</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">{error}</p>
          <button className="primary-button mt-5" onClick={() => setRetryToken((value) => value + 1)}><RotateCcw size={17} /> Try again</button>
        </div>
      </main>
    );
  }

  if (!data || !selectedPatient) {
    return (
      <main className="min-h-screen bg-slate-100 p-6 lg:pl-80">
        <div className="mx-auto max-w-6xl animate-pulse space-y-6 pt-12">
          <div className="h-7 w-64 rounded bg-slate-200" />
          <div className="grid gap-4 md:grid-cols-4">{[0, 1, 2, 3].map((item) => <div key={item} className="h-32 rounded-xl bg-white shadow-sm" />)}</div>
          <div className="grid gap-5 lg:grid-cols-2"><div className="h-72 rounded-xl bg-white" /><div className="h-72 rounded-xl bg-white" /></div>
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-500"><Loader2 className="animate-spin text-clinical" size={18} /> Preparing the clinical workspace…</div>
        </div>
      </main>
    );
  }

  function selectAndOpen(module: ModuleName, patientId: string) {
    setSelectedPatientId(patientId);
    setActive(module);
  }

  function openNotificationPatient(episodeId: string) {
    selectAndOpen("Patient Risk Assessment", episodeId);
    setNotifications((current) => current.map((item) => ({ ...item, read: true })));
    setNotificationOpen(false);
  }

  const unreadCount = notifications.filter((notification) => !notification.read).length;

  return (
    <div className="min-h-screen bg-slate-100 text-ink">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-72 border-r border-slate-200 bg-white px-4 py-5 lg:block">
        <div className="h-24 w-full overflow-hidden" aria-label="SLECare">
          <img
            src="/slecare-logo.png"
            alt="SLECare"
            className="h-full w-full object-cover object-center"
          />
        </div>
        <nav className="mt-4 space-y-1">
          {data.modules.map((module, index) => {
            const Icon = navIcons[index];
            return (
              <button key={module} className={`nav-item ${active === module ? "active" : ""}`} onClick={() => setActive(module)}>
                <Icon size={18} />
                {module}
              </button>
            );
          })}
        </nav>
        <div className="absolute bottom-5 left-4 right-4 rounded-xl border border-emerald-100 bg-emerald-50 p-4">
          <p className="flex items-center gap-2 text-xs font-semibold text-emerald-800"><span className="h-2 w-2 rounded-full bg-emerald-500" /> System ready</p>
          <p className="mt-1 text-[11px] leading-4 text-emerald-700">Models available · linkage verified</p>
        </div>
      </aside>
      <WorkspaceHeader active={active} modules={data.modules} user={user} unreadCount={unreadCount} onNavigate={setActive} onNotifications={() => setNotificationOpen(true)} onSignOut={signOut} />
      <main className="px-4 py-6 lg:ml-72 lg:px-8">
        <p className="mb-5 rounded-lg border border-teal-100 bg-teal-50 px-4 py-3 text-sm text-teal-900">
          Synthetic demo data and models. Use fictional records only.
        </p>
        {active === "Cohort Overview" && <CohortOverviewModule data={data} onDashboardUpdate={setData} />}
        {active === "Patient Risk Assessment" && (
          <PatientRiskAssessment data={data} selectedPatient={selectedPatient} setSelectedPatientId={setSelectedPatientId} />
        )}
        {active === "High-Risk Patients" && (
          <HighRiskPatients
            patients={data.patients}
            onSelectAssessment={(id) => selectAndOpen("Patient Risk Assessment", id)}
            onSelectTimeline={(id) => selectAndOpen("Patient Timeline", id)}
          />
        )}
        {active === "Patient Timeline" && (
          <PatientTimeline selectedPatient={selectedPatient} patients={data.patients} setSelectedPatientId={setSelectedPatientId} />
        )}
        {active === "Global Risk Drivers" && <GlobalRiskDrivers data={data} />}
        {active === "Research Export" && <ResearchExport data={data} />}
        {active === "Patient Twins" && <TwinsModule selectedPatient={selectedPatient} />}
      </main>
      <NotificationCenter open={notificationOpen} notifications={notifications} disclosure={notificationDisclosure} onClose={() => setNotificationOpen(false)} onOpenPatient={openNotificationPatient} />
    </div>
  );
}
