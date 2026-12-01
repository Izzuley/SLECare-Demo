export type ModuleName =
  | "Cohort Overview"
  | "Patient Risk Assessment"
  | "High-Risk Patients"
  | "Patient Timeline"
  | "Global Risk Drivers"
  | "Research Export"
  | "Patient Twins";

export type PresentationUser = {
  name: string;
  email: string;
  role: string;
  signedInAt: string;
};

export type PresentationNotification = {
  id: string;
  kind: "high_priority_transition";
  title: string;
  message: string;
  episodeId: string;
  patientDisplayId: string;
  triggerOutcome: "CKD" | "Delayed remission";
  previousBand: RiskCategory;
  currentBand: RiskCategory;
  previousScore: number;
  currentScore: number;
  createdAt: string;
  read: boolean;
  source: "presentation_scenario";
};

export type NotificationSettings = {
  email: string;
  emailEnabled: boolean;
  highPriorityOnly: boolean;
  digestEnabled: boolean;
  updatedAt: string | null;
};

export type PresentationDelivery = {
  id: string;
  recipient: string;
  subject: string;
  status: "presentation_queued";
  createdAt: string;
  provider: "in_memory_presentation";
  disclosure: string;
};

export type NotificationFeed = {
  serviceVersion: string;
  generatedAt: string;
  mode: "presentation";
  notifications: PresentationNotification[];
  disclosure: string;
};

export type NotificationSettingsResponse = {
  serviceVersion: string;
  mode: "in_memory_presentation";
  settings: NotificationSettings;
  recentDeliveries: PresentationDelivery[];
  disclosure: string;
};

export type RiskCategory = "Low" | "Moderate" | "High";

export type ReviewPriority = {
  band: RiskCategory;
  score: number;
  meanScore: number;
  triggerOutcome: "CKD" | "Delayed remission";
  mainReason: string;
  basis: string;
  disclaimer: string;
};

export type ShapDriver = {
  feature: string;
  displayName: string;
  value: string | number | boolean | null;
  shapValue: number;
  direction: "increases risk" | "reduces risk";
  rank: number;
  clinicalMeaning: string;
  evidenceScope: string;
};

export type RiskOutcome = {
  target: "CKD" | "Delayed remission";
  targetEvent: string;
  modelFile: string;
  modelHash: string;
  probability: number;
  riskCategory: RiskCategory;
  thresholdNotes: string;
  thresholdVersion: string;
  scoreKind: "uncalibrated_catboost_model_score";
  topRiskDrivers: ShapDriver[];
  protectiveFactors: ShapDriver[];
};

export type RiskResult = {
  schemaVersion: string;
  patientRef: string;
  generatedAt: string;
  predictionKind: "summary" | "full";
  predictionSource: "catboost" | "mock";
  shapSource: "local_shap" | "mock_shap";
  thresholdMetadata?: ThresholdMetadata;
  dataLinkageVersion?: string;
  inputValidation: { missingRequiredFields: string[]; invalidFields?: string[]; warnings: string[] };
  outcomes: RiskOutcome[];
  reviewPriority: ReviewPriority | null;
  llmExplanation: {
    summary: string;
    mainDrivers: string[];
    protectiveFactors: string[];
    safetyNote: string;
  };
};

export type TimelinePoint = {
  month: number;
  label: string;
  creatinine: number | null;
  upci: number | null;
};

export type PatientRow = {
  id: string;
  episodeId: string;
  patientId: string;
  displayId: string;
  rawIndex: number;
  race: number | string | null;
  gender: number | string | null;
  ageAtInduction: number | null;
  biopsyDate: string | null;
  yearActiveLn: number | null;
  inductionIntervalMonths: number | null;
  latestMarker: number | null;
  inputs: Record<string, number | string | null>;
  clinicalInputs: Record<string, number | string | null>;
  timeline: TimelinePoint[];
  timelineEvents: {
    kind: string;
    label: string;
    date: string | null;
    month: number | null;
    status: "recorded" | "unavailable" | "unknown" | "yes" | "no";
  }[];
  recordedOutcomes: Record<"ckd" | "delayedRemission" | "relapse", boolean | null>;
  modelAvailability: { ckd: boolean; remission: boolean };
  prediction: RiskResult;
  reviewPriority: ReviewPriority;
};

export type CohortEpisode = {
  episodeId: string;
  patientId: string;
  displayId: string;
  lnClass: string | null;
  ageAtInduction: number | null;
  yearActiveLn: number | null;
  outcomes: {
    remission12: boolean | null;
    ckd24: boolean | null;
    relapse24: boolean | null;
  };
  proteinuria: { month: number; value: number | null }[];
  creatinine: { month: number; value: number | null }[];
  entrySource: "source_workbook" | "manual" | "spreadsheet_import";
  createdAt: string | null;
  assessmentStatus: "source_cohort" | "not_assessed";
};

export type IntakeFieldError = {
  row: number;
  field: string;
  message: string;
};

export type CohortImportPreview = {
  valid: boolean;
  filename: string;
  totalRows: number;
  validRows: number;
  duplicateRows: number;
  errors: IntakeFieldError[];
  previewToken?: string;
};

export type SimulationDelta = {
  target: "CKD" | "Delayed remission";
  targetEvent: string;
  baselineProbability: number;
  simulatedProbability: number;
  delta: number;
  deltaPercentagePoints: number;
  baselineCategory: RiskCategory;
  simulatedCategory: RiskCategory;
  direction: "reduced" | "increased" | "unchanged";
};

export type SimulationResult = {
  schemaVersion: string;
  patientRef: string;
  generatedAt: string;
  modifiedInputs: Record<string, number | string | null>;
  baseline: RiskResult;
  simulated: RiskResult;
  deltas: SimulationDelta[];
  safetyNote: string;
};

export type ModifiableDriver = {
  feature: string;
  displayName: string;
  baselineValue: number | string | null;
  comparisonValue: number;
  perturbation: string;
  baselineRisk: number;
  simulatedRisk: number;
  riskReduction: number;
  riskReductionPct: number;
  confidence: "Low" | "Low-Moderate" | "Moderate";
  clinicalMeaning: string;
  evidenceScope: string;
  rank: number;
};

export type DriverEngineResult = {
  schemaVersion: string;
  patientRef: string;
  generatedAt: string;
  baselineRisk: Record<"CKD" | "Delayed remission", number>;
  rankings: Record<"CKD" | "Delayed remission", ModifiableDriver[]>;
  topDriver: Record<"CKD" | "Delayed remission", ModifiableDriver | null>;
  safetyNote: string;
};

export type TwinLens = "ckd" | "delayedRemission" | "relapse";

export type TwinOutcomes = Record<TwinLens, boolean | null>;

export type TwinTrajectoryPoint = {
  month: number;
  upci: number | null;
  creatinine: number | null;
};

export type TwinMatchedFeature = {
  feature: string;
  displayName: string;
  queryValue: number | string | boolean | null;
  twinValue: number | string | boolean | null;
};

export type CohortPoint = {
  id: string;
  x: number;
  y: number;
  outcomes: TwinOutcomes;
};

export type TwinPoint = CohortPoint & {
  displayId: string;
  similarity: number;
  trajectory: TwinTrajectoryPoint[];
  matchedOn: TwinMatchedFeature[];
};

export type TwinOutcomeBreakdown = Record<
  TwinLens,
  { positive: number; total: number; pct: number }
>;

export type TwinsResult = {
  schemaVersion: string;
  patientRef: string;
  generatedAt: string;
  n: number;
  query: { x: number; y: number };
  cohort: CohortPoint[];
  twins: TwinPoint[];
  outcomeBreakdown: TwinOutcomeBreakdown;
  safetyNote: string;
};

export type DashboardPayload = {
  modules: ModuleName[];
  generatedAt: string;
  dataQuality: {
    status: "verified" | "unavailable";
    version: string;
    rawEpisodes: number;
    ckdLinked: number;
    remissionLinked: number;
    dualLinked: number;
    unionLinked: number;
    targetAudit: string;
    notes: string[];
  };
  thresholdMetadata: ThresholdMetadata;
  capabilities: Record<string, boolean>;
  cohort: {
    rawRecords: number;
    uniquePatients: number;
    episodes: CohortEpisode[];
    ckdModelReadyRecords: number;
    remissionModelReadyRecords: number;
    ckdDistribution: { name: string; value: number }[];
    delayedRemissionDistribution: { name: string; value: number }[];
    raceDistribution: { name: string; value: number }[];
    genderDistribution: { name: string; value: number }[];
    summaryStats: { field: string; label: string; median: number; mean: number; available: number }[];
  };
  patients: PatientRow[];
  featureLists: { ckd: string[]; remission: string[] };
  shapAssets: {
    ckd: { barPlot: string; dependencePlots: { title: string; src: string }[] };
    remission: { barPlot: string; dependencePlots: { title: string; src: string }[] };
  };
};

export type ThresholdMetadata = {
  version: string;
  kind: "prototype_model_score_band";
  lowUpperExclusive: number;
  highLowerInclusive: number;
  nativeClassBoundary: number;
  label: string;
  rationale: string;
};
