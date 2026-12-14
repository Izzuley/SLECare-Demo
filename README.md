# SLECare Demo

SLECare is an explainable machine learning dashboard prototype for reviewing fictional lupus nephritis episodes. It demonstrates cohort reporting, two CatBoost assessments, patient-level SHAP explanations, and research exports in one workspace.

**Use fictional records only.** The data, model scores, and explanations demonstrate the workflow. Clinical use would require independent validation.

## Run locally

Use Python 3.11 and Node.js 26, the same versions used in CI. From the repository root, start the Flask API in one terminal:

```bash
python -m pip install -r requirements.txt
python -m backend.app
```

Start the React dashboard in a second terminal:

```bash
npm ci
npm run dev
```

Open [the local dashboard](http://127.0.0.1:5183/) and use the prefilled demo values. The entry screen creates a browser-local session for the walkthrough. The API listens on loopback port 5001. Cohort additions and notification settings live in process memory, and test notifications are simulated.

## Explore the dashboard

- **Cohort Overview** summarizes episodes, follow-up, and recorded outcomes.
- **Patient Risk Assessment** scores a sample episode or accepts fictional inputs. Each outcome includes local SHAP contributions.
- **High-Risk Patients** filters the review queue by score band and triggering outcome.
- **Patient Timeline** shows longitudinal measurements and recorded outcomes.
- **Global Risk Drivers** displays SHAP plots from the held-out synthetic episodes.
- **Research Export** downloads cohort summaries, a score registry, and an artifact manifest.
- **Patient Twins** compares an episode with similar fictional episodes and preserves unknown outcomes.

## Models and evaluation

The seeded generator creates 1,000 episodes for 900 fictional patients, with repeat episodes and incomplete follow-up. The evaluation holds out 180 patients and keeps all episodes for each patient together. Numeric imputation medians are calculated from training patients. The evaluation uses a 0.50 classification cutoff. The dashboard uses 0.30 and 0.70 as boundaries for operational score bands.

| Simulated outcome | Inputs | Holdout episodes | Precision | Recall | F1 | ROC AUC |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| CKD at 24 months | 6 | 179 | 0.356 | 0.788 | 0.491 | 0.830 |
| Delayed complete remission at 12 months | 5 | 175 | 0.705 | 0.736 | 0.720 | 0.747 |

For CKD, the cutoff captured 26 of 33 simulated positive episodes and flagged 47 false positives. The [evaluation report](model/synthetic_evaluation.json) includes model settings, ordered feature lists, and confusion matrices. Native CatBoost SHAP supplies the local explanations and the global plots.

The scores are uncalibrated. The delayed-remission positive class represents absence of complete remission by 12 months among episodes with a known outcome. Baseline CKD is an input to that model. CKD at 24 months is the target of the separate CKD model. SHAP values explain contributions to the raw model score. Sensitivity results show how the displayed score changes with different inputs.

For API and artifact compatibility, `probability` carries the uncalibrated score, `protectiveFactors` carries negative SHAP contributions, and the legacy `direction` strings describe the sign of those contributions. `llmExplanation` contains deterministic summary text. The `*_rfe_features.json` filenames store the generator's fixed, ordered features.

## Test and reproduce

Tests use the committed synthetic fixtures and models:

```bash
python -m pip install -r requirements.txt pytest
python -m pip check
npm ci
python -m pytest -q
node --test tests/manual-prediction.test.mjs
npm run build
```

For an optional rebuild, use a disposable checkout. The generator recreates the workbook, both model CSVs, both CatBoost models, and all nine SHAP plots in place.

```bash
python -m pip install -r requirements.txt -r requirements-training.txt
python scripts/rebuild_synthetic_demo.py
```
