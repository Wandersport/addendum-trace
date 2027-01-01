# AddendumTrace: Devpost Submission Checklist and Handoff

## Current Status

* **Hackathon status:** Solo registered, **not submitted**.
* **Offline checks:** 169 passing tests. Four golden cases cover cost, margin and 60 unique citation spans. Model rows are request previews, not live inference scores. [Nebius lists Nemotron 3 Nano](https://nebius.com/services/token-factory/models/nvidia-nemotron-models-inference); access on this account is unverified.
* **Deadline:** March 11, 2027 at noon Pacific (`21:00` Europe/Madrid, CET).
* **Public repository:** [https://github.com/Wandersport/addendum-trace](https://github.com/Wandersport/addendum-trace)
* **Public static demo target path (offline deterministic build):** [https://wandersport.github.io/ws100-tools/addendum-trace/](https://wandersport.github.io/ws100-tools/addendum-trace/) (portable `base: './'` build; redeploy Pages if replacing an earlier path)
* **Silent walkthrough video (V2, not final narrated submission video):** [demo-addendum-trace.mp4](demo-addendum-trace.mp4) (`1:55`, `1920x1080` H.264, `24.2 MB`, burned-in captions, no audio track)
* **Builder Program and promo credit evidence:**
  * **AI Cloud:** $25 offer accepted via Individual promo-only flow; Payments shows a $30.25 tax-inclusive promo and no card details.
  * **Token Factory:** $25 code applied in onboarding and the owner reports seeing the dashboard, but a separate relay could not verify active credit.
  * **Cloud endpoint status:** No existing OpenAI-compatible Cloud endpoint was identified; running Serverless AI bills compute and storage, so no unbounded provisioning is permitted.
* **Live API status:** **No live call or trace, no secrets.** Neither Nebius Token Factory, Nebius AI Cloud, nor Tavily Search has been executed against live credentials. Current verification exercises offline deterministic logic, shared-builder request previews (including candidate `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B`, pending catalog verification), `npm run eval` golden checks, and mocked `fetchImpl` adapters inside `server/server.test.ts`, `server/durableLedger.test.ts`, and `server/audit100_regressions.test.ts`.
* **Architecture scope note:** This repository ships a local loopback client adapter only (zero Nebius AI Cloud deployment manifests or hosted backend code).

## Builder Program Status & Credit Terms to Verify

* **Program state:** AI Cloud $25 offer accepted via Individual promo-only (Payments shows $30.25 tax-inclusive promo, no card details). Token Factory $25 code applied in onboarding and owner reports dashboard, but a separate relay could not verify active credit. No existing OpenAI-compatible Cloud endpoint was identified; running Serverless AI bills compute and storage, so no unbounded provisioning is permitted. No live call or trace, no secrets.
* **No card and no PAYG:** Do not add a payment card or switch to pay-as-you-go billing while verifying promo activation and terms.
* **Terms discrepancy to confirm once activated:**
  * Program page copy advertises **$25 each** for Token Factory, Tavily, and Cloud.
  * Terms C.1 expressly cover **Token Factory and Tavily only** (do not assume Cloud credits are covered under C.1 without written confirmation).
  * Terms C.2 state credits expire **90 days from issuance**.
* **Before enabling any live inference:** Confirm activated balances, expiry dates, exact published token prices, exact documented endpoints (especially if enabling separate Nebius AI Cloud via `NEBIUS_AI_CLOUD_BASE_URL` and `NEBIUS_AI_CLOUD_ALLOWED_ORIGINS`), and live available model IDs via authenticated `GET /v1/models`. Do **not** rely on placeholder defaults (`meta-llama/Llama-3.3-70B-Instruct`, `deepseek-ai/DeepSeek-R1`) or the candidate NVIDIA Nemotron model (`nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B`) until verified live.

## Authoritative References

* Builders signup form: [https://dev.nebius.com/builders#form](https://dev.nebius.com/builders#form)
* Builders Terms and Conditions: [https://nebius.com/builders-terms-and-conditions](https://nebius.com/builders-terms-and-conditions)
* Nebius Token Factory API Reference: [https://docs.tokenfactory.nebius.com/api-reference/introduction](https://docs.tokenfactory.nebius.com/api-reference/introduction)
* Tavily Search API Reference: [https://docs.tavily.com/documentation/api-reference/endpoint/search](https://docs.tavily.com/documentation/api-reference/endpoint/search)
* Nebius AI Builder Hackathon Rules: [https://nebiusaibuilderhackathon.devpost.com/rules](https://nebiusaibuilderhackathon.devpost.com/rules)

## Remaining Requirements Before Devpost Submission

* [ ] **Confirmed promo activation and balances:** Confirm the separate Token Factory credit without adding a card or enabling paid billing. Verify balances, expiry dates, and exact published token prices before setting nonzero caps or rates in local gitignored `.env`.
* [ ] **Live direct integration evidence:**
  * Query authenticated `GET /v1/models` and record verified model IDs (including confirming whether `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B` is available).
  * Configure credentials (`NEBIUS_API_KEY` for Token Factory and/or separate `NEBIUS_AI_CLOUD_API_KEY` + documented `NEBIUS_AI_CLOUD_BASE_URL` + matching `NEBIUS_AI_CLOUD_ALLOWED_ORIGINS` for AI Cloud), explicit bounded `PROVIDER_MODEL_RATES_JSON`, and finite `NEBIUS_MAX_REQUESTS`, `NEBIUS_MAX_TOKENS_BUDGET`, `NEBIUS_MAX_OUTPUT_TOKENS`, and `USD_HARD_CAP` (max `1.00`) in local gitignored `.env` only (never commit or bundle keys).
  * Start `npm run server` (the atomic durable ledger persists cumulative spend across retries, restarts, and concurrent calls in `.addendum-trace-ledger.json`; keep external provider caps active) and run `POST /tenders/trace` with `useNebius: true` on the fictional cases. Capture exact Attempt Ledger metrics: span acceptance vs quarantine, retries, latency, committed vs provider-reported usage, nanoUSD spend, and zero model-supplied pricing.
  * Optionally enable `TAVILY_API_KEY`, explicit `TAVILY_USD_PER_REQUEST`, and finite `TAVILY_MAX_REQUESTS` with `lookupStandards: true`, confirming retrieved snippets stay marked `retrieved_unverified` with SHA-256 hashes.
  * Update `README.md`, `scripts/eval.ts` (live column only once genuinely executed), and the Devpost write-up with verified live measurements only after execution.
* [ ] **Product feedback:** Submit honest hands-on feedback covering real experience with Nebius Token Factory (and Tavily, if tested) as required during submission.
* [ ] **Final narrated English video under 3 minutes with audio:** Record voiceover covering the tender addendum problem, offline deterministic span/cost verification (including `ES/EN Licitación` and `Custom Import`), fail-closed budget guards, and verified live Nebius Token Factory integration (clearly noting fictional tenders). Do not submit the silent `demo-addendum-trace.mp4` as the final narrated video.
* [ ] **Verify public repo and live demo accessibility** without authentication before submitting.
* [ ] **Submit on Devpost** before March 11, 2027 at noon Pacific (`21:00` Europe/Madrid, CET), rechecking eligibility and rules at [https://nebiusaibuilderhackathon.devpost.com/rules](https://nebiusaibuilderhackathon.devpost.com/rules).

## Judge Quickstart & V2 Verified Packaging Snapshot

* **Quickstart:** Open [https://wandersport.github.io/ws100-tools/addendum-trace/](https://wandersport.github.io/ws100-tools/addendum-trace/) (or local `npm run preview`), inspect **`ES/EN Licitación`** (`LIC-ALB-2027-0284-ES`: `€138,850.00` to `€465,750.00`, `+€326,900.00`, `-121.89%` unrepriced margin, `€606,761.34` baseline-margin target bid with `€0.01` rounding note vs aggregate formula `€606,761.33`, `16/16` unique exact spans), test **Custom Import** paste/upload (`.txt`/`.md`/`.text` and `.csv`/`.tsv`/`.json`/`.txt`, `500 KB` per file, `1.5 MB` combined, `500` rows max), open **Trace & Budget** for shared-builder offline JSON previews and USD ledger guards, and download strict-CSP HTML or JSON briefs.
* **Reproducible commands (Node >= 22.18.0; CI targets Node 22.18; verified locally on Node `v26.15.1`):**
  * `npm ci`
  * `npm test` (`169/169` passing across `31` suites)
  * `npm run eval` (`4/4` independent golden cases exact plus non-BMP Unicode and override checks, `0` regressions, `0` live calls; offline previews strictly labeled `NOT_EXECUTED_OFFLINE`)
  * `npm run build` (client + server + test `tsc --noEmit` + Vite `7.3.8` build to `dist/`)
  * `npm run preview` (`http://127.0.0.1:4173/`)
  * `npm run server` (strictly loopback only at `http://127.0.0.1:8787`; `GET /health` returns per-adapter sanitized status, `modelCatalog` marked `pending_catalog_verification`, and durable `budget` snapshot including `usd`)
* **4 built-in fictional cases (`src/engine/cases.ts`):**
  * `eu-solar-microgrid` (`EU / EUR`, 3 docs, 7 findings, 3 review, `€83,820.00` to `€464,050.00`, `16/16` unique spans)
  * `us-water-telemetry` (`US / USD`, 4 docs, 7 findings, 5 review, `$34,860.00` to `$125,050.00`, `16/16` unique spans)
  * `eu-hospital-hvac` (`EU / EUR`, 3 docs, 5 findings, 4 review, `€23,620.00` to `€123,090.00`, `12/12` unique spans)
  * `es-municipal-energy-retrofit` (`ES/EN Licitación`, `EU / EUR`, 3 docs, 7 findings, 5 review, `€138,850.00` to `€465,750.00`, `16/16` unique spans)
* **Media:**
  * [demo-addendum-trace.mp4](demo-addendum-trace.mp4): V2 silent captioned walkthrough (`1:55`, `1920x1080`, `24.2 MB`).
  * `screenshots/`: 5 earlier static captures (`1600x1200` PNG) covering the first 3 built-in cases.
* **Key honest limitations to disclose on Devpost:**
  * Fictional synthetic tenders only; optional `offline_sample_fixture` entries point to `example.invalid`.
  * Plain text/Markdown and CSV/TSV/JSON schedules only (no PDF, DOCX, XLSX, or OCR). Browser caps: `500 KB` per file, `1.5 MB` total, `500` rows, JSON depth `8`. Server caps: `2 MB` body, `25` addenda, `25` Tavily queries/request, `500,000` chars/doc, `1,500,000` combined doc chars.
  * Unmatched unbracketed addendum text (`FREE-<seq>-<n>`) is flagged `needs_review` with zero auto-pricing. Matched unbracketed paragraphs stay `needs_review` for mapping confirmation. Deterministic pricing auto-mutates only pack unit flips, quantity edits, and explicit non-negated flat fees (`EUR`/`USD`); `>= 10x` flips, freight terms, unpriced mandates, waived/reduced fees, standards, bonds, and deadlines default to `needs_review`.
  * Ephemeral in-memory React state only (export HTML/JSON before closing the tab).
  * Fail-closed server budget defaults are `0` (`NEBIUS_MAX_REQUESTS`, `NEBIUS_MAX_TOKENS_BUDGET`, `TAVILY_MAX_REQUESTS`; `NEBIUS_MAX_OUTPUT_TOKENS` defaults to `1,200`), hard-capped (`50`, `250,000`, `100`, `4,096`), and paired with a shared hard **USD $1.00** atomic durable ledger (`server/durableLedger.ts`, `.addendum-trace-ledger.json`, sidecar lock, SHA-256 checksum, conservative worst-case UTF-8 byte count plus overhead and `max_tokens`, explicit bounded rates, unknown rates disabled, no refund on failure or crash, full overrun recorded, fail closed on corrupt/unavailable state).
  * Separate **Nebius Token Factory** and **Nebius AI Cloud** adapters enforce strict documented origins with no redirects (`redirect: 'error'`), no invented AI Cloud endpoint or prices, and local gitignored `.env` credentials only.
  * Builder welcome and credit evidence: AI Cloud $25 offer accepted via Individual promo-only (Payments shows $30.25 tax-inclusive promo, no card details). Token Factory $25 code applied in onboarding and owner reports dashboard, but a separate relay could not verify active credit. No existing OpenAI-compatible Cloud endpoint was identified; running Serverless AI bills compute and storage, so no unbounded provisioning is permitted. No live call or trace, no secrets. Model catalog availability (including `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B`), hands-on product feedback, and the final narrated audio video remain pending or unverified.

## Draft Devpost Copy (Update After Live Validation)

* **Tagline:** Audit public tender addenda with exact Unicode SHA-256 citations, chained override tracking, bilingual ES/EN schedule import, and deterministic integer-cents BoQ recosting.
* **What it does:** AddendumTrace compares a baseline RFP against ordered addenda and a CSV, TSV, or JSON cost schedule, catching unit-basis flips (such as per unit to per 10-unit box or per meter to per 50m roll), negated mandates, freight Incoterms footnotes, and chained partial reverts without double counting. It supports four fictional EU/US and bilingual ES/EN tenders plus a BYO `Custom Import` workspace for UTF-8 plain text and European or Anglo decimals. Every unique quote is checked against exact Unicode code-point offsets and SHA-256 digests, unpriced zero-revenue cost lines surface as `Loss (N/A)`, ambiguous or unpriced clauses default to `needs_review`, and self-contained HTML (strict CSP, zero scripts) and JSON briefs export cleanly.
* **Optional AI & Search architecture:** The browser stays offline-first with zero keys and includes visible **Adapter** and **Model** controls (including candidate `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B`, pending catalog verification) wired into the **Trace & Budget** drawer for shared-builder request JSON previews, conservative local token estimates, and fail-closed request/token/USD budget meters. A standalone strictly loopback Node 22.18+ server (`npm run server`) runs separate **Nebius Token Factory** and **Nebius AI Cloud** OpenAI-compatible adapters (strict documented HTTPS origins on port 443, no redirects, no invented URLs or prices, allowlisted local gitignored `.env` only) plus Tavily Search (sanitized snippets marked `retrieved_unverified`) behind existing request/token caps and an atomic durable shared USD $1.00 cumulative ledger (unknown rates disabled, no refund on failure). Update this paragraph with live model IDs and measured results only after verified activation and execution.
* **What is built vs pending:** The offline deterministic engine, 4 fictional cases (including bilingual `ES/EN Licitación`), `Custom Import` upload/paste with failure guards, visible Nemotron candidate and separate Token Factory / AI Cloud adapter selectors, `Trace & Budget` preview/trace drawer with USD ledger visibility, atomic durable USD $1.00 ledger, reproducible `npm run eval` golden suite (with non-BMP Unicode and margin sweeps), `169` automated tests across `31` suites, safe HTML/JSON exports, hardened loopback server with mocked adapter tests, and a silent captioned V2 walkthrough (`demo-addendum-trace.mp4`) are built and verified. Verified active credits, live direct provider evidence, live catalog verification, product feedback, and the final narrated under-3-minute English video remain pending.
