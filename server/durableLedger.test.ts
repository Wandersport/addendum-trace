import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { evaluateCases, formatEvalReport, GOLDEN_CASES } from '../scripts/eval.ts';
import { getCaseById } from '../src/engine/cases.ts';
import {
  ALLOWED_NEBIUS_TOKEN_FACTORY_ORIGIN,
  ALLOWED_TAVILY_ORIGIN,
  buildNebiusChatRequestBody,
  computeReportedLlmCostNanoUsd,
  computeTokensCostNanoUsd,
  computeWorstCaseLlmCostNanoUsd,
  estimateNebiusPayloadTokens,
  formatNanoUsd,
  isAllowedNebiusAiCloudEndpoint,
  isAllowedTavilyEndpoint,
  isAllowedTokenFactoryEndpoint,
  isValidModelId,
  NEBIUS_MODEL_NEMOTRON_CANDIDATE,
  parseAiCloudAllowedOrigins,
  parseModelRatesConfig,
  parseUsdDecimalToNanoUsd,
  resolveBudgetConfig,
  SELECTABLE_MODEL_OPTIONS,
} from '../src/engine/providerTrace.ts';
import type { TraceResult } from '../src/engine/types.ts';
import { DurableBudgetLedger } from './durableLedger.ts';
import { parseEnvFileContent } from './env.ts';
import { createAddendumTraceServer } from './index.ts';
import { analyzeWithNebiusAiCloud } from './nebiusAiCloudClient.ts';
import { analyzeWithNebiusTokenFactory } from './nebiusClient.ts';
import { groundStandardsWithTavily } from './tavilyClient.ts';

function withTempDir<T>(fn: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-durable-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

function makePayload(caseId: string, overrides: Record<string, unknown> = {}) {
  const def = getCaseById(caseId);
  return {
    caseId: def.id,
    title: def.title,
    buyer: def.buyer,
    jurisdiction: def.jurisdiction,
    referenceCode: def.referenceCode,
    currency: def.currency,
    baseline: { ...def.baseline },
    addenda: def.addenda.map((doc) => ({ ...doc })),
    boqCsv: def.boqCsv,
    useOfflineSampleFixtures: false,
    useNebius: false,
    lookupStandards: false,
    ...overrides,
  };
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
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

describe('strict documented provider origin allowlists and model validation', () => {
  it('permits only exact Token Factory origin and chat/completions path', () => {
    assert.equal(isAllowedTokenFactoryEndpoint(`${ALLOWED_NEBIUS_TOKEN_FACTORY_ORIGIN}/v1`), true);
    assert.equal(isAllowedTokenFactoryEndpoint(`${ALLOWED_NEBIUS_TOKEN_FACTORY_ORIGIN}/v1/chat/completions`), true);
    assert.equal(isAllowedTokenFactoryEndpoint('https://api.tokenfactory.nebius.com:8443/v1'), false);
    assert.equal(isAllowedTokenFactoryEndpoint('https://custom-nebius.example/v1'), false);
    assert.equal(isAllowedTokenFactoryEndpoint('http://api.tokenfactory.nebius.com/v1'), false);
    assert.equal(isAllowedTokenFactoryEndpoint('http://127.0.0.1:8787/v1'), false);
    assert.equal(isAllowedTokenFactoryEndpoint('https://api.tokenfactory.nebius.com/v2/chat/completions'), false);
    assert.equal(isAllowedTokenFactoryEndpoint('https://api.tokenfactory.nebius.com/v1?x=1'), false);
    assert.equal(isAllowedTokenFactoryEndpoint('https://user:pass@api.tokenfactory.nebius.com/v1'), false);
  });

  it('keeps Nebius AI Cloud origin policy isolated from Token Factory and untrusted hosts', () => {
    const empty = parseAiCloudAllowedOrigins('');
    assert.equal(empty.valid, true);
    assert.deepEqual(empty.origins, []);
    assert.equal(isAllowedNebiusAiCloudEndpoint('https://cloud-endpoint.nebius.com/v1', empty.origins), false);

    // Rejects Token Factory host so the two adapters stay strictly separate.
    assert.equal(parseAiCloudAllowedOrigins('https://api.tokenfactory.nebius.com').valid, false);
    // Rejects lookalike and non-nebius hosts.
    assert.equal(parseAiCloudAllowedOrigins('https://evilnebius.com').valid, false);
    assert.equal(parseAiCloudAllowedOrigins('https://cloud.nebius.com.evil.example').valid, false);
    assert.equal(parseAiCloudAllowedOrigins('http://cloud.nebius.com').valid, false);
    assert.equal(parseAiCloudAllowedOrigins('https://cloud.nebius.com/v1').valid, false);
    assert.equal(parseAiCloudAllowedOrigins('https://user@cloud.nebius.com').valid, false);

    const ok = parseAiCloudAllowedOrigins('https://example-inference.nebius.com, https://region.nebius.ai');
    assert.equal(ok.valid, true);
    assert.equal(isAllowedNebiusAiCloudEndpoint('https://example-inference.nebius.com/v1/chat/completions', ok.origins), true);
    assert.equal(isAllowedNebiusAiCloudEndpoint('https://region.nebius.ai/v1', ok.origins), true);
    assert.equal(isAllowedNebiusAiCloudEndpoint('https://other.nebius.com/v1', ok.origins), false);
    assert.equal(isAllowedNebiusAiCloudEndpoint('https://api.tokenfactory.nebius.com/v1', ok.origins), false);
  });

  it('permits only exact Tavily origin and /search path', () => {
    assert.equal(isAllowedTavilyEndpoint(`${ALLOWED_TAVILY_ORIGIN}/search`), true);
    assert.equal(isAllowedTavilyEndpoint('https://api.tavily.com/other'), false);
    assert.equal(isAllowedTavilyEndpoint('https://api.tavily.com:444/search'), false);
    assert.equal(isAllowedTavilyEndpoint('https://evil.example/search'), false);
    assert.equal(isAllowedTavilyEndpoint('http://api.tavily.com/search'), false);
    assert.equal(isAllowedTavilyEndpoint('https://api.tavily.com/search?api_key=leak'), false);
  });

  it('validates model IDs and lists Nemotron candidate honestly as pending catalog verification', () => {
    assert.equal(isValidModelId(NEBIUS_MODEL_NEMOTRON_CANDIDATE), true);
    assert.equal(isValidModelId('meta-llama/Llama-3.3-70B-Instruct'), true);
    assert.equal(isValidModelId(''), false);
    assert.equal(isValidModelId('bad model with spaces'), false);
    assert.equal(isValidModelId('org/../evil'), false);
    assert.equal(isValidModelId('org//evil'), false);
    assert.equal(isValidModelId('a'.repeat(129)), false);
    assert.equal(isValidModelId('bad\nmodel'), false);

    const nemotron = SELECTABLE_MODEL_OPTIONS.find((o) => o.id === NEBIUS_MODEL_NEMOTRON_CANDIDATE);
    assert.ok(nemotron);
    assert.equal(nemotron.availability, 'pending_catalog_verification');
    assert.equal(nemotron.isCandidate, true);
    assert.ok(SELECTABLE_MODEL_OPTIONS.every((o) => o.availability === 'pending_catalog_verification'));
  });
});

describe('exact BigInt USD rate parsing and conservative cost bounds', () => {
  it('parses bounded USD decimals strictly and rejects zero, negative, excess, and scientific values', () => {
    const one = parseUsdDecimalToNanoUsd('1.00', 'USD_HARD_CAP');
    assert.equal(one.ok, true);
    if (one.ok) assert.equal(one.nanoUsd, 1_000_000_000n);

    for (const bad of ['0', '0.00', '-0.50', '1.01', '2', '1e0', 'NaN', 'Infinity', '0.1234567890', '', 'abc']) {
      assert.equal(parseUsdDecimalToNanoUsd(bad, 'USD_HARD_CAP').ok, false, `Expected reject for ${bad}`);
    }
    assert.equal(parseUsdDecimalToNanoUsd(NaN, 'USD_HARD_CAP').ok, false);
    assert.equal(parseUsdDecimalToNanoUsd(-0, 'USD_HARD_CAP').ok, false);
    assert.equal(parseUsdDecimalToNanoUsd(1e-7, 'USD_HARD_CAP').ok, false);
  });

  it('rejects malformed, un-scoped, zero-rate, excess-rate, and prototype-pollution rate configs', () => {
    assert.equal(parseModelRatesConfig(undefined).valid, true);
    assert.equal(parseModelRatesConfig(undefined).entries.size, 0);

    const badConfigs = [
      '{not-json',
      '[]',
      '{"Llama-3.3-70B":{"inputUsdPer1M":"0.50","outputUsdPer1M":"1.00"}}',
      '{"other_adapter:m":{"inputUsdPer1M":"0.50","outputUsdPer1M":"1.00"}}',
      '{"token_factory:m":{"inputUsdPer1M":"0","outputUsdPer1M":"1.00"}}',
      '{"token_factory:m":{"inputUsdPer1M":"101","outputUsdPer1M":"1.00"}}',
      '{"token_factory:m":{"inputUsdPer1M":"0.50","outputUsdPer1M":"501"}}',
      '{"token_factory:bad..model":{"inputUsdPer1M":"0.50","outputUsdPer1M":"1.00"}}',
      '{"__proto__":{"inputUsdPer1M":"0.50","outputUsdPer1M":"1.00"}}',
    ];
    for (const bad of badConfigs) {
      const res = parseModelRatesConfig(bad);
      assert.equal(res.valid, false, `Expected invalid for ${bad}`);
      assert.equal(res.entries.size, 0);
    }
  });

  it('always rounds fractional nanoUSD upward so tiny rates never charge zero', () => {
    assert.equal(computeTokensCostNanoUsd(1, 1_000n), 1n); // $0.000001 / 1M * 1 token -> 1 nanoUSD
    assert.equal(computeTokensCostNanoUsd(1, 1n), 1n);
    assert.equal(computeTokensCostNanoUsd(0, 1_000_000n), 0n);
    assert.equal(formatNanoUsd(1_000_000_000n), '$1.00');
    assert.equal(formatNanoUsd(2_500_000n), '$0.0025');
  });

  it('computes worst-case cost using full UTF-8 bytes plus overhead and max output', () => {
    const parsed = parseModelRatesConfig({
      [`token_factory:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`]: {
        inputUsdPer1M: '1.00',
        outputUsdPer1M: '2.00',
      },
    });
    const rate = parsed.entries.get(`token_factory:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`)!;
    const est = estimateNebiusPayloadTokens({
      model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
      temperature: 0,
      max_tokens: 1000,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'JSON only.' },
        { role: 'user', content: 'Licitación € València construcción 🚧' },
      ],
    });
    assert.ok((est.worstCaseInputTokens ?? 0) > est.estimatedInputTokens);
    const worstCost = computeWorstCaseLlmCostNanoUsd(est, rate);
    const expected =
      BigInt(est.worstCaseInputTokens!) * 1_000n + 1000n * 2_000n;
    assert.equal(worstCost, expected);

    // Unsplit total_tokens uses max(inputRate, outputRate) conservatively.
    const unsplit = computeReportedLlmCostNanoUsd(
      { promptTokens: null, completionTokens: null, totalTokens: 500 },
      rate,
    );
    assert.equal(unsplit, 500n * 2_000n);
    // Missing usage returns 0n so reserve stays intact without refund.
    assert.equal(computeReportedLlmCostNanoUsd(null, rate), 0n);
  });
});

describe('durable atomic USD $1.00 ledger across models, adapters, retries, restarts, and corruption', () => {
  it('blocks unknown model and Tavily rates pre-flight with zero disk writes or spend', async () => {
    await withTempDir(async (dir) => {
      const ledgerPath = path.join(dir, 'ledger.json');
      const ledger = new DurableBudgetLedger({
        ledgerPath,
        budgetConfig: resolveBudgetConfig({
          nebiusMaxRequests: 10,
          nebiusMaxTokensBudget: 100_000,
          nebiusMaxOutputTokens: 500,
          tavilyMaxRequests: 10,
        }),
      });
      const def = getCaseById('eu-solar-microgrid');
      const est = estimateNebiusPayloadTokens({
        model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        temperature: 0,
        max_tokens: 500,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: 'test' }],
      });
      const rNeb = ledger.reserveNebiusAttempt({
        adapter: 'token_factory',
        model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        estimate: est,
      });
      assert.equal(rNeb.ok, false);
      if (!rNeb.ok) assert.equal(rNeb.budgetReasonCode, 'unknown_model_rate');

      const rTav = ledger.reserveTavilyRequest();
      assert.equal(rTav.ok, false);
      if (!rTav.ok) assert.equal(rTav.budgetReasonCode, 'unknown_tavily_rate');

      let fetchCalls = 0;
      const res = await analyzeWithNebiusTokenFactory(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
        apiKey: 'fake-key',
        selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        durableLedger: ledger,
        fetchImpl: async () => {
          fetchCalls += 1;
          return new Response('{}', { status: 200 });
        },
      });
      assert.equal(res.status, 'blocked_budget');
      assert.equal(fetchCalls, 0);
      assert.equal(fs.existsSync(ledgerPath), false);
    });
  });

  it('persists spend and unfinalized crash reservations across restarts without refunds', async () => {
    await withTempDir(async (dir) => {
      const ledgerPath = path.join(dir, 'ledger.json');
      const rates = JSON.stringify({
        [`token_factory:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`]: {
          inputUsdPer1M: '50.00',
          outputUsdPer1M: '100.00',
        },
        [`ai_cloud:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`]: {
          inputUsdPer1M: '50.00',
          outputUsdPer1M: '100.00',
        },
      });
      const cfg = {
        ledgerPath,
        usdHardCap: '0.50',
        modelRatesJson: rates,
        tavilyUsdPerRequest: '0.05',
        budgetConfig: resolveBudgetConfig({
          nebiusMaxRequests: 20,
          nebiusMaxTokensBudget: 200_000,
          nebiusMaxOutputTokens: 1000,
          tavilyMaxRequests: 20,
        }),
      };

      const est = estimateNebiusPayloadTokens({
        model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        temperature: 0,
        max_tokens: 1000,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: 'A'.repeat(200) }],
      });

      const ledger1 = new DurableBudgetLedger(cfg);
      const r1 = ledger1.reserveNebiusAttempt({
        adapter: 'token_factory',
        model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        estimate: est,
      });
      assert.equal(r1.ok, true);
      if (r1.ok) {
        // Simulated failure with no usage: full reserve stays committed!
        const fin = r1.finalize({ outboundAttempted: true, reportedUsage: null, outcomeLabel: 'network_error' });
        assert.equal(fin.committedNanoUsd, r1.reservedNanoUsd);
      }

      // Simulated crash: r2 reserves durably and is never finalized.
      const r2 = ledger1.reserveNebiusAttempt({
        adapter: 'ai_cloud',
        model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        estimate: est,
      });
      assert.equal(r2.ok, true);

      // Restart with higher usdHardCap ('1.00'): effective cap stays locked at file's '0.50'.
      const ledger2 = new DurableBudgetLedger({ ...cfg, usdHardCap: '1.00' });
      const snap2 = ledger2.snapshot();
      assert.equal(snap2.usd?.ledgerState, 'ok');
      assert.equal(snap2.usd?.hardCapUsd, '$0.50');
      assert.ok(BigInt(snap2.usd!.spentNanoUsd) > 0n);
      assert.ok(BigInt(snap2.usd!.reservedNanoUsd) > 0n);
      assert.equal(snap2.usd?.activeReservationCount, 1);

      // Trying to consume remaining headroom beyond $0.50 across Tavily fails closed.
      const tavCostly = new DurableBudgetLedger({
        ...cfg,
        tavilyUsdPerRequest: '0.40',
      });
      const tRes = tavCostly.reserveTavilyRequest();
      assert.equal(tRes.ok, false);
      if (!tRes.ok) assert.equal(tRes.budgetReasonCode, 'usd_hard_cap');
    });
  });

  it('charges full actual cost when provider usage exceeds worst-case reserve (no free overruns)', async () => {
    await withTempDir(async (dir) => {
      const ledgerPath = path.join(dir, 'ledger.json');
      const ledger = new DurableBudgetLedger({
        ledgerPath,
        usdHardCap: '1.00',
        modelRatesJson: JSON.stringify({
          [`token_factory:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`]: {
            inputUsdPer1M: '10.00',
            outputUsdPer1M: '100.00',
          },
        }),
        budgetConfig: resolveBudgetConfig({
          nebiusMaxRequests: 10,
          nebiusMaxTokensBudget: 200_000,
          nebiusMaxOutputTokens: 200,
          tavilyMaxRequests: 0,
        }),
      });
      const est = estimateNebiusPayloadTokens({
        model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        temperature: 0,
        max_tokens: 200,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: 'hi' }],
      });
      const r1 = ledger.reserveNebiusAttempt({
        adapter: 'token_factory',
        model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        estimate: est,
      });
      assert.equal(r1.ok, true);
      if (r1.ok) {
        // Provider reports 12,000 output tokens at $100/1M = $1.20 actual cost (overrun past $1.00 cap!).
        const fin = r1.finalize({
          outboundAttempted: true,
          reportedUsage: { promptTokens: 10, completionTokens: 12_000, totalTokens: 12_010 },
        });
        assert.equal(fin.overrunObserved, true);
        assert.ok(fin.committedNanoUsd > 1_000_000_000n);
      }

      // Subsequent call immediately stops with zero remaining USD headroom.
      const snap = ledger.snapshot();
      assert.equal(snap.usd?.remainingUsd, '$0.00');
      const r2 = ledger.reserveNebiusAttempt({
        adapter: 'token_factory',
        model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        estimate: est,
      });
      assert.equal(r2.ok, false);
      if (!r2.ok) assert.equal(r2.budgetReasonCode, 'usd_hard_cap');
    });
  });

  it('fails closed on corrupt JSON, checksum tamper, wrong schemaVersion, symlink, stuck lock, and missing dir', async () => {
    await withTempDir(async (dir) => {
      const baseBudget = resolveBudgetConfig({
        nebiusMaxRequests: 5,
        nebiusMaxTokensBudget: 50_000,
        nebiusMaxOutputTokens: 200,
        tavilyMaxRequests: 5,
      });
      const rates = JSON.stringify({
        [`token_factory:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`]: {
          inputUsdPer1M: '0.50',
          outputUsdPer1M: '1.00',
        },
      });
      const est = estimateNebiusPayloadTokens({
        model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        temperature: 0,
        max_tokens: 200,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: 'x' }],
      });

      // 1. Corrupt JSON (must not overwrite corrupt file)
      const corruptPath = path.join(dir, 'corrupt.json');
      fs.writeFileSync(corruptPath, '{corrupted', 'utf8');
      const corruptLedger = new DurableBudgetLedger({ ledgerPath: corruptPath, budgetConfig: baseBudget, modelRatesJson: rates });
      assert.equal(corruptLedger.snapshot().valid, false);
      assert.equal(corruptLedger.snapshot().usd?.ledgerState, 'corrupt');
      const cRes = corruptLedger.reserveNebiusAttempt({ adapter: 'token_factory', model: NEBIUS_MODEL_NEMOTRON_CANDIDATE, estimate: est });
      assert.equal(cRes.ok, false);
      if (!cRes.ok) assert.equal(cRes.budgetReasonCode, 'ledger_corrupt');
      assert.equal(fs.readFileSync(corruptPath, 'utf8'), '{corrupted');

      // 2. Checksum tamper on a valid ledger
      const tamperPath = path.join(dir, 'tamper.json');
      const okLedger = new DurableBudgetLedger({ ledgerPath: tamperPath, budgetConfig: baseBudget, modelRatesJson: rates });
      const r = okLedger.reserveNebiusAttempt({ adapter: 'token_factory', model: NEBIUS_MODEL_NEMOTRON_CANDIDATE, estimate: est });
      assert.equal(r.ok, true);
      if (r.ok) r.finalize({ outboundAttempted: true, reportedUsage: null });
      const rawObj = JSON.parse(fs.readFileSync(tamperPath, 'utf8')) as Record<string, unknown>;
      rawObj['spentNanoUsd'] = '0';
      fs.writeFileSync(tamperPath, JSON.stringify(rawObj), 'utf8');
      assert.equal(okLedger.snapshot().usd?.ledgerState, 'corrupt');
      assert.equal(okLedger.reserveNebiusAttempt({ adapter: 'token_factory', model: NEBIUS_MODEL_NEMOTRON_CANDIDATE, estimate: est }).ok, false);

      // 3. Wrong schemaVersion
      const schemaPath = path.join(dir, 'schema.json');
      rawObj['schemaVersion'] = 99;
      fs.writeFileSync(schemaPath, JSON.stringify(rawObj), 'utf8');
      const schemaLedger = new DurableBudgetLedger({ ledgerPath: schemaPath, budgetConfig: baseBudget, modelRatesJson: rates });
      assert.equal(schemaLedger.snapshot().usd?.ledgerState, 'corrupt');

      // 4. Symlink rejection
      const symPath = path.join(dir, 'sym.json');
      fs.symlinkSync(tamperPath, symPath);
      const symLedger = new DurableBudgetLedger({ ledgerPath: symPath, budgetConfig: baseBudget, modelRatesJson: rates });
      assert.equal(symLedger.snapshot().usd?.ledgerState, 'corrupt');

      // 5. Stuck lock timeout (never deletes existing lock)
      const lockLedgerPath = path.join(dir, 'locked.json');
      fs.writeFileSync(`${lockLedgerPath}.lock`, 'other-process', 'utf8');
      const lockedLedger = new DurableBudgetLedger({
        ledgerPath: lockLedgerPath,
        budgetConfig: baseBudget,
        modelRatesJson: rates,
        lockTimeoutMs: 50,
      });
      const lockRes = lockedLedger.reserveNebiusAttempt({ adapter: 'token_factory', model: NEBIUS_MODEL_NEMOTRON_CANDIDATE, estimate: est });
      assert.equal(lockRes.ok, false);
      if (!lockRes.ok) assert.equal(lockRes.budgetReasonCode, 'ledger_unavailable');
      assert.equal(fs.existsSync(`${lockLedgerPath}.lock`), true);

      // 6. Missing parent directory fails closed
      const missingDirPath = path.join(dir, 'no-such-dir', 'ledger.json');
      const unavailLedger = new DurableBudgetLedger({ ledgerPath: missingDirPath, budgetConfig: baseBudget, modelRatesJson: rates });
      assert.equal(unavailLedger.reserveNebiusAttempt({ adapter: 'token_factory', model: NEBIUS_MODEL_NEMOTRON_CANDIDATE, estimate: est }).ok, false);
    });
  });
});

describe('separate Nebius Token Factory and AI Cloud adapters, Nemotron routing, and client override guards', () => {
  it('routes Nebius AI Cloud strictly separately, never falls back to Token Factory key or URL, and rejects redirects', async () => {
    await withTempDir(async (dir) => {
      const def = getCaseById('eu-solar-microgrid');
      const ledger = new DurableBudgetLedger({
        ledgerPath: path.join(dir, 'ledger.json'),
        modelRatesJson: JSON.stringify({
          [`ai_cloud:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`]: {
            inputUsdPer1M: '0.50',
            outputUsdPer1M: '1.50',
          },
        }),
        budgetConfig: resolveBudgetConfig({
          nebiusMaxRequests: 5,
          nebiusMaxTokensBudget: 100_000,
          nebiusMaxOutputTokens: 500,
          tavilyMaxRequests: 0,
        }),
      });

      // Missing base URL fails closed with zero fetch calls.
      let calls = 0;
      const missingUrl = await analyzeWithNebiusAiCloud(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
        apiKey: 'ai-cloud-key',
        baseUrl: '',
        allowedOrigins: 'https://inference.nebius.com',
        selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        durableLedger: ledger,
        fetchImpl: async () => {
          calls += 1;
          return new Response('{}', { status: 200 });
        },
      });
      assert.equal(missingUrl.status, 'error');
      assert.equal(calls, 0);
      assert.equal(missingUrl.trace[0]?.budgetReasonCode, 'unconfigured_endpoint');

      // Token Factory origin rejected on AI Cloud adapter.
      const wrongOrigin = await analyzeWithNebiusAiCloud(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
        apiKey: 'ai-cloud-key',
        baseUrl: `${ALLOWED_NEBIUS_TOKEN_FACTORY_ORIGIN}/v1`,
        allowedOrigins: 'https://inference.nebius.com',
        selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        durableLedger: ledger,
        fetchImpl: async () => {
          calls += 1;
          return new Response('{}', { status: 200 });
        },
      });
      assert.equal(wrongOrigin.status, 'error');
      assert.equal(calls, 0);

      // Configured AI Cloud endpoint succeeds with redirect: error and exact Nemotron model ID.
      let seenUrl = '';
      let seenModel = '';
      const okRes = await analyzeWithNebiusAiCloud(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
        apiKey: 'ai-cloud-secret',
        baseUrl: 'https://inference.nebius.com/v1',
        allowedOrigins: ['https://inference.nebius.com'],
        selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        durableLedger: ledger,
        fetchImpl: async (url, init) => {
          calls += 1;
          seenUrl = String(url);
          assert.equal(init?.redirect, 'error');
          const parsed = JSON.parse(String(init?.body)) as { model: string };
          seenModel = parsed.model;
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: JSON.stringify({ findings: [] }) } }],
              usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
            }),
            { status: 200 },
          );
        },
      });
      assert.equal(okRes.status, 'ok');
      assert.equal(okRes.providerAdapter, 'ai_cloud');
      assert.equal(seenUrl, 'https://inference.nebius.com/v1/chat/completions');
      assert.equal(seenModel, NEBIUS_MODEL_NEMOTRON_CANDIDATE);
      assert.equal(calls, 1);

      // Redirect response is blocked and keeps reserved spend committed (no refund).
      const spentBefore = BigInt(ledger.snapshot().usd!.spentNanoUsd);
      const redirRes = await analyzeWithNebiusAiCloud(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
        apiKey: 'ai-cloud-secret',
        baseUrl: 'https://inference.nebius.com/v1',
        allowedOrigins: ['https://inference.nebius.com'],
        selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        durableLedger: ledger,
        fetchImpl: async () => new Response('', { status: 302, headers: { Location: 'https://evil.example' } }),
      });
      assert.equal(redirRes.status, 'error');
      assert.equal(redirRes.trace[0]?.outcome, 'redirect_blocked');
      assert.ok(BigInt(ledger.snapshot().usd!.spentNanoUsd) > spentBefore);
    });
  });

  it('rejects client-supplied secret/rate overrides, invalid adapter/model, and shares HTTP $1.00 ledger across concurrency', async () => {
    await withTempDir(async (dir) => {
      const ledgerPath = path.join(dir, 'http-ledger.json');
      let fetchCalls = 0;
      const srv = createAddendumTraceServer({
        nebiusApiKey: 'tf-key-only',
        nebiusAiCloudApiKey: '',
        ledgerPath,
        usdHardCap: '0.02',
        modelRatesJson: JSON.stringify({
          [`token_factory:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`]: {
            inputUsdPer1M: '1.00',
            outputUsdPer1M: '5.00',
          },
        }),
        budget: {
          nebiusMaxRequests: 20,
          nebiusMaxTokensBudget: 250_000,
          nebiusMaxOutputTokens: 500,
          tavilyMaxRequests: 0,
        },
        fetchImpl: async (_input, init) => {
          fetchCalls += 1;
          const body = JSON.parse(String(init?.body)) as { model: string };
          assert.equal(body.model, NEBIUS_MODEL_NEMOTRON_CANDIDATE);
          await new Promise((r) => setTimeout(r, 25));
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: JSON.stringify({ findings: [] }) } }],
              usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 },
            }),
            { status: 200 },
          );
        },
      });
      await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
      const addr = srv.address();
      assert.ok(addr && typeof addr === 'object');
      const port = addr.port;

      try {
        // /health exposes modelCatalog with Nemotron pending verification and durable USD snapshot.
        const health = await rawHttp({ port, method: 'GET', path: '/health' });
        assert.equal(health.status, 200);
        assert.doesNotMatch(health.body, /tf-key-only/);
        const hJson = JSON.parse(health.body) as {
          nebiusAiCloudConfigured: boolean;
          modelCatalog: Array<{ id: string; availability: string }>;
          budget: { usd: { durable: boolean; hardCapUsd: string } };
        };
        assert.equal(hJson.nebiusAiCloudConfigured, false);
        assert.equal(hJson.budget.usd.durable, true);
        assert.equal(hJson.budget.usd.hardCapUsd, '$0.02');
        assert.ok(
          hJson.modelCatalog.some(
            (m) => m.id === NEBIUS_MODEL_NEMOTRON_CANDIDATE && m.availability === 'pending_catalog_verification',
          ),
        );

        // Client-supplied overrides rejected with HTTP 400.
        for (const badField of [
          { usdHardCap: '50.00' },
          { modelRates: {} },
          { apiKey: 'spoof' },
          { nebiusProvider: 'unknown_provider' },
          { selectedModel: 'bad/../model' },
        ]) {
          const r = await rawHttp({
            port,
            method: 'POST',
            path: '/tenders/trace',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(makePayload('eu-solar-microgrid', badField)),
          });
          assert.equal(r.status, 400);
        }

        // Selecting AI Cloud never borrows Token Factory API key.
        const aiCloudRes = await rawHttp({
          port,
          method: 'POST',
          path: '/tenders/trace',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            makePayload('eu-solar-microgrid', {
              useNebius: true,
              nebiusProvider: 'ai_cloud',
              selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
            }),
          ),
        });
        assert.equal(aiCloudRes.status, 200);
        const aiCloudTrace = JSON.parse(aiCloudRes.body) as TraceResult;
        assert.equal(aiCloudTrace.integration.nebius.status, 'skipped_missing_key');
        assert.equal(aiCloudTrace.integration.nebius.providerAdapter, 'ai_cloud');
        assert.equal(fetchCalls, 0);

        // Concurrent burst on Token Factory with Nemotron respects $0.02 USD cap atomically.
        const reqBody = JSON.stringify(
          makePayload('eu-solar-microgrid', {
            useNebius: true,
            nebiusProvider: 'token_factory',
            selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
          }),
        );
        const burst = await Promise.all(
          Array.from({ length: 6 }, () =>
            rawHttp({
              port,
              method: 'POST',
              path: '/tenders/trace',
              headers: { 'Content-Type': 'application/json' },
              body: reqBody,
            }),
          ),
        );
        const parsedBurst = burst.map((b) => JSON.parse(b.body) as TraceResult);
        const okCount = parsedBurst.filter((d) => d.integration.nebius.status === 'ok').length;
        const blockedCount = parsedBurst.filter((d) => d.integration.nebius.status === 'blocked_budget').length;
        assert.equal(fetchCalls, okCount);
        assert.ok(okCount >= 1 && okCount <= 2, `Expected 1..2 fits under $0.02 cap, got ${okCount}`);
        assert.equal(okCount + blockedCount, 6);
        const finalSpent = BigInt(parsedBurst[0]!.integration.providerTrace!.budget.usd!.spentNanoUsd);
        assert.ok(finalSpent <= 20_000_000n, 'Spent USD must not exceed $0.02 cap');
      } finally {
        await new Promise<void>((resolve, reject) => srv.close((e) => (e ? reject(e) : resolve())));
      }
    });
  });

  it('blocks outbound Tavily call when strict origin check fails even with valid ledger rate', async () => {
    await withTempDir(async (dir) => {
      let calls = 0;
      const ledger = new DurableBudgetLedger({
        ledgerPath: path.join(dir, 'tav.json'),
        tavilyUsdPerRequest: '0.01',
        budgetConfig: resolveBudgetConfig({ tavilyMaxRequests: 5 }),
      });
      const res = await groundStandardsWithTavily([{ code: 'ISO 9001', clauseIds: ['C-1.1'] }], {
        apiKey: 'tav-key',
        endpointUrl: 'https://api.tavily.com/custom',
        durableLedger: ledger,
        fetchImpl: async () => {
          calls += 1;
          return new Response('{}', { status: 200 });
        },
      });
      assert.equal(res.status, 'error');
      assert.equal(res.trace[0]?.outcome, 'blocked_invalid_endpoint');
      assert.equal(calls, 0);
    });
  });

  it('parses local .env content safely without prototype keys or null bytes', () => {
    const parsed = parseEnvFileContent(
      [
        '# comment',
        'export NEBIUS_BASE_URL="https://api.tokenfactory.nebius.com/v1"',
        "TAVILY_USD_PER_REQUEST='0.01'",
        '__proto__=evil',
        'BAD_NUL=abc\u0000def',
        'EMPTY=',
      ].join('\n'),
    );
    assert.equal(parsed['NEBIUS_BASE_URL'], 'https://api.tokenfactory.nebius.com/v1');
    assert.equal(parsed['TAVILY_USD_PER_REQUEST'], '0.01');
    assert.equal(Object.prototype.hasOwnProperty.call(parsed, '__proto__'), false);
    assert.equal(parsed['BAD_NUL'], undefined);
    assert.equal(parsed['EMPTY'], '');
  });
});

describe('reproducible offline evaluation and regression checks', () => {
  it('passes all 4 independent golden cases including Spanish with zero live calls and no fake model scores', () => {
    const report = evaluateCases();
    assert.equal(report.ok, true, report.failures.join('; '));
    assert.equal(report.mode, 'OFFLINE_ONLY');
    assert.equal(report.liveCallsExecuted, 0);
    assert.equal(report.casesChecked, 4);
    assert.ok(report.deterministicRows.every((r) => r.passed && r.actual.invalidSpans === 0));

    // Confirm zero fabricated outputs on candidate model preview tracks.
    assert.equal(report.modelPreviewRows.length, 4 * 4);
    for (const row of report.modelPreviewRows) {
      assert.equal(row.mode, 'OFFLINE_PREVIEW_ONLY');
      assert.equal(row.executionStatus, 'NOT_EXECUTED_OFFLINE');
      assert.equal(row.liveModelOutput, null);
      assert.equal(row.findingsAccepted, null);
      assert.equal(row.findingsQuarantined, null);
      assert.equal(row.rateStatus, 'UNKNOWN_DISABLED');
    }

    const formatted = formatEvalReport(report);
    assert.match(formatted, /OFFLINE_ONLY/);
    assert.match(formatted, /es-municipal-energy-retrofit/);
    assert.ok(formatted.includes(NEBIUS_MODEL_NEMOTRON_CANDIDATE));
    assert.doesNotMatch(formatted, /—|--/);
  });

  it('fails nonzero-equivalently on 1-cent cost, 1-bps margin, span count, or missing case regressions', () => {
    const badCost = GOLDEN_CASES.map((g, i) => (i === 0 ? { ...g, revisedCostCents: g.revisedCostCents + 1 } : g));
    assert.equal(evaluateCases(badCost).ok, false);

    const badMargin = GOLDEN_CASES.map((g, i) => (i === 3 ? { ...g, revisedMarginBps: g.revisedMarginBps - 1 } : g));
    assert.equal(evaluateCases(badMargin).ok, false);

    const badSpan = GOLDEN_CASES.map((g, i) => (i === 2 ? { ...g, totalSpans: g.totalSpans + 1 } : g));
    assert.equal(evaluateCases(badSpan).ok, false);

    const missing = [...GOLDEN_CASES, { ...GOLDEN_CASES[0]!, caseId: 'does-not-exist' }];
    assert.equal(evaluateCases(missing).ok, false);
  });

  it('never emits duplicate fake score columns for offline candidate model tracks', () => {
    const report = evaluateCases();
    const formatted = formatEvalReport(report);
    const section2 = formatted.split('2. Side-by-Side')[1] ?? '';
    assert.ok(section2.length > 0);
    assert.doesNotMatch(section2, /€|\$/);
    assert.doesNotMatch(section2, /100%|30\/30|22\/22/);
  });
});

describe('extended durable USD ledger, retry, cross-restart, and adapter edge cases', () => {
  it('blocks Nebius retry attempt 2 when USD cap covers attempt 1 only', async () => {
    await withTempDir(async (dir) => {
      const def = getCaseById('eu-solar-microgrid');
      const est = estimateNebiusPayloadTokens(
        buildNebiusChatRequestBody({
          baseline: def.baseline,
          addenda: [def.addenda[0]!],
          boqLineIds: ['BOQ-101'],
          model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
          tier: 'fast',
          maxOutputTokens: 200,
          isRetry: false,
        }),
      );
      const parsed = parseModelRatesConfig({
        [`token_factory:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`]: {
          inputUsdPer1M: '1.00',
          outputUsdPer1M: '10.00',
        },
      });
      const oneAttemptCost = computeWorstCaseLlmCostNanoUsd(est, parsed.entries.get(`token_factory:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`)!);
      const oneAndHalfCap = formatNanoUsd(oneAttemptCost + 1000n).replace(/^\$/, '');
      const ledger = new DurableBudgetLedger({
        ledgerPath: path.join(dir, 'retry-usd.json'),
        usdHardCap: oneAndHalfCap,
        modelRatesJson: JSON.stringify({
          [`token_factory:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`]: {
            inputUsdPer1M: '1.00',
            outputUsdPer1M: '10.00',
          },
        }),
        budgetConfig: resolveBudgetConfig({
          nebiusMaxRequests: 10,
          nebiusMaxTokensBudget: 200_000,
          nebiusMaxOutputTokens: 200,
          tavilyMaxRequests: 0,
        }),
      });
      let calls = 0;
      const res = await analyzeWithNebiusTokenFactory(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
        apiKey: 'retry-usd-key',
        selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        durableLedger: ledger,
        fetchImpl: async () => {
          calls += 1;
          return new Response(JSON.stringify({ choices: [{ message: { content: 'not-json' } }] }), { status: 200 });
        },
      });
      assert.equal(calls, 1);
      assert.equal(res.retriesUsed, 0);
      assert.equal(res.trace[1]?.outboundAttempted, false);
      assert.equal(res.trace[1]?.budgetReasonCode, 'usd_hard_cap');
    });
  });

  it('releases pre-flight cancelled reservations cleanly and makes finalize idempotent', async () => {
    await withTempDir(async (dir) => {
      const ledger = new DurableBudgetLedger({
        ledgerPath: path.join(dir, 'cancel.json'),
        usdHardCap: '0.10',
        modelRatesJson: JSON.stringify({
          [`token_factory:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`]: {
            inputUsdPer1M: '1.00',
            outputUsdPer1M: '2.00',
          },
        }),
        budgetConfig: resolveBudgetConfig({
          nebiusMaxRequests: 1,
          nebiusMaxTokensBudget: 10_000,
          nebiusMaxOutputTokens: 100,
        }),
      });
      const est = estimateNebiusPayloadTokens({
        model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        temperature: 0,
        max_tokens: 100,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: 'hello' }],
      });
      const r1 = ledger.reserveNebiusAttempt({
        adapter: 'token_factory',
        model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        estimate: est,
      });
      assert.equal(r1.ok, true);
      if (r1.ok) {
        const fin1 = r1.finalize({ outboundAttempted: false });
        assert.equal(fin1.committedNanoUsd, 0n);
        const fin2 = r1.finalize({ outboundAttempted: true, reportedUsage: { promptTokens: 100, completionTokens: 100, totalTokens: 200 } });
        assert.equal(fin2.committedNanoUsd, 0n);
      }
      assert.equal(ledger.snapshot().usd?.spentNanoUsd, '0');
      assert.equal(ledger.snapshot().used.nebiusRequests, 0);
      assert.equal(ledger.snapshot().remaining.nebiusRequests, 1);
    });
  });

  it('enforces durable USD and request caps across full server restarts', async () => {
    await withTempDir(async (dir) => {
      const ledgerPath = path.join(dir, 'restart-srv.json');
      const common = {
        nebiusApiKey: 'restart-key',
        ledgerPath,
        usdHardCap: '1.00',
        modelRatesJson: JSON.stringify({
          [`token_factory:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`]: {
            inputUsdPer1M: '1.00',
            outputUsdPer1M: '2.00',
          },
        }),
        budget: {
          nebiusMaxRequests: 1,
          nebiusMaxTokensBudget: 100_000,
          nebiusMaxOutputTokens: 200,
          tavilyMaxRequests: 0,
        },
      };

      let calls = 0;
      const srv1 = createAddendumTraceServer({
        ...common,
        fetchImpl: async () => {
          calls += 1;
          return new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify({ findings: [] }) } }] }),
            { status: 200 },
          );
        },
      });
      await new Promise<void>((r) => srv1.listen(0, '127.0.0.1', () => r()));
      const p1 = (srv1.address() as { port: number }).port;
      const res1 = await rawHttp({
        port: p1,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(makePayload('eu-solar-microgrid', { useNebius: true, selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE })),
      });
      await new Promise<void>((r, j) => srv1.close((e) => (e ? j(e) : r())));
      assert.equal(calls, 1);
      assert.equal((JSON.parse(res1.body) as TraceResult).integration.nebius.status, 'ok');

      // Restart a brand-new server instance pointing at the same durable ledger.
      const srv2 = createAddendumTraceServer({
        ...common,
        fetchImpl: async () => {
          calls += 1;
          return new Response('{}', { status: 200 });
        },
      });
      await new Promise<void>((r) => srv2.listen(0, '127.0.0.1', () => r()));
      const p2 = (srv2.address() as { port: number }).port;
      const res2 = await rawHttp({
        port: p2,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(makePayload('eu-solar-microgrid', { useNebius: true, selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE })),
      });
      await new Promise<void>((r, j) => srv2.close((e) => (e ? j(e) : r())));
      assert.equal(calls, 1);
      assert.equal((JSON.parse(res2.body) as TraceResult).integration.nebius.status, 'blocked_budget');
    });
  });

  it('rejects activeReservations sum mismatch and persisted hardCapNanoUsd above $1.00', async () => {
    await withTempDir(async (dir) => {
      const baseBudget = resolveBudgetConfig({ nebiusMaxRequests: 5, nebiusMaxTokensBudget: 50_000, nebiusMaxOutputTokens: 100 });
      const rates = JSON.stringify({
        [`token_factory:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`]: { inputUsdPer1M: '0.50', outputUsdPer1M: '1.00' },
      });

      const mismatchPath = path.join(dir, 'mismatch.json');
      const l1 = new DurableBudgetLedger({ ledgerPath: mismatchPath, budgetConfig: baseBudget, modelRatesJson: rates });
      const est = estimateNebiusPayloadTokens({
        model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        temperature: 0,
        max_tokens: 100,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: 'z' }],
      });
      assert.equal(l1.reserveNebiusAttempt({ adapter: 'token_factory', model: NEBIUS_MODEL_NEMOTRON_CANDIDATE, estimate: est }).ok, true);
      const data = JSON.parse(fs.readFileSync(mismatchPath, 'utf8')) as Record<string, unknown>;
      data['reservedNanoUsd'] = '1';
      fs.writeFileSync(mismatchPath, JSON.stringify(data), 'utf8');
      assert.equal(l1.snapshot().usd?.ledgerState, 'corrupt');

      const overCapPath = path.join(dir, 'overcap.json');
      const overObj = { ...data, reservedNanoUsd: '0', activeReservations: {}, hardCapNanoUsd: '2000000000' };
      fs.writeFileSync(overCapPath, JSON.stringify(overObj), 'utf8');
      const l2 = new DurableBudgetLedger({ ledgerPath: overCapPath, budgetConfig: baseBudget, modelRatesJson: rates });
      assert.equal(l2.snapshot().usd?.ledgerState, 'corrupt');
    });
  });

  it('serializes two separate DurableBudgetLedger instances sharing one file without overspending', async () => {
    await withTempDir(async (dir) => {
      const ledgerPath = path.join(dir, 'two-instances.json');
      const opts = {
        ledgerPath,
        usdHardCap: '0.02',
        tavilyUsdPerRequest: '0.01',
        budgetConfig: resolveBudgetConfig({ tavilyMaxRequests: 10 }),
      };
      const a = new DurableBudgetLedger(opts);
      const b = new DurableBudgetLedger(opts);
      const r1 = a.reserveTavilyRequest();
      const r2 = b.reserveTavilyRequest();
      const r3 = a.reserveTavilyRequest();
      assert.equal(r1.ok, true);
      assert.equal(r2.ok, true);
      assert.equal(r3.ok, false);
      if (!r3.ok) assert.equal(r3.budgetReasonCode, 'usd_hard_cap');
      if (r1.ok) r1.finalize({ outboundAttempted: true });
      if (r2.ok) r2.finalize({ outboundAttempted: true });
      assert.equal(b.snapshot().usd?.spentUsd, '$0.02');
      assert.equal(a.snapshot().usd?.remainingUsd, '$0.00');
    });
  });

  it('enforces no refund on Token Factory HTTP 500 or network error and blocks invalid model IDs', async () => {
    await withTempDir(async (dir) => {
      const def = getCaseById('eu-solar-microgrid');
      const ledger = new DurableBudgetLedger({
        ledgerPath: path.join(dir, 'nofund.json'),
        modelRatesJson: JSON.stringify({
          [`token_factory:${NEBIUS_MODEL_NEMOTRON_CANDIDATE}`]: { inputUsdPer1M: '1.00', outputUsdPer1M: '2.00' },
        }),
        budgetConfig: resolveBudgetConfig({
          nebiusMaxRequests: 10,
          nebiusMaxTokensBudget: 200_000,
          nebiusMaxOutputTokens: 200,
        }),
      });

      const badModel = await analyzeWithNebiusTokenFactory(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
        apiKey: 'k',
        selectedModel: 'bad/../model',
        durableLedger: ledger,
      });
      assert.equal(badModel.status, 'error');
      assert.equal(badModel.trace[0]?.budgetReasonCode, 'invalid_model_id');
      assert.equal(ledger.snapshot().usd?.spentNanoUsd, '0');

      const badOrigin = await analyzeWithNebiusTokenFactory(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
        apiKey: 'k',
        baseUrl: 'https://api.studio.nebius.com/v1',
        selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        durableLedger: ledger,
      });
      assert.equal(badOrigin.status, 'error');
      assert.equal(badOrigin.trace[0]?.outcome, 'blocked_invalid_endpoint');

      const http500 = await analyzeWithNebiusTokenFactory(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
        apiKey: 'k',
        selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        durableLedger: ledger,
        fetchImpl: async () => new Response('boom', { status: 500 }),
      });
      assert.equal(http500.status, 'error');
      const after500 = BigInt(ledger.snapshot().usd!.spentNanoUsd);
      assert.ok(after500 > 0n);

      const netErr = await analyzeWithNebiusTokenFactory(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
        apiKey: 'k',
        selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        durableLedger: ledger,
        fetchImpl: async () => {
          throw new Error('connection dropped with k');
        },
      });
      assert.equal(netErr.status, 'error');
      assert.ok(BigInt(ledger.snapshot().usd!.spentNanoUsd) > after500);
    });
  });

  it('fails closed on Nebius AI Cloud malformed allowedOrigins and unknown model rate', async () => {
    await withTempDir(async (dir) => {
      const def = getCaseById('eu-solar-microgrid');
      const ledger = new DurableBudgetLedger({
        ledgerPath: path.join(dir, 'aicloud-edge.json'),
        budgetConfig: resolveBudgetConfig({
          nebiusMaxRequests: 5,
          nebiusMaxTokensBudget: 100_000,
          nebiusMaxOutputTokens: 200,
        }),
      });
      let calls = 0;
      const badOrigins = await analyzeWithNebiusAiCloud(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
        apiKey: 'k',
        baseUrl: 'https://cloud.nebius.com/v1',
        allowedOrigins: ['http://cloud.nebius.com'],
        selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        durableLedger: ledger,
        fetchImpl: async () => {
          calls += 1;
          return new Response('{}', { status: 200 });
        },
      });
      assert.equal(badOrigins.status, 'error');
      assert.equal(calls, 0);

      const unknownRate = await analyzeWithNebiusAiCloud(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
        apiKey: 'k',
        baseUrl: 'https://cloud.nebius.com/v1',
        allowedOrigins: ['https://cloud.nebius.com'],
        selectedModel: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
        durableLedger: ledger,
        fetchImpl: async () => {
          calls += 1;
          return new Response('{}', { status: 200 });
        },
      });
      assert.equal(unknownRate.status, 'blocked_budget');
      assert.equal(unknownRate.trace[0]?.budgetReasonCode, 'unknown_model_rate');
      assert.equal(calls, 0);
    });
  });

  it('charges Tavily lookups against the exact same shared USD ledger with no refund on HTTP 500', async () => {
    await withTempDir(async (dir) => {
      const ledger = new DurableBudgetLedger({
        ledgerPath: path.join(dir, 'shared-tav.json'),
        usdHardCap: '0.02',
        tavilyUsdPerRequest: '0.01',
        budgetConfig: resolveBudgetConfig({ tavilyMaxRequests: 10 }),
      });
      let calls = 0;
      const res = await groundStandardsWithTavily(
        [
          { code: 'ISO 9001', clauseIds: ['C-1'] },
          { code: 'IEC 60502-2', clauseIds: ['C-2'] },
          { code: 'EN 12464-1:2021', clauseIds: ['C-3'] },
        ],
        {
          apiKey: 'tav-k',
          durableLedger: ledger,
          fetchImpl: async () => {
            calls += 1;
            return new Response('err', { status: 500 });
          },
        },
      );
      assert.equal(calls, 2);
      assert.equal(res.trace[2]?.outboundAttempted, false);
      assert.equal(res.trace[2]?.budgetReasonCode, 'usd_hard_cap');
      assert.equal(ledger.snapshot().usd?.spentUsd, '$0.02');
      assert.equal(ledger.snapshot().usd?.remainingUsd, '$0.00');
    });
  });

  it('redacts credentialed or query-bearing Nebius AI Cloud URLs on GET /health', async () => {
    await withTempDir(async (dir) => {
      const srv = createAddendumTraceServer({
        ledgerPath: path.join(dir, 'health-redact.json'),
        nebiusAiCloudBaseUrl: 'https://user:supersecret@inference.nebius.com/v1?api_key=leak',
        nebiusAiCloudAllowedOrigins: 'https://inference.nebius.com',
      });
      await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
      const port = (srv.address() as { port: number }).port;
      try {
        const res = await rawHttp({ port, method: 'GET', path: '/health' });
        assert.equal(res.status, 200);
        assert.doesNotMatch(res.body, /supersecret|leak/);
        const json = JSON.parse(res.body) as {
          nebiusAiCloudBaseUrl: string;
          adapters: { ai_cloud: { endpointAllowed: boolean } };
        };
        assert.equal(json.adapters.ai_cloud.endpointAllowed, false);
        assert.match(json.nebiusAiCloudBaseUrl, /redacted/i);
      } finally {
        await new Promise<void>((r, j) => srv.close((e) => (e ? j(e) : r())));
      }
    });
  });
});
