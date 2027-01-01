# AddendumTrace

AddendumTrace audits public tender addenda against a baseline RFP and Bill of Quantities (BoQ) schedule (CSV, TSV, or JSON). It tracks chained overrides and partial reverts without double counting, verifies every clause quote against exact Unicode code-point offsets and SHA-256 digests, and recosts BoQ lines using deterministic `BigInt` integer-cents math.

* **Public demo path (offline deterministic browser build):** [https://wandersport.github.io/ws100-tools/addendum-trace/](https://wandersport.github.io/ws100-tools/addendum-trace/) (portable `base: './'` build; redeploy Pages if updating from an earlier path)
* **Downloadable silent walkthrough video (V2, 1:55, 1920x1080 H.264, 24.2 MB, burned-in captions, no audio):** [demo-addendum-trace.mp4](demo-addendum-trace.mp4)
* **Source repository:** [https://github.com/Wandersport/addendum-trace](https://github.com/Wandersport/addendum-trace)
* **License:** MIT (`LICENSE`, Copyright 2026 Wandersport)

**Current status (honest disclosure):**
* **Hackathon status:** Solo registered, **not submitted**.
* **Offline checks:** 169 passing tests. Four golden cases cover cost, margin and 60 unique citation spans. Model rows are request previews, not live inference scores. [Nebius lists Nemotron 3 Nano](https://nebius.com/services/token-factory/models/nvidia-nemotron-models-inference); access on this account is unverified.
* **Builder Program and promo credit evidence:**
  * **AI Cloud:** $25 offer accepted via Individual promo-only flow; Payments shows a $30.25 tax-inclusive promo and no card details.
  * **Token Factory:** $25 code applied in onboarding and the owner reports seeing the dashboard, but a separate relay could not verify active credit.
  * **Cloud endpoint status:** No existing OpenAI-compatible Cloud endpoint was identified; running Serverless AI bills compute and storage, so no unbounded provisioning is permitted.
  * **No live call or trace, no secrets:** Neither Nebius Token Factory, Nebius AI Cloud, nor Tavily Search has been called against live credentials. Zero API keys or live traces exist in this repository. All built-in demos, previews, evals, exports, automated tests, and media run strictly offline with deterministic logic, fictional tenders, and mocked `fetchImpl` adapters inside `server/server.test.ts`, `server/durableLedger.test.ts`, and `server/audit100_regressions.test.ts`.
* **Architecture scope note:** This repository contains a browser-first offline app and a local loopback Node client adapter only. It includes zero Nebius AI Cloud deployment manifests or hosted backend infrastructure.
* **Model catalog status:** The UI, request previews, `npm run eval`, and local server include a first-class selectable NVIDIA Nemotron option (`nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B`) alongside placeholder fast/reasoning defaults (`meta-llama/Llama-3.3-70B-Instruct`, `deepseek-ai/DeepSeek-R1`). Every model ID is marked **pending catalog verification**; live availability is never claimed.
* **Still pending before Devpost submission:** Verified active credit balances, an approved configured OpenAI-compatible endpoint if using AI Cloud, live authenticated `GET /v1/models` catalog check, live direct provider evidence (with explicit bounded rates in local `.env` under the shared USD $1.00 durable cap), hands-on product feedback, and a final narrated English demo video under 3 minutes with audio (`demo-addendum-trace.mp4` is a silent captioned walkthrough). See [DEVPOST-SUBMIT.md](DEVPOST-SUBMIT.md).

## Judge Quickstart (2 Minutes, Offline First)

No signup, server, or API keys are required.

1. Open the deployed build at [https://wandersport.github.io/ws100-tools/addendum-trace/](https://wandersport.github.io/ws100-tools/addendum-trace/) or run `npm run build && npm run preview` locally (or watch [demo-addendum-trace.mp4](demo-addendum-trace.mp4) directly).
2. Select **`ES/EN Licitación`** (the 4th fictional bilingual case, `LIC-ALB-2027-0284-ES`) to inspect a 10x luminaire unit flip (`C-1.1`), a chained Addendum 2 partial revert (`C-1.2`), an ISO 50001 negated mandate with a `4.800,00 €` fee (`C-2.1`), `16/16` unique exact Unicode SHA-256 spans, and semicolon-delimited Spanish CSV decimals.
3. Open **BoQ Recost & Margin** and sweep the Target Gross Margin slider (`-5.00%` to `60.00%`) or inspect manual per-line adjustments.
4. Select **Custom Import** (`BYO`) to paste or upload arbitrary UTF-8 `.txt`/`.md`/`.text` RFPs and addenda plus a `.csv`/`.tsv`/`.json`/`.txt` cost schedule (English or Spanish headers and decimals).
5. Use the compact **Adapter** and **Model** bar under the case summary (or in **Server & Integrations**) to choose between **Nebius Token Factory** and **Nebius AI Cloud** and select **NVIDIA Nemotron Super 49B v1 (candidate)** (`nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B`, pending catalog verification). Click **Trace & Budget** in the header to inspect the exact offline request preview JSON, conservative local token estimates, planned Tavily queries, and fail-closed budget caps with zero network traffic.
6. Click **Download HTML brief** or **Download JSON** to export a self-contained audit brief (strict CSP, zero `<script>` tags).

## Workspace Tabs & Exports

* **Clause Diff & Citations:** Side-by-side redline, severity/type filters, search, exact line/code-point/SHA-256 citation metadata, chained addendum history, ambiguity/audit notes, and human review controls (`accepted`, `overridden`, `no_impact`, `deferred`).
* **BoQ Recost & Margin:** Target gross margin slider (`-5.00%` to `60.00%`), SVG category cost exposure chart, BoQ recost ledger with unit-flip flags, and manual per-line adjustment inspector.
* **Risks & Standards:** Severity-sorted procurement risk register linked to clauses and BoQ lines, plus an external public standards table (`external_unverified` by default; opt-in `offline_sample_fixture` synthetic entries for demo only).
* **Edit Sources & CSV:** In-browser editors and file uploaders for metadata, baseline RFP, ordered addenda (add, remove, reorder), live SHA-256 document digests, and CSV/TSV/JSON cost schedules (`Add sample row`, `Load JSON example`, `Convert to CSV`, and inline row/column validation errors).
* **Server & Integrations:** Explicit opt-in connector to the standalone loopback Node 22 server (`npm run server`) with separate **Nebius Token Factory** and **Nebius AI Cloud** adapters, selectable model options (including candidate `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B`, pending catalog verification), sanitized health snapshot, shared USD $1.00 durable ledger status, and live/stale state tracking.
* **Trace & Budget Drawer:** Four-tab dialog (**Overview & Budget**, **Nebius Payload**, **Tavily Queries**, **Attempt Ledger**) comparing shared-builder offline previews against recorded server run attempts.
* **Exports:**
  * **HTML brief:** Static HTML with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';`, HTML escaping, allowlisted severity classes, sanitized HTTP(S) URLs, and zero `<script>` tags.
  * **JSON brief:** Structured `schemaVersion: "1.0"` payload with digests, findings, recosted lines, risks, standards, review decisions, schedule errors, and integration/trace metadata.

## Built-In Synthetic Demo Cases

All four built-in scenarios in `src/engine/cases.ts` are **fictional procurement tenders** verified deterministically offline:

| Case ID | Label | Jurisdiction / Currency | Docs | Findings | Needs Review | Baseline Cost | Revised Cost | Delta | Unrepriced Margin | Baseline-Margin Target Bid | Unique Span Gate |
| :- | :- | :- | -: | -: | -: | -: | -: | -: | -: | -: | :- |
| `eu-solar-microgrid` | EU Solar Microgrid | EU / EUR | 3 | 7 | 3 | €83,820.00 | €464,050.00 | +€380,230.00 | -276.05% | €599,315.51 | 16/16 |
| `us-water-telemetry` | US Water SCADA | US / USD | 4 | 7 | 5 | $34,860.00 | $125,050.00 | +$90,190.00 | -132.94% | $165,017.15 | 16/16 |
| `eu-hospital-hvac` | EU Hospital HVAC | EU / EUR | 3 | 5 | 4 | €23,620.00 | €123,090.00 | +€99,470.00 | -265.58% | €159,051.56 | 12/12 |
| `es-municipal-energy-retrofit` | ES/EN Licitación | EU / EUR | 3 | 7 | 5 | €138,850.00 | €465,750.00 | +€326,900.00 | -121.89% | €606,761.34 | 16/16 |

Note on unpriced zero-revenue cost lines and rounding:

* Lines with zero baseline revenue and positive revised cost (`BOQ-201` `+€3,500.00`, `US-201` `+$4,200.00`, `LIC-201` `+€4,800.00`) display `Loss (N/A)` in crimson rather than `0.00%` so unpriced loss exposure is never masked as breakeven.
* On `es-municipal-energy-retrofit`, the sum of rounded per-line target bids (`€606,761.34`) differs by `€0.01` from the aggregate formula `bidForTargetMarginCents(46575000, 2324)` (`€606,761.33`). Both the BoQ view and `npm run eval` disclose this difference explicitly.

Highlights of the 4th fictional bilingual case (`es-municipal-energy-retrofit`, `LIC-ALB-2027-0284-ES`, Ayuntamiento de Alborada del Mar, Ficticio / Fictional):

* Uses a semicolon-delimited Spanish BoQ CSV with European decimals (`11.200,00`, `185,00`) and Spanish aliases (`categoria`, `clausula`, `iva`, `transporte`).
* Demonstrates a `10x` LED luminaire unit flip (`por unidad` to `por caja de 10 unidades`), chained Addendum 2 partial revert on hybrid heat pumps (`8` to `12` to `10`), ISO 50001 negated mandate with `4.800,00 €` fixed fee, `EN 12464-1:2021` / `UNE-EN 13201-2:2016` standard updates, `5%` to `10%` performance bond and `60 meses` warranty, `20` to `14` week schedule compression, and a `DDP Entrega en Obra` night/crane freight footnote.
* Offline `Trace & Budget` preview selects `reasoning` tier (`addenda.length >= 2`), estimates `3,700` reserved tokens for Attempt 1, and plans `4` Tavily standard queries (`ISO 50001`, `EN 12464-1:2011`, `UNE-EN 13201-2:2016`, `EN 12464-1:2021`) with zero outbound calls.

Each built-in case also includes synthetic `offlineStandardFixtures` pointing to `https://example.invalid/...`, disabled by default and labeled `offline_sample_fixture` if opted in on the Server & Integrations tab.

## Supported Paste/Upload Formats, File Limits & Failure Cases

### Supported Inputs

* **Tender documents (baseline RFP and addenda):** UTF-8 plain text or Markdown (`.txt`, `.md`, `.text`). UTF-8 BOM is stripped automatically. Both structured bracketed clauses (`[ID]`, `[FN-x]` with English or Spanish directives such as `amends`/`modifica`/`enmienda`, `replaces`/`reemplaza`, `supersedes`/`overrides`/`sustituye a`, `reverts Addendum N`/`revierte Adenda N`, `partially reverts Addendum N`/`revierte parcialmente Adenda N`, `new clause`/`nueva cláusula`, `footnote ref:`/`nota al pie ref:`) and unbracketed plain-text paragraphs/headings (English and Spanish section keywords) are parsed.
* **Cost schedules:** `.csv`, `.tsv`, `.json`, or `.txt`.
  * **CSV/TSV:** Auto-detects `,`, `;`, or tab delimiter. Required canonical fields: `line_id`, `clause_ref`, `description`, `unit`, `quantity`, `unit_cost`, `unit_price`. Optional: `category`, `tax_percent`, `shipping_flag`, `notes`. Recognizes English and Spanish aliases (`codigo`/`partida`, `categoria`, `clausula`, `descripcion`/`concepto`, `unidad`/`ud`, `cantidad`/`qty`, `coste_unitario`/`costo_unitario`, `precio_unitario`, `vat_percent`/`iva`/`tipo_iva`, `transporte`/`envio`, `notas`).
  * **JSON:** Array of row objects or wrapper object with `lines`, `items`, `boq`, `partidas`, or `schedule`. Accepts the same English/Spanish aliases. When calling `POST /tenders/trace`, the browser converts valid JSON schedules to canonical CSV; the server also parses JSON directly via `parseBoqSchedule`.
  * **Numeric formats:** Anglo (`1,234.56`) and Spanish/European (`1.234,56`, `4.800,00 €`, `4.800 €`) decimals and currency strings; truthy flags (`true`, `1`, `yes`, `y`, `si`, `sí`, `verdadero`); `tax_percent` range `0` to `50%`.
* **Not supported:** PDF, DOCX, XLSX, scanned images, OCR, or arbitrary table scraping.

### Exact Limits

* **Browser uploads (`src/engine/import.ts`):** `500,000` bytes (`500 KB`) per text document, `500,000` bytes (`500 KB`) per cost schedule, `1,500,000` bytes (`1.5 MB`) combined workspace limit, `500` cost schedule rows (`MAX_BOQ_ROWS`), JSON max nesting depth `8`.
* **Local server (`server/index.ts`, `POST /tenders/trace`):** `2 MB` (`2,097,152` bytes) request body, `25` addenda (`addendumSeq` unique integer `1..1000`), `500,000` chars per document, `1,500,000` combined document chars, `500,000` chars `boqCsv`, `500` BoQ rows, `200` `reviewDecisions`, `500` `lineAdjustments`, `50` fixture `externalStandards` entries (`50` `clauseIds` and `1,000` snippet chars max each).
* **Provider & engine bounds:** `25` Tavily standard lookups per request (`MAX_STANDARDS_PER_REQUEST`), `100` Nebius response findings (`MAX_FINDINGS`; overflow quarantined), `50` suggested line IDs per finding, `4,000` chars per Nebius quote, `600` chars per Tavily snippet (`200` title chars, `max_results: 2`), `40,000`-cell diff matrix fallback (whole-clause delete plus insert).
* **Target margin bounds:** `-500..6000` bps (`-5.00%` to `60.00%`) in the UI slider, `-2000..8000` bps in the HTTP validator, `-5000..9000` bps clamp in `bidForTargetMarginCents`.

### Failure Cases & Safe Handling

* **Upload rejections:** Unsupported extension, empty or zero-byte file, unreadable size, file above `500 KB`, workspace above `1.5 MB`, binary NUL bytes (`\u0000`), or invalid UTF-8 bytes (for example Latin-1 or Windows-1252) fail with an inline error asking for UTF-8 plain text.
* **CSV/JSON validation failures:** Unterminated quotes, trailing text after closing quotes, quotes inside unquoted fields, extra non-empty columns, header-only/empty schedules, missing required columns, blank or duplicate `line_id`, blank `description`, negative quantity/cost/price, malformed decimals, tax outside `0..50%`, unsafe JSON keys (`__proto__`, `constructor`, `prototype`), JSON depth above `8`, non-string/non-number numeric fields, or more than `500` rows.
* **Schedule error protection:** Invalid or empty schedules show exact row/column errors, keep the last valid recosted view on screen with a warning banner (when available), disable HTML/JSON exports and server trace dispatch, and trigger HTTP `400` on `POST /tenders/trace` when `useNebius: true` or `lookupStandards: true` (zero outbound provider traffic).
* **Unstructured text & pricing guardrails:** Unmatched unbracketed addendum paragraphs (`FREE-<seq>-<n>`) are flagged `needs_review` with zero auto-priced mutation. Matched unbracketed paragraphs (exact match first, then global-best lexical overlap) remain `needs_review` for human confirmation of clause mapping. Automatic cost mutation applies only to recognized pack unit flips, quantity changes, and explicit non-negated flat fees (`€`, `$`, `EUR`, `USD`). Large unit flips (`>= 10x`), freight/Incoterms terms, negated mandates without explicit fees, reduced/waived fees, standard references, warranty/bond percentages, deadlines, and plain wording amendments stay `needs_review`.

## Provider Request Preview vs Live Server Trace

Both modes share the exact same payload builders in `src/engine/providerTrace.ts` (`buildNebiusChatRequestBody`, `buildTavilySearchRequestBody`, `buildOfflineProviderPreview`):

* **Offline preview (default):** Runs inside the browser with zero network calls and zero credentials. Choosing an adapter and model (such as `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B`, pending catalog verification) updates the exact chat request JSON for Attempt 1 and Retry Attempt 2 (`reasoning` tier when `addenda.length >= 2` unless an explicit model is selected), conservative UTF-8 token estimates, and per-standard Tavily search query payloads (highlighting any overflow beyond `25` standards). When **Nebius AI Cloud** is selected without an explicitly configured `NEBIUS_AI_CLOUD_BASE_URL`, the UI states that the endpoint is unconfigured rather than inventing a URL or reusing Token Factory.
* **Live server trace (opt-in only):** Populated only when the standalone Node 22.18+ server runs `POST /tenders/trace`. Records every attempt with `adapter` (`token_factory` or `ai_cloud`), `outboundAttempted` (`YES`/`NO`), outcome (`ok`, `partial_review`, `retrieved_unverified`, `skipped_missing_key`, `blocked_zero_cap`, `blocked_invalid_budget`, `blocked_request_limit`, `blocked_token_budget`, `blocked_usd_cap`, `blocked_invalid_endpoint`, `blocked_per_request_cap`, `invalid_response`, `http_error`, `redirect_blocked`, `network_error`), HTTP status, latency, sanitized endpoint label, reserved/committed tokens, worst-case input tokens, reserved/committed nanoUSD, budget reason code, and provider-reported usage. Editing documents, decisions, adjustments, target margin, adapter, or model selection locally reverts KPIs/exports to offline deterministic mode, invalidates in-flight responses, and marks any prior server trace `Stale`.

## Separate Provider Adapters & Fail-Closed Budget Configuration

AddendumTrace keeps **Nebius Token Factory** (`server/nebiusClient.ts`) and **Nebius AI Cloud** (`server/nebiusAiCloudClient.ts`) strictly isolated via `server/openaiAdapterShared.ts`. Neither adapter borrows keys, endpoints, or origin allowlists from the other, and no undocumented endpoint URL or provider price is ever invented. Both adapters and Tavily exclusively enforce `DurableBudgetLedger` (legacy in-memory ledgers are never accepted).

* **Nebius Token Factory:** Uses `NEBIUS_API_KEY`, default `https://api.tokenfactory.nebius.com/v1`, strict origin `https://api.tokenfactory.nebius.com` only, path `/v1`, `/v1/`, or `/v1/chat/completions` (no trailing slash on `/chat/completions/`), no redirects (`redirect: 'error'`), no credentials/query/hash.
* **Nebius AI Cloud:** Uses separate `NEBIUS_AI_CLOUD_API_KEY`, empty default `NEBIUS_AI_CLOUD_BASE_URL` (fails closed until set explicitly in local gitignored `.env`), and strict exact origin matching against `NEBIUS_AI_CLOUD_ALLOWED_ORIGINS` (HTTPS port 443 valid DNS hostnames on `*.nebius.com` or `*.nebius.ai`, explicitly excluding `api.tokenfactory.nebius.com`, `*.tokenfactory.nebius.com`, and legacy studio hosts `api.studio.nebius.ai` / `api.studio.nebius.com`), path `/v1`, `/v1/`, or `/v1/chat/completions`, no redirects. Non-443 ports and non-`/v1` custom paths are intentionally rejected until explicitly documented and configured.
* **Tavily Search:** Uses `TAVILY_API_KEY`, default `https://api.tavily.com/search`, strict origin `https://api.tavily.com` only, path `/search`, no redirects.
* **Secrets handling:** No API keys ever appear in browser bundles, React state, exports, or `/health` responses. Configure credentials, explicit endpoints, and bounded rates solely in a local gitignored `.env` file loaded by `server/env.ts` (anchored to the package root and restricted to an explicit allowlist of AddendumTrace variables) when starting `npm run server`.

All outbound provider caps default to **zero**, and a **shared hard USD $1.00 cumulative limit** spans all models, adapters, retries, concurrent requests, and server restarts via an atomic durable ledger (`server/durableLedger.ts`):

| Env Var | Default | Allowed Range | Behavior |
| :- | -: | -: | :- |
| `NEBIUS_MAX_REQUESTS` | `0` | `0..50` | Max cumulative LLM HTTP attempts (including retries) tracked durably |
| `NEBIUS_MAX_TOKENS_BUDGET` | `0` | `0..250,000` | Max cumulative conservative reserved/committed tokens tracked durably |
| `NEBIUS_MAX_OUTPUT_TOKENS` | `1,200` | `1..4,096` | Sent as `max_tokens` on every LLM request |
| `TAVILY_MAX_REQUESTS` | `0` | `0..100` | Max cumulative Tavily search HTTP requests tracked durably |
| `USD_HARD_CAP` | `1.00` (if unset) | `(0, 1.00]` | Shared hard cumulative USD ceiling (blank or `0` fails closed as `$0.00`, cannot exceed `$1.00`) |
| `BUDGET_LEDGER_PATH` | package-root `.addendum-trace-ledger.json` | local file path | Gitignored atomic durable ledger anchored to repo root (blank fails closed) |
| `PROVIDER_MODEL_RATES_JSON` | empty (disabled) | strict JSON map | Explicit bounded `<adapter>:<model>` rates (`inputUsdPer1M` `<= $100`, `outputUsdPer1M` `<= $500`); unknown rates fail closed |
| `TAVILY_USD_PER_REQUEST` | empty (disabled) | `(0, 1.00]` | Explicit per-query Tavily USD cost; unknown rate fails closed |

Other optional server variables: `HOST` (`127.0.0.1`; strictly loopback `127.0.0.1`, `localhost`, or `::1` only), `PORT` (`8787` if unset; blank, `0`, or invalid fails closed), `NEBIUS_API_KEY`, `NEBIUS_BASE_URL`, `NEBIUS_MODEL_FAST` or `NEBIUS_MODEL`, `NEBIUS_MODEL_REASONING`, `NEBIUS_AI_CLOUD_API_KEY`, `NEBIUS_AI_CLOUD_BASE_URL`, `NEBIUS_AI_CLOUD_ALLOWED_ORIGINS`, `NEBIUS_AI_CLOUD_MODEL_FAST` or `NEBIUS_AI_CLOUD_MODEL`, `NEBIUS_AI_CLOUD_MODEL_REASONING`, `TAVILY_API_KEY`, `TAVILY_ENDPOINT_URL`.

Key guarantees and limits:

* **Fail-closed validation:** Any single invalid budget cap, blank or zero `USD_HARD_CAP`, `USD_HARD_CAP > 1.00`, blank `BUDGET_LEDGER_PATH`, malformed model ID, API key containing control characters, malformed rate JSON, zero/negative/excess rate, unknown model/Tavily rate, missing API key, unconfigured AI Cloud URL, or disallowed endpoint origin blocks dispatch pre-flight with zero outbound traffic. Client request payloads attempting to override keys, rates, or USD caps return HTTP `400`.
* **Atomic durable ledger & corruption handling:** `DurableBudgetLedger` uses an exclusive lock file (`openSync(..., 'wx', 0o600)`) with non-blocking async retry in server adapters (keeping `/health` responsive during lock contention), UUID-scoped reservation and temp-file IDs, atomic temp write with `fsync`, `rename`, symlink rejection, schema validation, active reservation sum verification, saturating safe-integer token accounting, and a SHA-256 integrity checksum. Corrupt JSON, checksum mismatch, symlink paths, wrong `schemaVersion`, missing parent directories, or stuck lock timeouts fail closed without overwriting the existing file.
* **Conservative worst-case USD reservation & no refunds:** Reserves exact BigInt nanoUSD using `totalUtf8Bytes + framingOverheadTokens + safetyMarginTokens` (1 token per UTF-8 byte worst case) plus full `max_tokens` with upward ceiling rounding before every `await`, including retry attempt 2 and per-standard Tavily queries. Outbound failures, timeouts, HTTP errors, redirects, missing usage, and simulated restarts with active crash reservations stay committed (no refund). If provider-reported usage exceeds the reserve, the full actual cost is charged to prevent silent overruns.
* **Unverified catalog defaults:** Default and candidate model IDs (including `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B`) have not been verified against a live `GET /v1/models` call. Confirm actual available IDs, activated balances, expiry dates, and exact published token prices before configuring local `.env` rates and enabling live calls.

## Security & Privacy

* **Zero bundled secrets or personal data:** Static browser assets contain no API keys, analytics, cookies, or personal data.
* **Browser CSP (`index.html`):** `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' http://127.0.0.1:* http://localhost:*; object-src 'none'; base-uri 'self'; form-action 'self';`
* **Loopback-only server connector:** `isAllowedLoopbackServerUrl` accepts only `http://` on `127.0.0.1` or `localhost` (matching the CSP `connect-src`) with no credentials, extra path, query string, or fragment.
* **HTTP server hardening (`server/index.ts`):** `HOST` binding strictly enforces loopback (`127.0.0.1`, `localhost`, or `::1`); blank or invalid `PORT` fails closed; loopback `Origin` allowlist (`127.0.0.1`, `localhost`, `[::1]`, or omitted for CLI callers; others `403`); `Content-Type: application/json` (`415`); `2 MB` body limit (`413`); invalid UTF-8/JSON (`400`); rejects client-supplied `externalAiFindings` (`400`); rejects client-supplied `externalStandards` unless `useOfflineSampleFixtures: true` with `offline_sample_fixture` / `fixture` entries only (`400`); rejects provider dispatch on invalid/empty schedules (`400`); and blocks prototype-pollution keys.
* **Upstream provider safety:** Endpoints must match strict documented HTTPS origins on port 443 with exact paths (no loopback HTTP exception for provider endpoints, no embedded credentials, query strings, or fragments); `redirect: 'error'` prohibits redirects; timeouts default to `20 s` for Nebius (max `60 s`) and `15 s` for Tavily (max `30 s`); `Authorization: Bearer` headers only; API keys containing control characters are blocked pre-flight without charging budget and redacted from errors; untrusted or invalid endpoint URLs are redacted per adapter in `/health` and trace output.
* **No AI pricing or fake verification:** Nebius outputs never supply prices and must match verbatim document text or are quarantined. Tavily snippets are sanitized, truncated to `600` chars, SHA-256 hashed, and marked `retrieved_unverified` (`standardsVerified: 0`), never `verified_live`.
* **Ephemeral local privacy:** Uploaded files, edits, review decisions, and manual adjustments stay in React memory only (no `localStorage` or database). Export HTML or JSON briefs before reloading or closing the tab.

## Reproducible Evaluation (`npm run eval`)

`scripts/eval.ts` runs an offline side-by-side model and provenance evaluation across all four fictional cases (including Spanish `es-municipal-energy-retrofit`):

* Checks independent golden exact baseline cost, revised cost, cost delta, tax/inc-tax totals, baseline/revised margin cents, unrepriced margin bps, target margin bid, target margin sweeps (`-500`, `0`, `2500`, `6000` bps), unpriced zero-revenue loss lines (`BOQ-201`, `US-201`, `LIC-201`), unit flips, chained overrides, review counts, expected clause IDs, change types, linked BoQ IDs, exact standard code sets, document SHA-256 digests, and unique verified Unicode citation spans (`16/16`, `16/16`, `12/12`, `16/16`, including `priorEffectiveSpan` validation and independent `verifyUnicodeSpan` / `sha256Hex` checks).
* Exercises non-BMP Unicode code-point span verification (confirming surrogate-pair expansion and UTF-16 slice mismatch), `reviewDecisions` + `lineAdjustments` determinism, and discloses the `€0.01` sum-of-lines vs aggregate rounding note on `es-municipal-energy-retrofit`.
* Verifies offline provenance invariants (`deterministic-local`, `externalVerifiedCount: 0`, all standards `external_unverified`, zero live calls).
* Displays candidate model and adapter tracks side by side (`meta-llama/Llama-3.3-70B-Instruct`, `deepseek-ai/DeepSeek-R1`, and `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B` on both `token_factory` and `ai_cloud`), strictly labeled `OFFLINE_PREVIEW_ONLY` / `NOT_EXECUTED_OFFLINE` with zero fabricated model outputs or duplicate fake score columns.
* Exits with a nonzero status code on any regression and runs in `.github/workflows/ci.yml` (including `--json` mode validation).

## Reproducible Node 22.18+ Commands

`package.json` requires `"node": ">=22.18.0"` (for unflagged TypeScript type stripping) and `.github/workflows/ci.yml` targets Node `'22.18'`. Local verification ran on Node `v26.15.1` (`169/169` tests passing across `31` suites; `npm run eval` passed `4/4` golden cases plus non-BMP Unicode and override checks with `0` live calls; client, server, and test typechecks plus Vite `7.3.8` build succeeded).

```sh
node -v
npm ci
npm test
npm run eval
npm run typecheck
npm run build
npm run preview
# Open http://127.0.0.1:4173/
npm run dev
npm run server
# Listens strictly on loopback http://127.0.0.1:8787 (GET /health, POST /tenders/trace)
```

`vite.config.ts` sets `base: './'`, so built assets are portable across root or subpath static deployments and `npm run preview` serves the app at `http://127.0.0.1:4173/`.

### Local Server Routes

* **`GET /health`:** Returns `ok`, `service`, `nebiusConfigured`, `nebiusAiCloudConfigured`, `tavilyConfigured`, per-adapter sanitized `nebiusBaseUrl`, `nebiusAiCloudBaseUrl`, and `tavilyEndpointUrl`, sanitized `configuredModelFast` and `configuredModelReasoning`, `adapters` status (including `endpointAllowed`, `allowedOriginsValid`, `allowedOriginsErrors`, and `modelConfigValid`), `modelCatalog` (marking every option `pending_catalog_verification`), and durable `budget` snapshot including `usd`. Unsupported methods return `405`.
* **`POST /tenders/trace`:** Accepts `TraceRequest` JSON (including optional `nebiusProvider` and validated `selectedModel`, rejecting client-supplied key/rate/USD-cap overrides with `400`) and returns `TraceResult` JSON (`documents`, `findings`, `lines`, `standards`, `risks`, `summary`, `spanValidation`, `csvErrors`, `integration` including accurate single- or dual-provider `engineMode` and `providerTrace`).

## Media

* **V2 silent walkthrough video:** [demo-addendum-trace.mp4](demo-addendum-trace.mp4) (`1:55`, `1920x1080` H.264, `24.2 MB`, burned-in captions, no audio track) showing `ES/EN Licitación`, `Custom Import` file uploads (including European `1.500,00 €` freight review item), offline `Trace & Budget` preview, and downloaded strict-CSP HTML brief preview.
* **Earlier static captures (`screenshots/`, first 3 built-in cases):**
  * [screenshots/01-clause-diff-unit-flip.png](screenshots/01-clause-diff-unit-flip.png): EU Solar Microgrid `C-1.1` 50x unit flip and SHA-256 spans.
  * [screenshots/02-chained-trace-history.png](screenshots/02-chained-trace-history.png): US Water SCADA `C-1.2` chained partial revert.
  * [screenshots/03-boq-costs-margin.png](screenshots/03-boq-costs-margin.png): EU Solar Microgrid BoQ Recost & Margin slider and category chart.
  * [screenshots/04-risks-and-standards.png](screenshots/04-risks-and-standards.png): EU Hospital HVAC risk register and `external_unverified` standards.
  * [screenshots/05-source-editor-live.png](screenshots/05-source-editor-live.png): EU Solar Microgrid metadata, baseline RFP, and live SHA-256 digest.

## Authoritative References

* Builders signup form: [https://dev.nebius.com/builders#form](https://dev.nebius.com/builders#form)
* Builders Terms and Conditions: [https://nebius.com/builders-terms-and-conditions](https://nebius.com/builders-terms-and-conditions)
* Nebius Token Factory API Reference: [https://docs.tokenfactory.nebius.com/api-reference/introduction](https://docs.tokenfactory.nebius.com/api-reference/introduction)
* Tavily Search API Reference: [https://docs.tavily.com/documentation/api-reference/endpoint/search](https://docs.tavily.com/documentation/api-reference/endpoint/search)
* Nebius AI Builder Hackathon Rules: [https://nebiusaibuilderhackathon.devpost.com/rules](https://nebiusaibuilderhackathon.devpost.com/rules)
