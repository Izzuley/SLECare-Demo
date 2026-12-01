import { useEffect, useState } from "react";
import { ArrowRight, BellRing, CheckCircle2, Loader2, Mail, Settings2, X } from "lucide-react";

import {
  loadNotificationSettings,
  saveNotificationSettings,
  sendTestNotification,
} from "../services/api";
import type {
  NotificationSettings,
  NotificationSettingsResponse,
  PresentationDelivery,
  PresentationNotification,
} from "../types";

type Props = {
  open: boolean;
  notifications: PresentationNotification[];
  disclosure: string;
  onClose: () => void;
  onOpenPatient: (episodeId: string) => void;
};

function timeLabel(value: string) {
  const minutes = Math.max(1, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  return minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} hr ago`;
}

export function NotificationCenter({ open, notifications, disclosure, onClose, onOpenPatient }: Props) {
  const [settingsMode, setSettingsMode] = useState(false);
  const [settingsResponse, setSettingsResponse] = useState<NotificationSettingsResponse | null>(null);
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [delivery, setDelivery] = useState<PresentationDelivery | null>(null);

  useEffect(() => {
    if (!open || settingsResponse) return;
    loadNotificationSettings()
      .then((response) => {
        setSettingsResponse(response);
        setSettings(response.settings);
      })
      .catch(() => setMessage("Notification settings could not be loaded."));
  }, [open, settingsResponse]);

  if (!open) return null;

  async function save() {
    if (!settings) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await saveNotificationSettings(settings);
      setSettingsResponse(response);
      setSettings(response.settings);
      setMessage("Alert preferences saved.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to save settings.");
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    if (!settings) return;
    setBusy(true);
    setMessage("");
    try {
      const receipt = await sendTestNotification(settings.email);
      setDelivery(receipt);
      setMessage("Test alert queued successfully.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to create test delivery.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/25 backdrop-blur-[1px]" onMouseDown={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Notifications"
        className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <p className="text-lg font-semibold text-ink">{settingsMode ? "Email alerts" : "Notifications"}</p>
            <p className="text-xs text-slate-500">Patient monitoring workspace</p>
          </div>
          <div className="flex items-center gap-1">
            <button className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Notification settings" onClick={() => setSettingsMode((current) => !current)}>
              <Settings2 size={19} />
            </button>
            <button className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close notifications" onClick={onClose}>
              <X size={20} />
            </button>
          </div>
        </div>

        {settingsMode ? (
          <div className="flex-1 overflow-y-auto p-5">
            {!settings ? (
              <div className="flex h-48 items-center justify-center"><Loader2 className="animate-spin text-clinical" /></div>
            ) : (
              <div className="space-y-5">
                <div className="rounded-xl border border-teal-100 bg-teal-50 p-4">
                  <div className="flex gap-3"><Mail className="shrink-0 text-clinical" size={20} /><div><p className="text-sm font-semibold text-teal-950">High-priority email alerts</p><p className="mt-1 text-xs leading-5 text-teal-800">Notify the clinical team when a monitored episode enters High review priority.</p></div></div>
                </div>
                <label className="block">
                  <span className="label">Alert recipient</span>
                  <input className="input mt-2" type="email" value={settings.email} onChange={(event) => setSettings({ ...settings, email: event.target.value })} />
                </label>
                <label className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 p-4">
                  <span><span className="block text-sm font-semibold text-ink">Email notifications</span><span className="mt-1 block text-xs leading-5 text-slate-500">Notify when a monitored episode enters High review priority.</span></span>
                  <input type="checkbox" className="mt-1 h-5 w-5 accent-teal-700" checked={settings.emailEnabled} onChange={(event) => setSettings({ ...settings, emailEnabled: event.target.checked })} />
                </label>
                <label className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 p-4">
                  <span><span className="block text-sm font-semibold text-ink">Daily digest</span><span className="mt-1 block text-xs leading-5 text-slate-500">Include a morning summary of the review queue.</span></span>
                  <input type="checkbox" className="mt-1 h-5 w-5 accent-teal-700" checked={settings.digestEnabled} onChange={(event) => setSettings({ ...settings, digestEnabled: event.target.checked })} />
                </label>
                <div className="flex gap-2">
                  <button className="primary-button flex-1" disabled={busy} onClick={save}>{busy ? <Loader2 className="animate-spin" size={17} /> : <CheckCircle2 size={17} />} Save</button>
                  <button className="secondary-button flex-1" disabled={busy} onClick={sendTest}><BellRing size={17} /> Send test</button>
                </div>
                {message && <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">{message}</p>}
                {delivery && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                    <p className="text-sm font-semibold text-emerald-900">Delivery receipt · {delivery.id}</p>
                    <p className="mt-1 text-xs text-emerald-800">Queued for {delivery.recipient}</p>
                    <p className="mt-2 text-xs leading-5 text-emerald-700">Delivery status: queued</p>
                  </div>
                )}
                <p className="text-xs leading-5 text-slate-500">{settingsResponse?.disclosure}</p>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto">
            <div className="border-b border-slate-100 bg-slate-50 px-5 py-3 text-xs leading-5 text-slate-500">{disclosure}</div>
            {notifications.map((notification) => (
              <button
                key={notification.id}
                className="group w-full border-b border-slate-100 px-5 py-5 text-left hover:bg-slate-50"
                onClick={() => onOpenPatient(notification.episodeId)}
              >
                <div className="flex gap-3">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-700"><BellRing size={17} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-3"><span className="text-sm font-semibold text-ink">{notification.title}</span><span className="shrink-0 text-xs text-slate-400">{timeLabel(notification.createdAt)}</span></span>
                    <span className="mt-1 block text-sm leading-5 text-slate-600">{notification.message}</span>
                    <span className="mt-3 inline-flex items-center gap-2 text-xs font-semibold text-clinical">Moderate {notification.previousScore.toFixed(2)} <ArrowRight size={13} /> High {notification.currentScore.toFixed(2)}</span>
                    <span className="mt-3 flex items-center gap-1 text-xs font-semibold text-slate-500 group-hover:text-clinical">Open patient assessment <ArrowRight size={13} /></span>
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
