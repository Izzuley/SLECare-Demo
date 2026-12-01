"""Build the public demo artifacts without reading any study records."""

from __future__ import annotations

import json
import pickle
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from catboost import CatBoostClassifier, Pool
from sklearn.metrics import (
    accuracy_score, average_precision_score, brier_score_loss, confusion_matrix,
    f1_score, precision_score, recall_score, roc_auc_score,
)
from sklearn.model_selection import GroupShuffleSplit


ROOT = Path(__file__).resolve().parents[1]
SEED = 1729
EPISODES = 1_000
PATIENTS = 900
DECISION_THRESHOLD = 0.50

MODEL_SPECS = {
    "ckd": {
        "outcome": "CKD at 24 months",
        "sourceTarget": "CKD 24 MONTH",
        "csvTarget": "CKD",
        "csvFile": "CB_CKD_cleaned_with_target.csv",
        "features": ["RACE", "CREAT BASELINE", "C4 PRETX", "LA", "GLOBAL SCLEROSIS",
                     "AC KIDNEY INJURY INITIAL (AKI)"],
        "categoricalFeatures": ["RACE", "LA", "AC KIDNEY INJURY INITIAL (AKI)"],
        "parameters": {"iterations": 300, "depth": 3, "learning_rate": .01,
                       "l2_leaf_reg": 3, "class_weights": [1, 3]},
    },
    "remission": {
        "outcome": "Delayed remission at 12 months",
        "sourceTarget": "CR 12 MTH PRED 10",
        "csvTarget": "CR_12_MTH_PRED_10",
        "csvFile": "CB_Remission_cleaned_with_target.csv",
        "features": ["RACE", "LA", "GLOBAL SCLEROSIS", "MONTH INTERVAL TO INDUCTION TX", "CKD"],
        "categoricalFeatures": ["RACE", "LA", "CKD"],
        "parameters": {"iterations": 500, "depth": 3, "learning_rate": .0025,
                       "l2_leaf_reg": 1, "class_weights": [1, 1.1]},
    },
}

PLOTS = {
    "ckd": {
        "CREAT BASELINE": ("CKD_CREAT", "Baseline creatinine (µmol/L)"),
        "LA": ("CKD_LA", "Lupus anticoagulant code"),
        "RACE": ("CKD_RACE", "Race code"),
    },
    "remission": {
        "CKD": ("Remission_CKD", "Baseline CKD marker"),
        "GLOBAL SCLEROSIS": ("Remission_GLOBAL", "Global sclerosis (%)"),
        "MONTH INTERVAL TO INDUCTION TX": ("Remission_MONTH", "Induction interval (months)"),
        "RACE": ("Remission_RACE", "Race code"),
    },
}

def sigmoid(value):
    return 1 / (1 + np.exp(-value))


def generate_cohort(seed=SEED, patient_prefix="SYN") -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    repeated = rng.choice(PATIENTS, EPISODES - PATIENTS, replace=False)
    patient = np.r_[np.arange(PATIENTS), repeated]
    repeat = np.arange(EPISODES) >= PATIENTS
    size = len(patient)

    def event(probability):
        return (rng.random(size) < probability).astype(int)

    def normal(mean, deviation, lower, upper):
        return np.clip(rng.normal(mean, deviation, size), lower, upper).round(3)

    def antibody(probability, untested):
        return np.where(event(untested), 2, event(probability))

    first_year = rng.integers(2012, 2020, PATIENTS)
    first_age = np.clip(rng.normal(33, 11, PATIENTS), 18, 63).astype(int)
    year = first_year[patient] + repeat * rng.integers(2, 6, size)
    birth_year = (first_year - first_age)[patient]
    age = year - birth_year
    race = rng.choice([0, 1, 2], PATIENTS, p=[.62, .25, .13])[patient]
    gender = rng.binomial(1, .85, PATIENTS)[patient]
    severity = rng.normal(0, .8, PATIENTS)[patient] + rng.normal(0, .65, size) + .3 * repeat
    chronic = normal(2.7 + 1.4 * severity + .045 * (age - 32), 1.5, 0, 12).round()
    activity = normal(7.2 + 2.3 * severity, 2.8, 0, 24).round()
    aki = event(sigmoid(-1.35 + 1.1 * severity))
    baseline_ckd = event(sigmoid(-3.9 + .75 * chronic + .04 * (age - 40)))
    creat = normal(78 + 18 * severity + 24 * aki + 44 * baseline_ckd, 21, 39, 330)
    albumin = normal(34 - 4.2 * severity, 4.5, 14, 49)
    c3 = normal(.94 - .19 * severity, .19, .15, 1.8)
    c4 = normal(.18 - .045 * severity, .055, .025, .55)
    crescent = normal(12 + 9 * severity + 1.15 * activity, 10, 0, 85)
    sclerosis = normal(4 + 4 * chronic + .12 * (age - 33), 8, 0, 80)
    interval = np.clip(rng.lognormal(.45 + .13 * severity, .72, size), .1, 15).round(3)
    upci = np.clip(rng.lognormal(.55 + .53 * severity, .55, size), .15, 15).round(3)
    la = antibody(.17, .08)
    acl_igm = antibody(.13, .09)
    b2_igg = antibody(.11, .09)
    b2_igm = antibody(.12, .10)
    aps = ((la == 1) | (acl_igm == 1) | (b2_igg == 1)).astype(int)

    # The equations define fictional outcomes from baseline inputs and unobserved variation.
    ckd24 = event(sigmoid(-2.15 + .032 * (creat - 95) + .052 * (sclerosis - 15)
                          + .61 * aki + .55 * (la == 1) - 2.0 * (c4 - .17)
                          + .24 * severity))
    delayed = event(sigmoid(-.30 + .24 * (interval - 2) + .80 * baseline_ckd
                            + .054 * (sclerosis - 15) + .35 * (la == 1)
                            + .32 * severity))
    remission12 = 1 - delayed
    remission6 = remission12 * event(.62)
    relapse24 = event(sigmoid(-1.8 + .53 * severity + .39 * delayed + .41 * repeat))
    relapse12 = relapse24 * event(.46)
    ln_class = np.where(activity >= 12, 4, rng.choice([2, 3, 4, 5], size, p=[.11, .39, .32, .18]))
    induction = rng.choice(["Demo regimen A", "Demo regimen B", "Demo regimen C"], size)
    creat24 = normal(creat * .74 + 22 + 34 * ckd24, 17, 35, 400)
    biopsy_month = rng.integers(1, 13, size)
    biopsy_day = rng.integers(1, 29, size)
    diagnosis_offset = rng.integers(0, 5, size)

    raw = pd.DataFrame({
        "NO": np.arange(1, size + 1),
        "source_episode_id": [f"LN-E{index + 1:04d}" for index in range(size)],
        "PATIENT ID": [f"{patient_prefix}-{value + 1:04d}" for value in patient],
        "DOB": birth_year, "RACE": race, "GENDER": gender,
        "YEAR DIAGNOSIS": first_year[patient] - diagnosis_offset[patient],
        "MSK": event(sigmoid(.35 + .27 * severity)), "MUCOCUTANEOS": event(.39),
        "HEMATO": event(.34), "NPSLE": event(.075), "CVS": event(.075),
        "PULM": event(.11), "SEROSITIS": event(.16), "GIT": event(.08), "LN": 1,
        "CREAT BASELINE": creat, "ALBUMIN BASELINE": albumin, "CREAT 24 MONTH": creat24,
        "CKD 24 MONTH": ckd24, "ANTIDSDNA PRE TX": antibody(sigmoid(.7 + .6 * severity), .05),
        "ANA": event(.95), "PATTERN": rng.choice(["Homogeneous", "Speckled", "Mixed"], size),
        "C3 PRE TX": c3, "C4 PRETX": c4, "ENA": rng.choice(["Positive", "Negative", "Untested"], size),
        "ACL IGG": antibody(.12, .09), "ACL IGM": acl_igm, "LA": la,
        "ANTIB2 GP1 IGG": b2_igg, "ANTIB2GP1 IGM": b2_igm, "APL POSITIVE": aps,
        "YEAR ACTIVE LN": year, "AGE AT INDUCTION TX": age,
        "HPT BASELINE": event(sigmoid(-1.4 + .06 * (age - 33) + .8 * baseline_ckd)),
        "RB_diffuse": (ln_class == 4).astype(int),
        "DATE OF BIOPSY": [f"{y}-{m:02d}-{d:02d}" for y, m, d in zip(year, biopsy_month, biopsy_day)],
        "WHO CLASS": ln_class, "CLASS 3 OR 4": np.isin(ln_class, [3, 4]).astype(int),
        "CRESCENT": crescent, "GLOBAL SCLEROSIS": sclerosis, "CHRONIC INDEX": chronic,
        "ACTIVE INDEX": activity, "MONTH INTERVAL TO INDUCTION TX": interval, "INDUCTION TX": induction,
        "RELAPSE EPISODE": np.where(relapse24, "Yes", "No"),
        "RELAPSE WITHIN 12 MONTH": relapse12, "RELAPSE WITHIN 24 MONTH": relapse24,
        "YIME TO RELAPSE": np.where(relapse24, rng.integers(1, 13, size) + 12 * (1 - relapse12), np.nan),
        "FIRST OR RELAPSE LN": np.where(repeat | event(.12), 2, 1),
        "HCQ": event(.81), "INDUCTION TX.1": induction, "INDUCTION CYC": event(.58),
        "MAINTAINENCE TX": rng.choice(["Demo maintenance A", "Demo maintenance B"], size),
        "Unnamed: 53": np.nan, "MMF_MAINTAINENCE": event(.54), "RITUX": event(.06),
        "TRIPLE TX": event(.14), "ACE/ARB": event(sigmoid(-.2 + .36 * severity)),
        "INFECTION INPT": np.where(event(.13), "Yes", "No"), "UPCI PRE TX": upci,
        "AC KIDNEY INJURY INITIAL (AKI)": aki, "APLS": aps * event(.3),
        "DAMAGE SLICC 24 MTH": np.clip(chronic / 2 + ckd24 + event(.3), 0, 8).round(),
        "CKD": baseline_ckd, "DAMAGE 24 MTH": np.where(ckd24, "Yes", "No"),
        "ANY CR 6 MTH": remission6, "CR 6 MTH PRED 10": remission6,
        "CR 12 MTH PRED 10": remission12, "CR 6 MTH PRED 7.5": remission6 * event(.83),
        "CR 12 MTH PRED 7.5": remission12 * event(.9),
    })

    for month in (3, 6, 12, 18, 24):
        slope = np.where(delayed, .055, .17)
        relapse_bump = relapse24 * (month >= 12) * (np.where(relapse12, 1, month >= 18))
        follow_up = upci * np.exp(-slope * month) + .8 * relapse_bump
        column = f"UPCI {month} MTH" if month < 24 else "UPCI 24MTH"
        raw[column] = normal(follow_up, .17 + .03 * upci, .02, 15)
        raw.loc[event(.035 + .003 * month).astype(bool), column] = np.nan

    # Fixed coverage with random placement: 40 episodes lack both labels.
    missing_outcomes = rng.permutation(size)
    raw.loc[missing_outcomes[:80], ["CKD 24 MONTH", "CREAT 24 MONTH", "DAMAGE 24 MTH",
                                    "DAMAGE SLICC 24 MTH"]] = np.nan
    raw.loc[missing_outcomes[40:140], ["CR 12 MTH PRED 10", "CR 12 MTH PRED 7.5"]] = np.nan
    relapse_missing = event(.085).astype(bool)
    raw.loc[relapse_missing, ["RELAPSE WITHIN 12 MONTH", "RELAPSE WITHIN 24 MONTH",
                             "RELAPSE EPISODE", "YIME TO RELAPSE"]] = np.nan
    for column, rate in {"CRESCENT": .09, "GLOBAL SCLEROSIS": .12, "C3 PRE TX": .07,
                         "C4 PRETX": .06, "ALBUMIN BASELINE": .04}.items():
        raw.loc[event(rate).astype(bool), column] = np.nan
    return raw


def save_plots(model, test_inputs, observed_inputs, spec, model_key):
    categorical = spec["categoricalFeatures"]
    pool = Pool(test_inputs, cat_features=categorical)
    shap_values = model.get_feature_importance(pool, type="ShapValues", thread_count=4)
    np.testing.assert_allclose(
        shap_values.sum(axis=1), model.predict(pool, prediction_type="RawFormulaVal"), atol=1e-8,
    )
    values = shap_values[:, :-1]
    importance = pd.Series(np.abs(values).mean(axis=0), index=test_inputs.columns)
    importance = importance.sort_values()
    title = f'{spec["outcome"]} · synthetic holdout'
    asset_dir = ROOT / "assets"
    fig, ax = plt.subplots(figsize=(8.6, 4.3), layout="constrained")
    ax.barh(importance.index, importance.values, color="#237e79")
    ax.set(xlabel="Mean absolute SHAP value (log-odds)", title=title)
    fig.savefig(asset_dir / f"{model_key}_barplot.png", dpi=150)
    plt.close(fig)

    for feature, (filename, label) in PLOTS[model_key].items():
        observed = observed_inputs[feature].notna()
        x = test_inputs.loc[observed, feature]
        fig, ax = plt.subplots(figsize=(6.4, 3.8), layout="constrained")
        ax.axhline(0, color="#94a3b8", linewidth=1)
        ax.scatter(x, values[observed.to_numpy(), test_inputs.columns.get_loc(feature)],
                   s=22, color="#237e79", alpha=.55, edgecolors="none")
        ax.set(xlabel=label, ylabel="SHAP value (log-odds)", title=title)
        if feature in categorical:
            ax.set_xticks(sorted(x.unique()))
        fig.savefig(asset_dir / "Dependence Plots" / f"{filename}.png", dpi=150)
        plt.close(fig)
    return importance.sort_values(ascending=False).index.tolist()


def binary_metrics(truth, scores):
    predicted = scores >= DECISION_THRESHOLD
    tn, fp, fn, tp = confusion_matrix(truth, predicted, labels=[0, 1]).ravel()
    return {
        "testRows": len(truth),
        "testPositives": int(truth.sum()),
        "rocAuc": roc_auc_score(truth, scores),
        "averagePrecision": average_precision_score(truth, scores),
        "accuracy": accuracy_score(truth, predicted),
        "precision": precision_score(truth, predicted, zero_division=0),
        "recall": recall_score(truth, predicted, zero_division=0),
        "specificity": float(tn / (tn + fp)),
        "f1": f1_score(truth, predicted, zero_division=0),
        "brierScore": brier_score_loss(truth, scores),
        "confusionMatrix": dict(zip(("tn", "fp", "fn", "tp"), map(int, (tn, fp, fn, tp)))),
    }


def train_outcome(raw, train_patients, model_key, spec):
    features = spec["features"]
    categorical = spec["categoricalFeatures"]
    known = raw.loc[raw[spec["sourceTarget"]].notna()]
    train_mask = known["PATIENT ID"].isin(train_patients)
    observed = known[features]
    numeric = [feature for feature in features if feature not in categorical]
    medians = raw.loc[raw["PATIENT ID"].isin(train_patients), numeric].median()
    inputs = observed.fillna(medians).astype(dict.fromkeys(categorical, int))
    labels = known[spec["sourceTarget"]].astype(int)
    truth = 1 - labels if model_key == "remission" else labels

    model = CatBoostClassifier(
        **spec["parameters"], random_seed=SEED, thread_count=4, allow_writing_files=False, verbose=False,
    )
    model.fit(inputs.loc[train_mask], truth.loc[train_mask], cat_features=categorical)
    test_inputs = inputs.loc[~train_mask]
    metrics = binary_metrics(truth.loc[~train_mask], model.predict_proba(test_inputs)[:, 1])
    rankings = save_plots(model, test_inputs, observed.loc[~train_mask], spec, model_key)

    rows = inputs.assign(**{spec["csvTarget"]: labels})
    rows.insert(0, "source_episode_id", known["source_episode_id"])
    rows.to_csv(ROOT / "data" / spec["csvFile"], index=False)
    with (ROOT / "model" / f"catboost_{model_key}_model.pkl").open("wb") as handle:
        pickle.dump(model, handle, protocol=4)
    (ROOT / "model" / f"{model_key}_rfe_features.json").write_text(
        json.dumps(features, indent=2) + "\n", encoding="utf-8",
    )
    return {
        "key": model_key,
        "outcome": spec["outcome"],
        "features": features,
        "categoricalFeatures": categorical,
        "parameters": spec["parameters"],
        "decisionThreshold": DECISION_THRESHOLD,
        "trainRows": int(train_mask.sum()),
        "trainPositives": int(truth.loc[train_mask].sum()),
        "trainMedians": medians.to_dict(),
        "topShapFeatures": rankings,
        **metrics,
    }


def main():
    raw = generate_cohort()
    patient_ids = raw["PATIENT ID"]
    split = GroupShuffleSplit(n_splits=1, test_size=.20, random_state=SEED)
    train, test = next(split.split(raw, groups=patient_ids))
    train_patients = set(patient_ids.iloc[train])
    test_patients = set(patient_ids.iloc[test])
    if not train_patients.isdisjoint(test_patients):
        raise ValueError("A synthetic patient appears in both partitions")

    raw.to_excel(ROOT / "data" / "synthetic_ln_cohort.xlsx", index=False)
    report = {
        "dataSource": "synthetic_demo",
        "seed": SEED,
        "episodes": len(raw),
        "patients": int(patient_ids.nunique()),
        "trainPatients": len(train_patients),
        "holdoutPatients": len(test_patients),
        "splitStrategy": "fixed patient-grouped 80/20 holdout",
        "models": [train_outcome(raw, train_patients, key, spec) for key, spec in MODEL_SPECS.items()],
    }
    serialized = json.dumps(report, indent=2) + "\n"
    (ROOT / "model" / "synthetic_evaluation.json").write_text(serialized, encoding="utf-8")
    print(serialized)


if __name__ == "__main__":
    main()
