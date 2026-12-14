import { useEffect, useMemo, useState } from "react";
import { ArrowRight, FlaskConical, Gauge, Loader2, RotateCcw, SlidersHorizontal, Sparkles } from "lucide-react";

import { predictPatient, simulatePatient } from "../services/api";
import {
  defaultManualPredictionInputs,
  missingValueHelp,
  parseManualPredictionInputs,
  predictionInputOptions,
  requiredPredictionFeatures,
  selectedPredictionFeatures,
} from "../services/manualPrediction";
import type { PredictionTarget } from "../services/manualPrediction";
import type {
  DashboardPayload,
  PatientRow,
  ReviewPriority,
  RiskCategory,
  RiskOutcome,
  RiskResult,
  SimulationDelta,
  SimulationResult,
} from "../types";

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

// Continuous inputs exposed in the sensitivity explorer.
const modifiableFields = [
  "CREAT BASELINE",
  "ALBUMIN BASELINE",
  "C4 PRETX",
  "CHRONIC INDEX",
  "ACTIVE INDEX",
  "GLOBAL SCLEROSIS",
  "MONTH INTERVAL TO INDUCTION TX",
];

function toNumber(value: number | string | null): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function riskClass(category: RiskCategory) {
  if (category === "High") return "bg-rose-50 text-rose-700 border-rose-200";
  if (category === "Moderate") return "bg-amber-50 text-amber-700 border-amber-200";
  return "bg-emerald-50 text-emerald-700 border-emerald-200";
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
        Triggered by the higher {priority.triggerOutcome} model score ({priority.score.toFixed(2)}).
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
          <p className="mt-1 text-sm text-slate-600">Positive SHAP values raise the raw model score for this fictional episode. Negative values lower it.</p>
          <div className="mt-4 space-y-3">
            {outcome.topRiskDrivers.slice(0, 4).map((driver) => (
              <div key={`${outcome.target}-${driver.feature}`} className="rounded-md border border-slate-200 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-ink">{driver.displayName}</p>
                    <p className="text-sm text-slate-600">{driver.clinicalMeaning}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700">
                    +{driver.shapValue.toFixed(3)}
                  </span>
                </div>
              </div>
            ))}
          </div>
          {outcome.protectiveFactors.length > 0 && (
            <div className="mt-4">
              <p className="text-sm font-semibold text-slate-600">Contributions that lower the raw score</p>
              <p className="mt-1 text-sm text-slate-600">
                {outcome.protectiveFactors
                  .slice(0, 3)
                  .map((driver) => `${driver.displayName} (${driver.shapValue.toFixed(3)})`)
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
  const sign = delta.delta > 0 ? "+" : "";
  return (
    <div className="panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold text-slate-500">{delta.targetEvent}</p>
        <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${badgeClass}`}>
          {sign}{delta.delta.toFixed(4)} score change
        </span>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <div className="flex-1">
          <p className="text-xs uppercase tracking-wide text-slate-400">Baseline</p>
          <p className="text-2xl font-semibold text-ink">{delta.baselineProbability.toFixed(4)}</p>
          <span className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-xs font-semibold ${riskClass(delta.baselineCategory)}`}>
            {delta.baselineCategory}
          </span>
        </div>
        <ArrowRight className="shrink-0 text-slate-400" size={22} />
        <div className="flex-1">
          <p className="text-xs uppercase tracking-wide text-slate-400">Simulated</p>
          <p className="text-2xl font-semibold text-ink">{delta.simulatedProbability.toFixed(4)}</p>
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
          Compare model scores after changing inputs. Each model uses its own feature list.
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

export function PatientRiskAssessment({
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
          <p>Uncalibrated model scores for fictional episodes, with local SHAP explanations.</p>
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
              <p className="mt-2 text-xs text-slate-600">
                {manualFeatures.length} selected features for this model.
                {manualTarget === "remission" && " The baseline CKD marker is an input to the delayed-remission model."}
              </p>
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
            <h2 className="text-lg font-semibold text-ink">{result.outcomes.length === 2 ? "Separate outcome score bands" : "Selected model score"}</h2>
            <p className="mt-1 text-sm text-slate-600">
              {result.outcomes.length === 2 || manualTarget === "ckd" ? "The CKD target is CKD at 24 months. " : ""}
              {result.outcomes.length === 2 || manualTarget === "remission" ? "The delayed-remission target is absence of complete remission by 12 months." : ""}
            </p>
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            {result.outcomes.map((outcome) => <OutcomeCard key={outcome.target} outcome={outcome} />)}
          </div>
          {result.reviewPriority && <ReviewPriorityCard priority={result.reviewPriority} />}
          <div className="panel p-5">
            <div className="flex items-center gap-2">
              <Sparkles size={18} className="text-clinical" />
              <h2 className="text-lg font-semibold text-ink">Model score summary</h2>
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
