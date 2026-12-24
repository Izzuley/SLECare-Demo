# SLECare Demo optimization specification

- **Status** · Phase 3 verification complete. The owner accepted the fixed browser count for this release.
- **Implementation plan** · [PLANS.md](PLANS.md)
- **Baseline and provenance** · [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md)

## Scope and constraints

Make the public synthetic dashboard easy to run, inspect, and share with prospective clients, collaborators, and technical reviewers. Preserve the dashboard's workflow, layout, stack, seven modules, model artifacts, seeded fixtures, threshold behavior, and SHAP calculations. Keep treatment and diagnostic claims out of the demonstration. Every change must address a finding in the implementation plan. Review approval precedes application changes.

## Technical requirements

1. A fresh Python 3.11 environment installed from runtime requirements can serve all modules, including Twins PCA. Select a maintained Node release and specify the same runtime in the README and CI. Clean installs, Python tests, Node tests, and a production frontend build are repeatable from the public checkout. CI runs on pull requests and pushes to the default branch using shipped artifacts and read-only repository permissions.
2. JSON API routes reject malformed or structurally invalid requests with actionable JSON 4xx responses. Manual model input accepts numeric zero and supported finite numeric representations, validates shipped categorical codes before coercion, and requires only the selected model's features for target-specific predictions. Input validation respects canonical sample lookup, supported aliases, the existing Twins empty-request default, intake row errors and atomicity, and the 2 MB/500-row import limit. Notification JSON flags retain true/false semantics.
3. Remove dead legacy driver and prediction implementations after verifying all callers. Extract Patient Risk Assessment and its live sensitivity explorer from `App.tsx` as one focused feature boundary. Preserve route names, response compatibility, component behavior, score and driver parity, and the current visual design. Revisit backend extraction only if validation and dead-code removal leave a clear benefit.
4. User-facing text and documentation call outputs uncalibrated synthetic model scores. Distinguish positive/negative raw-score SHAP contributions, simulated score changes, and operational review priority. Explain that the 0.50 evaluation cutoff is distinct from the dashboard's 0.30/0.70 score bands. Correct LLM, RFE, and confidence implications where they misrepresent the public implementation. Explain the delayed-remission target orientation and its baseline CKD input. Existing response and artifact names may remain for compatibility with their meaning documented.
5. Twins remains an episode-based search over the current dual-linked candidate set. Rank on full standardized clinical inputs and use PCA for visualization. Exclude the selected episode only. A different episode from the same fictional patient remains eligible under the same ranking rules as every other candidate. Preserve recorded unknowns, candidate trajectories, and outcome lenses. The browser requests a fixed 12 neighbours for this release. The API defaults to 12 and clamps requested counts to 3–30. Cover same-patient eligibility explicitly with a regression.

## Portfolio requirements

6. Start the README with the approved title, a concise professional introduction and badges, the synthetic Cohort Overview hero, and the demonstration video. Follow with Project Overview, Research & Recognition, Application Showcase, System Architecture, Machine Learning Methodology, Local and Global Explainability, Technology Stack, Quickstart, Testing and Reproducibility, Limitations and Data Provenance, and Author and Collaboration.
7. Summarise the four demo counts near the introduction. Capture the single-line Cohort Overview heading, both model scores and signed local SHAP, and the Patient Twins constellation and ranked matches from the current local production build and its fictional records. Save the three wide desktop captures at matching dimensions under `docs/media/`. Include an architecture diagram grounded in the implementation and reuse both committed global SHAP bar plots.
8. Document the patient-grouped split, training-only imputation, class-weighted CatBoost, native SHAP, and episode similarity. Preserve setup, test, build, and optional rebuild instructions. Keep numerical predictive performance metrics in the existing evaluation artifacts and link to the full report from the README. Describe clinical limitations and the synthetic provenance of the public demo.
9. Link the two supplied videos via thumbnails, with the demo near the top and the competition presentation in Research & Recognition. Label footage as the original prototype and record pending public-disclosure approval. Attribute the supplied competition recognition to the original project and mark wording and attribution as pending owner verification. Use only synthetic application captures and standalone thumbnail graphics in the repository.
10. Apply the approved GitHub About description and fourteen topics. Keep the primary video URL proposed for the website pending owner clearance. The draft PR includes the rendered README, assets, and outstanding approvals. Hosting and video production are outside Phase 2.

## Final verification

11. After Phase 2 approval, record automated checks and a browser walkthrough for all seven modules using the production frontend bundle and live Flask API. Review downloadable files, SHAP image loading, local session and simulated notifications, README rendering, image provenance, and public metadata. Record remaining limitations and owner decisions at verification.
