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

function stripBomPrefix(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function isPlainTextHeading(trimmed: string): string | null {
  const mdMatch = /^#{1,3}\s+(.+)$/.exec(trimmed);
  if (mdMatch) {
    return mdMatch[1]!.trim();
  }
  if (trimmed.length > 96 || /[.!?;,]$/.test(trimmed) || /[.!?]\s+\S/.test(trimmed) || /[€$;,]/.test(trimmed)) {
    return null;
  }
  const keywordHeading =
    /^(section|secci[oó]n|chapter|cap[ií]tulo|article|art[ií]culo|annex|anexo|appendix|ap[eé]ndice|part|parte|clause|cl[aá]usula|schedule|lote|lot)\s+[0-9IVXLC]+(?:\.[0-9]+)*\s*(?:[:.\-]\s*(.*))?$/i.exec(
      trimmed,
    );
  if (!keywordHeading) {
    return null;
  }
  const headingKind = (keywordHeading[1] ?? '').toLowerCase();
  const suffix = (keywordHeading[2] ?? '').trim();
  if (
    suffix &&
    /\b(?:shall|must|is|are|was|were|priced|mandatory|optional|waived|required|ser[aá]|ser[aá]n|deber[aá]|es|son|precio|cantidad\s+\d|quantity\s+\d|obligatori[oa]|opcional|exent[oa]|DAP|DDP|FOB|CIF|EXW|per\s+\d+|por\s+(?:caja|pal[eé]|bobina|rollo|unidad|lote))\b|\b\d+\s*(?:%|months|meses|weeks|semanas|days|d[ií]as|units|unidades)\b/i.test(
      suffix,
    )
  ) {
    return null;
  }
  if (
    suffix &&
    /^(?:clause|cl[aá]usula|article|art[ií]culo|lote|lot)$/.test(headingKind) &&
    /(?:\b(?:supply|install|furnish|provide|deliver|include|suministro|suministrar|instalaci[oó]n|instalar|entrega|entregar|incluir|cuota|tarifa|fee|fianza|auditor[ií]a)\b|\b\d+\s+\p{L})/iu.test(
      suffix,
    )
  ) {
    return null;
  }
  return trimmed;
}

function parseDirective(headerText: string, fallbackId: string, docKind: 'baseline' | 'addendum'): {
  targetClauseId: string;
  action: ParsedClause['action'];
  revertedAddendumSeqs: number[];
  revertAttribute: string | null;
} {
  if (docKind === 'baseline') {
    const baseRefMatch =
      /(?:footnote|nota(?:\s+al\s+pie)?)\s+ref\s*:\s*([A-Z]+-\d+(?:\.\d+)*)/i.exec(headerText) ??
      /\bref\s*:\s*([A-Z]+-\d+(?:\.\d+)*)/i.exec(headerText);
    return {
      targetClauseId: baseRefMatch?.[1] ?? fallbackId,
      action: 'baseline',
      revertedAddendumSeqs: [],
      revertAttribute: null,
    };
  }

  const partialRevertMatch =
    /(?:partially\s+reverts?\s+Addendum|revierte\s+parcialmente\s+(?:la\s+)?Adenda|anula\s+parcialmente\s+(?:la\s+)?Adenda)\s+(\d+)(?:\s+(?:on|en)\s+([A-Z]+-\d+(?:\.\d+)*))?(?:\s+(?:regarding|respecto\s+a|sobre)\s+([^;)]+))?/i.exec(
      headerText,
    );
  if (partialRevertMatch) {
    return {
      targetClauseId: partialRevertMatch[2] ?? fallbackId,
      action: 'partial_revert',
      revertedAddendumSeqs: [Number(partialRevertMatch[1])],
      revertAttribute: partialRevertMatch[3]?.trim() ?? null,
    };
  }

  const revertMatch =
    /(?:reverts?\s+Addendum|revierte\s+(?:la\s+)?Adenda|deja\s+sin\s+efecto\s+(?:la\s+)?Adenda)\s+(\d+)(?:\s+(?:on|en)\s+([A-Z]+-\d+(?:\.\d+)*))?/i.exec(
      headerText,
    );
  if (revertMatch) {
    return {
      targetClauseId: revertMatch[2] ?? fallbackId,
      action: 'revert',
      revertedAddendumSeqs: [Number(revertMatch[1])],
      revertAttribute: null,
    };
  }

  const overrideMatch =
    /(?:supersedes|overrides|sustituye\s+a|prevalece\s+sobre|invalida)\s+(?:(?:la\s+)?(?:Addendum|Adenda))\s+(\d+)(?:\s+(?:on|en)\s+([A-Z]+-\d+(?:\.\d+)*))?/i.exec(
      headerText,
    );
  if (overrideMatch) {
    return {
      targetClauseId: overrideMatch[2] ?? fallbackId,
      action: 'override',
      revertedAddendumSeqs: [Number(overrideMatch[1])],
      revertAttribute: null,
    };
  }

  const refMatch =
    /(?:amends|enmienda|modifica|modifies|ref|replaces|reemplaza|sustituye)\s*:\s*([A-Z]+-\d+(?:\.\d+)*)|(?:amends|enmienda|modifica|modifies|replaces|reemplaza|sustituye)\s+([A-Z]+-\d+(?:\.\d+)*)/i.exec(
      headerText,
    );
  if (refMatch) {
    return {
      targetClauseId: refMatch[1] ?? refMatch[2] ?? fallbackId,
      action: 'amend',
      revertedAddendumSeqs: [],
      revertAttribute: null,
    };
  }

  if (/(?:new\s+clause|nueva\s+cl[aá]usula|cl[aá]usula\s+nueva)/i.test(headerText)) {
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
    const bomOffset = idx === 0 && line.text.startsWith('\uFEFF') ? 1 : 0;
    const lineNoBom = bomOffset > 0 ? stripBomPrefix(line.text) : line.text;
    const trimmed = lineNoBom.trim();

    if (!trimmed) {
      idx += 1;
      continue;
    }

    const headingTitle = isPlainTextHeading(trimmed);
    if (headingTitle !== null) {
      currentSection = headingTitle;
      idx += 1;
      continue;
    }

    const clauseMatch = /^\[([A-Z]+-\d+(?:\.\d+)*)\]\s*(?:\(([^)]*)\)\s*)?(.*)$/.exec(trimmed);
    if (clauseMatch) {
      const clauseId = clauseMatch[1]!;
      const directiveText = clauseMatch[2] ?? '';
      const firstLineLeadingTrim = lineNoBom.length - lineNoBom.trimStart().length;
      const bodyStartUtf16 = line.startUtf16 + bomOffset + firstLineLeadingTrim;

      let endIdx = idx;
      while (endIdx + 1 < lines.length) {
        const peek = lines[endIdx + 1]!;
        const peekTrimmed = peek.text.trim();
        if (
          !peekTrimmed ||
          isPlainTextHeading(peekTrimmed) !== null ||
          /^\[[A-Z]+-\d+(?:\.\d+)*\]/.test(peekTrimmed)
        ) {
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
      const isFootnote = /^FN-/i.test(clauseId) || /(?:footnote|nota(?:\s+al\s+pie)?)/i.test(directiveText);
      const directive = parseDirective(directiveText, clauseId, doc.kind);
      const bodyWithoutPrefix = normalizeNewlines(
        quote.replace(/^\[[A-Z]+-\d+(?:\.\d+)*\]\s*(?:\([^)]*\)\s*)?/, ''),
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

    // Parse unbracketed prose lines in both baseline and addendum documents so arbitrary plain text works without brackets.
    const firstLineLeadingTrim = lineNoBom.length - lineNoBom.trimStart().length;
    const bodyStartUtf16 = line.startUtf16 + bomOffset + firstLineLeadingTrim;
    const isSingleFootnoteLine = /^(?:footnote|nota(?:\s+al\s+pie)?)\s*:/i.test(trimmed);
    let endIdx = idx;
    if (!isSingleFootnoteLine) {
      while (endIdx + 1 < lines.length) {
        const peek = lines[endIdx + 1]!;
        const peekTrimmed = peek.text.trim();
        if (
          !peekTrimmed ||
          isPlainTextHeading(peekTrimmed) !== null ||
          /^\[[A-Z]+-\d+(?:\.\d+)*\]/.test(peekTrimmed) ||
          /^(?:footnote|nota(?:\s+al\s+pie)?)\s*:/i.test(peekTrimmed)
        ) {
          break;
        }
        // Keep distinct sentence lines separate when consecutive unstructured lines contain independent clauses.
        const currentLineTrim = lines[endIdx]!.text.trim();
        if (/[.;]\s*$/.test(currentLineTrim) && !/^(?:[-*•]|a\)|b\)|c\))/i.test(peekTrimmed)) {
          break;
        }
        endIdx += 1;
      }
    }
    const lastLine = lines[endIdx]!;
    const bodyEndUtf16 = lastLine.endUtf16;
    const quote = raw.slice(bodyStartUtf16, bodyEndUtf16);
    const start = utf16IndexToCodePointOffset(raw, bodyStartUtf16);
    const end = utf16IndexToCodePointOffset(raw, bodyEndUtf16);
    const { startLine, endLine } = lineRangeForUtf16Span(raw, bodyStartUtf16, bodyEndUtf16);
    unstructuredSeq += 1;
    const clauseId = doc.kind === 'baseline' ? `BASE-${unstructuredSeq}` : `FREE-${doc.addendumSeq}-${unstructuredSeq}`;

    clauses.push({
      clauseId,
      targetClauseId: clauseId,
      section: currentSection,
      text: normalizeNewlines(quote).trim(),
      action: doc.kind === 'baseline' ? 'baseline' : 'add',
      revertedAddendumSeqs: [],
      revertAttribute: null,
      isFootnote: isSingleFootnoteLine,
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
