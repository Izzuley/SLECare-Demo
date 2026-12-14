import type {
  CohortEpisode,
  CohortImportPreview,
  DashboardPayload,
  NotificationFeed,
  NotificationSettings,
  NotificationSettingsResponse,
  PresentationDelivery,
  RiskResult,
  SimulationResult,
  TwinsResult,
  IntakeFieldError,
} from "../types";

export class IntakeApiError extends Error {
  errors: IntakeFieldError[];

  constructor(message: string, errors: IntakeFieldError[]) {
    super(message);
    this.name = "IntakeApiError";
    this.errors = errors;
  }
}

async function intakeError(response: Response): Promise<IntakeApiError> {
  const payload = await response.json().catch(() => ({}));
  const errors: IntakeFieldError[] = Array.isArray(payload.errors) ? payload.errors : [];
  const message = errors.length
    ? errors.map((item: { row?: number; field?: string; message?: string }) => `${item.row && item.row > 1 ? `Row ${item.row}: ` : ""}${item.message ?? "Invalid value"}`).join("\n")
    : "Patient intake could not be completed.";
  return new IntakeApiError(message, errors);
}

async function modelRequestError(response: Response, fallback: string): Promise<Error> {
  if (response.status === 400) {
    const payload = await response.json().catch(() => null);
    if (typeof payload?.detail === "string") return new Error(payload.detail);
  }
  return new Error(fallback);
}

export async function loadDashboard(): Promise<DashboardPayload> {
  const response = await fetch("/api/dashboard");
  if (!response.ok) {
    throw new Error("Dashboard data service is unavailable.");
  }
  return response.json();
}

export async function predictPatient(
  patientRef: string,
  inputs: Record<string, number | string | null>,
  target?: "ckd" | "remission",
): Promise<RiskResult> {
  const response = await fetch("/api/predict", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ patientRef, inputs, target }),
  });
  if (!response.ok) {
    throw await modelRequestError(response, "Prediction service is unavailable.");
  }
  return response.json();
}

export async function simulatePatient(
  patientRef: string,
  modifiedInputs: Record<string, number | string | null>,
  baselineInputs: Record<string, number | string | null>,
): Promise<SimulationResult> {
  const response = await fetch("/api/simulate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ patientRef, modifiedInputs, baselineInputs }),
  });
  if (!response.ok) {
    throw await modelRequestError(response, "Simulation service is unavailable.");
  }
  return response.json();
}

export async function loadTwins(
  patientRef: string,
  clinicalInputs: Record<string, number | string | null>,
  n = 12,
): Promise<TwinsResult> {
  const response = await fetch("/api/twins", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ episodeId: patientRef, clinicalInputs, n }),
  });
  if (!response.ok) {
    throw await modelRequestError(response, "Twin constellation service is unavailable.");
  }
  return response.json();
}

export async function addCohortPatient(
  patient: Record<string, string | number | null>,
): Promise<{ episode: CohortEpisode; dashboard: DashboardPayload }> {
  const response = await fetch("/api/cohort/patients", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patient),
  });
  if (!response.ok) throw await intakeError(response);
  return response.json();
}

export async function previewCohortImport(file: File): Promise<CohortImportPreview> {
  const form = new FormData();
  form.append("file", file);
  const response = await fetch("/api/cohort/import/preview", { method: "POST", body: form });
  if (!response.ok) throw await intakeError(response);
  return response.json();
}

export async function commitCohortImport(
  previewToken: string,
): Promise<{ addedCount: number; episodes: CohortEpisode[]; dashboard: DashboardPayload }> {
  const response = await fetch("/api/cohort/import/commit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ previewToken }),
  });
  if (!response.ok) throw await intakeError(response);
  return response.json();
}

export function cohortImportTemplateUrl(): string {
  return "/api/cohort/import-template.csv";
}

export function researchBundleUrl(): string {
  return "/api/exports/research-bundle.zip";
}

export async function loadNotifications(): Promise<NotificationFeed> {
  const response = await fetch("/api/presentation/notifications");
  if (!response.ok) throw new Error("Notification service is unavailable.");
  return response.json();
}

export async function loadNotificationSettings(): Promise<NotificationSettingsResponse> {
  const response = await fetch("/api/presentation/notification-settings");
  if (!response.ok) throw new Error("Notification settings are unavailable.");
  return response.json();
}

export async function saveNotificationSettings(
  settings: NotificationSettings,
): Promise<NotificationSettingsResponse> {
  const response = await fetch("/api/presentation/notification-settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.detail || "Unable to save notification settings.");
  return payload;
}

export async function sendTestNotification(email: string): Promise<PresentationDelivery> {
  const response = await fetch("/api/presentation/notifications/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.detail || "Unable to create test delivery.");
  return payload.delivery;
}
