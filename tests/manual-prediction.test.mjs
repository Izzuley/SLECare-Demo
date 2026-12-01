import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../src/services/manualPrediction.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText;
const { requiredPredictionFeatures, selectedPredictionFeatures, predictionInputOptions, defaultManualPredictionInputs, missingValueHelp, parseManualPredictionInputs } = await import(
  `data:text/javascript,${encodeURIComponent(compiled)}`
);

test("new-patient form requires each model feature once", () => {
  const features = requiredPredictionFeatures({ ckd: ["A", "B"], remission: ["B", "C"] });
  assert.deepEqual(features, ["A", "B", "C"]);
});

test("manual prediction accepts zero and finite decimals but reports missing and invalid fields", () => {
  const result = parseManualPredictionInputs(["A", "B", "C", "D"], {
    A: "0",
    B: " 1.25 ",
    C: " ",
    D: "not a number",
  });
  assert.deepEqual(result.inputs, { A: 0, B: 1.25 });
  assert.deepEqual(result.missing, ["C"]);
  assert.deepEqual(result.invalid, ["D"]);
});

test("manual model selection shows only the trained model's features", async () => {
  const ckd = JSON.parse(await readFile(new URL("../model/ckd_rfe_features.json", import.meta.url), "utf8"));
  const remission = JSON.parse(await readFile(new URL("../model/remission_rfe_features.json", import.meta.url), "utf8"));
  assert.deepEqual(selectedPredictionFeatures({ ckd, remission }, "ckd"), ckd);
  assert.deepEqual(selectedPredictionFeatures({ ckd, remission }, "remission"), remission);
  assert.equal(ckd.length, 6);
  assert.equal(remission.length, 5);
});

test("categorical controls preserve Streamlit labels and source codes", () => {
  assert.deepEqual(predictionInputOptions("GENDER"), [{ value: 0, label: "Lelaki" }, { value: 1, label: "Perempuan" }]);
  assert.deepEqual(predictionInputOptions("RACE").map(({ value }) => value), [0, 1, 2]);
  assert.deepEqual(predictionInputOptions("FIRST OR RELAPSE LN"), [{ value: 1, label: "Pertama kali" }, { value: 2, label: "Relapse" }]);
  assert.deepEqual(predictionInputOptions("ANTIDSDNA PRE TX").map(({ label }) => label), ["Negatif", "Positif", "Tidak Diuji"]);
  assert.deepEqual(predictionInputOptions("APL POSITIVE").map(({ value }) => value), [0, 1, 2]);
  assert.equal(predictionInputOptions("CREAT BASELINE"), null);
});

test("manual prediction validates categorical codes and applies missingness flags", () => {
  const features = ["GENDER", "GLOBAL SCLEROSIS", "GLOBAL SCLEROSIS_MISSING", "CRESCENT", "CRESCENT_MISSING"];
  const result = parseManualPredictionInputs(features, {
    GENDER: "2", "GLOBAL SCLEROSIS": "", "GLOBAL SCLEROSIS_MISSING": "1", CRESCENT: "", CRESCENT_MISSING: "0",
  });
  assert.deepEqual(result.inputs, { "GLOBAL SCLEROSIS": 0, "GLOBAL SCLEROSIS_MISSING": 1, CRESCENT_MISSING: 0 });
  assert.deepEqual(result.missing, ["CRESCENT"]);
  assert.deepEqual(result.invalid, ["GENDER"]);
});

test("missingness help describes zero substitution only when the paired measurement is in the selected model", () => {
  assert.equal(missingValueHelp("GLOBAL SCLEROSIS_MISSING", ["GLOBAL SCLEROSIS_MISSING"]), "1 = source measurement missing.");
  assert.equal(missingValueHelp("GLOBAL SCLEROSIS_MISSING", ["GLOBAL SCLEROSIS_MISSING", "GLOBAL SCLEROSIS"]), "1 = source measurement missing; GLOBAL SCLEROSIS uses 0.");
});

test("new-patient defaults match Streamlit's first categorical choice and zero numerical value", async () => {
  const ckd = JSON.parse(await readFile(new URL("../model/ckd_rfe_features.json", import.meta.url), "utf8"));
  const remission = JSON.parse(await readFile(new URL("../model/remission_rfe_features.json", import.meta.url), "utf8"));
  const features = requiredPredictionFeatures({ ckd, remission });
  const defaults = defaultManualPredictionInputs(features);
  assert.equal(Object.keys(defaults).length, 8);
  assert.equal(defaults.RACE, "0");
  assert.equal(defaults.CKD, "0");
  assert.equal(defaults.LA, "0");
  assert.equal(defaults["CREAT BASELINE"], "0.00");
  assert.equal(defaults["GLOBAL SCLEROSIS"], "0.00");
  for (const target of ["ckd", "remission"]) {
    const parsed = parseManualPredictionInputs(selectedPredictionFeatures({ ckd, remission }, target), defaults);
    assert.deepEqual(parsed.missing, []);
    assert.deepEqual(parsed.invalid, []);
  }
});
