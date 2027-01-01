import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it, after } from 'node:test';
import { getCaseById } from '../src/engine/cases.ts';
import { parseBoqCsv } from '../src/engine/csv.ts';
import type { TraceRequest, TraceResult } from '../src/engine/types.ts';
import { isAllowedLoopbackServerUrl } from '../src/engine/export.ts';
import {
  buildNebiusChatRequestBody,
  buildTavilySearchRequestBody,
  DEFAULT_NEBIUS_BASE_URL,
  DEFAULT_TAVILY_URL,
  estimateNebiusPayloadTokens,
  MAX_STANDARDS_PER_REQUEST,
  REDACTED_ENDPOINT_LABEL,
  resolveBudgetConfig,
  selectNebiusModelTier,
} from '../src/engine/providerTrace.ts';
import { DurableBudgetLedger } from './durableLedger.ts';
import { createAddendumTraceServer, type ServerConfig } from './index.ts';
import {
  analyzeWithNebiusTokenFactory,
  DEFAULT_NEBIUS_FAST_MODEL,
  DEFAULT_NEBIUS_REASONING_MODEL,
} from './nebiusClient.ts';
import { groundStandardsWithTavily } from './tavilyClient.ts';

const unitLedgerTempDirs: string[] = [];
after(() => {
  for (const dir of unitLedgerTempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  unitLedgerTempDirs.length = 0;
});

function makeEnabledDurableLedger(overrides: {
  nebiusMaxRequests?: number;
  nebiusMaxTokensBudget?: number;
  nebiusMaxOutputTokens?: number;
  tavilyMaxRequests?: number;
} = {}): DurableBudgetLedger {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addendum-trace-unit-'));
  unitLedgerTempDirs.push(dir);
  return new DurableBudgetLedger({
    ledgerPath: path.join(dir, 'ledger.json'),
    usdHardCap: '1.00',
    modelRatesJson: SYNTHETIC_TEST_RATES_JSON,
    tavilyUsdPerRequest: SYNTHETIC_TEST_TAVILY_RATE,
    budgetConfig: resolveBudgetConfig({
      nebiusMaxRequests: overrides.nebiusMaxRequests ?? 4,
      nebiusMaxTokensBudget: overrides.nebiusMaxTokensBudget ?? 60_000,
      nebiusMaxOutputTokens: overrides.nebiusMaxOutputTokens ?? 1200,
      tavilyMaxRequests: overrides.tavilyMaxRequests ?? 10,
    }),
  });
}

function buildFrontendPayload(caseId: string, useOfflineSampleFixtures = false): TraceRequest {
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
    useOfflineSampleFixtures,
    externalStandards: useOfflineSampleFixtures ? def.offlineStandardFixtures : undefined,
    useNebius: false,
    lookupStandards: false,
  };
}

// Synthetic test-only pricing rates (NOT real provider prices) to test durable USD ledger mechanics offline.
const SYNTHETIC_TEST_RATES_JSON = JSON.stringify({
  [`token_factory:${DEFAULT_NEBIUS_FAST_MODEL}`]: { inputUsdPer1M: '0.50', outputUsdPer1M: '1.50' },
  [`token_factory:${DEFAULT_NEBIUS_REASONING_MODEL}`]: { inputUsdPer1M: '1.00', outputUsdPer1M: '3.00' },
});
const SYNTHETIC_TEST_TAVILY_RATE = '0.01';

function createTempLedgerPath(): { dir: string; ledgerPath: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addendum-trace-test-'));
  return {
    dir,
    ledgerPath: path.join(dir, 'ledger.json'),
    cleanup: () => {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function startTestServer(config: ServerConfig = {}): Promise<{
  server: Server;
  baseUrl: string;
  port: number;
  ledgerPath: string;
  close: () => Promise<void>;
}> {
  const temp = config.ledgerPath ? null : createTempLedgerPath();
  const ledgerPath = config.ledgerPath ?? temp!.ledgerPath;
  const server = createAddendumTraceServer({
    nebiusApiKey: '',
    nebiusBaseUrl: '',
    nebiusFastModel: '',
    nebiusReasoningModel: '',
    nebiusAiCloudApiKey: '',
    nebiusAiCloudBaseUrl: '',
    nebiusAiCloudAllowedOrigins: '',
    nebiusAiCloudFastModel: '',
    nebiusAiCloudReasoningModel: '',
    tavilyApiKey: '',
    tavilyEndpointUrl: '',
    usdHardCap: undefined,
    modelRatesJson: '',
    tavilyUsdPerRequest: '',
    budget: {
      nebiusMaxRequests: undefined,
      nebiusMaxTokensBudget: undefined,
      nebiusMaxOutputTokens: undefined,
      tavilyMaxRequests: undefined,
    },
    ledgerPath,
    ...config,
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    server,
    port: addr.port,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    ledgerPath,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          temp?.cleanup();
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}

function rawRequest(options: {
  port: number;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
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
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

describe('HTTP server security, validation, and frontend compatibility', () => {
  it('serves /health with missing keys and enforces 405/404 cleanly', async () => {
    const srv = await startTestServer();
    try {
      const health = await rawRequest({ port: srv.port, method: 'GET', path: '/health' });
      assert.equal(health.status, 200);
      const data = JSON.parse(health.body) as {
        ok: boolean;
        nebiusConfigured: boolean;
        tavilyConfigured: boolean;
        budget: {
          valid: boolean;
          configured: {
            nebiusMaxRequests: number;
            nebiusMaxTokensBudget: number;
            nebiusMaxOutputTokens: number;
            tavilyMaxRequests: number;
          };
        };
      };
      assert.equal(data.ok, true);
      assert.equal(data.nebiusConfigured, false);
      assert.equal(data.tavilyConfigured, false);
      assert.equal(data.budget.valid, true);
      assert.equal(data.budget.configured.nebiusMaxRequests, 0);
      assert.equal(data.budget.configured.nebiusMaxTokensBudget, 0);
      assert.equal(data.budget.configured.tavilyMaxRequests, 0);
      assert.ok(data.budget.configured.nebiusMaxOutputTokens > 0);

      const badMethodHealth = await rawRequest({ port: srv.port, method: 'POST', path: '/health' });
      assert.equal(badMethodHealth.status, 405);
      assert.equal(badMethodHealth.headers['allow'], 'GET, OPTIONS');

      const badMethodTrace = await rawRequest({ port: srv.port, method: 'GET', path: '/tenders/trace' });
      assert.equal(badMethodTrace.status, 405);

      const notFound = await rawRequest({ port: srv.port, method: 'GET', path: '/unknown' });
      assert.equal(notFound.status, 404);
    } finally {
      await srv.close();
    }
  });

  it('allows loopback origins and rejects nonlocal or spoofed origins with 403', async () => {
    const srv = await startTestServer();
    try {
      for (const okOrigin of ['http://127.0.0.1:5173', 'http://localhost:4173', 'http://[::1]:5173']) {
        const res = await rawRequest({
          port: srv.port,
          method: 'OPTIONS',
          path: '/tenders/trace',
          headers: { Origin: okOrigin },
        });
        assert.equal(res.status, 204, `Expected 204 for ${okOrigin}`);
        assert.equal(res.headers['access-control-allow-origin'], okOrigin);
      }

      const badOrigins = [
        'https://evil.example',
        'http://127.0.0.1.evil.example',
        'http://localhost:5173/path',
        'http://user@127.0.0.1:5173',
        'null',
        'file://',
        '',
      ];
      for (const badOrigin of badOrigins) {
        const res = await rawRequest({
          port: srv.port,
          method: 'GET',
          path: '/health',
          headers: { Origin: badOrigin },
        });
        assert.equal(res.status, 403, `Expected 403 for origin "${badOrigin}"`);
        assert.equal(res.headers['access-control-allow-origin'], undefined);
      }
    } finally {
      await srv.close();
    }
  });

  it('rejects non-JSON Content-Type, malformed JSON, invalid UTF-8, and >2MB bodies', async () => {
    const srv = await startTestServer();
    try {
      const noCt = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        body: '{}',
      });
      assert.equal(noCt.status, 415);

      const formCt = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'a=1',
      });
      assert.equal(formCt.status, 415);

      const textCt = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'text/plain' },
        body: '{}',
      });
      assert.equal(textCt.status, 415);

      const empty = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json' },
        body: '',
      });
      assert.equal(empty.status, 400);

      const badJson = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: '{not-json',
      });
      assert.equal(badJson.status, 400);

      const invalidUtf8 = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json' },
        body: Buffer.from([0x7b, 0xff, 0x7d]),
      });
      assert.equal(invalidUtf8.status, 400);

      const arrayBody = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json' },
        body: '[]',
      });
      assert.equal(arrayBody.status, 400);

      const tooLarge = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pad: 'a'.repeat(2 * 1024 * 1024 + 100) }),
      });
      assert.equal(tooLarge.status, 413);
    } finally {
      await srv.close();
    }
  });

  it('rejects malformed documents, non-boolean opt-ins, fake external evidence, and excess bounds', async () => {
    const srv = await startTestServer();
    try {
      const post = (payload: unknown) =>
        rawRequest({
          port: srv.port,
          method: 'POST',
          path: '/tenders/trace',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

      const base = buildFrontendPayload('eu-solar-microgrid');

      // Non-boolean opt-ins
      assert.equal((await post({ ...base, useNebius: 'true' })).status, 400);
      assert.equal((await post({ ...base, lookupStandards: 1 })).status, 400);
      assert.equal((await post({ ...base, useOfflineSampleFixtures: 'yes' })).status, 400);

      // Malformed baseline and addenda
      assert.equal((await post({ ...base, baseline: { ...base.baseline, kind: 'addendum' } })).status, 400);
      assert.equal((await post({ ...base, baseline: { ...base.baseline, addendumSeq: 1 } })).status, 400);
      assert.equal((await post({ ...base, baseline: { ...base.baseline, text: 123 } })).status, 400);
      assert.equal(
        (await post({ ...base, addenda: [{ ...base.addenda[0]!, addendumSeq: 0 }] })).status,
        400,
      );
      assert.equal(
        (await post({ ...base, addenda: [{ ...base.addenda[0]!, id: base.baseline.id }] })).status,
        400,
      );
      assert.equal(
        (
          await post({
            ...base,
            addenda: [
              base.addenda[0]!,
              { ...base.addenda[1]!, addendumSeq: base.addenda[0]!.addendumSeq },
            ],
          })
        ).status,
        400,
      );

      // Fake external evidence
      assert.equal((await post({ ...base, externalAiFindings: [] })).status, 400);
      assert.equal(
        (
          await post({
            ...base,
            useOfflineSampleFixtures: false,
            externalStandards: getCaseById('eu-solar-microgrid').offlineStandardFixtures,
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await post({
            ...base,
            useOfflineSampleFixtures: true,
            externalStandards: [
              {
                ...getCaseById('eu-solar-microgrid').offlineStandardFixtures[0]!,
                status: 'verified_live',
                provider: 'tavily',
              },
            ],
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await post({
            ...base,
            useOfflineSampleFixtures: true,
            externalStandards: [
              {
                ...getCaseById('eu-solar-microgrid').offlineStandardFixtures[0]!,
                url: 'javascript:alert(1)',
              },
            ],
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await post({
            ...base,
            useOfflineSampleFixtures: true,
            externalStandards: [
              {
                ...getCaseById('eu-solar-microgrid').offlineStandardFixtures[0]!,
                injected: true,
              },
            ],
          })
        ).status,
        400,
      );

      // Bounds and invalid enums
      assert.equal((await post({ ...base, targetMarginBps: 9500 })).status, 400);
      assert.equal((await post({ ...base, currency: 'GBP' })).status, 400);
      assert.equal((await post({ ...base, jurisdiction: 'UK' })).status, 400);

      // Too many addenda (>25)
      const manyAddenda = Array.from({ length: 26 }, (_, i) => ({
        id: `many-${i + 1}`,
        kind: 'addendum' as const,
        addendumSeq: i + 1,
        title: `Add ${i + 1}`,
        reference: `R-${i + 1}`,
        issuedDate: '2027-02-01',
        text: `[C-1.1] (amends C-1.1) Edit ${i + 1}.`,
      }));
      assert.equal((await post({ ...base, addenda: manyAddenda })).status, 400);

      // Too many BoQ rows (>500)
      const header = 'line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent';
      const rows = Array.from({ length: 501 }, (_, i) => `L-${i},C-1.1,Item ${i},unit,1,10.00,12.00,0`);
      assert.equal((await post({ ...base, boqCsv: [header, ...rows].join('\n') })).status, 400);

      // Invalid lineAdjustments and reviewDecisions types
      assert.equal(
        (await post({ ...base, lineAdjustments: { 'BOQ-101': { excludeImpact: 'true' } } })).status,
        400,
      );
      assert.equal(
        (
          await post({
            ...base,
            reviewDecisions: {
              'F-C-1.1': {
                findingId: 'WRONG-KEY',
                status: 'accepted',
                note: '',
                decidedAt: '',
              },
            },
          })
        ).status,
        400,
      );

      // Prototype pollution key
      assert.equal(
        (await post({ ...base, reviewDecisions: JSON.parse('{"__proto__":{"findingId":"__proto__","status":"accepted","note":"","decidedAt":""}}') })).status,
        400,
      );
    } finally {
      await srv.close();
    }
  });

  it('handles blank or missing keys safely in direct adapter calls', async () => {
    const def = getCaseById('eu-solar-microgrid');
    const neb = await analyzeWithNebiusTokenFactory(def.baseline, def.addenda, ['BOQ-101'], {
      apiKey: '   ',
    });
    assert.equal(neb.status, 'skipped_missing_key');
    assert.equal(neb.findings.length, 0);

    const tav = await groundStandardsWithTavily([{ code: 'ISO 9001', clauseIds: ['C-2.1'] }], {
      apiKey: '',
    });
    assert.equal(tav.status, 'skipped_missing_key');
    assert.equal(tav.standardsVerified, 0);
    assert.equal(tav.standardsRetrieved, 0);
    assert.equal(tav.evidence[0]?.status, 'external_unverified');
  });

  it('accepts exact frontend request payloads for all 3 demos with and without offline fixtures', async () => {
    const srv = await startTestServer();
    try {
      for (const caseId of ['eu-solar-microgrid', 'us-water-telemetry', 'eu-hospital-hvac']) {
        for (const fixtures of [false, true]) {
          const payload = buildFrontendPayload(caseId, fixtures);
          const res = await rawRequest({
            port: srv.port,
            method: 'POST',
            path: '/tenders/trace',
            headers: {
              'Content-Type': 'application/json',
              Origin: 'http://127.0.0.1:5173',
            },
            body: JSON.stringify(payload),
          });
          assert.equal(res.status, 200, `${caseId} fixtures=${fixtures}: ${res.body}`);
          const data = JSON.parse(res.body) as TraceResult;
          assert.equal(data.integration.engineMode, 'server-deterministic');
          assert.equal(data.spanValidation.invalidSpans, 0);
          assert.equal(data.summary.externalVerifiedCount, 0);
        }
      }
    } finally {
      await srv.close();
    }
  });

  it('gracefully skips missing keys on opt-in server trace', async () => {
    const srv = await startTestServer();
    try {
      const payload = {
        ...buildFrontendPayload('eu-solar-microgrid'),
        useNebius: true,
        lookupStandards: true,
      };
      const res = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 200);
      const data = JSON.parse(res.body) as TraceResult;
      assert.equal(data.integration.nebius.status, 'skipped_missing_key');
      assert.equal(data.integration.tavily.status, 'skipped_missing_key');
      assert.equal(data.integration.tavily.standardsVerified, 0);
      assert.equal(data.integration.engineMode, 'server-deterministic');
      assert.equal(data.summary.externalVerifiedCount, 0);
    } finally {
      await srv.close();
    }
  });

  it('integrates synthetic Nebius and Tavily adapters end-to-end without claiming search snippets are verified', async () => {
    const def = getCaseById('eu-solar-microgrid');
    const seenAuthHeaders: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      assert.equal(init?.redirect, 'error');
      const headers = new Headers(init?.headers);
      seenAuthHeaders.push(headers.get('authorization') ?? '');

      if (url.includes('tavily')) {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        assert.equal(body['api_key'], undefined, 'Tavily API key must not be in request body');
        return new Response(
          JSON.stringify({
            results: [
              {
                title: 'EN 62446-1 amendment summary',
                url: 'https://standards.example/en-62446-1',
                content: 'Retrieved snippet describing amendment A1.',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(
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
                      summary: 'Reel drum confirmation required.',
                      confidence: 0.88,
                      suggested_line_ids: ['BOQ-101'],
                    },
                    {
                      clause_id: 'C-9.2',
                      document_id: 'add1-eu-solar',
                      addendum_seq: 1,
                      change_type: 'text_amendment',
                      old_quote: '',
                      new_quote: 'Hallucinated quote absent from source.',
                      summary: 'Should be quarantined.',
                      confidence: 0.95,
                      suggested_line_ids: ['BOQ-101'],
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const srv = await startTestServer({
      nebiusApiKey: 'test-nebius-key',
      tavilyApiKey: 'test-tavily-key',
      modelRatesJson: SYNTHETIC_TEST_RATES_JSON,
      tavilyUsdPerRequest: SYNTHETIC_TEST_TAVILY_RATE,
      budget: {
        nebiusMaxRequests: 4,
        nebiusMaxTokensBudget: 60_000,
        nebiusMaxOutputTokens: 900,
        tavilyMaxRequests: 10,
      },
      fetchImpl: mockFetch,
    });
    try {
      const payload = {
        ...buildFrontendPayload(def.id),
        useNebius: true,
        lookupStandards: true,
      };
      const res = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 200);
      const data = JSON.parse(res.body) as TraceResult;
      assert.ok(seenAuthHeaders.includes('Bearer test-nebius-key'));
      assert.ok(seenAuthHeaders.includes('Bearer test-tavily-key'));
      assert.equal(data.integration.nebius.status, 'partial_review');
      assert.equal(data.integration.nebius.findingsAccepted, 1);
      assert.equal(data.integration.nebius.findingsQuarantined, 1);
      assert.equal(data.integration.tavily.status, 'partial_unverified');
      assert.equal(data.integration.tavily.standardsVerified, 0);
      assert.ok((data.integration.tavily.standardsRetrieved ?? 0) >= 1);
      assert.equal(data.summary.externalVerifiedCount, 0);
      assert.ok(data.standards.every((s) => s.status === 'retrieved_unverified'));
    } finally {
      await srv.close();
    }
  });
});

describe('synthetic Tavily and Nebius adapter safety', () => {
  it('Tavily uses Bearer header, rejects redirects, drops unsafe URLs, and redacts secrets', async () => {
    const redirectRes = await groundStandardsWithTavily(
      [{ code: 'ISO 9001', clauseIds: ['C-2.1'] }],
      {
        apiKey: 'secret-tav-key',
        durableLedger: makeEnabledDurableLedger(),
        fetchImpl: async () => new Response('', { status: 302, headers: { Location: 'https://evil.example' } }),
      },
    );
    assert.equal(redirectRes.status, 'error');
    assert.equal(redirectRes.standardsVerified, 0);
    assert.equal(redirectRes.standardsRetrieved, 0);
    assert.match(redirectRes.evidence[0]?.snippet ?? '', /redirect/i);

    const xssUrlRes = await groundStandardsWithTavily(
      [{ code: 'ISO 9001', clauseIds: ['C-2.1'] }],
      {
        apiKey: 'secret-tav-key',
        durableLedger: makeEnabledDurableLedger(),
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              results: [{ title: 'Bad', url: 'javascript:alert(1)', content: 'Snippet' }],
            }),
            { status: 200 },
          ),
      },
    );
    assert.equal(xssUrlRes.standardsRetrieved, 0);
    assert.equal(xssUrlRes.evidence[0]?.status, 'external_unverified');
    assert.equal(xssUrlRes.evidence[0]?.url, null);

    const errRes = await groundStandardsWithTavily(
      [{ code: 'ISO 9001', clauseIds: ['C-2.1'] }],
      {
        apiKey: 'secret-tav-key',
        durableLedger: makeEnabledDurableLedger(),
        fetchImpl: async () => {
          throw new Error('upstream leaked secret-tav-key');
        },
      },
    );
    assert.doesNotMatch(errRes.evidence[0]?.snippet ?? '', /secret-tav-key/);
    assert.match(errRes.evidence[0]?.snippet ?? '', /\[REDACTED\]/);

    const badEndpoint = await groundStandardsWithTavily(
      [{ code: 'ISO 9001', clauseIds: ['C-2.1'] }],
      { apiKey: 'secret-tav-key', endpointUrl: 'http://remote.example/search', durableLedger: makeEnabledDurableLedger() },
    );
    assert.equal(badEndpoint.status, 'error');
  });

  it('Nebius selects reasoning tier for >=2 addenda, retries invalid JSON once, rejects redirects, and redacts secrets', async () => {
    const def = getCaseById('eu-solar-microgrid');
    let calls = 0;
    const retryRes = await analyzeWithNebiusTokenFactory(
      def.baseline,
      def.addenda,
      ['BOQ-101'],
      {
        apiKey: 'secret-neb-key',
        durableLedger: makeEnabledDurableLedger(),
        fetchImpl: async (_url, init) => {
          calls += 1;
          assert.equal(init?.redirect, 'error');
          const reqBody = JSON.parse(String(init?.body)) as { model: string; max_tokens: number };
          assert.match(reqBody.model, /DeepSeek-R1/);
          assert.equal(reqBody.max_tokens, 1200);
          if (calls === 1) {
            return new Response(
              JSON.stringify({ choices: [{ message: { content: 'not json at all' } }] }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: '```json\n{"findings":[{"clause_id":"C-1.1","document_id":"add1-eu-solar","addendum_seq":null,"change_type":"unit_flip","old_quote":"per meter","new_quote":"per 50m roll","summary":"Unit flip","confidence":0.95,"suggested_line_ids":["BOQ-101"]},{"clause_id":"","document_id":"add1-eu-solar","new_quote":"per 50m roll","summary":"Blank id"}]}\n```',
                  },
                },
              ],
            }),
            { status: 200 },
          );
        },
      },
    );
    assert.equal(calls, 2);
    assert.equal(retryRes.retriesUsed, 1);
    assert.equal(retryRes.status, 'partial_review');
    assert.equal(retryRes.findingsAccepted, 1);
    assert.equal(retryRes.findingsQuarantined, 1);
    assert.equal(retryRes.findings[0]?.addendumSeq, 1);

    let redirectCalls = 0;
    const redirectRes = await analyzeWithNebiusTokenFactory(
      def.baseline,
      [def.addenda[0]!],
      ['BOQ-101'],
      {
        apiKey: 'secret-neb-key',
        durableLedger: makeEnabledDurableLedger(),
        fetchImpl: async () => {
          redirectCalls += 1;
          return new Response('', { status: 302, headers: { Location: 'https://evil.example' } });
        },
      },
    );
    assert.equal(redirectCalls, 1);
    assert.equal(redirectRes.retriesUsed, 0);
    assert.equal(redirectRes.status, 'error');
    assert.match(redirectRes.message, /redirect/i);

    const secretErr = await analyzeWithNebiusTokenFactory(
      def.baseline,
      [def.addenda[0]!],
      ['BOQ-101'],
      {
        apiKey: 'secret-neb-key',
        durableLedger: makeEnabledDurableLedger(),
        fetchImpl: async () => {
          throw new Error('boom secret-neb-key');
        },
      },
    );
    assert.doesNotMatch(secretErr.message, /secret-neb-key/);
    assert.match(secretErr.message, /\[REDACTED\]/);

    const badBase = await analyzeWithNebiusTokenFactory(
      def.baseline,
      [def.addenda[0]!],
      ['BOQ-101'],
      { apiKey: 'secret-neb-key', baseUrl: 'http://remote.example/v1', durableLedger: makeEnabledDurableLedger() },
    );
    assert.equal(badBase.status, 'error');

    const badOldQuoteRes = await analyzeWithNebiusTokenFactory(
      def.baseline,
      [def.addenda[0]!],
      ['BOQ-101'],
      {
        apiKey: 'secret-neb-key',
        durableLedger: makeEnabledDurableLedger(),
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      findings: [
                        {
                          clause_id: 'C-1.1',
                          document_id: 'add1-eu-solar',
                          addendum_seq: 1,
                          change_type: 'unit_flip',
                          old_quote: 'fabricated baseline quote not present',
                          new_quote: 'per 50m roll',
                          summary: 'Bad baseline quote',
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
      },
    );
    assert.equal(badOldQuoteRes.status, 'partial_review');
    assert.equal(badOldQuoteRes.findingsAccepted, 0);
    assert.equal(badOldQuoteRes.findingsQuarantined, 1);
  });

  it('rejects loopback server URLs containing HTTPS, credentials, paths, query strings, or fragments', () => {
    assert.equal(isAllowedLoopbackServerUrl('http://127.0.0.1:8787'), true);
    assert.equal(isAllowedLoopbackServerUrl('http://localhost:8787/'), true);
    assert.equal(isAllowedLoopbackServerUrl('https://127.0.0.1:8787'), false);
    assert.equal(isAllowedLoopbackServerUrl('http://user:pass@127.0.0.1:8787'), false);
    assert.equal(isAllowedLoopbackServerUrl('http://127.0.0.1:8787/api'), false);
    assert.equal(isAllowedLoopbackServerUrl('http://127.0.0.1:8787?foo=1'), false);
    assert.equal(isAllowedLoopbackServerUrl('http://127.0.0.1:8787?'), false);
    assert.equal(isAllowedLoopbackServerUrl('http://127.0.0.1:8787#frag'), false);
    assert.equal(isAllowedLoopbackServerUrl('http://127.0.0.1:8787#'), false);
  });
});

describe('fail-closed budget caps, shared payload reuse, retries, and concurrency', () => {
  it('blocks all outbound traffic under default zero caps even when keys are configured', async () => {
    let fetchCalls = 0;
    const srv = await startTestServer({
      nebiusApiKey: 'live-like-neb-key',
      tavilyApiKey: 'live-like-tav-key',
      fetchImpl: async () => {
        fetchCalls += 1;
        throw new Error('Should never invoke fetch under default zero caps');
      },
    });
    try {
      const payload = {
        ...buildFrontendPayload('eu-solar-microgrid'),
        useNebius: true,
        lookupStandards: true,
      };
      const res = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 200);
      assert.equal(fetchCalls, 0);
      const data = JSON.parse(res.body) as TraceResult;
      assert.equal(data.integration.nebius.status, 'blocked_budget');
      assert.equal(data.integration.tavily.status, 'blocked_budget');
      assert.equal(data.integration.engineMode, 'server-deterministic');
      assert.ok(data.integration.providerTrace);
      assert.equal(data.integration.providerTrace.totals.outboundAttempts, 0);
      assert.ok(data.integration.providerTrace.totals.blockedAttempts >= 2);
      assert.ok(data.integration.providerTrace.attempts.every((a) => a.outboundAttempted === false));
      assert.ok(data.integration.providerTrace.attempts.every((a) => a.httpStatus === null));
      assert.doesNotMatch(res.body, /live-like-neb-key|live-like-tav-key/);
    } finally {
      await srv.close();
    }
  });

  it('fails closed with zero traffic on malformed budgets (NaN, negative, float, string, excess)', async () => {
    const badConfigs = [
      { nebiusMaxRequests: NaN, nebiusMaxTokensBudget: 20_000, tavilyMaxRequests: 5 },
      { nebiusMaxRequests: -1, nebiusMaxTokensBudget: 20_000, tavilyMaxRequests: 5 },
      { nebiusMaxRequests: 1.5, nebiusMaxTokensBudget: 20_000, tavilyMaxRequests: 5 },
      { nebiusMaxRequests: 'two', nebiusMaxTokensBudget: 20_000, tavilyMaxRequests: 5 },
      { nebiusMaxRequests: 1, nebiusMaxTokensBudget: Infinity, tavilyMaxRequests: 5 },
      { nebiusMaxRequests: 1, nebiusMaxTokensBudget: 999_999_999, tavilyMaxRequests: 5 },
      { nebiusMaxRequests: 1, nebiusMaxTokensBudget: 20_000, nebiusMaxOutputTokens: 0, tavilyMaxRequests: 5 },
      { nebiusMaxRequests: 1, nebiusMaxTokensBudget: 20_000, tavilyMaxRequests: '' },
    ];

    for (const budget of badConfigs) {
      let fetchCalls = 0;
      const srv = await startTestServer({
        nebiusApiKey: 'neb-key',
        tavilyApiKey: 'tav-key',
        budget,
        fetchImpl: async () => {
          fetchCalls += 1;
          return new Response('{}', { status: 200 });
        },
      });
      try {
        const healthRes = await rawRequest({ port: srv.port, method: 'GET', path: '/health' });
        const health = JSON.parse(healthRes.body) as {
          budget: { valid: boolean; errors: string[]; configured: { nebiusMaxRequests: number; tavilyMaxRequests: number } };
        };
        assert.equal(health.budget.valid, false);
        assert.ok(health.budget.errors.length >= 1);
        assert.equal(health.budget.configured.nebiusMaxRequests, 0);
        assert.equal(health.budget.configured.tavilyMaxRequests, 0);

        const traceRes = await rawRequest({
          port: srv.port,
          method: 'POST',
          path: '/tenders/trace',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildFrontendPayload('eu-solar-microgrid'),
            useNebius: true,
            lookupStandards: true,
          }),
        });
        assert.equal(traceRes.status, 200);
        assert.equal(fetchCalls, 0);
        const trace = JSON.parse(traceRes.body) as TraceResult;
        assert.equal(trace.integration.nebius.status, 'blocked_budget');
        assert.equal(trace.integration.tavily.status, 'blocked_budget');
        assert.ok(
          trace.integration.providerTrace?.attempts.every((a) => a.outcome === 'blocked_invalid_budget'),
        );
      } finally {
        await srv.close();
      }
    }
  });

  it('reuses exact shared payload builders, enforces max_tokens, and records actual usage in trace', async () => {
    const def = getCaseById('eu-solar-microgrid');
    const boqLineIds = parseBoqCsv(def.boqCsv).lines.map((l) => l.lineId);
    const expectedNebiusBody = buildNebiusChatRequestBody({
      baseline: def.baseline,
      addenda: def.addenda,
      boqLineIds,
      model: DEFAULT_NEBIUS_REASONING_MODEL,
      tier: selectNebiusModelTier(def.addenda.length),
      maxOutputTokens: 777,
      isRetry: false,
    });

    let seenNebiusBody: unknown = null;
    const seenTavilyBodies: unknown[] = [];

    const srv = await startTestServer({
      nebiusApiKey: 'test-neb-secret',
      tavilyApiKey: 'test-tav-secret',
      modelRatesJson: SYNTHETIC_TEST_RATES_JSON,
      tavilyUsdPerRequest: SYNTHETIC_TEST_TAVILY_RATE,
      budget: {
        nebiusMaxRequests: 2,
        nebiusMaxTokensBudget: 40_000,
        nebiusMaxOutputTokens: 777,
        tavilyMaxRequests: 1,
      },
      fetchImpl: async (input, init) => {
        const url = String(input);
        const parsedBody = JSON.parse(String(init?.body)) as unknown;
        if (url.includes('tavily')) {
          seenTavilyBodies.push(parsedBody);
          return new Response(
            JSON.stringify({
              results: [
                {
                  title: 'Standard snippet',
                  url: 'https://standards.example/doc',
                  content: 'Snippet content for verification check.',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        seenNebiusBody = parsedBody;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({ findings: [] }),
                },
              },
            ],
            usage: { prompt_tokens: 410, completion_tokens: 55, total_tokens: 465 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    try {
      const res = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...buildFrontendPayload(def.id),
          useNebius: true,
          lookupStandards: true,
        }),
      });
      assert.equal(res.status, 200);
      assert.deepEqual(seenNebiusBody, expectedNebiusBody);
      assert.equal(seenTavilyBodies.length, 1);

      const data = JSON.parse(res.body) as TraceResult;
      const firstStdCode = data.standards[0]!.code;
      assert.deepEqual(seenTavilyBodies[0], buildTavilySearchRequestBody(firstStdCode));

      const pt = data.integration.providerTrace!;
      assert.equal(pt.totals.nebiusOutboundAttempts, 1);
      assert.equal(pt.totals.tavilyOutboundAttempts, 1);
      assert.ok(pt.totals.blockedAttempts >= 1, 'Expected remaining standards beyond cap 1 to be blocked');
      assert.equal(pt.totals.reportedTokensThisTrace, 465);
      const nebAttempt = pt.attempts.find((a) => a.provider === 'nebius')!;
      assert.equal(nebAttempt.outboundAttempted, true);
      assert.equal(nebAttempt.httpStatus, 200);
      assert.equal(nebAttempt.maxOutputTokens, 777);
      assert.deepEqual(nebAttempt.reportedUsage, {
        promptTokens: 410,
        completionTokens: 55,
        totalTokens: 465,
      });
      assert.equal(nebAttempt.committedTokens, nebAttempt.reservedTokens);
      assert.doesNotMatch(res.body, /test-neb-secret|test-tav-secret/);
    } finally {
      await srv.close();
    }
  });

  it('blocks Nebius retry attempt when request cap or token cap covers attempt 1 only', async () => {
    const def = getCaseById('eu-solar-microgrid');
    let reqCapCalls = 0;
    const reqCapRes = await analyzeWithNebiusTokenFactory(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
      apiKey: 'retry-cap-key',
      durableLedger: makeEnabledDurableLedger({ nebiusMaxRequests: 1, nebiusMaxTokensBudget: 40_000 }),
      fetchImpl: async () => {
        reqCapCalls += 1;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'invalid json' } }] }),
          { status: 200 },
        );
      },
    });
    assert.equal(reqCapCalls, 1);
    assert.equal(reqCapRes.retriesUsed, 0);
    assert.equal(reqCapRes.trace.length, 2);
    assert.equal(reqCapRes.trace[0]?.outboundAttempted, true);
    assert.equal(reqCapRes.trace[1]?.outboundAttempted, false);
    assert.equal(reqCapRes.trace[1]?.outcome, 'blocked_request_limit');

    const attempt1Body = buildNebiusChatRequestBody({
      baseline: def.baseline,
      addenda: [def.addenda[0]!],
      boqLineIds: ['BOQ-101'],
      model: DEFAULT_NEBIUS_FAST_MODEL,
      tier: 'fast',
      maxOutputTokens: 512,
      isRetry: false,
    });
    const est1 = estimateNebiusPayloadTokens(attempt1Body).totalReservedTokens;

    let tokCapCalls = 0;
    const tokCapRes = await analyzeWithNebiusTokenFactory(def.baseline, [def.addenda[0]!], ['BOQ-101'], {
      apiKey: 'retry-tok-key',
      durableLedger: makeEnabledDurableLedger({
        nebiusMaxRequests: 4,
        nebiusMaxOutputTokens: 512,
        nebiusMaxTokensBudget: est1 + 10,
      }),
      fetchImpl: async () => {
        tokCapCalls += 1;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'invalid json' } }] }),
          { status: 200 },
        );
      },
    });
    assert.equal(tokCapCalls, 1);
    assert.equal(tokCapRes.retriesUsed, 0);
    assert.equal(tokCapRes.trace[1]?.outboundAttempted, false);
    assert.equal(tokCapRes.trace[1]?.outcome, 'blocked_token_budget');
  });

  it('protects concurrent HTTP requests atomically against overspending request or token caps', async () => {
    let inFlight = 0;
    let peakCalls = 0;
    let totalCalls = 0;

    const srv = await startTestServer({
      nebiusApiKey: 'conc-neb-key',
      modelRatesJson: SYNTHETIC_TEST_RATES_JSON,
      budget: {
        nebiusMaxRequests: 2,
        nebiusMaxTokensBudget: 100_000,
        nebiusMaxOutputTokens: 500,
        tavilyMaxRequests: 0,
      },
      fetchImpl: async () => {
        totalCalls += 1;
        inFlight += 1;
        peakCalls = Math.max(peakCalls, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 40));
        inFlight -= 1;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify({ findings: [] }) } }] }),
          { status: 200 },
        );
      },
    });
    try {
      const payload = JSON.stringify({
        ...buildFrontendPayload('eu-solar-microgrid'),
        useNebius: true,
        lookupStandards: false,
      });
      const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
          rawRequest({
            port: srv.port,
            method: 'POST',
            path: '/tenders/trace',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
          }),
        ),
      );
      assert.equal(totalCalls, 2);
      assert.ok(peakCalls <= 2);
      const parsed = responses.map((r) => JSON.parse(r.body) as TraceResult);
      const okCount = parsed.filter((d) => d.integration.nebius.status === 'ok').length;
      const blockedCount = parsed.filter((d) => d.integration.nebius.status === 'blocked_budget').length;
      assert.equal(okCount, 2);
      assert.equal(blockedCount, 3);
      assert.doesNotMatch(responses.map((r) => r.body).join('\n'), /conc-neb-key/);
    } finally {
      await srv.close();
    }
  });
});

describe('F5 API schedule parity, sanitized /health endpoints, blank config, and invalid_response classification', () => {
  it('parses JSON schedules on POST /tenders/trace, passes boqLineIds to Nebius, and enforces >500-row HTTP 400', async () => {
    const def = getCaseById('eu-solar-microgrid');
    let seenBoqLineIds: string[] = [];

    const srv = await startTestServer({
      nebiusApiKey: 'json-parity-key',
      modelRatesJson: SYNTHETIC_TEST_RATES_JSON,
      budget: {
        nebiusMaxRequests: 2,
        nebiusMaxTokensBudget: 40_000,
        nebiusMaxOutputTokens: 500,
        tavilyMaxRequests: 0,
      },
      fetchImpl: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
        const userPayload = JSON.parse(body.messages[1]!.content) as { boqLineIds: string[] };
        seenBoqLineIds = userPayload.boqLineIds;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify({ findings: [] }) } }] }),
          { status: 200 },
        );
      },
    });
    try {
      const jsonSchedule = JSON.stringify({
        partidas: [
          {
            codigo: 'JS-101',
            clausula: 'C-1.1',
            descripcion: 'Cable solar',
            unidad: 'm',
            cantidad: '100',
            coste_unitario: '10,00 €',
            precio_unitario: '15,00 €',
            iva: '21%',
          },
          {
            codigo: 'JS-102',
            clausula: 'C-1.2',
            descripcion: 'Conector',
            unidad: 'ud',
            cantidad: 10,
            coste_unitario: 5,
            precio_unitario: 8,
            iva: 21,
          },
        ],
      });
      const okRes = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...buildFrontendPayload(def.id),
          boqCsv: jsonSchedule,
          useNebius: true,
        }),
      });
      assert.equal(okRes.status, 200);
      assert.deepEqual(seenBoqLineIds, ['JS-101', 'JS-102']);

      const tooManyJson = JSON.stringify(
        Array.from({ length: 501 }, (_, i) => ({
          line_id: `J-${i}`,
          clause_ref: 'C-1.1',
          description: `Item ${i}`,
          unit: 'unit',
          quantity: 1,
          unit_cost: 10,
          unit_price: 12,
        })),
      );
      const tooManyRes = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...buildFrontendPayload(def.id),
          boqCsv: tooManyJson,
          useNebius: false,
        }),
      });
      assert.equal(tooManyRes.status, 400);
      assert.match(tooManyRes.body, /500 rows/);
    } finally {
      await srv.close();
    }
  });

  it('blocks provider dispatch with HTTP 400 on malformed or partial CSV/JSON schedules with zero fetch calls', async () => {
    const def = getCaseById('eu-solar-microgrid');
    let fetchCalls = 0;

    const srv = await startTestServer({
      nebiusApiKey: 'block-bad-sched-key',
      tavilyApiKey: 'block-bad-sched-tav',
      budget: {
        nebiusMaxRequests: 4,
        nebiusMaxTokensBudget: 40_000,
        nebiusMaxOutputTokens: 500,
        tavilyMaxRequests: 4,
      },
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response('{}', { status: 200 });
      },
    });
    try {
      const partialCsv =
        'line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent\n' +
        'L-1,C-1.1,Valid row,unit,1,10.00,12.00,0\n' +
        'L-2,C-1.2,Bad row,unit,not-a-number,10.00,12.00,0';
      const malformedJson = '{"partidas": [';

      for (const badSchedule of [partialCsv, malformedJson, '']) {
        const res = await rawRequest({
          port: srv.port,
          method: 'POST',
          path: '/tenders/trace',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...buildFrontendPayload(def.id),
            boqCsv: badSchedule,
            useNebius: true,
            lookupStandards: true,
          }),
        });
        assert.equal(res.status, 400);
        assert.match(res.body, /Cannot dispatch provider calls/i);
      }

      // Deterministic-only requests still return structured csvErrors.
      const detRes = await rawRequest({
        port: srv.port,
        method: 'POST',
        path: '/tenders/trace',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...buildFrontendPayload(def.id),
          boqCsv: partialCsv,
          useNebius: false,
          lookupStandards: false,
        }),
      });
      assert.equal(detRes.status, 200);
      const detData = JSON.parse(detRes.body) as TraceResult;
      assert.ok(detData.csvErrors.length >= 1);
      assert.equal(fetchCalls, 0);
    } finally {
      await srv.close();
    }
  });

  it('reports sanitized configured endpoints in /health, handles blank config strings, and redacts secrets', async () => {
    const customSrv = await startTestServer({
      nebiusBaseUrl: 'https://custom-nebius.example/v1',
      tavilyEndpointUrl: 'https://custom-tavily.example/search',
      nebiusFastModel: 'custom/fast',
      nebiusReasoningModel: 'custom/reasoning',
    });
    try {
      const res = await rawRequest({ port: customSrv.port, method: 'GET', path: '/health' });
      const data = JSON.parse(res.body) as {
        nebiusBaseUrl: string;
        tavilyEndpointUrl: string;
        configuredModelFast: string;
        configuredModelReasoning: string;
        adapters: { token_factory: { endpointAllowed: boolean } };
      };
      assert.equal(data.nebiusBaseUrl, REDACTED_ENDPOINT_LABEL);
      assert.equal(data.tavilyEndpointUrl, REDACTED_ENDPOINT_LABEL);
      assert.equal(data.adapters.token_factory.endpointAllowed, false);
      assert.equal(data.configuredModelFast, 'custom/fast');
      assert.equal(data.configuredModelReasoning, 'custom/reasoning');
    } finally {
      await customSrv.close();
    }

    const secretSrv = await startTestServer({
      nebiusBaseUrl: 'https://user:topsecret@custom-nebius.example/v1',
      tavilyEndpointUrl: 'https://custom-tavily.example/search?api_key=leakme',
    });
    try {
      const res = await rawRequest({ port: secretSrv.port, method: 'GET', path: '/health' });
      assert.doesNotMatch(res.body, /topsecret|leakme/);
      const data = JSON.parse(res.body) as { nebiusBaseUrl: string; tavilyEndpointUrl: string };
      assert.equal(data.nebiusBaseUrl, REDACTED_ENDPOINT_LABEL);
      assert.equal(data.tavilyEndpointUrl, REDACTED_ENDPOINT_LABEL);
    } finally {
      await secretSrv.close();
    }

    const blankSrv = await startTestServer({
      nebiusBaseUrl: '   ',
      tavilyEndpointUrl: '',
      nebiusFastModel: '',
      nebiusReasoningModel: '   ',
    });
    try {
      const res = await rawRequest({ port: blankSrv.port, method: 'GET', path: '/health' });
      const data = JSON.parse(res.body) as {
        nebiusBaseUrl: string;
        tavilyEndpointUrl: string;
        configuredModelFast: string;
        configuredModelReasoning: string;
      };
      assert.equal(data.nebiusBaseUrl, DEFAULT_NEBIUS_BASE_URL);
      assert.equal(data.tavilyEndpointUrl, DEFAULT_TAVILY_URL);
      assert.equal(data.configuredModelFast, DEFAULT_NEBIUS_FAST_MODEL);
      assert.equal(data.configuredModelReasoning, DEFAULT_NEBIUS_REASONING_MODEL);
    } finally {
      await blankSrv.close();
    }
  });

  it('classifies HTTP 200 non-JSON responses as invalid_response and falls back on blank adapter config', async () => {
    const def = getCaseById('eu-solar-microgrid');
    let nebCalls = 0;
    const nebRes = await analyzeWithNebiusTokenFactory(
      def.baseline,
      [def.addenda[0]!],
      ['BOQ-101'],
      {
        apiKey: 'http200-badjson-key',
        baseUrl: '   ',
        fastModel: '',
        reasoningModel: '  ',
        durableLedger: makeEnabledDurableLedger(),
        fetchImpl: async (url, init) => {
          nebCalls += 1;
          assert.equal(String(url), `${DEFAULT_NEBIUS_BASE_URL}/chat/completions`);
          const parsed = JSON.parse(String(init?.body)) as { model: string };
          assert.equal(parsed.model, DEFAULT_NEBIUS_FAST_MODEL);
          return new Response('<html>not json</html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          });
        },
      },
    );
    assert.equal(nebCalls, 2);
    assert.equal(nebRes.status, 'error');
    assert.equal(nebRes.trace[0]?.outcome, 'invalid_response');
    assert.equal(nebRes.trace[1]?.outcome, 'invalid_response');
    assert.equal(nebRes.trace[0]?.httpStatus, 200);

    const tavRes = await groundStandardsWithTavily(
      [{ code: 'ISO 9001', clauseIds: ['C-1.1'] }],
      {
        apiKey: 'tav-badjson-key',
        endpointUrl: '   ',
        durableLedger: makeEnabledDurableLedger(),
        fetchImpl: async (url) => {
          assert.equal(String(url), DEFAULT_TAVILY_URL);
          return new Response('not-json', { status: 200 });
        },
      },
    );
    assert.equal(tavRes.status, 'error');
    assert.equal(tavRes.trace[0]?.outcome, 'invalid_response');
    assert.equal(tavRes.trace[0]?.httpStatus, 200);
  });

  it('caps standardsChecked at 25 when key is missing or endpoint is invalid with >25 standards', async () => {
    const manyStandards = Array.from({ length: MAX_STANDARDS_PER_REQUEST + 4 }, (_, i) => ({
      code: `ISO ${9000 + i}`,
      clauseIds: [`C-${i + 1}`],
    }));

    const missingKeyRes = await groundStandardsWithTavily(manyStandards, { apiKey: '' });
    assert.equal(missingKeyRes.status, 'skipped_missing_key');
    assert.equal(missingKeyRes.trace.length, MAX_STANDARDS_PER_REQUEST);
    assert.equal(missingKeyRes.standardsChecked, MAX_STANDARDS_PER_REQUEST);
    assert.equal(missingKeyRes.evidence.length, manyStandards.length);

    const badEndpointRes = await groundStandardsWithTavily(manyStandards, {
      apiKey: 'test-key',
      endpointUrl: 'http://remote.example/search',
      durableLedger: makeEnabledDurableLedger(),
    });
    assert.equal(badEndpointRes.status, 'error');
    assert.equal(badEndpointRes.trace.length, MAX_STANDARDS_PER_REQUEST);
    assert.equal(badEndpointRes.standardsChecked, MAX_STANDARDS_PER_REQUEST);
    assert.equal(badEndpointRes.evidence.length, manyStandards.length);
  });
});
