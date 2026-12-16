# SLECare Demo optimization implementation plan

- **Status** · Phase 1 merged. Phase 3 verification is recorded below for final review in draft PR #2.
- **Goal** · Make the synthetic dashboard reproducible and present it as a credible freelance and research case study.
- **Architecture** · Keep React and Flask connected through same-origin `/api/*` routes. Use the shipped CatBoost, cohort, and SHAP artifacts for runtime verification.
- **Spec and constraints** · [SPEC.md](SPEC.md) and [AGENTS.md](AGENTS.md) apply to every task. Use the existing Python and Node test runners.

## Audit findings

| Priority | Observed in the public checkout | Proposed disposition |
| --- | --- | --- |
| P1 | [Twins PCA](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/backend/services.py#L693) imports scikit-learn on the request path. [Runtime requirements](requirements.txt) omit it and [training requirements](requirements-training.txt) include it. Startup alone cannot detect this. | Install scikit-learn at runtime and exercise the real Twins route in a fresh environment. |
| P1 | [API parsing](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/backend/app.py#L33) silently maps malformed bodies and wrong shapes to empty dictionaries. [Model input checks](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/backend/services.py#L130) allow infinities and booleans through float coercion, and [categorical casting](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/backend/services.py#L253) rounds fractional codes. Simulation merges an unchecked baseline. An unrecognized Twins reference can silently produce a median query. | Validate the request boundary and add targeted behavioral regressions before changing internals. |
| P1 | [Intake](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/backend/app.py#L70) reads the full file before [checking the 2 MB limit](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/backend/cohort_intake.py#L254). [Notification settings](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/backend/presentation_services.py#L88) use truthiness for flags, so a string such as `"false"` becomes true. | Bound upload handling upstream of parsing and require JSON boolean values when provided. Preserve validation envelopes and intake atomicity. |
| P1 | [Twins](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/backend/services.py#L773) excludes only the selected episode. [Existing tests](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/tests/test_twins.py) verify exact self-exclusion, count, ranking, and known-outcome totals, but do not explicitly prove another episode with the same patient ID remains eligible. The [outcome display](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/src/components/TwinsModule.tsx#L177) can show `0/0 (0%)` when all selected outcomes are unknown. | Add a deterministic same-patient regression and keep the distance, projection, and candidate-set behavior. Display an explicit unavailable outcome when the denominator is zero. |
| P1 | [Local SHAP](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/backend/services.py#L303) uses “reduces risk,” the [UI](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/src/App.tsx#L175) uses “Protective contributors,” and sensitivity changes are displayed as percentage points. The `llmExplanation` payload is assembled by deterministic text. The synthetic generator writes fixed feature lists to filenames containing `rfe`. | Correct presentation and describe compatibility names. Keep numerical outputs and use specific endpoint and horizon wording. |
| P2 | [App.tsx](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/src/App.tsx) has 1,214 lines, and [services.py](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/backend/services.py) has 1,420 at the baseline. The removed legacy driver UI still exists in source along with dead driver types and backend functions. The batch queue uses native SHAP, with an unused heuristic summary path still present. | Remove verified dead code, then extract the assessment/sensitivity feature while it is being touched. Keep the live sensitivity explorer and the existing component layout. |
| P2 | The clean npm install reported eight lockfile findings (five high, two moderate, one low). The direct packages flagged high were Vite and PostCSS. The build also reported stale Browserslist data. The README names Node 20 and there is no CI workflow. | Review compatible tooling fixes in a small lockfile update and adopt a maintained, locally verified Node line. Avoid a forced broad upgrade. [Node release schedule](https://nodejs.org/en/about/previous-releases) |
| P2 | The README has a compact setup and useful synthetic metrics, but no dashboard imagery, architecture diagram, or demonstration link. GitHub reports an existing accurate description, an empty website field, no topics returned, and no recognized license. | Preserve the synthetic evidence, add the case study and visual proof, and bring licensing and attribution to the owner before claiming any reuse rights. [Current repository](https://github.com/Izzuley/SLECare-Demo) |
| Hosting | [Vite](vite.config.ts) supplies the local proxy. [The API client](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/src/services/api.ts) uses relative routes. [Intake](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/backend/cohort_intake.py) and [notification preferences and receipts](https://github.com/Izzuley/SLECare-Demo/blob/01d20cfce589a02bdd4231bd9559201649ca582c/backend/presentation_services.py) live in shared process memory. The notification UI reads like live monitoring even though the events are scripted scenarios. | Clarify the presentation copy. Prefer a recording for the public portfolio. Gate any hosted write features on isolation or disabling them in the hosted configuration. |

## Baseline evidence

The checks ran on a temporary copy of tracked files from `01d20cf` on Windows. Both private-directory ignore probes matched. `npm ci`, all seven Node tests, and the production build passed with Node 26.15.0 and npm 11.21.3.

With Python 3.11.9 and runtime requirements plus pytest, `pip check` passed and the dashboard API returned HTTP 200. Twins returned HTTP 500 and the Python suite reported 24 passes and seven Twins failures, all caused by the missing scikit-learn import. After installing the existing training requirements into the temporary environment, `pip check` and all 31 Python tests passed. A 30-neighbor Twins API request for fictional episode `LN-E0080` returned HTTP 200 and included `LN-E0927`, a different episode for the same fictional patient. The selected episode was absent from the returned matches.

## Execution order and acceptance criteria

### Phase 1 · Technical optimization

#### Acceptance evidence

| Requirement | Verification |
| --- | --- |
| Clean runtime and compatible dependency updates | A new Python 3.11.9 environment with runtime requirements plus pytest passed `pip check` and the full suite, including the formerly failing Twins routes. `npm ci`, all seven Node tests, and the production build passed on Node 26.15.0 and npm 11.21.3. Compatible lockfile updates brought Vite to 6.4.6 and PostCSS to 8.5.35. `npm audit` and the Python runtime and optional training requirements audits reported no known advisories. |
| CI | Both Ubuntu jobs passed on the implementation commit, using read-only repository permissions, pinned action revisions, and the shipped assets. [GitHub Actions run](https://github.com/Izzuley/SLECare-Demo/actions/runs/49203259732) |
| Request validation | The 70-test Python suite covers JSON shapes, canonical lookup, valid numeric zero and strings, invalid model/categorical values, simulation inputs, file/row limits, CSV/XLSX preview and commit, token reuse and duplicates, and preserving boolean settings after rejected updates. |
| Prediction, SHAP, and episode parity | Compared `01d20cf` and the Phase 1 implementation using the same Python environment. Both models' scores, bands, signed SHAP values, and driver order matched for all 860 dual-linked episodes, selected full assessments, both manual targets, and a sensitivity case. Three complete Twins comparisons matched after excluding timestamps and disclosure text. The regression confirms `LN-E0080` excludes itself, can match same-patient episode `LN-E0927`, and keeps unknown outcomes outside known denominators. Models, fixtures, generator, and SHAP images are byte-identical to the baseline. |
| Workflow and wording | Browser smoke test of the built frontend against Flask passed for sample assessment, manual delayed-remission scoring, sensitivity deltas, the Twins constellation and relapse lens, and simulated notification provenance. At 1,280 px, the assessment panel positions and widths and the two displayed sample scores matched the baseline. The seven-module release walkthrough remains in Phase 3. |

**1. Fix clean installation and put the current checks in CI.** Touch `requirements.txt`, `requirements-training.txt`, the npm manifests as needed, setup commands in `README.md`, and `.github/workflows/ci.yml`.

- [x] Move the current scikit-learn pin to runtime requirements and verify the runtime install with Python 3.11, `python -m pip check`, and an application request to `/api/twins` using the shipped artifacts. Keep Matplotlib explicitly listed for the generator, which imports it directly.
- [x] Start with Node 26 as the candidate because the baseline install, tests, and build passed on it and it is an LTS release at review time. Align the README and CI on the verified line. Triage the reported lockfile advisories, apply compatible fixes, and rerun the audit, Node suite, and build. Record any remaining advisory and its disposition.
- [x] Add one Ubuntu workflow with Python and frontend jobs. Run on pull requests and pushes to `main`, with read-only contents permission and standard package caches. Python runs `pip check` and `python -m pytest -q` with only runtime requirements plus the test runner. Frontend runs `npm ci`, `node --test tests/manual-prediction.test.mjs`, and `npm run build`. Acceptance is a green GitHub run against the public artifacts, with zero generator invocations.

**2. Validate API inputs and lock in episode-level Twins.** Touch `backend/app.py`, `backend/services.py`, `backend/cohort_intake.py`, `backend/presentation_services.py`, the existing Python suites, and the API client only where it needs to surface validation errors.

- [x] Add request-shape tests for predict, simulate, Twins, and state-changing presentation/intake routes. Return a JSON 4xx for malformed JSON, non-object bodies, invalid nested types, and wrong identifier/token types. Retain valid browser requests, reference aliases, field-level intake errors, and the intentionally empty Twins request. Distinguish canonical lookup from an explicitly invalid payload and reject unresolved references when lookup is required.
- [x] Extend prediction and simulation tests with missing selected-model fields, numeric zero, a valid numeric string, boolean, nonfinite input, fractional or out-of-domain categorical codes, and malformed baselines. Reject invalid values before cache lookup, conversion, or scoring. Use the shipped contracts for RACE (0–2), LA (0–2), and binary AKI and baseline CKD (0–1). Keep finite continuous values and existing UI defaults without introducing speculative clinical ranges. Check one valid request for each target and compare canonical sample scores and SHAP with baseline evidence.
- [x] Cover Twins default and count clamping, invalid explicit input types, and missing canonical clinical measurements. Use two controlled ranked episodes sharing one fictional patient ID. Assert the exact query episode is absent and its sibling, a distinct episode ID, appears when it is a nearest candidate. Assert unknown outcomes remain null and stay out of known denominators.
- [x] Bound file intake at the request or stream boundary. Verify valid CSV/XLSX preview and commit, rejected oversized files or >500 rows, reused tokens and duplicates, and unchanged registry state after a rejected request. Check `false` stays false, string/number flags return 4xx, and invalid notification requests leave settings unchanged.

**3. Correct terminology and simplify affected code.** Touch `src/App.tsx`, the assessment component, `src/types.ts`, `backend/services.py`, and the visible notification copy.

- [x] Verify zero live references before deleting `RemovedLegacyDriverPrototype`, its legacy-only types, `_removed_driver_simulation` and exclusive helpers, and `_fast_prediction_summary` and its exclusive helpers. Keep the active batch prediction, native SHAP, `/api/simulate`, and Model Sensitivity Explorer.
- [x] Move assessment, risk driver display, and the live explorer into `src/components/PatientRiskAssessment.tsx`. Move a helper only when all its consumers move or extraction eliminates duplication. Update brittle source-wiring assertions to follow the new path while retaining route and output assertions. Run Python, frontend tests, and build. Compare displayed sample results and layout.
- [x] Label signed SHAP contributions as raising or lowering the raw model score and sensitivity changes as model-score deltas. Explain that delayed-remission scores are oriented toward delayed complete remission and that baseline CKD is an input distinct from the CKD-at-24-months target. Clarify deterministic text, fixed feature lists, and simulated notifications. In `src/components/TwinsModule.tsx`, describe similarity as a relative distance score, label 12-month relapse distinctly from the Cohort Overview's 24-month outcome, and replace the zero-denominator percentage with an unavailable outcome label. Verify score bands, native SHAP signs/values, simulation deltas, and API field compatibility.

### Phase 2 · Portfolio optimization

**4. Build the case study on a new branch from `main`.**

- [x] Follow the approved order in [SPEC.md](SPEC.md#portfolio-requirements). Use the Cohort Overview hero, assessment and Twins screenshots, and existing CKD and delayed-remission SHAP summaries. Document all seven modules and provide image alt text and captions.
- [x] Diagram the relative API, runtime services, process-local state, shipped assets, and offline generator. Preserve Python and Node setup, tests, production build, and optional disposable-checkout rebuild instructions.
- [x] Cover the patient-disjoint holdout, training-only imputation, class-weighted CatBoost, native SHAP, and episode-level similarity. Keep all numerical predictive performance in the existing [evaluation report](model/synthetic_evaluation.json). Preserve the distinction between the synthetic demo and original research, and use the public GitHub profile as the collaboration route.

**5. Package the demonstrations and metadata for review.**

- [x] Place a clickable thumbnail for the supplied [demonstration](https://youtu.be/We_uLLUEoo8) near the top and the supplied [competition presentation](https://youtu.be/dYSw3I_vAtc) in Research & Recognition. Label both as original research footage pending public-disclosure confirmation. Include the three competition entries as reported recognition pending wording and attribution verification.
- [x] Use standalone thumbnail graphics and local captures of the public synthetic application. Phase 2 uses the existing videos and local execution.
- [x] Package the rendered README for final draft review. Apply the approved description and topics, and keep the website proposal pending video clearance.

#### Phase 2 acceptance evidence

| Requirement | Evidence |
| --- | --- |
| Branch and scope | Branched from `main` at `0b6fcb8`, which includes Phase 1. The change is limited to the README, SDD documents, and six assets in `docs/media/`. |
| Authentic captures | Three browser images from the local production frontend and Flask at 1600 × 1120 px. Cohort Overview fits on one line, Patient Risk Assessment shows both model score cards alongside signed local SHAP, and Patient Twins shows the constellation and ranked fictional matches. |
| Documentation | The opening highlights end-to-end predictive modelling and lists 1,000 synthetic episodes, 900 fictional patients, two CatBoost models, and seven modules. The author section uses the published byline and directs technical questions to GitHub Issues. The README keeps the full evaluation report linked and gives the runtime and rebuild instructions. |
| Videos and recognition | Both original-prototype videos retain the standalone link cards while public disclosure is pending. Award wording and attribution remain pending explicit owner confirmation. The linked journal PDF was checked against the title and author byline. Its listed DOI returned HTTP 404. |
| Verification | All eleven images loaded in the rendered GitHub README, including the badges and both SHAP plots. The two thumbnail links resolve to the supplied video URLs. `pip check`, all 70 Python tests, seven Node tests, and the production build passed with Python 3.11.9 and Node 26.15.0. Application files, evaluation, models, data, and SHAP artifacts match `main`. [Rendered README preview](https://github.com/Izzuley/SLECare-Demo/blob/phase-2-portfolio-optimization/README.md) |

#### GitHub About metadata

- **Description** · End-to-end explainable healthcare ML application integrating CatBoost, SHAP, clinical cohort analytics and episode-level similarity using synthetic data.
- **Topics** · `machine-learning`, `explainable-ai`, `healthcare-ai`, `healthcare-analytics`, `clinical-data-science`, `predictive-modeling`, `catboost`, `shap`, `python`, `react`, `typescript`, `flask`, `synthetic-data`, `lupus-nephritis`.
- **Website** · [Primary demonstration video](https://youtu.be/We_uLLUEoo8) proposed. The GitHub website field is empty pending owner clearance. The description and all fourteen topics are live and verified.

#### Outstanding owner decisions

- Confirm that both original-prototype videos are suitable for public disclosure and that the primary video can serve as the repository website.
- Verify the award wording, competition names, and attribution to the original research team. Confirm any preferred collaboration contact and licensing or reuse terms.
- Approve the final Phase 2 draft before Phase 3.

### Phase 3 · Final verification

**6. Verify the release candidate using the built frontend against Flask.**

- [x] Rerun clean installs, `pip check`, Python tests, Node tests, and `npm run build`. Start Flask and run `npm run preview` for a local production-bundle check. Record runtime versions, commands, and exit status. Verify GitHub Actions and inspect the browser console and API responses.
- [x] Exercise all seven modules at desktop and narrow widths, including entry, sign-out, and simulated notifications. Record the Twins neighbour-count limitation below.
- [x] Review the final diff, private-path ignore rules, asset provenance, rendered README, GitHub About fields, and proposed demonstration link. Record the remaining owner decisions.

| Module | Browser acceptance evidence |
| --- | --- |
| Cohort Overview | Filters update the cards, observed-outcome denominators, progression chart, matching rows, and CSV. A fictional single addition and spreadsheet preview/commit refresh the cohort without automatically scoring the new records. |
| Patient Risk Assessment | A selected episode shows both scores, separate bands, and native SHAP. Manual input scores the selected model, explains invalid fields, and accepts valid zero values. Sensitivity changes the selected inputs and reports score deltas. |
| High-Risk Patients | Opens on High priority, filters by triggering outcome, and opens the correct episode in the assessment and timeline. |
| Patient Timeline | Switch episodes and inspect UPCI, creatinine, timing markers, and missing recorded values without inventing follow-up. |
| Global Risk Drivers | Switch outcomes and load all nine images with valid captions and synthetic holdout framing. |
| Research Export | Download the ZIP, inspect the summary and score registry CSVs, check manifest provenance and model hashes, and confirm synthetic labeling. |
| Patient Twins | Switch the selected episode, outcome lens, and neighbor count. Inspect the constellation, ranked neighbors, match explanations, trajectories, and recorded unknowns. Confirm sibling eligibility with the deterministic regression. |

#### Phase 3 results · 16 December 2026

Verified candidate `c18b369` from draft PR #2. A fresh Git archive and virtual environment on Windows used Python 3.11.9, Node 26.15.0, and npm 11.21.3. The requirements install, `pip check`, `npm ci`, `python -m pytest -q` (70 passed), `node --test tests/manual-prediction.test.mjs` (7 passed), and `npm run build` all exited successfully. The clean build's seven output files matched the served preview by SHA-256. npm reported zero vulnerabilities and an esbuild install-script policy notice. Both candidate CI jobs passed. [GitHub Actions](https://github.com/Izzuley/SLECare-Demo/actions/runs/49676341551)

| Module | Observed evidence |
| --- | --- |
| Cohort Overview | Class III changed the remission denominator from 900 to 331 and the matching total to 369. The downloaded CSV contained 369 Class III rows. Switched the progression chart to creatinine. A fictional manual record and a reviewed CSV import increased the count from 1,000 to 1,002. Both displayed **Not assessed**. |
| Patient Risk Assessment | Queue episode `LN-E0911` showed both score bands and signed local SHAP. Clearing a required delayed-remission field produced a missing-input message. Entering zero generated the selected model's score and explanation. Setting baseline creatinine to 77 in sensitivity analysis produced score deltas of −0.4079 and 0.0000. |
| High-Risk Patients | The queue opened on High. Filtering by delayed remission showed the expected triggering outcome. Both row actions opened episode `LN-E0911` in their respective modules. |
| Patient Timeline | Switched from `LN-E0911` to `LN-E0003`. The browser showed biopsy and induction markers, UPCI and creatinine charts, and disclosed unavailable intermediate creatinine. The API supplied nulls at those intermediate checkpoints. |
| Global Risk Drivers | All four CKD and five delayed-remission images loaded at natural width with captions and synthetic holdout framing. |
| Research Export | Downloaded the ZIP from the browser and inspected its six entries, including the cohort summary, outcome denominators, and 860-row score registry. The manifest declared synthetic provenance. The workbook and both model SHA-256 values matched the files on disk. |
| Patient Twins | Switched query episodes through the shared patient selection and changed the lens. Inspected the constellation, ranks, matched variables and UPCI trajectory. The relapse lens for `LN-E0002` reported 3/11 among 12 neighbours, preserving one unknown. The browser fixes the count at 12. The live API returned 3, 12 and 30 for requests of 1, 12 and 100. At 30 neighbours it returned sibling `LN-E0927` and excluded query `LN-E0080`, matching the passing regression. |

The desktop walkthrough ran at 1600 px. All seven views were reachable at 390 px through the narrow navigation, with no page-wide horizontal overflow. Verified demo entry, sign-out and a simulated test receipt. The browser reported no errors or warnings during the walkthrough. Server logs recorded successful API responses for the exercised workflows.

All 11 images loaded in the draft branch's rendered GitHub README. Confirmed the evaluation, publisher PDF and video link targets, and public YouTube metadata for both video IDs. The repository About description and 14 topics match the approved text. Both private-path ignore rules matched, and the branch diff contained only public portfolio documentation and media. [Rendered candidate](https://github.com/Izzuley/SLECare-Demo/blob/c18b369cacb48556c0d9c1e0fdb680d7d37c84c1/README.md)

**Open for final review**

- The Twins browser count control in the checklist is an unmet UI criterion. Count changes passed verification through the API. A browser control would require a feature change.
- Video disclosure and the proposed repository website await owner clearance. Award wording and attribution remain provisional pending owner confirmation. The publisher PDF is available and the listed DOI returned HTTP 404.
- The candidate README is visible on the review branch. Draft PR #2 remains open for final review.
