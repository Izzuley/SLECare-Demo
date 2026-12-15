# SLECare — Explainable Machine Learning for Lupus Nephritis

SLECare demonstrates end-to-end predictive modelling, explainable AI, and clinical analytics in a research application for lupus nephritis. The public demo takes synthetic records from reproducible model training through CatBoost scoring and SHAP explanations to cohort review, episode comparison, and research exports.

**1,000 synthetic episodes · 900 fictional patients · 2 CatBoost models · 7 integrated application modules**

[![CI](https://github.com/Izzuley/SLECare-Demo/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Izzuley/SLECare-Demo/actions/workflows/ci.yml)
![Python 3.11](https://img.shields.io/badge/Python-3.11-3776AB)
![React and TypeScript](https://img.shields.io/badge/React-TypeScript-3178C6)

![SLECare Cohort Overview with synthetic episode counts, recorded outcome summaries, and a proteinuria trend](docs/media/cohort-overview.jpg)

*Cohort Overview in the public demo. Counts, outcomes, and trajectories come from fictional records.*

## Demonstration

[![Watch the SLECare demonstration on YouTube](docs/media/demo-thumbnail.svg)](https://youtu.be/We_uLLUEoo8)

The [demonstration video](https://youtu.be/We_uLLUEoo8) showcases the **original research prototype**. Its suitability for public disclosure is pending owner confirmation. The screenshots in this README show the separate synthetic public demo.

## Project overview

Lupus nephritis episode review can span baseline measurements, repeated follow-up, recorded outcomes, and model outputs. SLECare connects those workflows so a reviewer can move from a cohort pattern to the supporting episode, explore how a model scored it, and export the evidence for further analysis.

- **Explore a cohort.** Filter synthetic episodes, inspect measurement trajectories, and see the denominator behind each recorded outcome.
- **Inspect model outputs.** Review separate CKD and delayed-remission scores, signed SHAP contributions, and how a model responds to edited inputs.
- **Compare and share.** Find similar episodes and export cohort summaries, a score registry, and artifact provenance.

## Research & Recognition

The dashboard grew out of research on explainable machine learning for kidney damage and remission in Malaysian lupus nephritis. [Original SLECare publication (publisher PDF)](https://ijstemr.org/index.php/ijstemr/article/download/7/5/49)

The following recognition is reported for the original research project and is pending owner verification of wording and attribution.

| Competition | Reported recognition |
| --- | --- |
| INNOVERSE 2026 | Grand Winner, Gold Medal and Best Research Presentation |
| DIIID 2026 | Merit of Distinction (Overall Champion), Best of the Best and Gold Medal |
| SIIDEX | Silver Medal |

[![Watch the original research competition presentation on YouTube](docs/media/competition-thumbnail.svg)](https://youtu.be/dYSw3I_vAtc)

The [full competition presentation](https://youtu.be/dYSw3I_vAtc) showcases the **original research prototype**. Its suitability for public disclosure is pending owner confirmation.

## Application showcase

### Patient Risk Assessment

![Synthetic Patient Risk Assessment showing separate CKD and delayed-remission scores and signed local SHAP contributions](docs/media/patient-risk-assessment.jpg)

*Each outcome has its own score band and local explanation. Review priority orders the queue using the higher of the two scores.*

### Patient Twins

![Patient Twins constellation and ranked list of similar fictional lupus nephritis episodes](docs/media/patient-twins.jpg)

*The constellation places a fictional query episode among nearby cases. Recorded outcomes and trajectories provide context for comparison.*

| Module | What you can do |
| --- | --- |
| Cohort Overview | Filter episodes and compare recorded outcomes and kidney markers across follow-up. |
| Patient Risk Assessment | Score a fictional episode, inspect local SHAP, and explore model sensitivity. |
| High-Risk Patients | Filter the review queue by score band and triggering outcome. |
| Patient Timeline | Review longitudinal measurements, recorded outcomes, and missing follow-up. |
| Global Risk Drivers | Explore SHAP summaries and dependence plots on the synthetic holdout. |
| Research Export | Download cohort summaries, a score registry, and an artifact manifest. |
| Patient Twins | Compare similar fictional episodes and see which matched outcomes are known. |

## System architecture

![SLECare architecture showing the React dashboard, Flask API, runtime analytical services and state, and the offline generator that writes synthetic artifacts](docs/media/system-architecture.svg)

The React dashboard uses relative `/api` routes. Vite proxies local requests to Flask, which links the released files by episode ID and serves scores, similarity results, chart data, SHAP images, and downloads. The offline generator produces the synthetic inputs and trained artifacts. Local inference and CI read the committed artifacts directly.

## Machine learning methodology

| Design choice | Implementation |
| --- | --- |
| Patient-grouped holdout | Every episode for a given fictional patient stays in the same partition. This preserves independence between training and holdout patients when episodes repeat. |
| Training-only imputation | The generator computes numeric medians from training patients and applies those values to both partitions. |
| Class-weighted CatBoost | Two classifiers use ordered feature sets and target-specific weights. One scores CKD at 24 months. The other scores absence of complete remission by 12 months among episodes with a known outcome. Baseline CKD is an input to the delayed-remission model. |
| Episode-level similarity | Patient Twins ranks episodes by Euclidean distance over median-imputed, standardized clinical inputs. PCA supplies the two-dimensional chart. The selected episode is excluded, and a different episode for the same fictional patient remains eligible. Unknown outcomes stay out of outcome-rate denominators. |
| Seeded reproducibility | The generator records the split, model settings, feature order, and synthetic holdout evaluation. The evaluation cutoff and dashboard score bands serve separate purposes. |

See the [full synthetic evaluation report](model/synthetic_evaluation.json), [rebuild script](scripts/rebuild_synthetic_demo.py), and [project context](PROJECT_CONTEXT.md#current-implementation) for the experiment and score-band details.

## Local and global explainability

**Local SHAP** explains an individual model output. Positive contributions raise the raw model score and negative contributions lower it. The sensitivity explorer reports how the displayed scores change when selected inputs are edited.

**Global SHAP** aggregates contribution magnitudes on held-out synthetic episodes. The plots describe how each model used features in the simulation. Feature importance and sensitivity are model associations.

| CKD at 24 months | Delayed complete remission by 12 months |
| --- | --- |
| [![CKD global SHAP feature-importance summary on synthetic holdout episodes](assets/ckd_barplot.png)](assets/ckd_barplot.png) | [![Delayed-remission global SHAP feature-importance summary on synthetic holdout episodes](assets/remission_barplot.png)](assets/remission_barplot.png) |

## Technology stack

| Layer | Tools |
| --- | --- |
| Dashboard | React, TypeScript, Vite, Tailwind CSS, Recharts, Lucide |
| API and data | Python, Flask, pandas, NumPy, openpyxl |
| Models and explanation | CatBoost, native SHAP, scikit-learn for PCA and evaluation |
| Verification | pytest, Node test runner, GitHub Actions |

## Quickstart, testing and reproducibility

Use Python 3.11 and Node.js 26, the same versions as CI. Run these commands from the repository root.

**Terminal 1 · Flask API**

```bash
python -m pip install -r requirements.txt
python -m backend.app
```

**Terminal 2 · React dashboard**

```bash
npm ci
npm run dev
```

Open the [local dashboard](http://127.0.0.1:5183/) and use the prefilled demo values. Flask listens on loopback port 5001.

**Test and build with the shipped artifacts**

```bash
python -m pip install -r requirements.txt pytest
python -m pip check
npm ci
python -m pytest -q
node --test tests/manual-prediction.test.mjs
npm run build
```

**Optional rebuild in a disposable checkout**

The generator rewrites the workbook, model CSVs, CatBoost models, evaluation report, and all nine SHAP plots in place.

```bash
python -m pip install -r requirements.txt -r requirements-training.txt
python scripts/rebuild_synthetic_demo.py
```

## Limitations and data provenance

- **Synthetic provenance.** The seeded generator creates fictional patients, repeat episodes, and missing follow-up. Every public model, evaluation result, exported fixture, and dashboard screenshot derives from the synthetic demo. The original research videos and recognition refer to a separate project.
- **Interpretation.** CatBoost outputs are uncalibrated prototype scores. The synthetic holdout evaluates behavior under the simulation. Clinical utility, calibration, and fairness require independent validation.
- **Runtime scope.** The entry screen creates a browser-local presentation session. Cohort additions and notification settings live in process memory. Alert scenarios and test notifications are simulated.
- **Compatibility fields.** `probability` carries the uncalibrated score, `protectiveFactors` carries negative SHAP contributions, and legacy `direction` strings describe contribution sign. `llmExplanation` contains deterministic text. The `*_rfe_features.json` filenames store fixed, ordered feature lists.

## Author and collaboration

**Muhammad Izzul Islam Faisal** develops predictive models, explainable AI, and clinical analytics tools for research applications. His freelance and research collaboration interests include ML workflows, analytics dashboards, and reproducible research software. [GitHub profile](https://github.com/Izzuley)

Use GitHub Issues for bug reports, technical questions, and reproducibility issues. [SLECare Demo issues](https://github.com/Izzuley/SLECare-Demo/issues)
