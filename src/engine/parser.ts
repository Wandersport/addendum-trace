import { normalizeNewlines } from './diff.ts';
import {
  lineRangeForUtf16Span,
  sha256Hex,
  utf16IndexToCodePointOffset,
  unicodeLength,
  verifyUnicodeSpan,
} from './sha256.ts';
import type { CitationSpan, DocumentDigest, TenderDocumentInput } from './types.ts';

export interface ParsedClause {
  clauseId: string;
  targetClauseId: string;
  section: string;
  text: string;
  span: CitationSpan;
  action: 'baseline' | 'amend' | 'override' | 'revert' | 'partial_revert' | 'add';
  revertedAddendumSeqs: number[];
  revertAttribute: string | null;
  isFootnote: boolean;
  isUnstructured?: boolean;
}

export interface IndexedDocument {
  input: TenderDocumentInput;
  sha256: string;
  digest: DocumentDigest;
  clauses: ParsedClause[];
}

function parseDirective(headerText: string, fallbackId: string, docKind: 'baseline' | 'addendum'): {
  targetClauseId: string;
  action: ParsedClause['action'];
  revertedAddendumSeqs: number[];
  revertAttribute: string | null;
} {
  if (docKind === 'baseline') {
    const baseRefMatch =
      /footnote\s+ref\s*:\s*([A-Z]+-\d+(?:\.\d+)?)/i.exec(headerText) ??
      /\bref\s*:\s*([A-Z]+-\d+(?:\.\d+)?)/i.exec(headerText);
    return {
      targetClauseId: baseRefMatch?.[1] ?? fallbackId,
      action: 'baseline',
      revertedAddendumSeqs: [],
      revertAttribute: null,
    };
  }

  const partialRevertMatch = /partially\s+reverts?\s+Addendum\s+(\d+)(?:\s+on\s+([A-Z]+-\d+(?:\.\d+)?))?(?:\s+regarding\s+([^;)]+))?/i.exec(headerText);
  if (partialRevertMatch) {
    return {
      targetClauseId: partialRevertMatch[2] ?? fallbackId,
      action: 'partial_revert',
      revertedAddendumSeqs: [Number(partialRevertMatch[1])],
      revertAttribute: partialRevertMatch[3]?.trim() ?? null,
    };
  }

  const revertMatch = /reverts?\s+Addendum\s+(\d+)(?:\s+on\s+([A-Z]+-\d+(?:\.\d+)?))?/i.exec(headerText);
  if (revertMatch) {
    return {
      targetClauseId: revertMatch[2] ?? fallbackId,
      action: 'revert',
      revertedAddendumSeqs: [Number(revertMatch[1])],
      revertAttribute: null,
    };
  }

  const overrideMatch = /(?:supersedes|overrides)\s+Addendum\s+(\d+)(?:\s+on\s+([A-Z]+-\d+(?:\.\d+)?))?/i.exec(headerText);
  if (overrideMatch) {
    return {
      targetClauseId: overrideMatch[2] ?? fallbackId,
      action: 'override',
      revertedAddendumSeqs: [Number(overrideMatch[1])],
      revertAttribute: null,
    };
  }

  const refMatch = /(?:amends|ref|replaces)\s*:\s*([A-Z]+-\d+(?:\.\d+)?)|(?:amends|replaces)\s+([A-Z]+-\d+(?:\.\d+)?)/i.exec(headerText);
  if (refMatch) {
    return {
      targetClauseId: refMatch[1] ?? refMatch[2] ?? fallbackId,
      action: 'amend',
      revertedAddendumSeqs: [],
      revertAttribute: null,
    };
  }

  if (/new\s+clause/i.test(headerText)) {
    return {
      targetClauseId: fallbackId,
      action: 'add',
      revertedAddendumSeqs: [],
      revertAttribute: null,
    };
  }

  return {
    targetClauseId: fallbackId,
    action: 'amend',
    revertedAddendumSeqs: [],
    revertAttribute: null,
  };
}

export function indexDocument(doc: TenderDocumentInput): IndexedDocument {
  const raw = doc.text;
  const sha256 = sha256Hex(raw);
  const clauses: ParsedClause[] = [];

  const lines: Array<{ text: string; startUtf16: number; endUtf16: number; lineNumber: number }> = [];
  let cursor = 0;
  let lineNum = 1;
  while (cursor < raw.length) {
    const nextLf = raw.indexOf('\n', cursor);
    const end = nextLf === -1 ? raw.length : nextLf;
    const rawLine = raw.slice(cursor, end);
    const trimmedCr = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    lines.push({
      text: trimmedCr,
      startUtf16: cursor,
      endUtf16: cursor + trimmedCr.length,
      lineNumber: lineNum,
    });
    if (nextLf === -1) {
      break;
    }
    cursor = nextLf + 1;
    lineNum += 1;
  }

  let currentSection = 'General Terms';
  let idx = 0;
  let unstructuredSeq = 0;

  while (idx < lines.length) {
    const line = lines[idx]!;
    const trimmed = line.text.trim();

    if (!trimmed) {
      idx += 1;
      continue;
    }

    const headingMatch = /^#{1,3}\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      currentSection = headingMatch[1]!.trim();
      idx += 1;
      continue;
    }

    const clauseMatch = /^\[([A-Z]+-\d+(?:\.\d+)?)\]\s*(?:\(([^)]*)\)\s*)?(.*)$/.exec(trimmed);
    if (clauseMatch) {
      const clauseId = clauseMatch[1]!;
      const directiveText = clauseMatch[2] ?? '';
      const firstLineLeadingTrim = line.text.length - line.text.trimStart().length;
      const bodyStartUtf16 = line.startUtf16 + firstLineLeadingTrim;

      let endIdx = idx;
      while (endIdx + 1 < lines.length) {
        const peek = lines[endIdx + 1]!;
        const peekTrimmed = peek.text.trim();
        if (!peekTrimmed || /^#{1,3}\s+/.test(peekTrimmed) || /^\[[A-Z]+-\d+(?:\.\d+)?\]/.test(peekTrimmed)) {
          break;
        }
        endIdx += 1;
      }

      const lastLine = lines[endIdx]!;
      const bodyEndUtf16 = lastLine.endUtf16;
      const quote = raw.slice(bodyStartUtf16, bodyEndUtf16);
      const start = utf16IndexToCodePointOffset(raw, bodyStartUtf16);
      const end = utf16IndexToCodePointOffset(raw, bodyEndUtf16);
      const { startLine, endLine } = lineRangeForUtf16Span(raw, bodyStartUtf16, bodyEndUtf16);
      const isFootnote = /^FN-/i.test(clauseId) || /footnote/i.test(directiveText);
      const directive = parseDirective(directiveText, clauseId, doc.kind);
      const bodyWithoutPrefix = normalizeNewlines(
        quote.replace(/^\[[A-Z]+-\d+(?:\.\d+)?\]\s*(?:\([^)]*\)\s*)?/, ''),
      ).trim();

      clauses.push({
        clauseId,
        targetClauseId: directive.targetClauseId,
        section: currentSection,
        text: bodyWithoutPrefix,
        action: directive.action,
        revertedAddendumSeqs: directive.revertedAddendumSeqs,
        revertAttribute: directive.revertAttribute,
        isFootnote,
        span: {
          documentId: doc.id,
          addendumSeq: doc.addendumSeq,
          sha256,
          section: currentSection,
          clauseId,
          startLine,
          endLine,
          start,
          end,
          quote,
          verified: verifyUnicodeSpan(raw, start, end, quote),
        },
      });

      idx = endIdx + 1;
      continue;
    }

    if (doc.kind === 'addendum') {
      const firstLineLeadingTrim = line.text.length - line.text.trimStart().length;
      const bodyStartUtf16 = line.startUtf16 + firstLineLeadingTrim;
      let endIdx = idx;
      while (endIdx + 1 < lines.length) {
        const peek = lines[endIdx + 1]!;
        const peekTrimmed = peek.text.trim();
        if (!peekTrimmed || /^#{1,3}\s+/.test(peekTrimmed) || /^\[[A-Z]+-\d+(?:\.\d+)?\]/.test(peekTrimmed)) {
          break;
        }
        endIdx += 1;
      }
      const lastLine = lines[endIdx]!;
      const bodyEndUtf16 = lastLine.endUtf16;
      const quote = raw.slice(bodyStartUtf16, bodyEndUtf16);
      const start = utf16IndexToCodePointOffset(raw, bodyStartUtf16);
      const end = utf16IndexToCodePointOffset(raw, bodyEndUtf16);
      const { startLine, endLine } = lineRangeForUtf16Span(raw, bodyStartUtf16, bodyEndUtf16);
      unstructuredSeq += 1;
      const clauseId = `FREE-${doc.addendumSeq}-${unstructuredSeq}`;

      clauses.push({
        clauseId,
        targetClauseId: clauseId,
        section: currentSection,
        text: normalizeNewlines(quote).trim(),
        action: 'add',
        revertedAddendumSeqs: [],
        revertAttribute: null,
        isFootnote: false,
        isUnstructured: true,
        span: {
          documentId: doc.id,
          addendumSeq: doc.addendumSeq,
          sha256,
          section: currentSection,
          clauseId,
          startLine,
          endLine,
          start,
          end,
          quote,
          verified: verifyUnicodeSpan(raw, start, end, quote),
        },
      });

      idx = endIdx + 1;
      continue;
    }

    idx += 1;
  }

  return {
    input: doc,
    sha256,
    digest: {
      id: doc.id,
      kind: doc.kind,
      addendumSeq: doc.addendumSeq,
      title: doc.title,
      reference: doc.reference,
      issuedDate: doc.issuedDate,
      sha256,
      charCount: unicodeLength(raw),
      lineCount: lines.length,
      clauseCount: clauses.length,
    },
    clauses,
  };
}

export function locateVerifiedQuoteSpan(
  doc: IndexedDocument,
  quote: string,
  clauseId: string,
  section = 'External Citation',
  providedStart?: number,
  providedEnd?: number,
): CitationSpan {
  const raw = doc.input.text;
  if (
    quote.length > 0 &&
    providedStart !== undefined &&
    providedEnd !== undefined &&
    verifyUnicodeSpan(raw, providedStart, providedEnd, quote)
  ) {
    const codePoints = Array.from(raw);
    const prefixUtf16 = codePoints.slice(0, providedStart).join('').length;
    const endUtf16 = prefixUtf16 + quote.length;
    const { startLine, endLine } = lineRangeForUtf16Span(raw, prefixUtf16, endUtf16);
    return {
      documentId: doc.input.id,
      addendumSeq: doc.input.addendumSeq,
      sha256: doc.sha256,
      section,
      clauseId,
      startLine,
      endLine,
      start: providedStart,
      end: providedEnd,
      quote,
      verified: true,
    };
  }

  if (quote.length > 0) {
    const utf16Idx = raw.indexOf(quote);
    if (utf16Idx !== -1) {
      const start = utf16IndexToCodePointOffset(raw, utf16Idx);
      const end = utf16IndexToCodePointOffset(raw, utf16Idx + quote.length);
      const { startLine, endLine } = lineRangeForUtf16Span(raw, utf16Idx, utf16Idx + quote.length);
      return {
        documentId: doc.input.id,
        addendumSeq: doc.input.addendumSeq,
        sha256: doc.sha256,
        section,
        clauseId,
        startLine,
        endLine,
        start,
        end,
        quote,
        verified: verifyUnicodeSpan(raw, start, end, quote),
      };
    }
  }

  return {
    documentId: doc.input.id,
    addendumSeq: doc.input.addendumSeq,
    sha256: doc.sha256,
    section,
    clauseId,
    startLine: 1,
    endLine: 1,
    start: 0,
    end: 0,
    quote,
    verified: false,
  };
}
