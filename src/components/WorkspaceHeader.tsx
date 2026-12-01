import { Bell, CheckCircle2, ChevronDown, LogOut, Menu, PlayCircle, UserRound, X } from "lucide-react";
import { useState } from "react";

import type { ModuleName, PresentationUser } from "../types";

type Props = {
  active: ModuleName;
  modules: ModuleName[];
  user: PresentationUser;
  unreadCount: number;
  onNavigate: (module: ModuleName) => void;
  onNotifications: () => void;
  onSignOut: () => void;
};

const tourSteps: { module: ModuleName; title: string; description: string }[] = [
  { module: "Cohort Overview", title: "1. Understand the cohort", description: "Start with linked-episode coverage and outcome distributions." },
  { module: "Patient Risk Assessment", title: "2. Explain one assessment", description: "Show independent CKD and delayed-remission scores with local drivers." },
  { module: "High-Risk Patients", title: "3. Prioritize today's review", description: "Move directly from the highest operational signal to the patient." },
  { module: "Patient Twins", title: "4. Compare and communicate", description: "Explore similar episodes, then close with the reproducible research export." },
];

export function WorkspaceHeader({ active, modules, user, unreadCount, onNavigate, onNotifications, onSignOut }: Props) {
  const [tourOpen, setTourOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur lg:ml-72">
        <div className="flex h-16 items-center justify-between gap-2 px-3 sm:px-4 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <div className="h-10 w-24 shrink-0 overflow-hidden sm:w-28 lg:hidden"><img src="/slecare-logo.png" alt="SLECare" className="h-full w-full object-cover object-center" /></div>
            <div className="hidden lg:block">
              <p className="truncate text-base font-semibold text-ink">{active}</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500"><CheckCircle2 className="text-emerald-600" size={13} /> Workspace ready · canonical data linked</p>
            </div>
            <label className="relative min-w-0 flex-1 lg:hidden">
              <Menu className="pointer-events-none absolute left-3 top-3 text-slate-400" size={17} />
              <select aria-label="Current module" className="input min-w-0 pl-9 pr-8" value={active} onChange={(event) => onNavigate(event.target.value as ModuleName)}>
                {modules.map((module) => <option key={module}>{module}</option>)}
              </select>
            </label>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button className="secondary-button hidden md:inline-flex" onClick={() => setTourOpen(true)}><PlayCircle size={17} /> Guided tour</button>
            <span className="hidden rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 xl:inline-flex">System online</span>
            <button className="relative rounded-lg border border-slate-200 bg-white p-2.5 text-slate-600 hover:bg-slate-50" aria-label={`Notifications, ${unreadCount} unread`} onClick={onNotifications}>
              <Bell size={19} />
              {unreadCount > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">{unreadCount}</span>}
            </button>
            <div className="relative">
              <button className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-1.5 pr-2 text-left hover:bg-slate-50" onClick={() => setAccountOpen((current) => !current)}>
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-50 font-semibold text-clinical">MI</span>
                <span className="hidden xl:block"><span className="block max-w-40 truncate text-xs font-semibold text-ink">{user.name}</span><span className="block text-[11px] text-slate-500">{user.role}</span></span>
                <ChevronDown className="hidden text-slate-400 xl:block" size={14} />
              </button>
              {accountOpen && (
                <div className="absolute right-0 mt-2 w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
                  <div className="border-b border-slate-100 px-3 py-3"><p className="text-sm font-semibold text-ink">{user.name}</p><p className="mt-1 truncate text-xs text-slate-500">{user.email}</p></div>
                  <button className="mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-50" onClick={onSignOut}><LogOut size={16} /> Sign out</button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {tourOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-[1px]" onMouseDown={() => setTourOpen(false)}>
          <div role="dialog" aria-modal="true" className="w-full max-w-2xl rounded-2xl bg-white shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between border-b border-slate-200 p-6"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-clinical">Guided workflow</p><h2 className="mt-2 text-2xl font-semibold text-ink">Review the clinical workflow, end to end</h2></div><button aria-label="Close guided tour" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" onClick={() => setTourOpen(false)}><X size={20} /></button></div>
            <div className="grid gap-3 p-6 sm:grid-cols-2">
              {tourSteps.map((step) => (
                <button key={step.module} className="rounded-xl border border-slate-200 p-4 text-left transition hover:border-teal-300 hover:bg-teal-50" onClick={() => { onNavigate(step.module); setTourOpen(false); }}>
                  <p className="text-sm font-semibold text-ink">{step.title}</p><p className="mt-2 text-xs leading-5 text-slate-500">{step.description}</p>
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3 rounded-b-2xl border-t border-slate-200 bg-slate-50 px-6 py-4 text-xs text-slate-500"><UserRound size={16} /> Designed for a concise clinician-researcher walkthrough.</div>
          </div>
        </div>
      )}
    </>
  );
}
