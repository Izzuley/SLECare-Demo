import { useMemo, useState } from "react";
import { Download, RotateCcw, Search, UserPlus, Users } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { CohortEpisode, DashboardPayload } from "../types";
import { PatientIntakeModal } from "./PatientIntakeModal";

type OutcomeKey = "remission12" | "ckd24" | "relapse24";
type ComparisonDimension = "lnClass" | "ageGroup" | "episodePeriod";
type KidneyMeasure = "proteinuria" | "creatinine";

const outcomeLabels: Record<OutcomeKey, string> = {
  remission12: "Remission by 12 months",
  ckd24: "CKD by 24 months",
  relapse24: "Relapse within 24 months",
};

function csvCell(value: string | number | null | undefined): string {
  let cell = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  return `"${cell.replace(/"/g, '""')}"`;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function outcomeSummary(episodes: CohortEpisode[], outcome: OutcomeKey) {
  const available = episodes.filter((episode) => episode.outcomes[outcome] !== null);
  const positive = available.filter((episode) => episode.outcomes[outcome] === true).length;
  return {
    positive,
    available: available.length,
    percent: available.length ? Math.round((positive / available.length) * 100) : 0,
  };
}

function groupLabel(episode: CohortEpisode, dimension: ComparisonDimension): string {
  if (dimension === "lnClass") return episode.lnClass ?? "Class unavailable";
  if (dimension === "ageGroup") {
    if (episode.ageAtInduction === null) return "Age unavailable";
    if (episode.ageAtInduction < 25) return "Under 25";
    if (episode.ageAtInduction < 35) return "25–34";
    if (episode.ageAtInduction < 45) return "35–44";
    return "45 and over";
  }
  if (episode.yearActiveLn === null) return "Year unavailable";
  const start = Math.floor((episode.yearActiveLn - 1) / 5) * 5 + 1;
  return `${start}–${start + 4}`;
}

function recordedOutcome(value: boolean | null): string {
  if (value === null) return "Unavailable";
  return value ? "Yes" : "No";
}

function OutcomeCard({
  label,
  positive,
  available,
  percent,
  accent,
}: {
  label: string;
  positive: number;
  available: number;
  percent: number;
  accent: string;
}) {
  return (
    <div className="panel overflow-hidden">
      <div className={`h-1 ${accent}`} />
      <div className="p-5">
        <p className="text-sm font-semibold text-slate-600">{label}</p>
        <p className="mt-3 text-3xl font-semibold text-ink">{percent}%</p>
        <p className="mt-1 text-sm text-slate-500">{positive} of {available} recorded episodes</p>
      </div>
    </div>
  );
}

export function CohortOverviewModule({
  data,
  onDashboardUpdate,
}: {
  data: DashboardPayload;
  onDashboardUpdate: (dashboard: DashboardPayload) => void;
}) {
  const episodes = data.cohort.episodes;
  const [patientQuery, setPatientQuery] = useState("");
  const [lnClass, setLnClass] = useState("All");
  const [year, setYear] = useState("All");
  const [kidneyMeasure, setKidneyMeasure] = useState<KidneyMeasure>("proteinuria");
  const [comparisonOutcome, setComparisonOutcome] = useState<OutcomeKey>("remission12");
  const [comparisonDimension, setComparisonDimension] = useState<ComparisonDimension>("lnClass");
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [showPatients, setShowPatients] = useState(false);
  const [intakeOpen, setIntakeOpen] = useState(false);

  const classOptions = useMemo(
    () => [...new Set(episodes.map((episode) => episode.lnClass).filter((value): value is string => Boolean(value)))].sort(),
    [episodes],
  );
  const yearOptions = useMemo(
    () => [...new Set(episodes.map((episode) => episode.yearActiveLn).filter((value): value is number => value !== null))].sort((a, b) => b - a),
    [episodes],
  );

  const filteredEpisodes = useMemo(() => {
    const query = patientQuery.trim().toLowerCase();
    return episodes.filter((episode) => {
      const matchesPatient = !query || episode.patientId.toLowerCase().includes(query) || episode.episodeId.toLowerCase().includes(query);
      const matchesClass = lnClass === "All" || episode.lnClass === lnClass;
      const matchesYear = year === "All" || episode.yearActiveLn === Number(year);
      return matchesPatient && matchesClass && matchesYear;
    });
  }, [episodes, lnClass, patientQuery, year]);

  const uniquePatients = useMemo(
    () => new Set(filteredEpisodes.map((episode) => episode.patientId)).size,
    [filteredEpisodes],
  );
  const remission = outcomeSummary(filteredEpisodes, "remission12");
  const ckd = outcomeSummary(filteredEpisodes, "ckd24");
  const relapse = outcomeSummary(filteredEpisodes, "relapse24");

  const progression = useMemo(() => {
    const months = kidneyMeasure === "proteinuria" ? [0, 3, 6, 12, 18, 24] : [0, 24];
    return months.map((month) => {
      const values = filteredEpisodes
        .map((episode) => episode[kidneyMeasure].find((point) => point.month === month)?.value ?? null)
        .filter((value): value is number => value !== null);
      const midpoint = median(values);
      return {
        month,
        label: month === 0 ? "Baseline" : `${month} months`,
        median: midpoint === null ? null : Number(midpoint.toFixed(kidneyMeasure === "proteinuria" ? 2 : 1)),
        available: values.length,
      };
    });
  }, [filteredEpisodes, kidneyMeasure]);

  const comparison = useMemo(() => {
    const groups = new Map<string, CohortEpisode[]>();
    filteredEpisodes.forEach((episode) => {
      const group = groupLabel(episode, comparisonDimension);
      groups.set(group, [...(groups.get(group) ?? []), episode]);
    });
    return [...groups.entries()]
      .map(([group, groupEpisodes]) => ({ group, ...outcomeSummary(groupEpisodes, comparisonOutcome) }))
      .filter((item) => item.available > 0)
      .sort((a, b) => a.group.localeCompare(b.group, undefined, { numeric: true }));
  }, [comparisonDimension, comparisonOutcome, filteredEpisodes]);

  const matchingEpisodes = useMemo(
    () => selectedGroup
      ? filteredEpisodes.filter((episode) => groupLabel(episode, comparisonDimension) === selectedGroup)
      : filteredEpisodes,
    [comparisonDimension, filteredEpisodes, selectedGroup],
  );

  function resetFilters() {
    setPatientQuery("");
    setLnClass("All");
    setYear("All");
    setSelectedGroup(null);
  }

  function exportFilteredCohort() {
    const header = ["episode_id", "patient_id", "ln_class", "age_at_induction", "active_ln_year", "remission_12_months", "ckd_24_months", "relapse_24_months", "entry_source", "assessment_status", "created_at"];
    const rows = matchingEpisodes.map((episode) => [
      episode.episodeId,
      episode.patientId,
      episode.lnClass,
      episode.ageAtInduction,
      episode.yearActiveLn,
      recordedOutcome(episode.outcomes.remission12),
      recordedOutcome(episode.outcomes.ckd24),
      recordedOutcome(episode.outcomes.relapse24),
      episode.entrySource,
      episode.assessmentStatus,
      episode.createdAt,
    ]);
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "slecare-filtered-cohort.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <h1 className="text-2xl font-semibold text-ink md:text-3xl">Cohort Overview</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button className="primary-button" onClick={() => setIntakeOpen(true)}><UserPlus size={16} /> Add patients</button>
          <label className="relative min-w-52 flex-1 lg:flex-none">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <span className="sr-only">Find patient or episode</span>
            <input className="input py-2 pl-9" value={patientQuery} onChange={(event) => setPatientQuery(event.target.value)} placeholder="Find patient or episode" />
          </label>
          <label>
            <span className="sr-only">Filter by LN class</span>
            <select className="input py-2" value={lnClass} onChange={(event) => { setLnClass(event.target.value); setSelectedGroup(null); }}>
              <option value="All">All LN classes</option>
              {classOptions.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label>
            <span className="sr-only">Filter by active LN year</span>
            <select className="input py-2" value={year} onChange={(event) => { setYear(event.target.value); setSelectedGroup(null); }}>
              <option value="All">All years</option>
              {yearOptions.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <button className="secondary-button" onClick={resetFilters} disabled={!patientQuery && lnClass === "All" && year === "All"}>
            <RotateCcw size={16} /> Reset
          </button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="panel overflow-hidden">
          <div className="h-1 bg-slate-500" />
          <div className="p-5">
            <p className="text-sm font-semibold text-slate-600">Cohort</p>
            <p className="mt-3 text-3xl font-semibold text-ink">{uniquePatients}</p>
            <p className="mt-1 text-sm text-slate-500">patients · {filteredEpisodes.length} LN episodes</p>
          </div>
        </div>
        <OutcomeCard label="Remission by 12 months" {...remission} accent="bg-teal-600" />
        <OutcomeCard label="CKD by 24 months" {...ckd} accent="bg-rose-600" />
        <OutcomeCard label="Relapse within 24 months" {...relapse} accent="bg-amber-500" />
      </div>

      {filteredEpisodes.length === 0 ? (
        <div className="panel flex min-h-64 flex-col items-center justify-center p-8 text-center">
          <Search className="text-slate-400" size={28} />
          <h2 className="mt-3 text-lg font-semibold text-ink">No matching cohort episodes</h2>
          <button className="secondary-button mt-4" onClick={resetFilters}><RotateCcw size={16} /> Clear filters</button>
        </div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          <div className="panel p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-ink">Kidney health over time</h2>
                <p className="mt-1 text-xs text-slate-500">Median recorded value · hover to see the available sample</p>
              </div>
              <div className="segmented" aria-label="Kidney marker">
                <button className={kidneyMeasure === "proteinuria" ? "selected" : ""} onClick={() => setKidneyMeasure("proteinuria")}>Proteinuria</button>
                <button className={kidneyMeasure === "creatinine" ? "selected" : ""} onClick={() => setKidneyMeasure("creatinine")}>Creatinine</button>
              </div>
            </div>
            <div className="mt-4 h-72">
              <ResponsiveContainer>
                <LineChart data={progression} margin={{ left: 4, right: 16, top: 16, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} width={48} />
                  <Tooltip formatter={(value, _name, item) => [String(value), `Median · n=${item.payload.available}`]} />
                  <Line type="monotone" dataKey="median" stroke="#0f766e" strokeWidth={3} dot={{ r: 5, fill: "#0f766e" }} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="panel p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-ink">Where outcomes differed</h2>
                <p className="mt-1 text-xs text-slate-500">Observed cohort rates only; these comparisons do not show cause.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <label>
                  <span className="sr-only">Outcome to compare</span>
                  <select className="input py-2" value={comparisonOutcome} onChange={(event) => { setComparisonOutcome(event.target.value as OutcomeKey); setSelectedGroup(null); }}>
                    {Object.entries(outcomeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label>
                  <span className="sr-only">Group comparison</span>
                  <select className="input py-2" value={comparisonDimension} onChange={(event) => { setComparisonDimension(event.target.value as ComparisonDimension); setSelectedGroup(null); }}>
                    <option value="lnClass">By LN class</option>
                    <option value="ageGroup">By age group</option>
                    <option value="episodePeriod">By episode period</option>
                  </select>
                </label>
              </div>
            </div>
            <div className="mt-4 h-72">
              <ResponsiveContainer>
                <BarChart data={comparison} margin={{ left: 0, right: 12, top: 16, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="group" tick={{ fontSize: 11 }} interval={0} />
                  <YAxis domain={[0, 100]} tickFormatter={(value) => `${value}%`} tick={{ fontSize: 12 }} width={44} />
                  <Tooltip formatter={(value, _name, item) => [`${value}%`, `${item.payload.positive} of ${item.payload.available} episodes`]} />
                  <Bar dataKey="percent" fill="#2563eb" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${selectedGroup === null ? "border-blue-200 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-600"}`} onClick={() => setSelectedGroup(null)}>All groups</button>
              {comparison.map((item) => (
                <button key={item.group} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${selectedGroup === item.group ? "border-blue-200 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-600"}`} onClick={() => setSelectedGroup(item.group)}>{item.group}</button>
              ))}
            </div>
          </div>
        </div>
      )}

      {filteredEpisodes.length > 0 && (
        <div className="panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <h2 className="text-lg font-semibold text-ink">Matching patients</h2>
              <p className="mt-1 text-sm text-slate-500">{matchingEpisodes.length} episodes from {new Set(matchingEpisodes.map((episode) => episode.patientId)).size} patients{selectedGroup ? ` in ${selectedGroup}` : ""}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="secondary-button" onClick={() => setShowPatients((value) => !value)}><Users size={16} /> {showPatients ? "Hide patients" : "View patients"}</button>
              <button className="primary-button" onClick={exportFilteredCohort}><Download size={16} /> Export filtered cohort</button>
            </div>
          </div>
          {showPatients && (
            <div className="overflow-x-auto border-t border-slate-200">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Patient</th><th className="px-5 py-3">Episode</th><th className="px-5 py-3">LN class</th><th className="px-5 py-3">Source</th><th className="px-5 py-3">Assessment</th><th className="px-5 py-3">Remission 12M</th><th className="px-5 py-3">CKD 24M</th><th className="px-5 py-3">Relapse 24M</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {matchingEpisodes.slice(0, 25).map((episode) => (
                    <tr key={episode.episodeId} className="hover:bg-slate-50">
                      <td className="px-5 py-3 font-semibold text-ink">{episode.patientId}</td>
                      <td className="px-5 py-3 text-slate-600">{episode.episodeId}</td>
                      <td className="px-5 py-3 text-slate-600">{episode.lnClass ?? "Unavailable"}</td>
                      <td className="px-5 py-3 text-slate-600">{episode.entrySource === "source_workbook" ? "Source cohort" : episode.entrySource === "manual" ? "Manual" : "Spreadsheet"}</td>
                      <td className="px-5 py-3"><span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${episode.assessmentStatus === "not_assessed" ? "border-amber-200 bg-amber-50 text-amber-700" : "border-slate-200 bg-slate-50 text-slate-600"}`}>{episode.assessmentStatus === "not_assessed" ? "Not assessed" : "Source cohort"}</span></td>
                      <td className="px-5 py-3 text-slate-600">{recordedOutcome(episode.outcomes.remission12)}</td>
                      <td className="px-5 py-3 text-slate-600">{recordedOutcome(episode.outcomes.ckd24)}</td>
                      <td className="px-5 py-3 text-slate-600">{recordedOutcome(episode.outcomes.relapse24)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {matchingEpisodes.length > 25 && <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Showing the first 25 episodes. Export includes all {matchingEpisodes.length}.</p>}
            </div>
          )}
        </div>
      )}
      <PatientIntakeModal open={intakeOpen} onClose={() => setIntakeOpen(false)} onDashboardUpdate={onDashboardUpdate} />
    </section>
  );
}
