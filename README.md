# SAHG-TIME
**Antibacterial Initiation Assessment | Browser-based research calculator**
SAHG-TIME integrates a frozen deep-learning ensemble, historical-covariate gradient boosting and Platt calibration to estimate 6–12 h sustained organ dysfunction worsening or death. A separate clinical-priority module evaluates the study's timing-aligned antibacterial initiation policy. All patient inputs and model inference remain in the browser; there is no prediction API or external runtime dependency.
## Deploy on GitHub Pages
1. Create or open the GitHub repository (suggested name: `SAHG_TIME_web`).
2. Upload the **contents of this folder** so that `index.html`, `assets/`, `data/`, and `model/` are directly at the repository root.
3. Under **Settings → Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`, then save. Once GitHub completes deployment, open the Pages URL.
4. Select **Load demo example**, then **Get SAHG-TIME assessment**. Confirm that the runtime self-test passes and a high clinical priority is displayed. The demo is synthetic and its calibrated warning probability is approximately 2.39%.
For local testing, serve the repository root over HTTP, e.g. `python -m http.server 8000`, then browse `http://localhost:8000`. Direct `file://` opening is not supported because the browser must fetch local model assets using HTTP.
## How to use
- Enter an adult ICU patient's decision hour (24, 48, 72, 96, 120, 144 or 168), age, sex, and ICU / current mapped-antibacterial status.
- Upload a CSV with `time_from_icu_admission_hours,measurement,value`, in original harmonized study units. No patient identifiers are required.
- Enter available precomputed landmark features in the advanced section; unsupplied features remain missing.
- For clinical priority, include the completed integer-hour policy-specific measurements described in [the input guide](input-guide.html).
- Run the assessment and inspect the warning risk, priority, eligibility, and input audit.
## Frozen assets
- Two supervised SAHG members, each 128-dimensional with four attention heads and two Transformer layers.
- 83 frozen event variables, 32 historical-summary variables, 848 final tabular inputs.
- 160-step HistGradientBoostingClassifier, exported as numerical tree nodes.
- Deep model probability averaged across members; logit-scale blend weights 0.575 (SAHG) and 0.425 (GBM), followed by frozen Platt calibration.
- Step 10 clinical priority domains and Step 18.2 lag-2 aligned policy eligibility are separate from the warning model.
- Model binary files contain the original float32 learned weights used by the warning forward path. The unused self-supervised event-GRU and reconstruction head are not required for warning inference; no retraining or distillation was conducted.
## Validation
Run `node tests/selftest.mjs` (or `npm test`); no npm dependency installation is required. The test compares the browser implementation against an independent NumPy float32 reimplementation of the frozen neural forward graph and predictions from the uploaded fitted GBM. It tests five synthetic cases, including partial missingness, future rows and the 1,024-event cap. The original frozen training source, pretraining checkpoint and OOF contract hashes match the corresponding frozen specifications. The supplied GBM was saved with scikit-learn 1.9.0, and loaded/tested under 1.8.0. See `tests/validation_report.json` for numerical errors. The page also runs a smaller start-up self-test and disables assessment on failure.
Direct original PyTorch execution was unavailable in the build environment; the independent numerical test is not a substitute for same-environment end-to-end original Python parity. An optional verifier (`tests/verify_original_pytorch.py`) can be run with the original training environment and source model assets. The upstream Step 02.1 harmonization and Step 03.1 landmark construction code were not supplied; the calculator uses original study units and explicitly entered precomputed landmark values, without inventing unit conversions or unavailable landmark derivations.
## Interpretation and limitations
The prognostic model estimates deterioration risk, not infection probability or individual treatment benefit. The targeted initiation policy increases conditional initiation odds only in eligible high-priority untreated patients (δ=2 vs δ=1). It does not mandate initiation or withholding. SOFA-2 >2 and the study's operational shock proxy are not clinical diagnoses. A result outside the policy scope or an indeterminate result is not an instruction to delay indicated treatment. The page does not infer individual causal benefits or a natural hourly initiation hazard. No new prognostic thresholds, OOD or action-specific safety claims have been imposed.
For research use only, pending source-environment parity, upstream input verification and prospective clinical validation. The tool does not replace clinician judgment, stewardship review, institutional protocols or urgent treatment. No original patient-level datasets, analytic code or credentials are included. Static deployment makes the exported inference weights publicly accessible.

The Node-based DOM integration smoke test can be repeated with `node tests/app_smoke.mjs`. This exercises integrity checking, application startup, the demo, assessment, and exclusion of active treatment, but does not verify the rendered layout in a real browser. A bundled Chromium executable was unavailable in the build environment; confirm the visual layout in GitHub Pages after deployment.
