import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getCaseById } from './cases.ts';
import {
  buildNebiusChatRequestBody,
  buildOfflineProviderPreview,
  buildTavilySearchRequestBody,
  DEFAULT_NEBIUS_BASE_URL,
  DEFAULT_NEBIUS_FAST_MODEL,
  DEFAULT_NEBIUS_MAX_OUTPUT_TOKENS,
  DEFAULT_NEBIUS_REASONING_MODEL,
  DEFAULT_TAVILY_URL,
  estimateNebiusPayloadTokens,
  extractNebiusUsage,
  HARD_CEILING_NEBIUS_MAX_OUTPUT_TOKENS,
  HARD_CEILING_NEBIUS_MAX_REQUESTS,
  HARD_CEILING_NEBIUS_MAX_TOKENS_BUDGET,
  HARD_CEILING_TAVILY_MAX_REQUESTS,
  isAllowedProviderEndpoint,
  MAX_STANDARDS_PER_REQUEST,
  normalizeNebiusEndpoint,
  planTavilyRequests,
  REDACTED_ENDPOINT_LABEL,
  resolveBudgetConfig,
  safeEndpointLabel,
  selectNebiusModelTier,
  ServerBudgetLedger,
  summarizeTraceAttempts,
} from './providerTrace.ts';
import { traceTender } from './tracer.ts';

describe('shared Nebius and Tavily payload builders', () => {
  it('builds exact OpenAI-compatible Nebius chat payload with max_tokens and tier routing', () => {
    const def = getCaseById('eu-solar-microgrid');

    const fastBody = buildNebiusChatRequestBody({
      baseline: def.baseline,
      addenda: [def.addenda[0]!],
      boqLineIds: ['BOQ-101', 'BOQ-102'],
      model: 'meta-llama/Llama-3.3-70B-Instruct',
      tier: selectNebiusModelTier(1),
      maxOutputTokens: 900,
    });

    assert.equal(fastBody.model, 'meta-llama/Llama-3.3-70B-Instruct');
    assert.equal(fastBody.temperature, 0);
    assert.equal(fastBody.max_tokens, 900);
    assert.deepEqual(fastBody.response_format, { type: 'json_object' });
    assert.equal(fastBody.messages.length, 2);
    assert.equal(fastBody.messages[0]?.role, 'system');
    assert.equal(fastBody.messages[1]?.role, 'user');

    const parsedUser = JSON.parse(fastBody.messages[1]!.content) as {
      baseline: { id: string; reference: string; text: string };
      addenda: Array<{ id: string; addendumSeq: number; reference: string; text: string }>;
      boqLineIds: string[];
    };
    assert.equal(parsedUser.baseline.id, def.baseline.id);
    assert.equal(parsedUser.addenda.length, 1);
    assert.deepEqual(parsedUser.boqLineIds, ['BOQ-101', 'BOQ-102']);

    const retryBody = buildNebiusChatRequestBody({
      baseline: def.baseline,
      addenda: def.addenda,
      boqLineIds: ['BOQ-101'],
      model: 'deepseek-ai/DeepSeek-R1',
      tier: selectNebiusModelTier(def.addenda.length),
      maxOutputTokens: 99999,
      isRetry: true,
    });
    assert.equal(selectNebiusModelTier(def.addenda.length), 'reasoning');
    assert.equal(retryBody.max_tokens, HARD_CEILING_NEBIUS_MAX_OUTPUT_TOKENS);
    assert.match(retryBody.messages[1]!.content, /Retry notice:/);
  });

  it('builds exact Tavily query schema and flags overflow beyond per-request ceiling', () => {
    const body = buildTavilySearchRequestBody('EN 12464-1:2021');
    assert.deepEqual(body, {
      query: '"EN 12464-1:2021" official standard specification amendment',
      search_depth: 'basic',
      max_results: 2,
      include_answer: false,
    });

    const many = Array.from({ length: MAX_STANDARDS_PER_REQUEST + 3 }, (_, i) => ({
      code: `STD-${i + 1}`,
      clauseIds: [`C-${i + 1}`],
    }));
    const plan = planTavilyRequests(many);
    assert.equal(plan.endpoint, DEFAULT_TAVILY_URL);
    assert.equal(plan.totalStandardsDetected, MAX_STANDARDS_PER_REQUEST + 3);
    assert.equal(plan.plannedCount, MAX_STANDARDS_PER_REQUEST);
    assert.equal(plan.overflowCount, 3);
    assert.equal(plan.items.filter((i) => i.included).length, MAX_STANDARDS_PER_REQUEST);
    assert.equal(plan.items.filter((i) => !i.included).length, 3);
  });

  it('builds offline provider preview matching current tender inputs and never claims prices', () => {
    const def = getCaseById('es-municipal-energy-retrofit');
    const local = traceTender({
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

    const preview = buildOfflineProviderPreview({
      baseline: def.baseline,
      addenda: def.addenda,
      boqLineIds: local.lines.map((l) => l.lineId),
      standards: local.standards.map((s) => ({ code: s.code, clauseIds: s.clauseIds })),
      maxOutputTokens: 800,
    });

    assert.equal(preview.mode, 'offline_preview');
    assert.equal(preview.nebius.endpoint, `${DEFAULT_NEBIUS_BASE_URL}/chat/completions`);
    assert.equal(preview.nebius.maxOutputTokens, 800);
    assert.equal(preview.nebius.attempt1Body.max_tokens, 800);
    assert.equal(preview.nebius.attempt1Estimate.isProviderPrice, false);
    assert.ok(preview.nebius.attempt2RetryEstimate.estimatedInputTokens >= preview.nebius.attempt1Estimate.estimatedInputTokens);
    assert.equal(
      preview.nebius.worstCaseTwoAttemptTokens,
      preview.nebius.attempt1Estimate.totalReservedTokens +
        preview.nebius.attempt2RetryEstimate.totalReservedTokens,
    );
    assert.ok(preview.tavily.plannedCount >= 2);
  });
});

describe('conservative token estimator and usage extraction', () => {
  it('counts UTF-8 bytes conservatively for Spanish accents and emoji', () => {
    const asciiPayload = {
      model: 'test-model',
      temperature: 0 as const,
      max_tokens: 512,
      response_format: { type: 'json_object' as const },
      messages: [
        { role: 'system' as const, content: 'Extract JSON.' },
        { role: 'user' as const, content: 'Luminaire LED 60W supply quantity 100.' },
      ],
    };
    const unicodePayload = {
      ...asciiPayload,
      messages: [
        { role: 'system' as const, content: 'Extract JSON.' },
        { role: 'user' as const, content: 'Luminaria € 🚧 València cantidad 100 \u2014 revisión.' },
      ],
    };

    const asciiEst = estimateNebiusPayloadTokens(asciiPayload);
    const unicodeEst = estimateNebiusPayloadTokens(unicodePayload);

    assert.equal(asciiEst.isProviderPrice, false);
    assert.ok(unicodeEst.totalUtf8Bytes > unicodeEst.totalChars);
    assert.ok(unicodeEst.baseContentTokens >= Math.ceil(unicodeEst.totalUtf8Bytes / 2));
    assert.equal(unicodeEst.totalReservedTokens, unicodeEst.estimatedInputTokens + 512);
    assert.ok(unicodeEst.estimatedInputTokens > asciiEst.estimatedInputTokens);
  });

  it('extracts valid provider usage integers safely and rejects garbage', () => {
    assert.equal(extractNebiusUsage(null), null);
    assert.equal(extractNebiusUsage([]), null);
    assert.equal(extractNebiusUsage({ prompt_tokens: -5, completion_tokens: 'bad' }), null);
    assert.deepEqual(
      extractNebiusUsage({ prompt_tokens: 120, completion_tokens: 45, total_tokens: 165 }),
      { promptTokens: 120, completionTokens: 45, totalTokens: 165 },
    );
    assert.deepEqual(
      extractNebiusUsage({ prompt_tokens: 120, completion_tokens: 80, total_tokens: 50 }),
      { promptTokens: 120, completionTokens: 80, totalTokens: 200 },
    );
  });
});

describe('strict fail-closed budget config and atomic ledger', () => {
  it('defaults to zero outbound caps with valid default max_tokens', () => {
    const cfg = resolveBudgetConfig();
    assert.equal(cfg.valid, true);
    assert.deepEqual(cfg.errors, []);
    assert.equal(cfg.nebiusMaxRequests, 0);
    assert.equal(cfg.nebiusMaxTokensBudget, 0);
    assert.equal(cfg.nebiusMaxOutputTokens, DEFAULT_NEBIUS_MAX_OUTPUT_TOKENS);
    assert.equal(cfg.tavilyMaxRequests, 0);

    const ledger = new ServerBudgetLedger(cfg);
    const neb = ledger.reserveNebiusAttempt(100);
    assert.equal(neb.ok, false);
    if (!neb.ok) assert.equal(neb.outcome, 'blocked_zero_cap');

    const tav = ledger.reserveTavilyRequest();
    assert.equal(tav.ok, false);
    if (!tav.ok) assert.equal(tav.outcome, 'blocked_zero_cap');
  });

  it('rejects NaN, Infinity, negative, floats, blanks, non-integers, and excess values by failing closed', () => {
    const badValues: unknown[] = [
      NaN,
      Infinity,
      -Infinity,
      -1,
      -0,
      1.5,
      '',
      '   ',
      '-5',
      '1.5',
      '1e3',
      '10abc',
      '0x10',
      true,
      null,
      {},
      [],
      HARD_CEILING_NEBIUS_MAX_REQUESTS + 1,
    ];

    for (const bad of badValues) {
      const cfg = resolveBudgetConfig({
        nebiusMaxRequests: bad,
        nebiusMaxTokensBudget: 10_000,
        tavilyMaxRequests: 5,
      });
      assert.equal(cfg.valid, false, `Expected invalid for ${String(bad)}`);
      assert.equal(cfg.nebiusMaxRequests, 0);
      assert.equal(cfg.nebiusMaxTokensBudget, 0);
      assert.equal(cfg.tavilyMaxRequests, 0);

      const ledger = new ServerBudgetLedger(cfg);
      const neb = ledger.reserveNebiusAttempt(100);
      assert.equal(neb.ok, false);
      if (!neb.ok) assert.equal(neb.outcome, 'blocked_invalid_budget');
      const tav = ledger.reserveTavilyRequest();
      assert.equal(tav.ok, false);
      if (!tav.ok) assert.equal(tav.outcome, 'blocked_invalid_budget');
    }

    assert.equal(
      resolveBudgetConfig({ nebiusMaxTokensBudget: HARD_CEILING_NEBIUS_MAX_TOKENS_BUDGET + 1 }).valid,
      false,
    );
    assert.equal(resolveBudgetConfig({ nebiusMaxOutputTokens: 0 }).valid, false);
    assert.equal(
      resolveBudgetConfig({ nebiusMaxOutputTokens: HARD_CEILING_NEBIUS_MAX_OUTPUT_TOKENS + 1 }).valid,
      false,
    );
    assert.equal(
      resolveBudgetConfig({ tavilyMaxRequests: HARD_CEILING_TAVILY_MAX_REQUESTS + 1 }).valid,
      false,
    );
  });

  it('prevents concurrent overspend, keeps conservative reserve on under-reported usage, and releases pre-flight failures', () => {
    const cfg = resolveBudgetConfig({
      nebiusMaxRequests: '2',
      nebiusMaxTokensBudget: '1000',
      nebiusMaxOutputTokens: '300',
      tavilyMaxRequests: '1',
    });
    assert.equal(cfg.valid, true);
    const ledger = new ServerBudgetLedger(cfg);

    const r1 = ledger.reserveNebiusAttempt(600);
    assert.equal(r1.ok, true);
    // Second concurrent attempt cannot overspend remaining 400 tokens.
    const r2 = ledger.reserveNebiusAttempt(500);
    assert.equal(r2.ok, false);
    if (!r2.ok) assert.equal(r2.outcome, 'blocked_token_budget');

    // Release with outboundAttempted: false restores full capacity.
    if (r1.ok) {
      r1.finalize({ outboundAttempted: false });
      // Calling finalize twice must be idempotent.
      r1.finalize({ outboundAttempted: true, reportedTotalTokens: 9999 });
    }
    assert.equal(ledger.snapshot().remaining.nebiusTokens, 1000);
    assert.equal(ledger.snapshot().remaining.nebiusRequests, 2);

    // Charge conservatively when outbound ran and provider reported fewer tokens.
    const r3 = ledger.reserveNebiusAttempt(400);
    assert.equal(r3.ok, true);
    if (r3.ok) {
      const fin = r3.finalize({ outboundAttempted: true, reportedTotalTokens: 120 });
      assert.equal(fin.committedTokens, 400);
    }
    assert.equal(ledger.snapshot().used.nebiusTokensCommitted, 400);
    assert.equal(ledger.snapshot().remaining.nebiusTokens, 600);

    // Charge higher actual usage when provider exceeds estimate.
    const r4 = ledger.reserveNebiusAttempt(200);
    assert.equal(r4.ok, true);
    if (r4.ok) {
      const fin = r4.finalize({ outboundAttempted: true, reportedTotalTokens: 550 });
      assert.equal(fin.committedTokens, 550);
    }
    assert.equal(ledger.snapshot().used.nebiusTokensCommitted, 950);
    assert.equal(ledger.snapshot().remaining.nebiusTokens, 50);

    // Request cap exhausted on Nebius after 2 used.
    const r5 = ledger.reserveNebiusAttempt(10);
    assert.equal(r5.ok, false);
    if (!r5.ok) assert.equal(r5.outcome, 'blocked_request_limit');

    // Tavily atomic single-slot check.
    const t1 = ledger.reserveTavilyRequest();
    assert.equal(t1.ok, true);
    const t2 = ledger.reserveTavilyRequest();
    assert.equal(t2.ok, false);
    if (!t2.ok) assert.equal(t2.outcome, 'blocked_request_limit');
    if (t1.ok) t1.finalize({ outboundAttempted: true });
    assert.equal(ledger.snapshot().used.tavilyRequests, 1);
    assert.equal(ledger.snapshot().remaining.tavilyRequests, 0);
  });

  it('summarizes outbound, blocked, skipped, and token totals accurately', () => {
    const ledger = ServerBudgetLedger.createDefaultZero();
    const summary = summarizeTraceAttempts(
      [
        {
          id: 'nebius-1',
          provider: 'nebius',
          operation: 'chat.completions',
          endpoint: `${DEFAULT_NEBIUS_BASE_URL}/chat/completions`,
          method: 'POST',
          attemptNumber: 1,
          isRetry: false,
          model: 'm',
          tier: 'fast',
          standardCode: null,
          requestedAt: '2027-02-01T00:00:00Z',
          latencyMs: 12,
          outboundAttempted: true,
          outcome: 'ok',
          httpStatus: 200,
          estimatedInputTokens: 300,
          maxOutputTokens: 200,
          reservedTokens: 500,
          committedTokens: 500,
          reportedUsage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
          requestBody: null,
          message: 'ok',
        },
        {
          id: 'tavily-1',
          provider: 'tavily',
          operation: 'search',
          endpoint: DEFAULT_TAVILY_URL,
          method: 'POST',
          attemptNumber: 1,
          isRetry: false,
          model: null,
          tier: null,
          standardCode: 'ISO 9001',
          requestedAt: '2027-02-01T00:00:00Z',
          latencyMs: 0,
          outboundAttempted: false,
          outcome: 'blocked_zero_cap',
          httpStatus: null,
          estimatedInputTokens: null,
          maxOutputTokens: null,
          reservedTokens: null,
          committedTokens: null,
          reportedUsage: null,
          requestBody: null,
          message: 'blocked',
        },
      ],
      ledger.snapshot(),
      '2027-02-01T00:00:01Z',
    );
    assert.equal(summary.totals.outboundAttempts, 1);
    assert.equal(summary.totals.blockedAttempts, 1);
    assert.equal(summary.totals.nebiusOutboundAttempts, 1);
    assert.equal(summary.totals.tavilyOutboundAttempts, 0);
    assert.equal(summary.totals.committedTokensThisTrace, 500);
    assert.equal(summary.totals.reportedTokensThisTrace, 150);
  });

  it('handles nebiusMaxTokensBudget === 0 honestly in snapshot note', () => {
    const bothZeroEffective = new ServerBudgetLedger(
      resolveBudgetConfig({
        nebiusMaxRequests: 2,
        nebiusMaxTokensBudget: 0,
        tavilyMaxRequests: 0,
      }),
    );
    assert.match(bothZeroEffective.snapshot().note, /Zero effective caps active/i);
    assert.doesNotMatch(bothZeroEffective.snapshot().note, /enforces request and conservative/i);

    const nebiusZeroTavilyActive = new ServerBudgetLedger(
      resolveBudgetConfig({
        nebiusMaxRequests: 2,
        nebiusMaxTokensBudget: 0,
        tavilyMaxRequests: 3,
      }),
    );
    assert.match(nebiusZeroTavilyActive.snapshot().note, /Nebius fails closed/i);
  });

  it('enforces safe integer bounds and flags overflow in extractNebiusUsage and summarizeTraceAttempts', () => {
    assert.deepEqual(
      extractNebiusUsage({ prompt_tokens: Number.MAX_SAFE_INTEGER, completion_tokens: 1 }),
      {
        promptTokens: Number.MAX_SAFE_INTEGER,
        completionTokens: 1,
        totalTokens: null,
        overflowed: true,
        rawMaxTokens: '9007199254740992',
      },
    );
    const huge = extractNebiusUsage({ prompt_tokens: 1e308, completion_tokens: 10 });
    assert.equal(huge?.promptTokens, null);
    assert.equal(huge?.completionTokens, 10);
    assert.equal(huge?.totalTokens, null);
    assert.equal(huge?.overflowed, true);
    const overSafe = extractNebiusUsage({ total_tokens: Number.MAX_SAFE_INTEGER + 100 });
    assert.equal(overSafe?.totalTokens, null);
    assert.equal(overSafe?.overflowed, true);

    const ledger = ServerBudgetLedger.createDefaultZero();
    const overflowSummary = summarizeTraceAttempts(
      [
        {
          id: 'nebius-1',
          provider: 'nebius',
          operation: 'chat.completions',
          endpoint: `${DEFAULT_NEBIUS_BASE_URL}/chat/completions`,
          method: 'POST',
          attemptNumber: 1,
          isRetry: false,
          model: 'm',
          tier: 'fast',
          standardCode: null,
          requestedAt: '2027-02-01T00:00:00Z',
          latencyMs: 5,
          outboundAttempted: true,
          outcome: 'ok',
          httpStatus: 200,
          estimatedInputTokens: 100,
          maxOutputTokens: 100,
          reservedTokens: 200,
          committedTokens: 200,
          reportedUsage: {
            promptTokens: Number.MAX_SAFE_INTEGER,
            completionTokens: 0,
            totalTokens: Number.MAX_SAFE_INTEGER,
          },
          requestBody: null,
          message: 'ok',
        },
        {
          id: 'nebius-2',
          provider: 'nebius',
          operation: 'chat.completions',
          endpoint: `${DEFAULT_NEBIUS_BASE_URL}/chat/completions`,
          method: 'POST',
          attemptNumber: 2,
          isRetry: true,
          model: 'm',
          tier: 'fast',
          standardCode: null,
          requestedAt: '2027-02-01T00:00:01Z',
          latencyMs: 5,
          outboundAttempted: true,
          outcome: 'ok',
          httpStatus: 200,
          estimatedInputTokens: 100,
          maxOutputTokens: 100,
          reservedTokens: 200,
          committedTokens: 200,
          reportedUsage: { promptTokens: 5, completionTokens: 0, totalTokens: 5 },
          requestBody: null,
          message: 'ok',
        },
      ],
      ledger.snapshot(),
      '2027-02-01T00:00:02Z',
    );
    assert.equal(overflowSummary.totals.reportedTokensThisTrace, null);

    const finLedger = new ServerBudgetLedger(
      resolveBudgetConfig({
        nebiusMaxRequests: 1,
        nebiusMaxTokensBudget: 1000,
        nebiusMaxOutputTokens: 100,
        tavilyMaxRequests: 0,
      }),
    );
    const res = finLedger.reserveNebiusAttempt(200);
    assert.equal(res.ok, true);
    if (res.ok) {
      const fin = res.finalize({ outboundAttempted: true, reportedTotalTokens: 1e308 });
      assert.equal(fin.committedTokens, 200);
    }
  });

  it('normalizes blank endpoints to defaults and redacts credentialed, query, hash, or remote HTTP URLs', () => {
    assert.equal(normalizeNebiusEndpoint('   '), `${DEFAULT_NEBIUS_BASE_URL}/chat/completions`);
    assert.equal(normalizeNebiusEndpoint('https://custom.example/v1/'), 'https://custom.example/v1/chat/completions');
    assert.equal(normalizeNebiusEndpoint('https://user:secret@custom.example/v1'), REDACTED_ENDPOINT_LABEL);
    assert.equal(normalizeNebiusEndpoint('https://custom.example/v1?api_key=secret'), REDACTED_ENDPOINT_LABEL);
    assert.equal(normalizeNebiusEndpoint('https://custom.example/v1#secret'), REDACTED_ENDPOINT_LABEL);
    assert.equal(normalizeNebiusEndpoint('http://remote.example/v1'), REDACTED_ENDPOINT_LABEL);
    assert.equal(isAllowedProviderEndpoint('http://127.0.0.1:8787/v1'), true);
    assert.equal(safeEndpointLabel('https://api.tavily.com/search?api_key=leak'), REDACTED_ENDPOINT_LABEL);

    const def = getCaseById('eu-solar-microgrid');
    const preview = buildOfflineProviderPreview({
      baseline: def.baseline,
      addenda: [def.addenda[0]!],
      boqLineIds: ['BOQ-101'],
      standards: [{ code: 'ISO 9001', clauseIds: ['C-1.1'] }],
      nebiusBaseUrl: '   ',
      fastModel: '   ',
      reasoningModel: '',
      tavilyEndpointUrl: '  ',
    });
    assert.equal(preview.nebius.endpoint, `${DEFAULT_NEBIUS_BASE_URL}/chat/completions`);
    assert.equal(preview.nebius.model, DEFAULT_NEBIUS_FAST_MODEL);
    assert.equal(preview.tavily.endpoint, DEFAULT_TAVILY_URL);

    const reasoningPreview = buildOfflineProviderPreview({
      baseline: def.baseline,
      addenda: def.addenda,
      boqLineIds: ['BOQ-101'],
      standards: [{ code: 'ISO 9001', clauseIds: ['C-1.1'] }],
      reasoningModel: '   ',
    });
    assert.equal(reasoningPreview.nebius.model, DEFAULT_NEBIUS_REASONING_MODEL);
  });
});
