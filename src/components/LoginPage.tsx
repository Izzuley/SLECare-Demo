import { useState } from "react";
import { ArrowRight, CheckCircle2, Eye, EyeOff, LockKeyhole, ShieldCheck } from "lucide-react";

import type { PresentationUser } from "../types";

const DEMO_PROFILE_NAME = "Demo Clinician";

type Props = {
  onSignIn: (user: PresentationUser, remember: boolean) => void;
};

export function LoginPage({ onSignIn }: Props) {
  const [email, setEmail] = useState("clinician@slecare.demo");
  const [password, setPassword] = useState("demo-only");
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 6) {
      setError("Use the prefilled demo values.");
      return;
    }
    onSignIn(
      {
        name: DEMO_PROFILE_NAME,
        email,
        role: "Clinician Researcher",
        signedInAt: new Date().toISOString(),
      },
      remember,
    );
  }

  return (
    <main className="min-h-screen bg-slate-950 lg:grid lg:grid-cols-[1.08fr_0.92fr]">
      <section className="relative hidden overflow-hidden px-12 py-14 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_15%,rgba(20,184,166,0.22),transparent_36%),radial-gradient(circle_at_85%_80%,rgba(37,99,235,0.16),transparent_38%)]" />
        <div className="relative">
          <div className="inline-flex rounded-2xl bg-white p-3 shadow-2xl shadow-teal-950/30">
            <img src="/slecare-logo.png" alt="SLECare" className="h-14 w-48 object-cover object-center" />
          </div>
        </div>
        <div className="relative max-w-2xl">
          <p className="text-sm font-semibold uppercase tracking-[0.22em] text-teal-300">Clinical research workspace</p>
          <h1 className="mt-5 text-5xl font-semibold leading-[1.08] tracking-tight">
            See the cohort clearly. Focus review where it matters.
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-8 text-slate-300">
            SLECare brings cohort insight, patient-level CatBoost scores, local explanations, longitudinal review,
            and research exports into one focused lupus nephritis workflow.
          </p>
          <div className="mt-10 grid gap-4 sm:grid-cols-3">
            {["Canonical episode linkage", "Independent outcome scores", "Explainable review queue"].map((item) => (
              <div key={item} className="rounded-xl border border-white/10 bg-white/5 p-4 backdrop-blur">
                <CheckCircle2 className="text-teal-300" size={20} />
                <p className="mt-3 text-sm font-semibold text-slate-100">{item}</p>
              </div>
            ))}
          </div>
        </div>
        <p className="relative text-xs text-slate-500">SLECare clinical research workspace · Kuala Lumpur</p>
      </section>

      <section className="flex min-h-screen items-center justify-center bg-slate-50 px-5 py-10 sm:px-10">
        <div className="w-full max-w-md">
          <div className="mb-10 lg:hidden">
            <img src="/slecare-logo.png" alt="SLECare" className="h-16 w-52 object-cover object-center" />
          </div>
          <div className="mb-8">
            <div className="mb-5 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-clinical">
              <LockKeyhole size={22} />
            </div>
            <h2 className="text-3xl font-semibold tracking-tight text-ink">Welcome back</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">Sign in to open the SLECare clinical research workspace.</p>
          </div>

          <form className="space-y-5" onSubmit={submit}>
            <label className="block">
              <span className="label">Demo email</span>
              <input
                className="input mt-2"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label className="block">
              <span className="label">Password</span>
              <span className="relative mt-2 block">
                <input
                  className="input pr-11"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700"
                  onClick={() => setShowPassword((current) => !current)}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </span>
            </label>
            <div className="flex items-center justify-between gap-4 text-sm">
              <label className="flex items-center gap-2 text-slate-600">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 accent-teal-700"
                  checked={remember}
                  onChange={(event) => setRemember(event.target.checked)}
                />
                Keep me signed in
              </label>
              <button type="button" className="font-semibold text-clinical hover:text-teal-800" onClick={() => setError("This local demo uses the prefilled values.")}>Forgot password?</button>
            </div>
            {error && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{error}</p>}
            <button className="primary-button w-full py-3" type="submit">
              Open workspace <ArrowRight size={18} />
            </button>
          </form>

          <div className="mt-7 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex gap-3">
              <ShieldCheck className="mt-0.5 shrink-0 text-clinical" size={20} />
              <div>
                <p className="text-sm font-semibold text-ink">Synthetic demo workspace</p>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  Use the prefilled demo credentials and fictional records.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
