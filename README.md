# AddendumTrace

AddendumTrace is a public tender addendum impact tracer that diffs ordered RFP addenda against a baseline tender, tracks chained overrides and partial reverts without double counting, checks every quote against exact Unicode code-point spans with SHA-256 digests, and recosts Bill of Quantities (BoQ) CSV lines using deterministic `BigInt` integer-cents arithmetic.

Live demo (static browser build, offline deterministic mode): [https://wandersport.github.io/ws100-tools/addendum-trace/](https://wandersport.github.io/ws100-tools/addendum-trace/)

Source repository: [https://github.com/Wandersport/addendum-trace](https://github.com/Wandersport/addendum-trace)

License: MIT (`LICENSE`, Copyright 2026 Wandersport)

**No live inference claimed:** This repository has not executed live Nebius Token Factory inference or live Tavily Search calls. All built-in demos, automated tests, exports, and screenshots run offline using deterministic logic, fictional procurement cases, and mocked `fetchImpl` adapters inside `server/server.test.ts`.

## What It Includes

* Five workspace tabs in a static React 19 + Vite 7 application:
  * **Clause Diff & Citations**: Side-by-side redline, severity and type filters, search, exact line/code-point/SHA-256 citation metadata, chained addendum history timeline, audit/ambiguity notes, and human review controls (`accepted`, `overridden`, `no_impact`, `deferred`).
  * **BoQ Recost & Margin**: Target gross margin slider (`-5.00%` to `60.00%`), SVG category cost exposure chart, BoQ recost ledger with unit-flip flags, and per-line manual adjustment inspector.
  * **Risks & Standards**: Severity-sorted procurement risk register linked to clauses and BoQ lines, plus an external public standards table (`external_unverified` by default; clearly labeled `offline_sample_fixture` opt-in for demo use).
  * **Edit Sources & CSV**: In-browser editors for case metadata, baseline RFP text, ordered addenda (add, remove, reorder), live SHA-256 document digests, and BoQ CSV with validation errors.
  * **Server & Integrations**: Explicit opt-in connector to the standalone loopback Node 22 server (`npm run server`) with health check and transparent status reporting.
* Safe, self-contained exports:
  * **HTML brief**: Static HTML with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';`, HTML escaping, sanitized HTTP(S) URLs, and zero `<script>` tags.
  * **JSON brief**: Structured `schemaVersion: "1.0"` export including document digests, findings, recosted lines, risks, standards, review decisions, and integration report.

## Built-In Synthetic Demo Cases

All three built-in cases in `src/engine/cases.ts` are **fictional synthetic procurement scenarios**. Offline deterministic trace results verified on the current build:

| Case ID | Label | Jurisdiction / Currency | Docs | Findings | Needs Review | Baseline Cost | Revised Cost | Delta | Unrepriced Margin | Baseline-Margin Target Bid | Span Gate |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| `eu-solar-microgrid` | EU Solar Microgrid | EU / EUR | 3 | 7 | 3 | €83,820.00 | €464,050.00 | +€380,230.00 | -276.05% | €599,315.51 | 30/30 |
| `us-water-telemetry` | US Water SCADA | US / USD | 4 | 7 | 5 | $34,860.00 | $125,050.00 | +$90,190.00 | -132.94% | $165,017.15 | 30/30 |
| `eu-hospital-hvac` | EU Hospital HVAC | EU / EUR | 3 | 5 | 4 | €23,620.00 | €123,090.00 | +€99,470.00 | -265.58% | €159,051.56 | 22/22 |

Each case also ships synthetic `offlineStandardFixtures` pointing to `https://example.invalid/...`, disabled by default and labeled `offline_sample_fixture` if toggled on in the Server & Integrations tab.

## Reproducible Node 22 Instructions

`package.json` requires `"node": ">=22"`, and `.github/workflows/ci.yml` targets Node `'22'`. Node 22+ executes TypeScript tests and the standalone HTTP server directly using native type stripping (with `--disable-warning=ExperimentalWarning`). Local verification for this package ran on Node `v26.15.1` (53/53 tests passing across 9 suites; client and server typechecks plus Vite 7.3.8 production build succeeded).

```sh
# 1. Confirm Node version (>= 22)
node -v

# 2. Install locked dependencies
npm ci

# 3. Run unit, parser, math, export, and HTTP server safety tests
npm test

# 4. Run strict client and server TypeScript checks
npm run typecheck

# 5. Typecheck and build the static production bundle into dist/
npm run build

# 6. Optional: preview the production build locally (respects base path)
npm run preview
# Open http://127.0.0.1:4173/ws100-tools/addendum-trace/

# 7. Optional: start development server
npm run dev

# 8. Optional: start the standalone loopback API server (no keys required)
npm run server
# Listens at http://127.0.0.1:8787 (GET /health, POST /tenders/trace)
```

Note on base path: `vite.config.ts` sets `base: '/ws100-tools/addendum-trace/'` for GitHub Pages hosting, so `npm run preview` serves the app under `/ws100-tools/addendum-trace/`.

## Screenshots

Captured offline from the production `dist/` bundle via isolated headless Google Chrome with a fresh ephemeral profile, loopback-only routing (`127.0.0.1`), 0 console errors, 0 page errors, and 0 blocked external requests (all 1600x1200 PNG):

* [screenshots/01-clause-diff-unit-flip.png](screenshots/01-clause-diff-unit-flip.png): EU Solar Microgrid default view showing critical 50x unit flip (`C-1.1`), exact Unicode SHA-256 spans, audit note, and review controls.
* [screenshots/02-chained-trace-history.png](screenshots/02-chained-trace-history.png): US Water SCADA (`USD`, 4 docs) showing chained override history (`C-1.2`, Addendum 1 partially reverted by Addendum 2 without double counting).
* [screenshots/03-boq-costs-margin.png](screenshots/03-boq-costs-margin.png): EU Solar Microgrid BoQ Recost & Margin tab with target gross margin slider adjusted to `30.00%` (`€662,928.58` target bid ex-tax) and category cost exposure SVG chart.
* [screenshots/04-risks-and-standards.png](screenshots/04-risks-and-standards.png): EU Hospital HVAC Risks & Standards tab showing the Procurement Risk Register and `EXTERNAL_UNVERIFIED` public standards (`EN 1822-1:2019`, `ISO 14644-1:2015`).
* [screenshots/05-source-editor-live.png](screenshots/05-source-editor-live.png): EU Solar Microgrid Edit Sources & CSV tab showing editable metadata, baseline RFP text, live SHA-256 digest, and addendum controls.

## Server Opt-In and Security Model

The static browser build embeds zero API keys and enforces a strict CSP (`connect-src 'self' http://127.0.0.1:* http://localhost:*`). It never contacts Nebius or Tavily directly.

To test server-side execution locally, run `npm run server`. Environment variables read by `server/index.ts` (all optional; missing keys skip external calls cleanly and keep `engineMode: "server-deterministic"`):

* `HOST` (default `127.0.0.1`)
* `PORT` (default `8787`)
* `NEBIUS_API_KEY` (required only when sending `useNebius: true` to Token Factory)
* `NEBIUS_BASE_URL` (default `https://api.tokenfactory.nebius.com/v1`)
* `NEBIUS_MODEL_FAST` (or fallback `NEBIUS_MODEL`; default `meta-llama/Llama-3.3-70B-Instruct`, placeholder default until verified via `GET /v1/models`)
* `NEBIUS_MODEL_REASONING` (default `deepseek-ai/DeepSeek-R1`, placeholder default until verified via `GET /v1/models`)
* `TAVILY_API_KEY` (required only when sending `lookupStandards: true` to Tavily)
* `TAVILY_ENDPOINT_URL` (default `https://api.tavily.com/search`)

Browser UI restriction (`isAllowedLoopbackServerUrl`): accepts only `http://127.0.0.1[:port]` or `http://localhost[:port]` (or `https://`) with no credentials, extra path segments, query strings, or fragments.

Server-side controls (`server/index.ts`, `server/nebiusClient.ts`, `server/tavilyClient.ts`):

* Loopback `Origin` check (`127.0.0.1`, `localhost`, `[::1]`, or omitted `Origin` for non-browser CLI callers); non-loopback or spoofed origins return `403`.
* `Content-Type: application/json` required on `POST /tenders/trace` (`415` otherwise); invalid UTF-8 or malformed JSON returns `400`; payloads over 2 MB return `413`.
* Rejects client-supplied `externalAiFindings` (`400`) and rejects client-supplied `externalStandards` unless `useOfflineSampleFixtures: true` with `status: "offline_sample_fixture"` and `provider: "fixture"` entries only (`400`).
* Upstream provider endpoints must use HTTPS (or loopback HTTP for local testing), forbid embedded credentials, prohibit redirects (`redirect: 'error'`), enforce timeouts (Nebius default 20 s, Tavily default 15 s), and redact API keys from error messages.
* Nebius model outputs never supply prices; `old_quote` (when non-empty) and `new_quote` must match verbatim document text or the candidate is quarantined.
* Tavily search snippets are sanitized, truncated to 600 chars, SHA-256 hashed, and marked `retrieved_unverified` (`standardsVerified: 0`), never `verified_live`.

## API Contracts

### Local Server Routes

`GET /health`

Returns `200 OK` JSON:

```json
{
  "ok": true,
  "service": "addendum-trace-server",
  "nebiusConfigured": false,
  "tavilyConfigured": false,
  "nebiusBaseUrl": "https://api.tokenfactory.nebius.com/v1",
  "configuredModelFast": "meta-llama/Llama-3.3-70B-Instruct",
  "configuredModelReasoning": "deepseek-ai/DeepSeek-R1"
}
```

Unsupported methods return `405` (`Allow: GET, OPTIONS`).

`POST /tenders/trace`

Accepts a `TraceRequest` JSON body (`src/engine/types.ts`):

* Required fields: `caseId`, `title`, `buyer`, `jurisdiction` (`"EU"` or `"US"`), `referenceCode`, `currency` (`"EUR"` or `"USD"`), `baseline` (`TenderDocumentInput` with `kind: "baseline"`, `addendumSeq: 0`), `addenda` (array of `TenderDocumentInput` with `kind: "addendum"`, unique integer `addendumSeq` in `1..1000`), `boqCsv` (string).
* Optional fields: `targetMarginBps` (finite number in `[-2000, 8000]`), `reviewDecisions`, `lineAdjustments`, exact booleans `useNebius`, `lookupStandards`, `useOfflineSampleFixtures`, and fixture-only `externalStandards`.
* Request caps: 2 MB body, 25 addenda, 500,000 chars per document, 1,500,000 combined chars, 500,000 chars BoQ CSV, 500 BoQ rows, 200 review decisions, 500 line adjustments, 50 offline fixtures.

Returns `200 OK` JSON matching `TraceResult`: `documents` (with SHA-256 digests), `findings` (with verified `CitationSpan` records), `lines` (integer-cents recosted BoQ lines), `standards`, `risks`, `summary`, `spanValidation`, `csvErrors`, and `integration` (`engineMode`: `"server-deterministic"` or `"server-nebius-tavily"` when Nebius succeeds/partially reviews or Tavily retrieves at least one snippet).

### External Upstream Contracts (Opt-In Only, Not Yet Run Live)

* **Nebius Token Factory** ([API reference](https://docs.tokenfactory.nebius.com/api-reference/introduction)): `POST {NEBIUS_BASE_URL}/chat/completions` with `Authorization: Bearer <NEBIUS_API_KEY>`, `temperature: 0`, `response_format: { "type": "json_object" }`, and `[system, user]` messages requesting strict JSON `{"findings":[...]}`. Uses `reasoning` tier when `addenda.length >= 2`, otherwise `fast` tier; retries once on invalid JSON or missing string content.
* **Tavily Search** ([API reference](https://docs.tavily.com/documentation/api-reference/endpoint/search)): `POST https://api.tavily.com/search` (or `TAVILY_ENDPOINT_URL`) with `Authorization: Bearer <TAVILY_API_KEY>` and body `{"query":"\"<code>\" official standard specification amendment","search_depth":"basic","max_results":2,"include_answer":false}`. Checks up to 25 detected standard codes per request and reads `results[0]`.

## Actual Limitations

1. **Supported clause format (`src/engine/parser.ts`)**: Plain text / Markdown only (no PDF, DOCX, OCR, or arbitrary table parsing). Recognizes headings (`#`, `##`, `###`), bracketed clauses matching `/^\[([A-Z]+-\d+(?:\.\d+)?)\]\s*(?:\(([^)]*)\)\s*)?(.*)$/`, multi-line continuations until the next blank line, heading, or bracketed clause, and footnotes `[FN-x]` with `(footnote ref: C-x.y)` or `(ref: C-x.y)`. Parenthetical directives recognized in addenda are `amends`, `replaces`, `ref:`, `supersedes/overrides Addendum N`, `reverts Addendum N`, `partially reverts Addendum N [on ID] [regarding ...]`, and `new clause`. Unbracketed paragraphs in **addenda** are captured as `FREE-<seq>-<n>` with `needs_review` and zero automatic price impact; unbracketed paragraphs in the **baseline** are ignored.
2. **BoQ CSV format (`src/engine/csv.ts`)**: Required headers are `line_id`, `clause_ref`, `description`, `unit`, `quantity`, `unit_cost`, `unit_price`. Optional headers are `category`, `tax_percent` (or `vat_percent` alias), `shipping_flag`, `notes`. Tax percent must be within `0` to `50%`. Duplicate `line_id` values and negative quantities/prices are reported in `csvErrors` and skipped.
3. **Deterministic pricing rules (`src/engine/diff.ts`, `src/engine/tracer.ts`)**: Automatic cost mutation applies only to recognized unit-basis pack flips, quantity changes, and explicit non-negated flat fees (`€`, `$`, `EUR`, `USD`). Unpriced structured clauses (standard references, deadlines/runtimes, warranty/bond percentages, plain wording amendments, freight Incoterms), unstructured free text, `>= 10x` unit flips, and waived/reduced fees default to `needs_review` rather than silently altering totals. Chained overrides recost only the latest effective clause wording (preserving prior steps in history).
4. **Diff size fallback**: `diffTokens` falls back to a whole-clause delete plus insert when the token matrix exceeds `40,000` cells.
5. **Currencies, jurisdictions, and rounding**: Only `EUR` and `USD`, and `EU` and `US`, are supported. Fixed-point `BigInt` math rounds half-up (cents, milli-units, basis points). Target margin is bounded to `-500..6000` bps in the UI slider, `-2000..8000` bps in the HTTP validator, and `-5000..9000` bps in `bidForTargetMarginCents`.
6. **Client-side ephemeral state**: Edits, review decisions, and line adjustments reside in React memory only (no `localStorage`, database, or multi-user backend). Export HTML or JSON briefs before refreshing or closing the tab.
7. **Placeholder model defaults and `/health` echo**: Default model IDs in `server/nebiusClient.ts` have not been checked against a live authenticated `GET /v1/models` call. In addition, `GET /health` currently returns `DEFAULT_NEBIUS_BASE_URL` even when `NEBIUS_BASE_URL` is overridden.
8. **No authoritative standard verification**: Offline mode reports `external_unverified`; Tavily search snippets remain `retrieved_unverified` because search results do not verify full official specification text.
9. **No live API execution yet**: Live Nebius Token Factory inference and Tavily queries require active credits, verified model IDs, and local key configuration before running end-to-end validation.

## Hackathon Context and References

See [DEVPOST-SUBMIT.md](DEVPOST-SUBMIT.md) for current submission status (solo registered, not submitted), Nebius AI Builders credit terms details, next steps, and pre-submission requirements.

* Nebius AI Builders form: [https://dev.nebius.com/builders#form](https://dev.nebius.com/builders#form)
* Nebius Builders Terms and Conditions: [https://nebius.com/builders-terms-and-conditions](https://nebius.com/builders-terms-and-conditions)
* Nebius Token Factory API Reference: [https://docs.tokenfactory.nebius.com/api-reference/introduction](https://docs.tokenfactory.nebius.com/api-reference/introduction)
* Tavily Search API Reference: [https://docs.tavily.com/documentation/api-reference/endpoint/search](https://docs.tavily.com/documentation/api-reference/endpoint/search)
* Hackathon Rules: [https://nebiusaibuilderhackathon.devpost.com/rules](https://nebiusaibuilderhackathon.devpost.com/rules)
