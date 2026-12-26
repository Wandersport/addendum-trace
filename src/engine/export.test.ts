import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getCaseById } from './cases.ts';
import {
  buildBidRevisionBriefPayload,
  escapeHtml,
  renderBidRevisionBriefHtml,
  renderBidRevisionBriefJson,
  sanitizeExternalUrl,
} from './export.ts';
import { traceTender } from './tracer.ts';

describe('XSS-safe export brief and URL sanitization', () => {
  it('escapes HTML special characters', () => {
    assert.equal(
      escapeHtml(`<img src=x onerror="alert('xss')">&`),
      '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;&amp;',
    );
  });

  it('allows only credential-free http/https URLs without control characters', () => {
    assert.equal(sanitizeExternalUrl('https://standards.example/en-1'), 'https://standards.example/en-1');
    assert.equal(sanitizeExternalUrl('http://127.0.0.1:8787/health'), 'http://127.0.0.1:8787/health');
    assert.equal(sanitizeExternalUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeExternalUrl('JAVA\tSCRIPT:alert(1)'), null);
    assert.equal(sanitizeExternalUrl('ht\ttps://example.com'), null);
    assert.equal(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>'), null);
    assert.equal(sanitizeExternalUrl('vbscript:msgbox(1)'), null);
    assert.equal(sanitizeExternalUrl('file:///etc/passwd'), null);
    assert.equal(sanitizeExternalUrl('//evil.example/path'), null);
    assert.equal(sanitizeExternalUrl('https://user:pass@example.com/a'), null);
    assert.equal(sanitizeExternalUrl(''), null);
    assert.equal(sanitizeExternalUrl(null), null);
  });

  it('renders XSS-safe HTML brief with strict CSP and no injected scripts', () => {
    const def = getCaseById('eu-solar-microgrid');
    const xss = `<script>alert("pwn")</script>`;
    const result = traceTender(
      {
        caseId: def.id,
        title: `Tender ${xss}`,
        buyer: `Buyer ${xss}`,
        jurisdiction: def.jurisdiction,
        referenceCode: `REF-${xss}`,
        currency: def.currency,
        baseline: {
          ...def.baseline,
          text: `${def.baseline.text}\n[C-9.1] Baseline ${xss}.`,
        },
        addenda: [
          ...def.addenda,
          {
            id: 'add-xss',
            kind: 'addendum',
            addendumSeq: 3,
            title: `XSS Add ${xss}`,
            reference: `ADD-${xss}`,
            issuedDate: '2027-02-12',
            text: `[C-9.1] (amends C-9.1) Amended <img src=x onerror=alert(1)>.`,
          },
        ],
        boqCsv: def.boqCsv.replace('Port haulage, customs, and unloading', `Port ${xss}`),
        externalStandards: [
          {
            code: 'EN 62446-1:2016/A1:2018',
            status: 'retrieved_unverified',
            title: xss,
            url: 'javascript:alert(1)',
            fetchedAt: '2027-02-12T00:00:00Z',
            snippet: `Snippet ${xss}`,
            snippetSha256: 'deadbeef',
            clauseIds: ['C-2.2'],
            provider: 'tavily',
          },
        ],
      },
      { nowIso: '2027-02-12T00:00:00Z' },
    );

    const payload = buildBidRevisionBriefPayload(
      result,
      {
        'F-C-1.1': {
          findingId: 'F-C-1.1',
          status: 'accepted',
          note: xss,
          decidedAt: '2027-02-12T00:00:00Z',
        },
      },
      '2027-02-12T00:00:00Z',
    );
    assert.equal(payload.standards.find((s) => s.code === 'EN 62446-1:2016/A1:2018')?.url, null);

    const html = renderBidRevisionBriefHtml(payload);
    assert.match(html, /Content-Security-Policy/);
    assert.match(html, /default-src 'none'/);
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /<img src=x/i);
    assert.doesNotMatch(html, /href="javascript:/i);
    assert.match(html, /&lt;script&gt;alert\(&quot;pwn&quot;\)&lt;\/script&gt;/);
    assert.match(html, /Not retrieved/);

    const parsedJson = JSON.parse(renderBidRevisionBriefJson(payload)) as typeof payload;
    assert.equal(parsedJson.schemaVersion, '1.0');
    assert.equal(parsedJson.summary.formatted.baselineCost, payload.summary.formatted.baselineCost);
    assert.equal(parsedJson.standards.find((s) => s.code === 'EN 62446-1:2016/A1:2018')?.url, null);
  });
});
