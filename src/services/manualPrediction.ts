export function requiredPredictionFeatures(featureLists: { ckd: string[]; remission: string[] }): string[] {
  return [...new Set([...featureLists.ckd, ...featureLists.remission])];
}

export type PredictionTarget = "ckd" | "remission";

export function selectedPredictionFeatures(
  featureLists: { ckd: string[]; remission: string[] }, target: PredictionTarget,
): string[] {
  return featureLists[target];
}

type InputOption = { value: number; label: string };
const binary = (zero = "0", one = "1"): InputOption[] => [
  { value: 0, label: zero }, { value: 1, label: one },
];
const antibody: InputOption[] = [
  { value: 0, label: "Negatif" }, { value: 1, label: "Positif" }, { value: 2, label: "Tidak Diuji" },
];
const categoricalOptions: Record<string, InputOption[]> = {
  GENDER: binary("Lelaki", "Perempuan"),
  RACE: [{ value: 0, label: "Melayu" }, { value: 1, label: "Cina" }, { value: 2, label: "India" }],
  "FIRST OR RELAPSE LN": [{ value: 1, label: "Pertama kali" }, { value: 2, label: "Relapse" }],
  "ANTIDSDNA PRE TX": antibody,
  "ANTIB2 GP1 IGG": antibody,
  "ACL IGM": antibody,
  "ANTIB2GP1 IGM": antibody,
  LA: antibody,
  "APL POSITIVE": [{ value: 0, label: "0" }, { value: 1, label: "1" }, { value: 2, label: "2 (source code; meaning unverified)" }],
};
for (const feature of [
  "MSK", "MUCOCUTANEOS", "NPSLE", "SEROSITIS", "ACE/ARB", "AC KIDNEY INJURY INITIAL (AKI)",
  "GLOBAL SCLEROSIS_MISSING", "CRESCENT_MISSING", "PULM", "GIT", "INDUCTION CYC", "CKD",
]) {
  categoricalOptions[feature] = binary();
}

export function predictionInputOptions(feature: string): InputOption[] | null {
  return categoricalOptions[feature] ?? null;
}

export function defaultManualPredictionInputs(features: string[]): Record<string, string> {
  return Object.fromEntries(features.map((feature) => [
    feature,
    String(predictionInputOptions(feature)?.[0].value ?? "0.00"),
  ]));
}

const missingValueFlags: Record<string, string> = {
  CRESCENT: "CRESCENT_MISSING",
  "GLOBAL SCLEROSIS": "GLOBAL SCLEROSIS_MISSING",
};

export function missingValueHelp(feature: string, selectedFeatures: string[]): string | null {
  const pairedMeasurement = Object.keys(missingValueFlags).find((measurement) => missingValueFlags[measurement] === feature);
  if (!pairedMeasurement) return null;
  return selectedFeatures.includes(pairedMeasurement)
    ? `1 = source measurement missing; ${pairedMeasurement} uses 0.`
    : "1 = source measurement missing.";
}

export function parseManualPredictionInputs(
  features: string[],
  raw: Record<string, string>,
): { inputs: Record<string, number>; missing: string[]; invalid: string[] } {
  const inputs: Record<string, number> = {};
  const missing: string[] = [];
  const invalid: string[] = [];

  for (const feature of features) {
    if (missingValueFlags[feature] && raw[missingValueFlags[feature]] === "1") {
      inputs[feature] = 0;
      continue;
    }
    const value = (raw[feature] ?? "").trim();
    if (!value) {
      missing.push(feature);
      continue;
    }
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
      invalid.push(feature);
      continue;
    }
    const options = predictionInputOptions(feature);
    if (options && !options.some((option) => option.value === numeric)) {
      invalid.push(feature);
      continue;
    }
    inputs[feature] = numeric;
  }

  return { inputs, missing, invalid };
}
