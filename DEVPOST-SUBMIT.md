# AddendumTrace: Devpost Submission Checklist and Handoff

## Current Status

* **Hackathon status:** Solo registered, **not submitted**.
* **Deadline:** March 11, 2027 at noon Pacific (`21:00` Europe/Madrid, CET).
* **Public repository:** [https://github.com/Wandersport/addendum-trace](https://github.com/Wandersport/addendum-trace)
* **Live static demo (offline deterministic build):** [https://wandersport.github.io/ws100-tools/addendum-trace/](https://wandersport.github.io/ws100-tools/addendum-trace/)
* **Silent walkthrough video (V2, not final narrated submission video):** [demo-addendum-trace.mp4](demo-addendum-trace.mp4) (`1:55`, `1920x1080` H.264, `24.2 MB`, burned-in captions, no audio track)
* **Builder Program status:** Application submitted Dec 26, 2026 (acknowledgment received only; review pending, **not funded**).
* **Live API status:** **Zero provider traffic and zero credit use.** Neither Nebius Token Factory nor Tavily Search has been executed against live credentials. Current verification exercises offline deterministic logic, shared-builder request previews, and mocked `fetchImpl` adapters inside `server/server.test.ts`.

## Builder Program Status & Credit Terms to Verify

* **Application state:** Submitted Dec 26, 2026 via [https://dev.nebius.com/builders#form](https://dev.nebius.com/builders#form); acknowledgment received only; review pending, not funded.
* **No card and no PAYG:** Do not add a payment card or switch to pay-as-you-go billing while waiting on program confirmation.
* **Terms discrepancy to confirm once approved:**
  * Program page copy advertises **$25 each** for Token Factory, Tavily, and Cloud.
  * Terms C.1 expressly cover **Token Factory and Tavily only** (do not assume Cloud credits are covered under C.1 without written confirmation).
  * Terms C.2 state credits expire **90 days from issuance**.
* **Before enabling any live inference:** Confirm issued balances, expiry dates, current token prices, and live available model IDs via authenticated `GET /v1/models` on Nebius Token Factory. Do **not** rely on the placeholder defaults (`meta-llama/Llama-3.3-70B-Instruct`, `deepseek-ai/DeepSeek-R1`) until verified live.

## Authoritative References

* Builders signup form: [https://dev.nebius.com/builders#form](https://dev.nebius.com/builders#form)
* Builders Terms and Conditions: [https://nebius.com/builders-terms-and-conditions](https://nebius.com/builders-terms-and-conditions)
* Nebius Token Factory API Reference: [https://docs.tokenfactory.nebius.com/api-reference/introduction](https://docs.tokenfactory.nebius.com/api-reference/introduction)
* Tavily Search API Reference: [https://docs.tavily.com/documentation/api-reference/endpoint/search](https://docs.tavily.com/documentation/api-reference/endpoint/search)
* Nebius AI Builder Hackathon Rules: [https://nebiusaibuilderhackathon.devpost.com/rules](https://nebiusaibuilderhackathon.devpost.com/rules)

## Remaining Requirements Before Devpost Submission

* [ ] **Confirmed Builder Program funding:** Wait for approval and issued credits (without card/PAYG). Verify balances, expiry dates, and token prices before setting nonzero server caps.
* [ ] **Live direct integration evidence:**
  * Query authenticated `GET /v1/models` and record verified model IDs.
  * Configure `NEBIUS_API_KEY`, `NEBIUS_MODEL_FAST`, `NEBIUS_MODEL_REASONING`, plus explicit finite `NEBIUS_MAX_REQUESTS`, `NEBIUS_MAX_TOKENS_BUDGET`, and `NEBIUS_MAX_OUTPUT_TOKENS` in a local shell only (never commit or bundle keys).
  * Start `npm run server` (remember the in-memory budget ledger resets on restart; keep external provider caps active) and run `POST /tenders/trace` with `useNebius: true` on the fictional cases. Capture exact Attempt Ledger metrics: span acceptance vs quarantine, retries, latency, committed vs provider-reported usage, and zero model-supplied pricing.
  * Optionally enable `TAVILY_API_KEY` and finite `TAVILY_MAX_REQUESTS` with `lookupStandards: true`, confirming retrieved snippets stay marked `retrieved_unverified` with SHA-256 hashes.
  * Update `README.md` and the Devpost write-up with verified live measurements only after execution.
* [ ] **Product feedback:** Submit honest hands-on feedback covering real experience with Nebius Token Factory (and Tavily, if tested) as required during submission.
* [ ] **Final narrated English video under 3 minutes with audio:** Record voiceover covering the tender addendum problem, offline deterministic span/cost verification (including `ES/EN Licitación` and `Custom Import`), fail-closed budget guards, and verified live Nebius Token Factory integration (clearly noting fictional tenders). Do not submit the silent `demo-addendum-trace.mp4` as the final narrated video.
* [ ] **Verify public repo and live demo accessibility** without authentication before submitting.
* [ ] **Submit on Devpost** before March 11, 2027 at noon Pacific (`21:00` Europe/Madrid, CET), rechecking eligibility and rules at [https://nebiusaibuilderhackathon.devpost.com/rules](https://nebiusaibuilderhackathon.devpost.com/rules).

## Judge Quickstart & V2 Verified Packaging Snapshot

* **Quickstart:** Open [https://wandersport.github.io/ws100-tools/addendum-trace/](https://wandersport.github.io/ws100-tools/addendum-trace/), inspect **`ES/EN Licitación`** (`LIC-ALB-2027-0284-ES`: `€138,850.00` to `€465,750.00`, `+€326,900.00`, `-121.89%` unrepriced margin, `€606,761.34` baseline-margin target bid, `30/30` exact spans), test **Custom Import** paste/upload (`.txt`/`.md`/`.text` and `.csv`/`.tsv`/`.json`/`.txt`, `500 KB` per file, `1.5 MB` combined, `500` rows max), open **Trace & Budget** for shared-builder offline JSON previews, and download strict-CSP HTML or JSON briefs.
* **Reproducible commands (Node >= 22; CI targets Node 22; verified locally on Node `v26.15.1`):**
  * `npm ci`
  * `npm test` (`116/116` passing across `20` suites)
  * `npm run build` (client + server `tsc --noEmit` + Vite `7.3.8` build to `dist/`)
  * `npm run preview` (`http://127.0.0.1:4173/ws100-tools/addendum-trace/`)
  * `npm run server` (loopback only at `http://127.0.0.1:8787`; `GET /health` returns sanitized configured endpoints and live `budget` snapshot)
* **4 built-in fictional cases (`src/engine/cases.ts`):**
  * `eu-solar-microgrid` (`EU / EUR`, 3 docs, 7 findings, 3 review, `€83,820.00` to `€464,050.00`, `30/30` spans)
  * `us-water-telemetry` (`US / USD`, 4 docs, 7 findings, 5 review, `$34,860.00` to `$125,050.00`, `30/30` spans)
  * `eu-hospital-hvac` (`EU / EUR`, 3 docs, 5 findings, 4 review, `€23,620.00` to `€123,090.00`, `22/22` spans)
  * `es-municipal-energy-retrofit` (`ES/EN Licitación`, `EU / EUR`, 3 docs, 7 findings, 5 review, `€138,850.00` to `€465,750.00`, `30/30` spans)
* **Media:**
  * [demo-addendum-trace.mp4](demo-addendum-trace.mp4): V2 silent captioned walkthrough (`1:55`, `1920x1080`, `24.2 MB`).
  * `screenshots/`: 5 earlier static captures (`1600x1200` PNG) covering the first 3 built-in cases.
* **Key honest limitations to disclose on Devpost:**
  * Fictional synthetic tenders only; optional `offline_sample_fixture` entries point to `example.invalid`.
  * Plain text/Markdown and CSV/TSV/JSON schedules only (no PDF, DOCX, XLSX, or OCR). Browser caps: `500 KB` per file, `1.5 MB` total, `500` rows, JSON depth `8`. Server caps: `2 MB` body, `25` addenda, `25` Tavily queries/request, `500,000` chars/doc, `1,500,000` combined doc chars.
  * Unmatched unbracketed addendum text (`FREE-<seq>-<n>`) is flagged `needs_review` with zero auto-pricing. Matched unbracketed paragraphs stay `needs_review` for mapping confirmation. Deterministic pricing auto-mutates only pack unit flips, quantity edits, and explicit non-negated flat fees (`EUR`/`USD`); `>= 10x` flips, freight terms, unpriced mandates, waived/reduced fees, standards, bonds, and deadlines default to `needs_review`.
  * Ephemeral in-memory React state only (export HTML/JSON before closing the tab).
  * Fail-closed server budget defaults are `0` (`NEBIUS_MAX_REQUESTS`, `NEBIUS_MAX_TOKENS_BUDGET`, `TAVILY_MAX_REQUESTS`; `NEBIUS_MAX_OUTPUT_TOKENS` defaults to `1,200`), hard-capped (`50`, `250,000`, `100`, `4,096`), and tracked in memory per server process (restarts reset counters to `0`). Token estimates are conservative UTF-8 heuristics, not provider pricing.
  * No live Nebius Token Factory or Tavily calls, no confirmed Builder Program funding, no hands-on product feedback, and no final narrated audio video exist yet.

## Draft Devpost Copy (Update After Live Validation)

* **Tagline:** Audit public tender addenda with exact Unicode SHA-256 citations, chained override tracking, bilingual ES/EN schedule import, and deterministic integer-cents BoQ recosting.
* **What it does:** AddendumTrace compares a baseline RFP against ordered addenda and a CSV, TSV, or JSON cost schedule, catching unit-basis flips (such as per unit to per 10-unit box or per meter to per 50m roll), negated mandates, freight Incoterms footnotes, and chained partial reverts without double counting. It supports four fictional EU/US and bilingual ES/EN tenders plus a BYO `Custom Import` workspace for UTF-8 plain text and European or Anglo decimals. Every quote is checked against exact Unicode code-point offsets and SHA-256 digests, ambiguous or unpriced clauses default to `needs_review`, and self-contained HTML (strict CSP, zero scripts) and JSON briefs export cleanly.
* **Optional AI & Search architecture:** The browser stays offline-first with zero keys and offers a **Trace & Budget** drawer showing shared-builder request JSON previews, conservative local token estimates, and fail-closed budget meters. A standalone loopback Node 22 server (`npm run server`) gates explicit opt-in calls to Nebius Token Factory (strict quote verification, zero model-supplied pricing) and Tavily Search (sanitized snippets marked `retrieved_unverified`) behind atomic fail-closed zero-default request/token caps. Update this paragraph with live model IDs and measured results only after funded execution.
* **What is built vs pending:** The offline deterministic engine, 4 fictional cases (including bilingual `ES/EN Licitación`), `Custom Import` upload/paste with failure guards, `Trace & Budget` preview/trace drawer, `116` automated tests across `20` suites, safe HTML/JSON exports, hardened loopback server with mocked adapter tests, and a silent captioned V2 walkthrough (`demo-addendum-trace.mp4`) are built and verified. Confirmed Builder Program funding, live direct Nebius Token Factory integration evidence, product feedback, and the final narrated under-3-minute English video remain pending.
