# AddendumTrace: Devpost Submission Checklist and Handoff

## Current Status

* **Hackathon status:** Solo registered, **not submitted**.
* **Deadline:** March 11, 2027 at noon Pacific (`21:00` Europe/Madrid, CET).
* **Public repository:** [https://github.com/Wandersport/addendum-trace](https://github.com/Wandersport/addendum-trace)
* **Live static demo:** [https://wandersport.github.io/ws100-tools/addendum-trace/](https://wandersport.github.io/ws100-tools/addendum-trace/)
* **Live API status:** **No live inference claimed.** Neither Nebius Token Factory nor Tavily Search has been called against live keys yet. Current test coverage exercises deterministic local logic and mocked `fetchImpl` adapters only.

## Next Step: Apply for Nebius AI Builders Credits

1. Open [https://dev.nebius.com/builders#form](https://dev.nebius.com/builders#form).
2. Join the program by submitting university/role, country, and project description.
3. Verify the double opt-in email confirmation.
4. Allow two business days for processing.
5. **No card and no PAYG:** do not add a payment card or switch to pay-as-you-go billing.

## Important Credit Terms Discrepancy to Verify

* **Program page copy:** advertises **$25 each** for Token Factory (TF), Tavily, and Cloud.
* **Terms C.1:** expressly cover **Token Factory and Tavily only** (do not assume Cloud credits are covered under C.1 without confirmation).
* **Terms C.2:** credits expire **90 days from issuance**.
* **Before any real inference:** verify actual balances, expiration dates, current token prices, and actual available model IDs via authenticated `GET /v1/models` on Nebius Token Factory. Do **not** rely on the default placeholder IDs (`meta-llama/Llama-3.3-70B-Instruct`, `deepseek-ai/DeepSeek-R1`) without confirming them live first.
* **No real API use now.**

## Authoritative Citations

* Builders signup form: [https://dev.nebius.com/builders#form](https://dev.nebius.com/builders#form)
* Builders Terms and Conditions: [https://nebius.com/builders-terms-and-conditions](https://nebius.com/builders-terms-and-conditions)
* Nebius Token Factory API Reference: [https://docs.tokenfactory.nebius.com/api-reference/introduction](https://docs.tokenfactory.nebius.com/api-reference/introduction)
* Tavily Search API Reference: [https://docs.tavily.com/documentation/api-reference/endpoint/search](https://docs.tavily.com/documentation/api-reference/endpoint/search)
* Nebius AI Builder Hackathon Rules: [https://nebiusaibuilderhackathon.devpost.com/rules](https://nebiusaibuilderhackathon.devpost.com/rules)

## Actionable Requirements Before Submitting on Devpost

* [ ] **Validate real direct Nebius Token Factory integration** once credits are issued and verified:
  * Query authenticated `GET /v1/models` and inspect actual balances, pricing, and expiry.
  * Set `NEBIUS_API_KEY`, `NEBIUS_MODEL_FAST`, and `NEBIUS_MODEL_REASONING` locally in a shell (never commit or embed keys in browser bundles).
  * Start `npm run server` and invoke `POST /tenders/trace` with `useNebius: true` on the synthetic demo cases; confirm exact Unicode span acceptance vs quarantine behavior, latency, retries, and zero model-supplied pricing.
  * Optionally verify Tavily Search (`TAVILY_API_KEY`, `lookupStandards: true`) and confirm snippets remain labeled `retrieved_unverified` with SHA-256 hashes.
  * Record real measured results and model IDs in `README.md` and the Devpost write-up only after actual execution.
* [ ] **Submit product feedback** covering real hands-on experience with Nebius Token Factory (and Tavily, if tested) as required during submission.
* [ ] **Verify public repository and working demo** are live and accessible without authentication:
  * [https://github.com/Wandersport/addendum-trace](https://github.com/Wandersport/addendum-trace)
  * [https://wandersport.github.io/ws100-tools/addendum-trace/](https://wandersport.github.io/ws100-tools/addendum-trace/)
* [ ] **Record an English demo video under 3 minutes with audio** explaining the tender addendum problem, deterministic span/cost verification, and the verified direct Nebius Token Factory integration (and clearly noting fictional sample tenders).
* [ ] **Complete Devpost submission before deadline:** March 11, 2027 at noon Pacific (`21:00` Europe/Madrid). Check eligibility and rule details directly on [https://nebiusaibuilderhackathon.devpost.com/rules](https://nebiusaibuilderhackathon.devpost.com/rules).

## Packaging Evidence (Current Pre-Inference Snapshot)

* **Reproducible commands (Node >= 22; CI targets Node 22; verified locally on Node `v26.15.1`):**
  * `npm ci`
  * `npm test` (53/53 passing across 9 suites)
  * `npm run build` (client + server `tsc --noEmit` + Vite 7.3.8 build to `dist/`)
  * `npm run preview` (open `http://127.0.0.1:4173/ws100-tools/addendum-trace/`)
  * `npm run server` (loopback only at `http://127.0.0.1:8787`)
* **Screenshots (`screenshots/`, 5 distinct 1600x1200 PNG captures of `dist/` via isolated headless Chrome loopback only):**
  1. `screenshots/01-clause-diff-unit-flip.png` (EU Solar Microgrid, `C-1.1` 50x unit flip diff & SHA-256 spans)
  2. `screenshots/02-chained-trace-history.png` (US Water SCADA, `C-1.2` chained Addendum 1 to Addendum 2 partial revert)
  3. `screenshots/03-boq-costs-margin.png` (EU Solar Microgrid, `30.00%` target margin sensitivity & category bar chart)
  4. `screenshots/04-risks-and-standards.png` (EU Hospital HVAC, risk register & `external_unverified` standards)
  5. `screenshots/05-source-editor-live.png` (EU Solar Microgrid, editable metadata, baseline RFP & live SHA-256 digest)
* **Known honest limitations to disclose on Devpost:**
  * Synthetic fictional demo cases only (`eu-solar-microgrid`, `us-water-telemetry`, `eu-hospital-hvac`); synthetic standard fixtures point to `example.invalid`.
  * Plain text/Markdown bracketed clause format (`[ID]`, `[FN-x]` with `(footnote ref: C-x.y)`, parenthetical directives) plus required BoQ CSV headers; unbracketed addendum paragraphs are flagged `FREE-<seq>-<n>` (`needs_review`, zero auto-priced mutation), while unbracketed baseline paragraphs are ignored. No PDF/DOCX/OCR parser.
  * Deterministic regex rules auto-price only pack unit flips, quantity edits, and explicit non-negated flat fees (`EUR`/`USD`); unpriced amendments, `>= 10x` flips, freight terms, and reduced/waived fees default to `needs_review`.
  * In-memory React state only; export HTML (strict CSP, zero scripts) or JSON briefs to save work.
  * Optional server opt-in only; `GET /health` currently returns `DEFAULT_NEBIUS_BASE_URL` even if `NEBIUS_BASE_URL` is overridden.
  * No live Nebius Token Factory or Tavily calls have been executed yet.

## Draft Devpost Copy (Update After Live Validation)

* **Tagline:** Audit public tender addenda with exact Unicode SHA-256 citations, chained override tracking, and deterministic integer-cents BoQ recosting.
* **What it does:** AddendumTrace compares a baseline RFP against ordered addenda and a BoQ CSV, catching hidden unit-basis flips (such as per meter to per 50m roll), negated mandates, freight Incoterms footnotes, and chained partial reverts without double counting. Every clause quote is checked against exact Unicode code-point offsets and SHA-256 digests, and unpriced or ambiguous clauses default to `needs_review`. Static HTML and JSON bid revision briefs export with zero scripts and strict CSP.
* **Optional AI & Search architecture:** A standalone loopback Node 22 server (`npm run server`) gates explicit opt-in calls to Nebius Token Factory (for structured extraction of clause changes, with strict quote verification and zero model-supplied pricing) and Tavily Search (for standard-reference snippet retrieval labeled `retrieved_unverified`). Update this paragraph with verified live model IDs, metrics, and outcomes only after real execution under verified credits.
* **What is built today vs next:** The offline deterministic engine, 3 fictional EU/US demos, 53 automated tests, React UI, safe HTML/JSON exports, and hardened loopback server with mocked adapter tests are built and verified. Live Nebius Token Factory validation, product feedback, and the under-3-minute English video with audio remain pending verified credits.
