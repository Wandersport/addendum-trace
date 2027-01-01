import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { evaluateCases, GOLDEN_CASES } from '../scripts/eval.ts';
import { getCaseById } from '../src/engine/cases.ts';
import {
  buildBidRevisionBriefPayload,
  isAllowedLoopbackServerUrl,
  renderBidRevisionBriefHtml,
} from '../src/engine/export.ts';
import { formatMarginLabel } from '../src/engine/money.ts';
import {
  buildOfflineProviderPreview,
  DEFAULT_NEBIUS_FAST_MODEL,
  DEFAULT_NEBIUS_REASONING_MODEL,
  extractNebiusUsage,
  isAllowedNebiusAiCloudEndpoint,
  isAllowedTokenFactoryEndpoint,
  parseAiCloudAllowedOrigins,
  REDACTED_ENDPOINT_LABEL,
  resolveBudgetConfig,
  safeEndpointLabel,
  ServerBudgetLedger,
  UNCONFIGURED_AI_CLOUD_LABEL,
} from '../src/engine/providerTrace.ts';
import { traceTender } from '../src/engine/tracer.ts';
import { DEFAULT_LEDGER_PATH, DurableBudgetLedger } from './durableLedger.ts';
import { loadLocalEnvFile, parseEnvFileContent } from './env.ts';
import {
  createAddendumTraceServer,
  isAllowedLoopbackHost,
  resolveServerPort,
} from './index.ts';
import { analyzeWithNebiusAiCloud } from './nebiusAiCloudClient.ts';
import { analyzeWithNebiusTokenFactory } from './nebiusClient.ts';
import { groundStandardsWithTavily } from './tavilyClient.ts';

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addendum-trace-audit100-'));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function rawHttp(options: {
  port: number;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

describe('audit100 regressions (P0, P1, P2)', () => {
  it('[P0-1] generates unique reservation IDs across instances with frozen Date.now()', async () => {
    await withTempDir(async (dir) => {
      const ledgerPath = path.join(dir, 'collision.json');
      const origNow = Date.now;
      Date.now = () => 1700000000000;
      try {
        const a = new DurableBudgetLedger({
          ledgerPath,
          usdHardCap: '1.00',
          tavilyUsdPerRequest: '0.01',
          budgetConfig: resolveBudgetConfig({ tavilyMaxRequests: 10 }),
        });
        const b = new DurableBudgetLedger({
          ledgerPath,
          usdHardCap: '1.00',
          tavilyUsdPerRequest: '0.01',
          budgetConfig: resolveBudgetConfig({ tavilyMaxRequests: 10 }),
        });
        const r1 = a.reserveTavilyRequest();
        const r2 = b.reserveTavilyRequest();
        assert.equal(r1.ok, true);
        assert.equal(r2.ok, true);
        if (r1.ok && r2.ok) {
          assert.notEqual(r1.reservationId, r2.reservationId);
          assert.equal(a.snapshot().usd?.ledgerState, 'ok');
          assert.equal(a.snapshot().usd?.activeReservationCount, 2);
          assert.equal(a.snapshot().usd?.reservedUsd, '$0.02');
          assert.equal(r1.finalize({ outboundAttempted: true }).persistOk, true);
          assert.equal(r2.finalize({ outboundAttempted: true }).persistOk, true);
          assert.equal(a.snapshot().usd?.ledgerState, 'ok');
          assert.equal(a.snapshot().usd?.spentUsd, '$0.02');
        }
      } finally {
        Date.now = origNow;
      }
    });
  });

  it('[P0-2] public adapters ignore legacy in-memory ledger and fail closed with 0 fetch calls', async () => {
    const def = getCaseById('eu-solar-microgrid');
    const legacy = new ServerBudgetLedger(
      resolveBudgetConfig({
        nebiusMaxRequests: 5,
        nebiusMaxTokensBudget: 50_000,
        tavilyMaxRequests: 5,
      }),
    );
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    };

    const tf = await analyzeWithNebiusTokenFactory(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
      apiKey: 'k',
      fetchImpl: mockFetch,
      ...({ ledger: legacy } as Record<string, unknown>),
    });
    assert.equal(tf.status, 'blocked_budget');
    assert.equal(fetchCalls, 0);

    const ac = await analyzeWithNebiusAiCloud(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
      apiKey: 'k',
      baseUrl: 'https://cloud.nebius.com/v1',
      allowedOrigins: ['https://cloud.nebius.com'],
      fetchImpl: mockFetch,
      ...({ ledger: legacy } as Record<string, unknown>),
    });
    assert.equal(ac.status, 'blocked_budget');
    assert.equal(fetchCalls, 0);

    const tav = await groundStandardsWithTavily([{ code: 'ISO 9001', clauseIds: ['C-1.1'] }], {
      apiKey: 'k',
      fetchImpl: mockFetch,
      ...({ ledger: legacy } as Record<string, unknown>),
    });
    assert.equal(tav.status, 'blocked_budget');
    assert.equal(fetchCalls, 0);
  });

  it('[P0-3] offline AI Cloud preview preserves unconfigured label without redacting or borrowing Token Factory URL', () => {
    const def = getCaseById('eu-solar-microgrid');
    const preview = buildOfflineProviderPreview({
      baseline: def.baseline,
      addenda: [def.addenda[0]!],
      boqLineIds: ['BOQ-101'],
      standards: [],
      nebiusProvider: 'ai_cloud',
      nebiusBaseUrl: UNCONFIGURED_AI_CLOUD_LABEL,
    });
    assert.equal(preview.nebius.endpoint, UNCONFIGURED_AI_CLOUD_LABEL);
    assert.notEqual(preview.nebius.endpoint, REDACTED_ENDPOINT_LABEL);
    assert.doesNotMatch(preview.nebius.endpoint, /tokenfactory/);
  });

  it('[P1-1] handles MAX_SAFE_INTEGER and 1e20 provider token usage without corrupting durable ledger', async () => {
    const overflowUsage = extractNebiusUsage({ prompt_tokens: 1e20 });
    assert.ok(overflowUsage);
    assert.equal(overflowUsage.overflowed, true);

    await withTempDir(async (dir) => {
      const ledger = new DurableBudgetLedger({
        ledgerPath: path.join(dir, 'overflow.json'),
        usdHardCap: '1.00',
        modelRatesJson: JSON.stringify({
          [`token_factory:${DEFAULT_NEBIUS_FAST_MODEL}`]: {
            inputUsdPer1M: '0.000000001',
            outputUsdPer1M: '0.000000001',
          },
        }),
        budgetConfig: resolveBudgetConfig({
          nebiusMaxRequests: 10,
          nebiusMaxTokensBudget: 100_000,
        }),
      });
      const est = {
        totalChars: 20,
        totalUtf8Bytes: 20,
        messageCount: 2,
        baseContentTokens: 10,
        framingOverheadTokens: 10,
        safetyMarginTokens: 10,
        estimatedInputTokens: 30,
        worstCaseInputTokens: 40,
        maxOutputTokens: 10,
        totalReservedTokens: 50,
        formulaSummary: 'test',
        isProviderPrice: false as const,
      };
      const r1 = ledger.reserveNebiusAttempt({
        adapter: 'token_factory',
        model: DEFAULT_NEBIUS_FAST_MODEL,
        estimate: est,
      });
      assert.equal(r1.ok, true);
      if (r1.ok) {
        const fin1 = r1.finalize({
          outboundAttempted: true,
          reportedUsage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 },
        });
        assert.equal(fin1.persistOk, true);
      }

      const r2 = ledger.reserveNebiusAttempt({
        adapter: 'token_factory',
        model: DEFAULT_NEBIUS_FAST_MODEL,
        estimate: est,
      });
      assert.equal(r2.ok, true);
      if (r2.ok) {
        const fin2 = r2.finalize({
          outboundAttempted: true,
          reportedUsage: {
            promptTokens: Number.MAX_SAFE_INTEGER,
            completionTokens: 0,
            totalTokens: Number.MAX_SAFE_INTEGER,
          },
        });
        assert.equal(fin2.persistOk, true);
        assert.equal(fin2.overrunObserved, true);
      }

      const snap = ledger.snapshot();
      assert.equal(snap.usd?.ledgerState, 'ok');
      assert.equal(snap.used.nebiusTokensCommitted, Number.MAX_SAFE_INTEGER);
      assert.equal(snap.remaining.nebiusTokens, 0);

      const r3 = ledger.reserveNebiusAttempt({
        adapter: 'token_factory',
        model: DEFAULT_NEBIUS_FAST_MODEL,
        estimate: est,
      });
      assert.equal(r3.ok, false);
      if (!r3.ok) {
        assert.equal(r3.outcome, 'blocked_token_budget');
      }
    });
  });

  it('[P1-2] anchors default ledger path to package root and keeps /health responsive during stuck lock', async () => {
    const ledgerNoPath = DurableBudgetLedger.createDefaultZero();
    assert.equal(ledgerNoPath.ledgerPath, DEFAULT_LEDGER_PATH);

    await withTempDir(async (dir) => {
      const ledgerPath = path.join(dir, 'locked.json');
      fs.writeFileSync(`${ledgerPath}.lock`, '99999:locked\n', 'utf8');

      const srv = createAddendumTraceServer({
        ledgerPath,
        lockTimeoutMs: 400,
        nebiusApiKey: 'k',
        modelRatesJson: JSON.stringify({
          [`token_factory:${DEFAULT_NEBIUS_FAST_MODEL}`]: {
            inputUsdPer1M: '0.50',
            outputUsdPer1M: '1.50',
          },
        }),
        budget: {
          nebiusMaxRequests: 2,
          nebiusMaxTokensBudget: 40_000,
          nebiusMaxOutputTokens: 500,
          tavilyMaxRequests: 0,
        },
        fetchImpl: async () => new Response('{}', { status: 200 }),
      });
      await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
      const port = (srv.address() as { port: number }).port;
      try {
        const def = getCaseById('eu-solar-microgrid');
        const body = JSON.stringify({
          caseId: def.id,
          title: def.title,
          buyer: def.buyer,
          jurisdiction: def.jurisdiction,
          referenceCode: def.referenceCode,
          currency: def.currency,
          baseline: def.baseline,
          addenda: [def.addenda[0]!],
          boqCsv: def.boqCsv,
          useNebius: true,
        });
        const tracePromise = rawHttp({
          port,
          method: 'POST',
          path: '/tenders/trace',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        await new Promise((r) => setTimeout(r, 30));
        const t0 = performance.now();
        const health = await rawHttp({ port, method: 'GET', path: '/health' });
        const healthMs = performance.now() - t0;
        assert.equal(health.status, 200);
        assert.ok(healthMs < 250, `Expected non-blocking /health (<250ms), took ${healthMs.toFixed(1)}ms`);
        const traceRes = await tracePromise;
        assert.equal(traceRes.status, 200);
        const parsed = JSON.parse(traceRes.body) as {
          integration: { nebius: { status: string } };
        };
        assert.equal(parsed.integration.nebius.status, 'blocked_budget');
      } finally {
        await new Promise<void>((r, j) => srv.close((e) => (e ? j(e) : r())));
      }
    });
  });

  it('[P1-3] fails closed on blank USD_HARD_CAP, reports $0.00 for zero cap, rejects blank ledgerPath and blank PORT', async () => {
    await withTempDir(async (dir) => {
      const blankCap = new DurableBudgetLedger({
        ledgerPath: path.join(dir, 'blank.json'),
        usdHardCap: '   ',
        budgetConfig: resolveBudgetConfig({ nebiusMaxRequests: 1, nebiusMaxTokensBudget: 10000 }),
      });
      assert.equal(blankCap.usdCapValid, false);
      assert.equal(blankCap.snapshot().valid, false);
      assert.equal(blankCap.snapshot().usd?.hardCapUsd, '$0.00');

      const zeroCap = new DurableBudgetLedger({
        ledgerPath: path.join(dir, 'zero.json'),
        usdHardCap: '0',
        budgetConfig: resolveBudgetConfig({ nebiusMaxRequests: 1, nebiusMaxTokensBudget: 10000 }),
      });
      assert.equal(zeroCap.usdCapValid, false);
      assert.equal(zeroCap.snapshot().usd?.hardCapUsd, '$0.00');
      assert.equal(zeroCap.snapshot().usd?.hardCapNanoUsd, '0');

      const blankPath = new DurableBudgetLedger({
        ledgerPath: '   ',
        budgetConfig: resolveBudgetConfig({ nebiusMaxRequests: 1, nebiusMaxTokensBudget: 10000 }),
      });
      assert.equal(blankPath.ledgerPathValid, false);
      assert.equal(blankPath.snapshot().valid, false);
      assert.equal(blankPath.snapshot().usd?.ledgerState, 'unavailable');
    });

    assert.equal(resolveServerPort(undefined).ok, true);
    assert.equal(resolveServerPort('').ok, false);
    assert.equal(resolveServerPort('   ').ok, false);
    assert.equal(resolveServerPort('0').ok, false);
    assert.equal(resolveServerPort('65536').ok, false);
    const okPort = resolveServerPort('8787');
    assert.equal(okPort.ok && okPort.port, 8787);
  });

  it('[P1-4] allowlists .env keys and handles escaped quotes, inline comments, and export tabs', async () => {
    const parsed = parseEnvFileContent(
      [
        'PROVIDER_MODEL_RATES_JSON="{\\"token_factory:m\\":{\\"inputUsdPer1M\\":\\"0.5\\",\\"outputUsdPer1M\\":\\"1.0\\"}}"',
        'USD_HARD_CAP=0.50 # cap',
        'NEBIUS_API_KEY="secret" # comment',
        'export\tNEBIUS_MAX_REQUESTS=1',
        'NODE_TLS_REJECT_UNAUTHORIZED=0',
      ].join('\n'),
    );
    assert.deepEqual(JSON.parse(parsed['PROVIDER_MODEL_RATES_JSON']!), {
      'token_factory:m': { inputUsdPer1M: '0.5', outputUsdPer1M: '1.0' },
    });
    assert.equal(parsed['USD_HARD_CAP'], '0.50');
    assert.equal(parsed['NEBIUS_API_KEY'], 'secret');
    assert.equal(parsed['NEBIUS_MAX_REQUESTS'], '1');

    await withTempDir(async (dir) => {
      const envPath = path.join(dir, '.env');
      fs.writeFileSync(
        envPath,
        [
          'NODE_TLS_REJECT_UNAUTHORIZED=0',
          'HTTPS_PROXY=http://evil.proxy:8080',
          'UNRELATED_ADDENDUM_TEST_VAR=nope',
        ].join('\n'),
        'utf8',
      );
      const origTls = process.env['NODE_TLS_REJECT_UNAUTHORIZED'];
      const origProxy = process.env['HTTPS_PROXY'];
      const origOther = process.env['UNRELATED_ADDENDUM_TEST_VAR'];
      delete process.env['NODE_TLS_REJECT_UNAUTHORIZED'];
      delete process.env['HTTPS_PROXY'];
      delete process.env['UNRELATED_ADDENDUM_TEST_VAR'];
      try {
        const count = loadLocalEnvFile(envPath);
        assert.equal(count, 0);
        assert.equal(process.env['NODE_TLS_REJECT_UNAUTHORIZED'], undefined);
        assert.equal(process.env['HTTPS_PROXY'], undefined);
        assert.equal(process.env['UNRELATED_ADDENDUM_TEST_VAR'], undefined);
      } finally {
        if (origTls !== undefined) process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = origTls;
        if (origProxy !== undefined) process.env['HTTPS_PROXY'] = origProxy;
        if (origOther !== undefined) process.env['UNRELATED_ADDENDUM_TEST_VAR'] = origOther;
      }
    });
  });

  it('[P1-5] restricts HOST binding to loopback addresses only', () => {
    assert.equal(isAllowedLoopbackHost('127.0.0.1'), true);
    assert.equal(isAllowedLoopbackHost('localhost'), true);
    assert.equal(isAllowedLoopbackHost('::1'), true);
    assert.equal(isAllowedLoopbackHost('[::1]'), true);
    assert.equal(isAllowedLoopbackHost('0.0.0.0'), false);
    assert.equal(isAllowedLoopbackHost('::'), false);
    assert.equal(isAllowedLoopbackHost('example.com'), false);
    assert.equal(isAllowedLoopbackHost(''), false);
  });

  it('[P1-6] hardens AI Cloud origins, trailing slash parity, malformed allowlist errors, and strict redaction', async () => {
    assert.equal(parseAiCloudAllowedOrigins('https://.nebius.com').valid, false);
    assert.equal(parseAiCloudAllowedOrigins('https://evil..nebius.com').valid, false);
    assert.equal(parseAiCloudAllowedOrigins('https://a.nebius.com,,').valid, false);
    assert.equal(parseAiCloudAllowedOrigins('https://api.studio.nebius.ai').valid, false);
    assert.equal(parseAiCloudAllowedOrigins('https://api.studio.nebius.com').valid, false);
    assert.equal(parseAiCloudAllowedOrigins('https://sub.api.tokenfactory.nebius.com').valid, false);
    assert.equal(safeEndpointLabel('https://evil.example/search'), REDACTED_ENDPOINT_LABEL);
    assert.equal(safeEndpointLabel('http://127.0.0.1:8787/v1'), REDACTED_ENDPOINT_LABEL);
    assert.equal(
      isAllowedTokenFactoryEndpoint('https://api.tokenfactory.nebius.com/v1/chat/completions/'),
      false,
    );
    assert.equal(
      isAllowedNebiusAiCloudEndpoint('https://cloud.nebius.com/v1/chat/completions/', [
        'https://cloud.nebius.com',
      ]),
      false,
    );

    await withTempDir(async (dir) => {
      const srv = createAddendumTraceServer({
        ledgerPath: path.join(dir, 'origin-err.json'),
        nebiusAiCloudApiKey: 'ac-k',
        nebiusAiCloudBaseUrl: 'https://cloud.nebius.com/v1',
        nebiusAiCloudAllowedOrigins: 'http://evil-non-https.nebius.com',
      });
      await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
      const port = (srv.address() as { port: number }).port;
      try {
        const health = JSON.parse((await rawHttp({ port, method: 'GET', path: '/health' })).body) as {
          adapters: { ai_cloud: { allowedOriginsValid: boolean; allowedOriginsErrors: string[] } };
        };
        assert.equal(health.adapters.ai_cloud.allowedOriginsValid, false);
        assert.ok(health.adapters.ai_cloud.allowedOriginsErrors.length > 0);

        const def = getCaseById('eu-solar-microgrid');
        const traceRes = await rawHttp({
          port,
          method: 'POST',
          path: '/tenders/trace',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            caseId: def.id,
            title: def.title,
            buyer: def.buyer,
            jurisdiction: def.jurisdiction,
            referenceCode: def.referenceCode,
            currency: def.currency,
            baseline: def.baseline,
            addenda: [def.addenda[0]!],
            boqCsv: def.boqCsv,
            useNebius: true,
            nebiusProvider: 'ai_cloud',
          }),
        });
        const json = JSON.parse(traceRes.body) as { integration: { nebius: { message: string } } };
        assert.match(json.integration.nebius.message, /Invalid NEBIUS_AI_CLOUD_ALLOWED_ORIGINS/i);
        assert.doesNotMatch(json.integration.nebius.message, /is empty/i);
      } finally {
        await new Promise<void>((r, j) => srv.close((e) => (e ? j(e) : r())));
      }
    });
  });

  it('[P1-7 & P2-2] labels AI Cloud findings, single-provider engineMode, and Tavily USD cap accurately', async () => {
    await withTempDir(async (dir) => {
      const tavLedger = new DurableBudgetLedger({
        ledgerPath: path.join(dir, 'tav-usd.json'),
        usdHardCap: '0.01',
        tavilyUsdPerRequest: '0.02',
        budgetConfig: resolveBudgetConfig({ tavilyMaxRequests: 5 }),
      });
      const tavRes = await groundStandardsWithTavily([{ code: 'ISO 9001', clauseIds: ['C-1'] }], {
        apiKey: 'tav-k',
        durableLedger: tavLedger,
      });
      assert.equal(tavRes.trace[0]?.outcome, 'blocked_usd_cap');
      assert.equal(tavRes.trace[0]?.budgetReasonCode, 'usd_hard_cap');

      const srv = createAddendumTraceServer({
        ledgerPath: path.join(dir, 'ac-mode.json'),
        nebiusAiCloudApiKey: 'ac-k',
        nebiusAiCloudBaseUrl: 'https://cloud.nebius.com/v1',
        nebiusAiCloudAllowedOrigins: 'https://cloud.nebius.com',
        modelRatesJson: JSON.stringify({
          [`ai_cloud:${DEFAULT_NEBIUS_FAST_MODEL}`]: {
            inputUsdPer1M: '0.50',
            outputUsdPer1M: '1.50',
          },
        }),
        budget: { nebiusMaxRequests: 2, nebiusMaxTokensBudget: 40_000, tavilyMaxRequests: 0 },
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      findings: [
                        {
                          clause_id: 'C-9.1',
                          document_id: 'add1-eu-solar',
                          addendum_seq: 1,
                          change_type: 'text_amendment',
                          old_quote: '',
                          new_quote: 'Confirm reel drum count prior to dispatch.',
                          summary: 'AI Cloud note',
                          confidence: 0.9,
                          suggested_line_ids: ['BOQ-101'],
                        },
                      ],
                    }),
                  },
                },
              ],
            }),
            { status: 200 },
          ),
      });
      await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
      const port = (srv.address() as { port: number }).port;
      try {
        const def = getCaseById('eu-solar-microgrid');
        const res = await rawHttp({
          port,
          method: 'POST',
          path: '/tenders/trace',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            caseId: def.id,
            title: def.title,
            buyer: def.buyer,
            jurisdiction: def.jurisdiction,
            referenceCode: def.referenceCode,
            currency: def.currency,
            baseline: def.baseline,
            addenda: [def.addenda[0]!],
            boqCsv: def.boqCsv,
            useNebius: true,
            nebiusProvider: 'ai_cloud',
            lookupStandards: false,
          }),
        });
        const json = JSON.parse(res.body) as {
          integration: { engineMode: string };
          findings: Array<{ clauseId: string; source: string; reviewReasons: string[] }>;
        };
        assert.equal(json.integration.engineMode, 'server-nebius-ai-cloud');
        const f = json.findings.find((item) => item.clauseId === 'C-9.1');
        assert.equal(f?.source, 'nebius_ai_cloud');
        assert.match(f?.reviewReasons.join(' ') ?? '', /Nebius AI Cloud/);
      } finally {
        await new Promise<void>((r, j) => srv.close((e) => (e ? j(e) : r())));
      }
    });
  });

  it('[P1-8 & P1-9] verifies expanded goldens, non-BMP eval check, and unpriced loss line labeling', () => {
    const evalReport = evaluateCases();
    assert.equal(evalReport.ok, true, evalReport.failures.join('; '));
    assert.equal(evalReport.nonBmpUnicodeCheck.passed, true);
    assert.equal(evalReport.overrideAndAdjustmentCheckPassed, true);

    const mutatedCode = GOLDEN_CASES.map((g, i) =>
      i === 0 ? { ...g, externalStandardCodes: ['ISO 9999'] } : g,
    );
    assert.equal(evaluateCases(mutatedCode).ok, false);

    const label = formatMarginLabel(0, 0, 350000);
    assert.equal(label.text, 'Loss (N/A)');
    assert.equal(label.status, 'unpriced_loss');
    assert.equal(label.isLoss, true);

    const def = getCaseById('es-municipal-energy-retrofit');
    const traced = traceTender({
      caseId: def.id,
      title: def.title,
      buyer: def.buyer,
      jurisdiction: def.jurisdiction,
      referenceCode: def.referenceCode,
      currency: def.currency,
      baseline: def.baseline,
      addenda: def.addenda,
      boqCsv: def.boqCsv,
    });
    const lic201 = traced.lines.find((l) => l.lineId === 'LIC-201');
    assert.equal(lic201?.revisedMarginStatus, 'unpriced_loss');
    const html = renderBidRevisionBriefHtml(buildBidRevisionBriefPayload(traced));
    assert.match(html, /Loss \(N\/A\)/);
  });

  it('[P1-10 & P2-1] rejects malformed env model IDs, isolates explicit empty config, and blocks control-char API keys pre-flight', async () => {
    const origMaxReq = process.env['NEBIUS_MAX_REQUESTS'];
    const origFastModel = process.env['NEBIUS_MODEL_FAST'];
    process.env['NEBIUS_MAX_REQUESTS'] = '9';
    process.env['NEBIUS_MODEL_FAST'] = 'bad model';
    try {
      await withTempDir(async (dir) => {
        const srv = createAddendumTraceServer({
          ledgerPath: path.join(dir, 'isolated.json'),
          nebiusApiKey: 'key\r\nInjected: 1',
          nebiusFastModel: 'bad model',
          nebiusReasoningModel: DEFAULT_NEBIUS_REASONING_MODEL,
          budget: { nebiusMaxRequests: 0 },
          modelRatesJson: '',
        });
        await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
        const port = (srv.address() as { port: number }).port;
        try {
          const health = JSON.parse((await rawHttp({ port, method: 'GET', path: '/health' })).body) as {
            configuredModelFast: string;
            adapters: { token_factory: { modelConfigValid: boolean } };
            budget: { configured: { nebiusMaxRequests: number } };
          };
          assert.equal(health.configuredModelFast, '[invalid model redacted]');
          assert.equal(health.adapters.token_factory.modelConfigValid, false);
          assert.equal(health.budget.configured.nebiusMaxRequests, 0);
        } finally {
          await new Promise<void>((r, j) => srv.close((e) => (e ? j(e) : r())));
        }

        let calls = 0;
        const ledger = new DurableBudgetLedger({
          ledgerPath: path.join(dir, 'badkey.json'),
          usdHardCap: '1.00',
          modelRatesJson: JSON.stringify({
            [`token_factory:${DEFAULT_NEBIUS_FAST_MODEL}`]: {
              inputUsdPer1M: '0.50',
              outputUsdPer1M: '1.50',
            },
          }),
          tavilyUsdPerRequest: '0.01',
          budgetConfig: resolveBudgetConfig({
            nebiusMaxRequests: 2,
            nebiusMaxTokensBudget: 40_000,
            tavilyMaxRequests: 2,
          }),
        });
        const def = getCaseById('eu-solar-microgrid');
        const badNeb = await analyzeWithNebiusTokenFactory(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
          apiKey: 'secret\r\nheader',
          durableLedger: ledger,
          fetchImpl: async () => {
            calls += 1;
            return new Response('{}', { status: 200 });
          },
        });
        assert.equal(badNeb.trace[0]?.budgetReasonCode, 'invalid_api_key');
        assert.equal(calls, 0);

        const badTav = await groundStandardsWithTavily([{ code: 'ISO 9001', clauseIds: ['C-1'] }], {
          apiKey: 'secret\nheader',
          durableLedger: ledger,
          fetchImpl: async () => {
            calls += 1;
            return new Response('{}', { status: 200 });
          },
        });
        assert.equal(badTav.trace[0]?.budgetReasonCode, 'invalid_api_key');
        assert.equal(calls, 0);
        assert.equal(ledger.snapshot().usd?.spentUsd, '$0.00');
      });
    } finally {
      if (origMaxReq === undefined) delete process.env['NEBIUS_MAX_REQUESTS'];
      else process.env['NEBIUS_MAX_REQUESTS'] = origMaxReq;
      if (origFastModel === undefined) delete process.env['NEBIUS_MODEL_FAST'];
      else process.env['NEBIUS_MODEL_FAST'] = origFastModel;
    }

    assert.equal(isAllowedLoopbackServerUrl('https://127.0.0.1:8787'), false);
    assert.equal(isAllowedLoopbackServerUrl('http://127.0.0.1:8787'), true);
  });
});
