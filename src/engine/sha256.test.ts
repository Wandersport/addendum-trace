import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { indexDocument, locateVerifiedQuoteSpan } from './parser.ts';
import {
  lineRangeForUtf16Span,
  sha256Hex,
  sliceUnicodeSpan,
  unicodeLength,
  utf16IndexToCodePointOffset,
  verifyUnicodeSpan,
} from './sha256.ts';

function nodeSha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

describe('sha256 and Unicode citation spans', () => {
  it('matches node:crypto SHA-256 across empty, ASCII, and padding boundary lengths', () => {
    const inputs = [
      '',
      'abc',
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(63),
      'a'.repeat(64),
      'a'.repeat(65),
      'a'.repeat(119),
      'a'.repeat(120),
      'a'.repeat(128),
    ];
    for (const input of inputs) {
      assert.equal(sha256Hex(input), nodeSha256(input), `Mismatch for length ${input.length}`);
    }
  });

  it('matches node:crypto SHA-256 on accented Latin, currency symbols, CJK, and emoji', () => {
    const sample = 'València €3,500.00 | 配線工事 🚧⚡ | café naïve résumé';
    assert.equal(sha256Hex(sample), nodeSha256(sample));
  });

  it('handles astral-plane emoji surrogate pairs in code-point offsets and slicing', () => {
    const text = 'A🚧B€C⚡D';
    assert.equal(unicodeLength(text), 7);
    // UTF-16 index of 'B' is 3 because '🚧' takes 2 code units.
    assert.equal(utf16IndexToCodePointOffset(text, 3), 2);
    assert.equal(utf16IndexToCodePointOffset(text, 0), 0);
    assert.equal(utf16IndexToCodePointOffset(text, 999), 7);
    assert.equal(sliceUnicodeSpan(text, 1, 2), '🚧');
    assert.equal(sliceUnicodeSpan(text, 2, 5), 'B€C');
    assert.equal(verifyUnicodeSpan(text, 2, 5, 'B€C'), true);
    assert.equal(verifyUnicodeSpan(text, 2, 5, 'B$C'), false);
  });

  it('returns empty string for invalid span boundaries', () => {
    const text = 'Clause 1';
    assert.equal(sliceUnicodeSpan(text, -1, 2), '');
    assert.equal(sliceUnicodeSpan(text, 3, 2), '');
    assert.equal(sliceUnicodeSpan(text, 0, 99), '');
    assert.equal(sliceUnicodeSpan(text, 0.5, 2), '');
  });

  it('computes accurate line ranges for single-line, multi-line, and trailing-newline spans', () => {
    const text = 'Line 1\nLine 2\nLine 3\n';
    assert.deepEqual(lineRangeForUtf16Span(text, 0, 6), { startLine: 1, endLine: 1 });
    assert.deepEqual(lineRangeForUtf16Span(text, 0, 7), { startLine: 1, endLine: 1 });
    assert.deepEqual(lineRangeForUtf16Span(text, 7, 20), { startLine: 2, endLine: 3 });
    assert.deepEqual(lineRangeForUtf16Span(text, 0, text.length), { startLine: 1, endLine: 3 });
  });

  it('indexes clauses preceded by emoji and accented Unicode with exact verified spans', () => {
    const docText = '# 🚧 València Port Tender\r\n\r\n## Sektion €1\r\n[C-1.1] Supply café sensor at €120.50 per meter.\r\n';
    const indexed = indexDocument({
      id: 'uni-base',
      kind: 'baseline',
      addendumSeq: 0,
      title: 'Unicode Test',
      reference: 'UNI-1',
      issuedDate: '2027-01-01',
      text: docText,
    });

    assert.equal(indexed.sha256, nodeSha256(docText));
    assert.equal(indexed.digest.charCount, unicodeLength(docText));
    assert.equal(indexed.clauses.length, 1);

    const clause = indexed.clauses[0]!;
    assert.equal(clause.span.verified, true);
    assert.equal(clause.span.startLine, 4);
    assert.equal(clause.span.endLine, 4);
    assert.equal(sliceUnicodeSpan(docText, clause.span.start, clause.span.end), clause.span.quote);

    const located = locateVerifiedQuoteSpan(indexed, '€120.50 per meter', 'C-1.1');
    assert.equal(located.verified, true);
    assert.equal(sliceUnicodeSpan(docText, located.start, located.end), '€120.50 per meter');

    const missing = locateVerifiedQuoteSpan(indexed, 'nonexistent quote', 'C-1.1');
    assert.equal(missing.verified, false);
  });

  it('accepts valid provided code-point span offsets and falls back on bogus offsets', () => {
    const docText = '🚧 [C-1.1] exact quote here';
    const indexed = indexDocument({
      id: 'uni-off',
      kind: 'baseline',
      addendumSeq: 0,
      title: 'Offsets',
      reference: 'OFF-1',
      issuedDate: '2027-01-01',
      text: docText,
    });
    const quote = 'exact quote';
    const start = utf16IndexToCodePointOffset(docText, docText.indexOf(quote));
    const end = start + unicodeLength(quote);
    const verified = locateVerifiedQuoteSpan(indexed, quote, 'C-1.1', 'Test', start, end);
    assert.equal(verified.verified, true);
    assert.equal(verified.start, start);
    assert.equal(verified.end, end);

    // Wrong offsets still resolve accurately via fallback exact match.
    const fallback = locateVerifiedQuoteSpan(indexed, quote, 'C-1.1', 'Test', 0, 3);
    assert.equal(fallback.verified, true);
    assert.equal(fallback.start, start);
  });
});
