# SLECare Demo project context

The public SLECare Demo is a portfolio and research-collaboration case study for an explainable lupus nephritis dashboard prototype. It demonstrates a workflow from cohort review through episode assessment, case comparison, and export. The public repository uses independently generated fictional data and artifacts derived from it. The original clinical research is a separate restricted project.

## SDD workflow

- [AGENTS.md](AGENTS.md) sets the public checkout's operating rules.
- [SPEC.md](SPEC.md) describes the optimization requirements and preserved behavior.
- [PLANS.md](PLANS.md) records the audit, implementation order, and final release acceptance evidence.

The audit used the public checkout at `01d20cf` and consulted the archived synthetic candidate and rollback SDD documents and their intake and Twins designs. The current public code and [AGENTS.md](AGENTS.md) govern where older documents describe clinical records, fallback explainers, or deployment experiments. The workflow uses the historical `SPEC.md` and `PLANS.md` convention with public-only content.

Phase 1 verifies Python 3.11 and Node.js 26, installs scikit-learn for Twins at runtime, and adds separate Python and frontend CI jobs. The jobs use the shipped synthetic artifacts.

## Current implementation

- React, TypeScript, Vite, Tailwind, Recharts, and Lucide provide the seven-module dashboard. Flask serves JSON, SHAP images, and downloads through relative `/api/*` URLs.
- The workbook contains 1,000 generated episodes for 900 fictional patients. Model CSVs link to the workbook by source episode ID. The score queue, timeline selector, and Twins use the 860 episodes linked to both model-ready CSVs. Cohort Overview includes all released workbook episodes and process-local additions.
- Two shipped CatBoost models score simulated 24-month CKD and 12-month delayed complete remission. Patient Risk Assessment uses native local SHAP and deterministic text generated from the model output. Global Risk Drivers serves nine native CatBoost SHAP images computed on the synthetic holdout.
- The [seeded generator](scripts/rebuild_synthetic_demo.py) makes the fixtures, trained artifacts, evaluation, and images. The [evaluation report](model/synthetic_evaluation.json) records the patient-disjoint holdout, ordered features, and metrics. The demo evaluation cutoff is 0.50. The dashboard uses 0.30 and 0.70 as operational band boundaries.
- Twins ranks episodes by Euclidean distance over median-imputed standardized clinical variables. Two-dimensional PCA supplies chart coordinates. The displayed similarity is a cohort-relative distance score. The browser requests 12 matches. The API defaults to 12 and clamps requested counts to 3–30. The module uses recorded fictional outcomes and preserves missing outcomes.
- The entry screen is a browser-local presentation session. Cohort additions, import previews, and notification settings live in backend process memory. Alerts and email test receipts are simulated. Captures and examples of the public demo use fictional records and example addresses.

## Portfolio references

- State the user problem and capabilities in business terms, show concrete proof, and offer an owner-approved way to inquire about freelance work or research collaboration. Anas Riad's profile demonstrates this pairing of service positioning with project examples and walkthroughs. [Anas Riad](https://github.com/anesriad)
- Make setup, evaluation, serving, and checks independently repeatable. Made With ML exposes these as separate entry points and tests. SLECare can demonstrate the same discipline with the existing stack and one small CI workflow. [Made With ML](https://github.com/GokuMohandas/Made-With-ML)
- Lead with a reader-friendly workflow and use visuals and a direct walkthrough link as evidence. Samir Saci connects product descriptions, code, articles, and tutorials to specific domain problems. [Samir Saci](https://github.com/samirsaci)

## Portfolio disclosure

Phase 2 uses screenshots of the public synthetic application. The two supplied external videos showcase the original research prototype. The README records that their suitability for public disclosure and the exact wording and attribution of the original project's awards await owner confirmation. The repository thumbnails are standalone graphics. The [publisher PDF](https://ijstemr.org/index.php/ijstemr/article/download/7/5/49) provides the original study background. Numerical performance metrics for the synthetic application remain in the linked [evaluation report](model/synthetic_evaluation.json).
