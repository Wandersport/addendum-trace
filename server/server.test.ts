import assert from 'node:assert/strict';
import http from 'node:http';
import type { Server } from 'node:http';
import { describe, it } from 'node:test';
import { getCaseById } from '../src/engine/cases.ts';
import type { TraceRequest, TraceResult } from '../src/engine/types.ts';
import { isAllowedLoopbackServerUrl } from '../src/engine/export.ts';
import { createAddendumTraceServer, type ServerConfig } from './index.ts';
import { analyzeWithNebiusTokenFactory } from './nebiusClient.ts';
import { groundStandardsWithTavily } from './tavilyClient.ts';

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

async function startTestServer(config: ServerConfig = {}): Promise<{
  server: Server;
  baseUrl: string;
  port: number;
  close: () => Promise<void>;
}> {
  const server = createAddendumTraceServer({
    nebiusApiKey: '',
    tavilyApiKey: '',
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
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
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
      };
      assert.equal(data.ok, true);
      assert.equal(data.nebiusConfigured, false);
      assert.equal(data.tavilyConfigured, false);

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
        fetchImpl: async () => {
          throw new Error('upstream leaked secret-tav-key');
        },
      },
    );
    assert.doesNotMatch(errRes.evidence[0]?.snippet ?? '', /secret-tav-key/);
    assert.match(errRes.evidence[0]?.snippet ?? '', /\[REDACTED\]/);

    const badEndpoint = await groundStandardsWithTavily(
      [{ code: 'ISO 9001', clauseIds: ['C-2.1'] }],
      { apiKey: 'secret-tav-key', endpointUrl: 'http://remote.example/search' },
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
        fetchImpl: async (_url, init) => {
          calls += 1;
          assert.equal(init?.redirect, 'error');
          const reqBody = JSON.parse(String(init?.body)) as { model: string };
          assert.match(reqBody.model, /DeepSeek-R1/);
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
      { apiKey: 'secret-neb-key', baseUrl: 'http://remote.example/v1' },
    );
    assert.equal(badBase.status, 'error');

    const badOldQuoteRes = await analyzeWithNebiusTokenFactory(
      def.baseline,
      [def.addenda[0]!],
      ['BOQ-101'],
      {
        apiKey: 'secret-neb-key',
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

  it('rejects loopback server URLs containing credentials, paths, query strings, or fragments', () => {
    assert.equal(isAllowedLoopbackServerUrl('http://127.0.0.1:8787'), true);
    assert.equal(isAllowedLoopbackServerUrl('http://localhost:8787/'), true);
    assert.equal(isAllowedLoopbackServerUrl('https://127.0.0.1:8787'), true);
    assert.equal(isAllowedLoopbackServerUrl('http://user:pass@127.0.0.1:8787'), false);
    assert.equal(isAllowedLoopbackServerUrl('http://127.0.0.1:8787/api'), false);
    assert.equal(isAllowedLoopbackServerUrl('http://127.0.0.1:8787?foo=1'), false);
    assert.equal(isAllowedLoopbackServerUrl('http://127.0.0.1:8787?'), false);
    assert.equal(isAllowedLoopbackServerUrl('http://127.0.0.1:8787#frag'), false);
    assert.equal(isAllowedLoopbackServerUrl('http://127.0.0.1:8787#'), false);
  });
});
