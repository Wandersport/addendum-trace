import {
  formatMultiplierLabel,
  formatQtyMilli,
  parseDecimalToCents,
  parseDecimalToMilli,
  reducePositiveRatio,
} from './money.ts';
import type { ChangeType, CurrencyCode, DiffToken, RationalFactor, SeverityLevel } from './types.ts';

export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function tokenizeForDiff(text: string): string[] {
  return text.match(/\S+|\s+/g) ?? [];
}

export function diffTokens(oldText: string, newText: string): DiffToken[] {
  const a = tokenizeForDiff(normalizeNewlines(oldText));
  const b = tokenizeForDiff(normalizeNewlines(newText));

  if (a.length === 0 && b.length === 0) {
    return [];
  }
  if (a.length * b.length > 40000) {
    return [
      { kind: 'delete', value: oldText },
      { kind: 'insert', value: newText },
    ];
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const raw: DiffToken[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ kind: 'equal', value: a[i] ?? '' });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      raw.push({ kind: 'delete', value: a[i] ?? '' });
      i += 1;
    } else {
      raw.push({ kind: 'insert', value: b[j] ?? '' });
      j += 1;
    }
  }
  while (i < m) {
    raw.push({ kind: 'delete', value: a[i] ?? '' });
    i += 1;
  }
  while (j < n) {
    raw.push({ kind: 'insert', value: b[j] ?? '' });
    j += 1;
  }

  const merged: DiffToken[] = [];
  for (const token of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === token.kind) {
      prev.value += token.value;
    } else {
      merged.push({ ...token });
    }
  }
  return merged;
}

export interface UnitExtraction {
  label: string;
  packSize: number | null;
  baseUnit: string;
  unrepresentable?: boolean;
}

export function extractUnitSpec(text: string): UnitExtraction | null {
  const packMatch =
    /\bper\s+(\d+)(?:[\s-]*(?:met(?:er|re)s?|m|feet|foot|ft|cm|mm|units?|nodes?|cassettes?|items?|pieces?|panels?|modules?|luminaires?))?(?:[\s-]+(?:roll|spool|box|pallet|kit|bundle|pack|crate|rack\s+kit))\b|\bper\s+(?:pallet|crate|box|rack\s+kit|bundle|pack)\s+of\s+(\d+)\s+([\p{L}]+)|\bpor\s+(?:pal[eé]|caja|bobina|rollo|lote|paquete|kit|bulto)\s+de\s+(\d+)\s+([\p{L}]+)|\bpor\s+(?:una?\s+)?(\d+)[\s-]*(?:unidades?|uds?|m|metros?|luminarias?|paneles?|m[oó]dulos?)[\s-]+(?:caja|bobina|rollo|pal[eé]|lote|paquete)\b/iu.exec(
      text,
    );
  if (packMatch) {
    const rawCount = packMatch[1] ?? packMatch[2] ?? packMatch[4] ?? packMatch[6] ?? '1';
    const baseUnit = (packMatch[3] ?? packMatch[5] ?? 'unit').toLowerCase();
    const count = Number(rawCount);
    if (!/^\d+$/.test(rawCount) || !Number.isSafeInteger(count) || count <= 0) {
      return {
        label: packMatch[0].trim(),
        packSize: null,
        baseUnit,
        unrepresentable: true,
      };
    }
    if (count > 1) {
      return {
        label: packMatch[0].trim(),
        packSize: count,
        baseUnit,
      };
    }
  }

  const singleMatch =
    /\b(?:per|por)\s+(meter|metre|metro\s+lineal|metro|m|foot|ft|sensor node|node|filter cassette|cassette|luminaire|luminaria|unit|unidad|each|roll|rollo|spool|bobina|pallet|pal[eé])\b/iu.exec(
      text,
    );
  if (singleMatch) {
    return {
      label: singleMatch[0].trim(),
      packSize: 1,
      baseUnit: (singleMatch[1] ?? 'unit').toLowerCase(),
    };
  }
  return null;
}

export function extractStandards(text: string): string[] {
  const pattern =
    /\b(?:UNE-EN|UNE|CTE|REBT|RITE|EN|IEC|ISO|UL|AWWA|NIST|NFPA)\s+(?:SP\s+)?[A-Z0-9][A-Z0-9.:/-]*(?:\s+Rev\.?\s*[0-9A-Z.-]+)*/g;
  const found = new Set<string>();
  let match: RegExpExecArray | null = pattern.exec(text);
  while (match) {
    const code = match[0].trim().replace(/[.,;)]$/, '');
    if (code.length >= 5) {
      found.add(code);
    }
    match = pattern.exec(text);
  }
  return [...found];
}

export function detectAmbiguityReasons(text: string, changeType: ChangeType): string[] {
  const reasons: string[] = [];
  const patterns: Array<[RegExp, string]> = [
    [/\bas directed\b|\bseg[uú]n indicaciones\b|\bseg[uú]n obra\b/i, 'Open-ended "as directed" instruction lacks fixed scope.'],
    [/\bsubject to (?:field|site|engineer|owner)\b|\bsujeto a (?:obra|campo|direcci[oó]n facultativa|propiedad)\b/i, 'Cost or quantity is subject to later field determination.'],
    [/\bto be confirmed|\bTBD\b|\bpor confirmar\b|\bpendiente de confirmar\b/i, 'Scope contains unconfirmed TBD terms.'],
    [/\bor (?:approved )?equivalent\b|\bo equivalente\b|\bo similar\b/i, 'Alternate product equivalence may change procurement pricing.'],
    [/\b(?:crane|liftgate|escort|rigging|night delivery|special handling|gr[uú]a|plataforma elevadora|entrega nocturna|acceso nocturno|manipulaci[oó]n especial)\b/i, 'Specialized logistics surcharge requires supplier quote confirmation.'],
    [/\bat contractor(?:'s)? expense\b|\ba cargo del contratista\b|\ba coste del contratista\b/i, 'Cost shifted to contractor without specified allowance.'],
    [/\breasonable\b|\brazonable\b/i, 'Non-numeric "reasonable" qualifier is ambiguous for automated pricing.'],
    [/\bwhere applicable\b|\bcuando proceda\b|\ben su caso\b/i, 'Conditional "where applicable" scope requires line-level verification.'],
  ];

  for (const [regex, reason] of patterns) {
    if (regex.test(text)) {
      reasons.push(reason);
    }
  }

  if (changeType === 'freight_terms' && reasons.length === 0) {
    reasons.push('Incoterms or delivery basis shift requires carrier freight quote validation.');
  }

  return [...new Set(reasons)];
}

const EXCLUDED_QTY_UNITS = new Set([
  'months',
  'meses',
  'days',
  'dias',
  'días',
  'weeks',
  'semanas',
  'hours',
  'horas',
  'hrs',
  'years',
  'anos',
  'años',
  '%',
  'mm',
  'cm',
  'km',
  'kg',
  'kv',
  'kva',
  'kw',
  'mw',
  'w',
  'lm',
  'kwh',
  'mwh',
  'hz',
  'bar',
  'psi',
  'db',
  'm2',
  'mm2',
]);

const SPANISH_QTY_CUE_RE = /\b(?:cantidad|suministrar|suministro|dotaci[oó]n|incluir|reserva|unidades|uds|luminarias|paneles|bobinas|rollos|pal[eé]s)\b/iu;

export function extractQuantityValue(text: string): { raw: string; qtyMilli: number; unitHint: string } | null {
  const qtyRegex =
    /\b(?:quantity|qty|supply|furnish|provide|spare stock|reserve|include|cantidad|suministrar|suministro|dotaci[oó]n|incluir|reserva)\s*(?:is|of|de|:|=|increased to|reduced to|adjusted to|revised to|set to|ampliada a|reducida a|ajustada a|revisada a)?\s*(\d{1,3}(?:\.\d{3})+,\d+|\d{1,3}(?:,\d{3})+\.\d+|\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+|\d+(?:[.,]\d+)?)(?:[ \t]*(%|(?:units|unidades|uds|cabinets|luminaires|luminarias|meters|metres|metros|rolls|rollos|feet|ft|nodes|cassettes|panels|paneles|spools|bobinas|pallets|pal[eé]s|hours|horas|hrs|weeks|semanas|days|d[ií]as|dias|months|meses|years|a[nñ]os|mm|cm|km|kg|kv|kva|kw|mw|w|lm|kwh|mwh|hz|bar|psi|db|m2|mm2)\b))?(?=$|[\s;)]|[.,](?!\d))/giu;
  let qtyMatch: RegExpExecArray | null = qtyRegex.exec(text);
  while (qtyMatch) {
    const rawMatched = qtyMatch[1] ?? '';
    const unitHint = (qtyMatch[2] ?? '').toLowerCase();
    const afterMatch = text.slice(qtyMatch.index + qtyMatch[0].length);
    const followedByCurrency = /^[ \t]*(?:€|\$|£|\b(?:EUR|USD|GBP)\b)/i.test(afterMatch);
    if (!EXCLUDED_QTY_UNITS.has(unitHint) && !followedByCurrency) {
      try {
        const isSpanishContext = SPANISH_QTY_CUE_RE.test(qtyMatch[0]);
        const qtyMilli = parseDecimalToMilli(rawMatched, isSpanishContext ? 'es' : 'auto');
        const raw = formatQtyMilli(qtyMilli).replace(/,/g, '');
        return {
          raw,
          qtyMilli,
          unitHint,
        };
      } catch {
        // Continue scanning for a valid numeric quantity if this match fails parsing.
      }
    }
    qtyMatch = qtyRegex.exec(text);
  }
  return null;
}

const FEE_PREFIX_NEGATION_RE =
  /\b(?:no|not|without|sin|waive[ds]?|remov(?:e[ds]?|ing)|eliminat(?:e[ds]?|ing)|exclud(?:e[ds]?|ing)|exent[oa]s?|excluid[oa]s?|suprimid[oa]s?|eliminad[oa]s?|cancel(?:l?ed|ing)?|anulad[oa]s?|bonificad[oa]s?|delete[ds]?|optional|opcional)\b/i;
const FEE_SUFFIX_NEGATION_RE =
  /\b(?:waived|removed|eliminated|excluded|cancel(?:l?ed)?|deleted|exent[oa]|excluid[oa]|suprimid[oa]|eliminad[oa]|anulad[oa]|bonificad[oa]|not\s+required|not\s+applicable|not\s+included|no\s+longer\s+required|no\s+exigible|no\s+obligatori[oa]|optional|opcional)\b/i;

function isFeeMatchNegated(text: string, start: number, end: number): boolean {
  const clauseStart =
    Math.max(
      text.lastIndexOf('.', start - 1),
      text.lastIndexOf(';', start - 1),
      text.lastIndexOf('\n', start - 1),
    ) + 1;
  const delimiters = [
    text.indexOf('.', end),
    text.indexOf(';', end),
    text.indexOf('\n', end),
  ].filter((i) => i !== -1);
  const clauseEnd = delimiters.length > 0 ? Math.min(...delimiters) : text.length;

  const prefix = text
    .slice(Math.max(clauseStart, start - 48), start)
    .replace(/\b(?:no\s+longer|not)\s+waived\b|\bya\s+no\s+est[aá]\s+exent[oa]\b/gi, '');
  const suffix = text
    .slice(end, Math.min(clauseEnd, end + 36))
    .replace(/\b(?:no\s+longer|not)\s+waived\b|\bya\s+no\s+est[aá]\s+exent[oa]\b/gi, '');
  return FEE_PREFIX_NEGATION_RE.test(prefix) || FEE_SUFFIX_NEGATION_RE.test(suffix);
}

const FEE_AMOUNT_SRC =
  '(?<![\\d.,])(?:[1-9]\\d{0,2}(?:\\.\\d{3})+,\\d{1,2}|[1-9]\\d{0,2}(?:,\\d{3})+\\.\\d{1,2}|[1-9]\\d{0,2}(?:\\.\\d{3})+|[1-9]\\d{0,2}(?:,\\d{3})+|\\d+[.,]\\d{1,2}|\\d+)(?![\\d]|[.,]\\d)';

export interface ExtractedFee {
  cents: number;
  currency: CurrencyCode | null;
}

function detectCurrencyCode(token: string): CurrencyCode | null {
  const norm = token.trim().toUpperCase();
  if (norm === '€' || norm === 'EUR') {
    return 'EUR';
  }
  if (norm === '$' || norm === 'USD') {
    return 'USD';
  }
  return null;
}

function scanExplicitFees(text: string): ExtractedFee[] {
  const patterns: Array<{ regex: RegExp; currencyGroup: number[]; amountGroup: number[] }> = [
    {
      regex: new RegExp(
        `(€|\\$|\\bEUR\\b|\\bUSD\\b)\\s*(${FEE_AMOUNT_SRC})\\s*(?:(?:de|of)\\s+)?(?:fixed|flat|fee|audit|compliance|surcharge|certification|cuota|tarifa|auditor[ií]a|recargo|suplemento|canon|tasa)`,
        'giu',
      ),
      currencyGroup: [1],
      amountGroup: [2],
    },
    {
      regex: new RegExp(
        `(${FEE_AMOUNT_SRC})\\s*(€|\\$|\\bEUR\\b|\\bUSD\\b)\\s*(?:(?:de|of|for)\\s+)?(?:fixed|flat|fee|audit|compliance|surcharge|certification|cuota|tarifa|auditor[ií]a|recargo|suplemento|canon|tasa)`,
        'giu',
      ),
      currencyGroup: [2],
      amountGroup: [1],
    },
    {
      regex: new RegExp(
        `(?:(?:fixed|flat|audit|certification|compliance)\\s+)+(?:fee|allowance|cost)\\s+(?:of\\s+|de\\s+)(?:(€|\\$|\\bEUR\\b|\\bUSD\\b)\\s*(${FEE_AMOUNT_SRC})|(${FEE_AMOUNT_SRC})\\s*(€|\\$|\\bEUR\\b|\\bUSD\\b))`,
        'giu',
      ),
      currencyGroup: [1, 4],
      amountGroup: [2, 3],
    },
    {
      regex: new RegExp(
        `(?:(?:cuota|tarifa|coste|costo|importe)\\s+fij[oa]|auditor[ií]a|certificaci[oó]n|recargo|suplemento|canon|tasa)(?:\\s+(?:de|fij[oa]|obligatori[oa]|de\\s+cumplimiento|por\\s+auditor[ií]a))*\\s+(?:de\\s+)?(?:(€|\\$|\\bEUR\\b|\\bUSD\\b)\\s*(${FEE_AMOUNT_SRC})|(${FEE_AMOUNT_SRC})\\s*(€|\\$|\\bEUR\\b|\\bUSD\\b))`,
        'giu',
      ),
      currencyGroup: [1, 4],
      amountGroup: [2, 3],
    },
  ];
  const matches: Array<ExtractedFee & { index: number }> = [];
  for (const { regex, currencyGroup, amountGroup } of patterns) {
    let match: RegExpExecArray | null = regex.exec(text);
    while (match) {
      const amountToken = amountGroup.map((idx) => match?.[idx] ?? '').find(Boolean) ?? '';
      const currencyToken = currencyGroup.map((idx) => match?.[idx] ?? '').find(Boolean)?.trim() ?? '';
      if (amountToken && !isFeeMatchNegated(text, match.index, match.index + match[0].length)) {
        try {
          const cents = parseDecimalToCents(currencyToken ? `${currencyToken} ${amountToken}` : amountToken);
          matches.push({
            cents,
            currency: detectCurrencyCode(currencyToken),
            index: match.index,
          });
        } catch {
          // Ignore unparseable amount token.
        }
      }
      match = regex.exec(text);
    }
  }
  return matches.map(({ cents, currency }) => ({ cents, currency }));
}

export function extractExplicitFee(text: string): ExtractedFee | null {
  const found = scanExplicitFees(text);
  return found.length > 0 ? found[0]! : null;
}

export function extractExplicitFeeCents(text: string): number | null {
  return extractExplicitFee(text)?.cents ?? null;
}

export function extractExplicitFeeCurrencies(text: string): CurrencyCode[] {
  const set = new Set<CurrencyCode>();
  for (const fee of scanExplicitFees(text)) {
    if (fee.currency) {
      set.add(fee.currency);
    }
  }
  return [...set];
}

export function extractPercentValue(text: string): number | null {
  const match = /(\d+(?:[.,]\d+)?)\s*%/.exec(text);
  if (!match) {
    return null;
  }
  const val = Number((match[1] ?? '').replace(',', '.'));
  return Number.isFinite(val) ? val : null;
}

export function extractDurationLabel(text: string): string | null {
  const match =
    /\b(\d+)\s*(calendar days|working days|business days|d[ií]as naturales|d[ií]as h[aá]biles|d[ií]as laborables|days|d[ií]as|dias|weeks|semanas|months|meses|hours|horas|hrs|years|a[nñ]os)\b/iu.exec(
      text,
    );
  return match ? `${match[1]} ${match[2]}` : null;
}

export interface ClassificationResult {
  changeType: ChangeType;
  severity: SeverityLevel;
  confidence: number;
  multiplierFactor: number | null;
  multiplierRatio?: RationalFactor | null;
  proposedQtyMilli: number | null;
  proposedFlatFeeCents: number | null;
  proposedFlatFeeCurrency?: CurrencyCode | null;
  proposedUnitLabel: string | null;
  oldValueLabel: string;
  newValueLabel: string;
  summary: string;
  reviewReasons: string[];
}

export function classifyClauseChange(
  oldText: string,
  newText: string,
  isFootnote: boolean,
  expectedCurrency?: CurrencyCode,
): ClassificationResult {
  const normOld = normalizeNewlines(oldText).trim();
  const normNew = normalizeNewlines(newText).trim();
  if (normOld.length > 0 && normOld === normNew) {
    return {
      changeType: 'text_amendment',
      severity: 'low',
      confidence: 1,
      multiplierFactor: null,
      multiplierRatio: null,
      proposedQtyMilli: null,
      proposedFlatFeeCents: null,
      proposedFlatFeeCurrency: null,
      proposedUnitLabel: null,
      oldValueLabel: 'Baseline wording',
      newValueLabel: 'Unchanged wording',
      summary: 'No textual change after line-ending normalization.',
      reviewReasons: [],
    };
  }

  const oldUnit = extractUnitSpec(normOld);
  const newUnit = extractUnitSpec(normNew);
  const oldQty = extractQuantityValue(normOld);
  const newQty = extractQuantityValue(normNew);
  const qtyChanged = Boolean(oldQty && newQty && oldQty.qtyMilli !== newQty.qtyMilli);
  const proposedQtyMilli = qtyChanged ? newQty!.qtyMilli : null;

  const oldFee = extractExplicitFee(normOld);
  const newFee = extractExplicitFee(normNew);
  const oldFeeCents = oldFee?.cents ?? null;
  const newFeeCents = newFee?.cents ?? null;
  const newFeeCurrencies = extractExplicitFeeCurrencies(normNew);
  let proposedFlatFeeCents: number | null = null;
  let proposedFlatFeeCurrency: CurrencyCode | null = newFee?.currency ?? null;
  const feeReviewNotes: string[] = [];

  if (oldFee && newFee && oldFee.currency && newFee.currency && oldFee.currency !== newFee.currency) {
    feeReviewNotes.push(
      `Currency mismatch between baseline fee (${oldFee.currency} ${(oldFee.cents / 100).toFixed(2)}) and amended fee (${newFee.currency} ${(newFee.cents / 100).toFixed(2)}); automated fee delta withheld pending FX review.`,
    );
    proposedFlatFeeCents = null;
    proposedFlatFeeCurrency = newFee.currency;
  } else if (newFeeCents !== null && newFeeCents > 0) {
    if (oldFeeCents === null) {
      proposedFlatFeeCents = newFeeCents;
    } else if (newFeeCents > oldFeeCents) {
      proposedFlatFeeCents = newFeeCents - oldFeeCents;
    } else if (newFeeCents < oldFeeCents) {
      feeReviewNotes.push(
        `Explicit fee decreased from ${(oldFeeCents / 100).toFixed(2)} to ${(newFeeCents / 100).toFixed(2)}; verify credit or BoQ reduction manually.`,
      );
    }
  } else if (oldFeeCents !== null && oldFeeCents > 0) {
    const oldCurrNote =
      expectedCurrency && oldFee?.currency && oldFee.currency !== expectedCurrency
        ? `${oldFee.currency} `
        : '';
    feeReviewNotes.push(
      `Baseline explicit fee of ${oldCurrNote}${(oldFeeCents / 100).toFixed(2)} was removed or waived; verify credit or BoQ reduction manually.`,
    );
  }

  if (expectedCurrency) {
    const mismatchedCurrencies = newFeeCurrencies.filter((cur) => cur !== expectedCurrency);
    if (mismatchedCurrencies.length > 0 && proposedFlatFeeCents !== null && proposedFlatFeeCents > 0) {
      if (!proposedFlatFeeCurrency || proposedFlatFeeCurrency === expectedCurrency) {
        proposedFlatFeeCurrency = mismatchedCurrencies[0]!;
      }
      feeReviewNotes.push(
        `Currency mismatch: clause states an explicit fee in ${mismatchedCurrencies.join('/')} (${(proposedFlatFeeCents / 100).toFixed(2)}), while tender currency is ${expectedCurrency}. Automated fee application withheld pending FX conversion.`,
      );
    } else if (mismatchedCurrencies.length > 0 && newFeeCents !== null && newFeeCents > 0) {
      const alreadyReported = feeReviewNotes.some((n) => /Currency mismatch/.test(n));
      if (!alreadyReported) {
        feeReviewNotes.push(
          `Currency mismatch: clause references ${mismatchedCurrencies.join('/')} while tender currency is ${expectedCurrency}. Confirm FX conversion manually.`,
        );
      }
    }
  }

  const appendCombinedSummary = (base: string, includeQtyNote: boolean, includeFeeNote: boolean): string => {
    const extras: string[] = [];
    if (includeQtyNote && qtyChanged && oldQty && newQty) {
      extras.push(`Quantity also updated from ${oldQty.raw} to ${newQty.raw}.`);
    }
    if (includeFeeNote && proposedFlatFeeCents !== null && proposedFlatFeeCents > 0) {
      const currPrefix = proposedFlatFeeCurrency ? `${proposedFlatFeeCurrency} ` : '';
      extras.push(`Incremental explicit fee of ${currPrefix}${(proposedFlatFeeCents / 100).toFixed(2)} detected.`);
    }
    return extras.length > 0 ? `${base} ${extras.join(' ')}` : base;
  };

  const reviewReasons: string[] = [];

  if (
    oldUnit &&
    newUnit &&
    (oldUnit.unrepresentable ||
      newUnit.unrepresentable ||
      oldUnit.packSize === null ||
      newUnit.packSize === null)
  ) {
    const unitAmbiguity = [
      ...detectAmbiguityReasons(normNew, 'unit_flip'),
      ...feeReviewNotes,
      'Unit pack size is zero or exceeds safe integer precision; automated multiplier withheld pending explicit manual review.',
    ];
    return {
      changeType: 'unit_flip',
      severity: 'critical',
      confidence: 0.98,
      multiplierFactor: null,
      multiplierRatio: null,
      proposedQtyMilli,
      proposedFlatFeeCents,
      proposedFlatFeeCurrency,
      proposedUnitLabel: newUnit.label,
      oldValueLabel: oldUnit.label,
      newValueLabel: newUnit.label,
      summary: appendCombinedSummary(
        `Pricing unit basis shifted from "${oldUnit.label}" to "${newUnit.label}" (manual multiplier review required).`,
        true,
        true,
      ),
      reviewReasons: unitAmbiguity,
    };
  }

  if (oldUnit && newUnit && oldUnit.packSize !== null && newUnit.packSize !== null && oldUnit.packSize !== newUnit.packSize) {
    const ratio = reducePositiveRatio(BigInt(newUnit.packSize), BigInt(oldUnit.packSize));
    if (!ratio) {
      const unitAmbiguity = [
        ...detectAmbiguityReasons(normNew, 'unit_flip'),
        ...feeReviewNotes,
        'Unit-flip ratio cannot be represented safely as reduced integers; automated multiplier withheld pending explicit manual review.',
      ];
      return {
        changeType: 'unit_flip',
        severity: 'critical',
        confidence: 0.98,
        multiplierFactor: null,
        multiplierRatio: null,
        proposedQtyMilli,
        proposedFlatFeeCents,
        proposedFlatFeeCurrency,
        proposedUnitLabel: newUnit.label,
        oldValueLabel: oldUnit.label,
        newValueLabel: newUnit.label,
        summary: appendCombinedSummary(
          `Pricing unit basis shifted from "${oldUnit.label}" to "${newUnit.label}" (manual multiplier review required).`,
          true,
          true,
        ),
        reviewReasons: unitAmbiguity,
      };
    }
    const factor = ratio.numerator / ratio.denominator;
    const ratioLabel = formatMultiplierLabel(ratio, factor);
    const unitAmbiguity = [...detectAmbiguityReasons(normNew, 'unit_flip'), ...feeReviewNotes];
    const largeUpSwing = BigInt(ratio.numerator) >= 10n * BigInt(ratio.denominator);
    const largeDownSwing = BigInt(ratio.denominator) >= 10n * BigInt(ratio.numerator);
    if (largeUpSwing || largeDownSwing) {
      unitAmbiguity.push(
        `Large unit-basis swing (${ratioLabel}x). Confirm whether agency quantity represents old or new pack unit.`,
      );
    }
    return {
      changeType: 'unit_flip',
      severity: 'critical',
      confidence: 0.98,
      multiplierFactor: factor,
      multiplierRatio: ratio,
      proposedQtyMilli,
      proposedFlatFeeCents,
      proposedFlatFeeCurrency,
      proposedUnitLabel: newUnit.label,
      oldValueLabel: oldUnit.label,
      newValueLabel: newUnit.label,
      summary: appendCombinedSummary(
        `Pricing unit basis shifted from "${oldUnit.label}" to "${newUnit.label}" (${ratioLabel}x multiplier).`,
        true,
        true,
      ),
      reviewReasons: unitAmbiguity,
    };
  }

  const oldOptional =
    /\b(?:optional|waived|not required|may optionally|at bidder(?:'s)? discretion|recommended only|opcional|exent[oa]|dispensad[oa]|no\s+(?:ser[aá]\s+)?obligatori[oa]|a\s+criterio\s+del\s+licitador|recomendad[oa])\b/i.test(
      normOld,
    );
  const newMandatory =
    /\b(?:mandatory|required|shall be submitted|must provide|no longer waived|strictly required|obligatori[oa]|exigible|deber[aá]\s+(?:presentar|aportar)|estrictamente\s+obligatori[oa]|imprescindible|ya\s+no\s+est[aá]\s+exent[oa])\b/i.test(
      normNew,
    );
  if (oldOptional && newMandatory) {
    const oldDur = extractDurationLabel(normOld);
    const newDur = extractDurationLabel(normNew);
    const amb = [...detectAmbiguityReasons(normNew, 'negated_mandate'), ...feeReviewNotes];
    if (newFeeCents === null && oldFeeCents === null) {
      amb.push('Mandate changed from optional to mandatory without an explicit fixed compliance fee.');
    }
    return {
      changeType: 'negated_mandate',
      severity: 'critical',
      confidence: 0.96,
      multiplierFactor: null,
      multiplierRatio: null,
      proposedQtyMilli,
      proposedFlatFeeCents,
      proposedFlatFeeCurrency,
      proposedUnitLabel: null,
      oldValueLabel: oldDur ? `Optional (${oldDur})` : 'Optional / waived',
      newValueLabel: newDur ? `Mandatory (${newDur})` : 'Mandatory',
      summary: appendCombinedSummary(
        newDur
          ? `Compliance obligation reversed from optional to mandatory within ${newDur}.`
          : 'Compliance obligation reversed from optional/waived to mandatory.',
        true,
        false,
      ),
      reviewReasons: amb,
    };
  }

  const freightRegex =
    /\b(?:DAP|DDP|FOB\s+Origin|FOB\s+Destination|CIF|EXW|Inside Delivery|dockside|bonded yard|crane offload|liftgate|freight|escort|climate-controlled|entrega\s+en\s+obra|a\s+pie\s+de\s+obra|descarga\s+con\s+gr[uú]a|portes\s+(?:pagados|debidos)|franco\s+f[aá]brica|almac[eé]n\s+municipal|transporte\s+incluido)\b/i;
  if ((isFootnote && freightRegex.test(normNew)) || (freightRegex.test(normOld) && freightRegex.test(normNew))) {
    const freightTermPattern =
      /\b(?:(?:DAP|DDP|CIF|EXW)\s+[\p{L}\p{M}\p{N}€$£](?:[\p{L}\p{M}\p{N} '\u00a0&/€$£-]|[.,](?=\d))*|FOB\s+(?:Origin|Destination(?:,\s*Inside Delivery)?))/iu;
    const oldTermMatch = freightTermPattern.exec(normOld);
    const newTermMatch = freightTermPattern.exec(normNew);
    const amb = [...detectAmbiguityReasons(normNew, 'freight_terms'), ...feeReviewNotes];
    return {
      changeType: 'freight_terms',
      severity: 'high',
      confidence: 0.87,
      multiplierFactor: null,
      multiplierRatio: null,
      proposedQtyMilli,
      proposedFlatFeeCents,
      proposedFlatFeeCurrency,
      proposedUnitLabel: null,
      oldValueLabel: oldTermMatch ? oldTermMatch[0].trim() : 'Baseline delivery terms',
      newValueLabel: newTermMatch ? newTermMatch[0].trim() : 'Amended freight/delivery terms',
      summary: appendCombinedSummary(
        'Freight or Incoterms obligation revised; carrier surcharge risk routed to shipping line.',
        true,
        false,
      ),
      reviewReasons: amb,
    };
  }

  if (qtyChanged && oldQty && newQty) {
    const amb = [...detectAmbiguityReasons(normNew, 'quantity_change'), ...feeReviewNotes];
    return {
      changeType: 'quantity_change',
      severity: 'high',
      confidence: 0.95,
      multiplierFactor: null,
      multiplierRatio: null,
      proposedQtyMilli,
      proposedFlatFeeCents,
      proposedFlatFeeCurrency,
      proposedUnitLabel: null,
      oldValueLabel: oldQty.unitHint ? `${oldQty.raw} ${oldQty.unitHint}` : oldQty.raw,
      newValueLabel: newQty.unitHint ? `${newQty.raw} ${newQty.unitHint}` : newQty.raw,
      summary: appendCombinedSummary(
        `Scope quantity updated from ${oldQty.raw} to ${newQty.raw}.`,
        false,
        true,
      ),
      reviewReasons: amb,
    };
  }

  const oldStandards = extractStandards(normOld);
  const newStandards = extractStandards(normNew);
  if (newStandards.length > 0 && newStandards.join('|') !== oldStandards.join('|')) {
    const amb = [...detectAmbiguityReasons(normNew, 'standard_reference'), ...feeReviewNotes];
    return {
      changeType: 'standard_reference',
      severity: 'high',
      confidence: 0.91,
      multiplierFactor: null,
      multiplierRatio: null,
      proposedQtyMilli,
      proposedFlatFeeCents,
      proposedFlatFeeCurrency,
      proposedUnitLabel: null,
      oldValueLabel: oldStandards.length > 0 ? oldStandards.join(', ') : 'No edition specified',
      newValueLabel: newStandards.join(', '),
      summary: appendCombinedSummary(
        `External technical standard updated to ${newStandards.join(', ')}.`,
        false,
        true,
      ),
      reviewReasons: amb,
    };
  }

  const warrantyBondRegex = /\b(?:warranty|bond|retainage|spare stock|reserve stock|garant[ií]a|fianza|aval|retenci[oó]n|repuestos|stock\s+de\s+reserva)\b/i;
  if (warrantyBondRegex.test(normOld) || warrantyBondRegex.test(normNew)) {
    const oldPct = extractPercentValue(normOld);
    const newPct = extractPercentValue(normNew);
    const oldDur = extractDurationLabel(normOld);
    const newDur = extractDurationLabel(normNew);
    const oldLbl = oldPct !== null ? `${oldPct}%` : oldDur ?? 'Baseline terms';
    const newLbl = newPct !== null ? `${newPct}%` : newDur ?? 'Revised terms';
    const amb = [...detectAmbiguityReasons(normNew, 'warranty_or_bond'), ...feeReviewNotes];
    return {
      changeType: 'warranty_or_bond',
      severity: 'medium',
      confidence: 0.9,
      multiplierFactor: null,
      multiplierRatio: null,
      proposedQtyMilli,
      proposedFlatFeeCents,
      proposedFlatFeeCurrency,
      proposedUnitLabel: null,
      oldValueLabel: oldLbl,
      newValueLabel: newLbl,
      summary: appendCombinedSummary(
        `Warranty, bond, or reserve requirement adjusted from ${oldLbl} to ${newLbl}.`,
        false,
        true,
      ),
      reviewReasons: amb,
    };
  }

  const oldDur = extractDurationLabel(normOld);
  const newDur = extractDurationLabel(normNew);
  if (oldDur && newDur && oldDur !== newDur) {
    const amb = [...detectAmbiguityReasons(normNew, 'deadline_change'), ...feeReviewNotes];
    return {
      changeType: 'deadline_change',
      severity: 'medium',
      confidence: 0.92,
      multiplierFactor: null,
      multiplierRatio: null,
      proposedQtyMilli,
      proposedFlatFeeCents,
      proposedFlatFeeCurrency,
      proposedUnitLabel: null,
      oldValueLabel: oldDur,
      newValueLabel: newDur,
      summary: appendCombinedSummary(
        `Schedule or runtime obligation shifted from ${oldDur} to ${newDur}.`,
        false,
        true,
      ),
      reviewReasons: amb,
    };
  }

  reviewReasons.push(...detectAmbiguityReasons(normNew, 'text_amendment'), ...feeReviewNotes);
  return {
    changeType: 'text_amendment',
    severity: reviewReasons.length > 0 ? 'medium' : 'low',
    confidence: 0.78,
    multiplierFactor: null,
    multiplierRatio: null,
    proposedQtyMilli,
    proposedFlatFeeCents,
    proposedFlatFeeCurrency,
    proposedUnitLabel: null,
    oldValueLabel: 'Baseline wording',
    newValueLabel: 'Amended wording',
    summary: appendCombinedSummary(
      'Clause wording modified; inspect redline for indirect operational impact.',
      false,
      true,
    ),
    reviewReasons,
  };
}
