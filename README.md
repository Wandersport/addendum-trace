# AddendumTrace

AddendumTrace audits public tender addenda against a baseline RFP and Bill of Quantities (BoQ) schedule (CSV, TSV, or JSON). It tracks chained overrides and partial reverts without double counting, verifies every clause quote against exact Unicode code-point offsets and SHA-256 digests, and recosts BoQ lines using deterministic `BigInt` integer-cents math.

* **Live demo (offline deterministic browser build):** [https://wandersport.github.io/ws100-tools/addendum-trace/](https://wandersport.github.io/ws100-tools/addendum-trace/)
* **Downloadable silent walkthrough video (V2, 1:55, 1920x1080 H.264, 24.2 MB, burned-in captions, no audio):** [demo-addendum-trace.mp4](demo-addendum-trace.mp4)
* **Source repository:** [https://github.com/Wandersport/addendum-trace](https://github.com/Wandersport/addendum-trace)
* **License:** MIT (`LICENSE`, Copyright 2026 Wandersport)

**Current status (honest disclosure):**
* **Hackathon status:** Solo registered, **not submitted**.
* **Builder Program status:** Application submitted Dec 26, 2026 (acknowledgment received only; review pending, **not funded**).
* **No live provider traffic or credit use:** Neither Nebius Token Factory nor Tavily Search has been called against live credentials yet. All built-in demos, previews, exports, automated tests, and media run strictly offline with deterministic logic, fictional tenders, and mocked `fetchImpl` adapters inside `server/server.test.ts`.
* **Still pending before Devpost submission:** Confirmed Builder Program funding, live direct Nebius Token Factory (and optional Tavily) integration evidence, hands-on product feedback, and a final narrated English demo video under 3 minutes with audio (`demo-addendum-trace.mp4` is a silent captioned walkthrough). See [DEVPOST-SUBMIT.md](DEVPOST-SUBMIT.md).

## Judge Quickstart (2 Minutes, Offline First)

No signup, server, or API keys are required.

1. Open [https://wandersport.github.io/ws100-tools/addendum-trace/](https://wandersport.github.io/ws100-tools/addendum-trace/) (or watch [demo-addendum-trace.mp4](demo-addendum-trace.mp4) directly).
2. Select **`ES/EN Licitación`** (the 4th fictional bilingual case, `LIC-ALB-2027-0284-ES`) to inspect a 10x luminaire unit flip (`C-1.1`), a chained Addendum 2 partial revert (`C-1.2`), an ISO 50001 negated mandate with a `4.800,00 €` fee (`C-2.1`), `30/30` exact Unicode SHA-256 spans, and semicolon-delimited Spanish CSV decimals.
3. Open **BoQ Recost & Margin** and sweep the Target Gross Margin slider (`-5.00%` to `60.00%`) or inspect manual per-line adjustments.
4. Select **Custom Import** (`BYO`) to paste or upload arbitrary UTF-8 `.txt`/`.md`/`.text` RFPs and addenda plus a `.csv`/`.tsv`/`.json`/`.txt` cost schedule (English or Spanish headers and decimals).
5. Click **Trace & Budget** in the header to inspect the offline provider request preview (Nebius Attempt 1 and Retry Attempt 2 JSON, conservative local token estimates, planned Tavily queries, and fail-closed `0` budget caps) with zero network traffic.
6. Click **Download HTML brief** or **Download JSON** to export a self-contained audit brief (strict CSP, zero `<script>` tags).

## Workspace Tabs & Exports

* **Clause Diff & Citations:** Side-by-side redline, severity/type filters, search, exact line/code-point/SHA-256 citation metadata, chained addendum history, ambiguity/audit notes, and human review controls (`accepted`, `overridden`, `no_impact`, `deferred`).
* **BoQ Recost & Margin:** Target gross margin slider (`-5.00%` to `60.00%`), SVG category cost exposure chart, BoQ recost ledger with unit-flip flags, and manual per-line adjustment inspector.
* **Risks & Standards:** Severity-sorted procurement risk register linked to clauses and BoQ lines, plus an external public standards table (`external_unverified` by default; opt-in `offline_sample_fixture` synthetic entries for demo only).
* **Edit Sources & CSV:** In-browser editors and file uploaders for metadata, baseline RFP, ordered addenda (add, remove, reorder), live SHA-256 document digests, and CSV/TSV/JSON cost schedules (`Add sample row`, `Load JSON example`, `Convert to CSV`, and inline row/column validation errors).
* **Server & Integrations:** Explicit opt-in connector to the standalone loopback Node 22 server (`npm run server`) with health snapshot, budget meters, and live/stale state tracking.
* **Trace & Budget Drawer:** Four-tab dialog (**Overview & Budget**, **Nebius Payload**, **Tavily Queries**, **Attempt Ledger**) comparing shared-builder offline previews against recorded server run attempts.
* **Exports:**
  * **HTML brief:** Static HTML with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';`, HTML escaping, allowlisted severity classes, sanitized HTTP(S) URLs, and zero `<script>` tags.
  * **JSON brief:** Structured `schemaVersion: "1.0"` payload with digests, findings, recosted lines, risks, standards, review decisions, schedule errors, and integration/trace metadata.

## Built-In Synthetic Demo Cases

All four built-in scenarios in `src/engine/cases.ts` are **fictional procurement tenders** verified deterministically offline:

| Case ID | Label | Jurisdiction / Currency | Docs | Findings | Needs Review | Baseline Cost | Revised Cost | Delta | Unrepriced Margin | Baseline-Margin Target Bid | Span Gate |
| :- | :- | :- | -: | -: | -: | -: | -: | -: | -: | -: | :- |
| `eu-solar-microgrid` | EU Solar Microgrid | EU / EUR | 3 | 7 | 3 | €83,820.00 | €464,050.00 | +€380,230.00 | -276.05% | €599,315.51 | 30/30 |
| `us-water-telemetry` | US Water SCADA | US / USD | 4 | 7 | 5 | $34,860.00 | $125,050.00 | +$90,190.00 | -132.94% | $165,017.15 | 30/30 |
| `eu-hospital-hvac` | EU Hospital HVAC | EU / EUR | 3 | 5 | 4 | €23,620.00 | €123,090.00 | +€99,470.00 | -265.58% | €159,051.56 | 22/22 |
| `es-municipal-energy-retrofit` | ES/EN Licitación | EU / EUR | 3 | 7 | 5 | €138,850.00 | €465,750.00 | +€326,900.00 | -121.89% | €606,761.34 | 30/30 |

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

* **Offline preview (default):** Runs inside the browser with zero network calls and zero credentials. Shows the exact Nebius chat request JSON for Attempt 1 and Retry Attempt 2 (`reasoning` tier when `addenda.length >= 2`, else `fast`), conservative UTF-8 token estimates, and per-standard Tavily search query payloads (highlighting any overflow beyond `25` standards).
* **Live server trace (opt-in only):** Populated only when the standalone Node 22 server runs `POST /tenders/trace`. Records every attempt with `outboundAttempted` (`YES`/`NO`), outcome (`ok`, `partial_review`, `retrieved_unverified`, `skipped_missing_key`, `blocked_zero_cap`, `blocked_invalid_budget`, `blocked_request_limit`, `blocked_token_budget`, `blocked_invalid_endpoint`, `blocked_per_request_cap`, `invalid_response`, `http_error`, `redirect_blocked`, `network_error`), HTTP status, latency, sanitized endpoint label, reserved/committed tokens, and provider-reported usage. Editing documents, decisions, adjustments, or target margin locally reverts KPIs/exports to offline deterministic mode and marks the prior server trace `Stale`.

## Fail-Closed Budget Configuration & Assumptions

All outbound provider caps live in `server/index.ts` and `src/engine/providerTrace.ts` and default to **zero**:

| Env Var | Default | Allowed Range | Behavior |
| :- | -: | -: | :- |
| `NEBIUS_MAX_REQUESTS` | `0` | `0..50` | Max Nebius HTTP attempts (including retries) per server process |
| `NEBIUS_MAX_TOKENS_BUDGET` | `0` | `0..250,000` | Max conservative reserved/committed tokens per server process |
| `NEBIUS_MAX_OUTPUT_TOKENS` | `1,200` | `1..4,096` | Sent as `max_tokens` on every Nebius request |
| `TAVILY_MAX_REQUESTS` | `0` | `0..100` | Max Tavily search HTTP requests per server process |

Other optional server variables: `HOST` (`127.0.0.1`), `PORT` (`8787`), `NEBIUS_API_KEY`, `NEBIUS_BASE_URL` (`https://api.tokenfactory.nebius.com/v1`), `NEBIUS_MODEL_FAST` or `NEBIUS_MODEL` (placeholder default `meta-llama/Llama-3.3-70B-Instruct`), `NEBIUS_MODEL_REASONING` (placeholder default `deepseek-ai/DeepSeek-R1`), `TAVILY_API_KEY`, `TAVILY_ENDPOINT_URL` (`https://api.tavily.com/search`).

Key assumptions and limits:

* **Fail-closed validation:** Any single invalid budget value (negative, float, `NaN`, `Infinity`, blank, non-digit string, or above hard ceiling) marks config invalid and forces all outbound caps to `0`. Nebius requires **both** `NEBIUS_MAX_REQUESTS > 0` and `NEBIUS_MAX_TOKENS_BUDGET > 0`.
* **Atomic reservations & conservative commit:** `ServerBudgetLedger` reserves requests and tokens synchronously before every `await` (including retry attempt 2 and per-standard Tavily queries) so concurrent requests cannot overspend. If an outbound call fails or omits usage tokens, `max(totalReservedTokens, reportedTotalTokens)` remains committed; pre-flight blocks release reservations.
* **In-memory per-process ledger (restarts reset counters):** Budget usage is **not** persisted to disk or a database. Restarting `npm run server` resets used and reserved counters back to `0`. Operators must maintain external provider spending limits and avoid unattended restart loops.
* **Heuristic token estimate, not billing:** Pre-flight estimates use `ceil(utf8Bytes / 2) + (12 per msg + 16) + ceil(15% margin + 32) + max_tokens` (`isProviderPrice: false`). It is not an exact model tokenizer and does not represent provider prices or currency charges.
* **Placeholder model defaults:** Default model IDs in `server/nebiusClient.ts` have not been verified against an authenticated live `GET /v1/models` call. Confirm actual available IDs, balances, pricing, and expiry before enabling live requests.

## Security & Privacy

* **Zero bundled secrets or personal data:** Static browser assets contain no API keys, analytics, cookies, or personal data.
* **Browser CSP (`index.html`):** `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' http://127.0.0.1:* http://localhost:*; object-src 'none'; base-uri 'self'; form-action 'self';`
* **Loopback-only server connector:** `isAllowedLoopbackServerUrl` accepts only `http://` or `https://` on `127.0.0.1` or `localhost` with no credentials, extra path, query string, or fragment.
* **HTTP server hardening (`server/index.ts`):** Loopback `Origin` allowlist (`127.0.0.1`, `localhost`, `[::1]`, or omitted for CLI callers; others `403`), `Content-Type: application/json` (`415`), `2 MB` body limit (`413`), invalid UTF-8/JSON (`400`), rejects client-supplied `externalAiFindings` (`400`), rejects client-supplied `externalStandards` unless `useOfflineSampleFixtures: true` with `offline_sample_fixture` / `fixture` entries only (`400`), rejects provider dispatch on invalid/empty schedules (`400`), and blocks prototype-pollution keys.
* **Upstream provider safety:** Endpoints must use HTTPS (or loopback HTTP for local tests) with no embedded credentials, query strings, or fragments; `redirect: 'error'` prohibits redirects; timeouts default to `20 s` for Nebius (max `60 s`) and `15 s` for Tavily (max `30 s`); `Authorization: Bearer` headers only; API keys redacted from errors; invalid endpoint URLs redacted in `/health` and trace output.
* **No AI pricing or fake verification:** Nebius outputs never supply prices and must match verbatim document text or are quarantined. Tavily snippets are sanitized, truncated to `600` chars, SHA-256 hashed, and marked `retrieved_unverified` (`standardsVerified: 0`), never `verified_live`.
* **Ephemeral local privacy:** Uploaded files, edits, review decisions, and manual adjustments stay in React memory only (no `localStorage` or database). Export HTML or JSON briefs before reloading or closing the tab.

## Reproducible Node 22 Commands

`package.json` requires `"node": ">=22"` and `.github/workflows/ci.yml` targets Node `'22'`. Local verification ran on Node `v26.15.1` (`116/116` tests passing across `20` suites; client/server typecheck and Vite `7.3.8` build succeeded).

```sh
node -v
npm ci
npm test
npm run typecheck
npm run build
npm run preview
# Open http://127.0.0.1:4173/ws100-tools/addendum-trace/
npm run dev
npm run server
# Listens at http://127.0.0.1:8787 (GET /health, POST /tenders/trace)
```

`vite.config.ts` sets `base: '/ws100-tools/addendum-trace/'`, so `npm run preview` serves the production build under `/ws100-tools/addendum-trace/`.

### Local Server Routes

* **`GET /health`:** Returns `ok`, `service`, `nebiusConfigured`, `tavilyConfigured`, sanitized `nebiusBaseUrl` and `tavilyEndpointUrl` (reflecting active env overrides), `configuredModelFast`, `configuredModelReasoning`, and live `budget` snapshot. Unsupported methods return `405`.
* **`POST /tenders/trace`:** Accepts `TraceRequest` JSON and returns `TraceResult` JSON (`documents`, `findings`, `lines`, `standards`, `risks`, `summary`, `spanValidation`, `csvErrors`, `integration` including `providerTrace`).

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
