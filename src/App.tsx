import { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  ClipboardCopy,
  Download,
  FileText,
  LineChart as LineChartIcon,
  Loader2,
  Orbit,
  RotateCcw,
  Search,
  ShieldAlert,
  Stethoscope,
  Users,
} from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { loadDashboard, loadNotifications, researchBundleUrl } from "./services/api";
import { LoginPage } from "./components/LoginPage";
import { CohortOverviewModule } from "./components/CohortOverview";
import { NotificationCenter } from "./components/NotificationCenter";
import { PatientRiskAssessment, riskClass } from "./components/PatientRiskAssessment";
import { TwinsModule } from "./components/TwinsModule";
import { WorkspaceHeader } from "./components/WorkspaceHeader";
import type {
  DashboardPayload,
  ModuleName,
  PatientRow,
  PresentationNotification,
  PresentationUser,
  RiskCategory,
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

function StatCard({ label, value, detail }: { label: string; value: string | number; detail: string }) {
  return (
    <div className="panel p-5">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-3xl font-semibold text-ink">{value}</p>
      <p className="mt-2 text-sm text-slate-600">{detail}</p>
    </div>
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
