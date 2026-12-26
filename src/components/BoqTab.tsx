import { useState } from 'react';
import {
  formatBps,
  formatCents,
  formatQtyMilli,
  parseDecimalToCents,
  parseDecimalToMilli,
} from '../engine/money.ts';
import type {
  BoqLineAdjustment,
  CurrencyCode,
  RecostLineResult,
  TraceSummary,
} from '../engine/types.ts';
import { CostBarChart } from './CostBarChart.tsx';

interface BoqTabProps {
  lines: RecostLineResult[];
  summary: TraceSummary;
  currency: CurrencyCode;
  selectedLineId: string | null;
  onSelectLine: (lineId: string) => void;
  targetMarginBps: number | undefined;
  onChangeTargetMarginBps: (next: number | undefined) => void;
  lineAdjustments: Record<string, BoqLineAdjustment>;
  onSaveLineAdjustment: (lineId: string, adjustment: BoqLineAdjustment) => void;
  onClearLineAdjustment: (lineId: string) => void;
  onJumpToFinding: (findingId: string) => void;
}

interface LineInspectorProps {
  line: RecostLineResult;
  currency: CurrencyCode;
  adjustment: BoqLineAdjustment | undefined;
  onSave: (adjustment: BoqLineAdjustment) => void;
  onClear: () => void;
  onJumpToFinding: (findingId: string) => void;
}

function LineInspector({
  line,
  currency,
  adjustment,
  onSave,
  onClear,
  onJumpToFinding,
}: LineInspectorProps) {
  const [mult, setMult] = useState(
    adjustment?.multiplierFactor !== undefined
      ? String(adjustment.multiplierFactor)
      : String(line.appliedMultiplier),
  );
  const [qty, setQty] = useState(
    adjustment?.revisedQtyMilli !== undefined
      ? formatQtyMilli(adjustment.revisedQtyMilli).replace(/,/g, '')
      : formatQtyMilli(line.revisedQtyMilli).replace(/,/g, ''),
  );
  const [fee, setFee] = useState(
    adjustment?.additionalFeeCents !== undefined
      ? (adjustment.additionalFeeCents / 100).toFixed(2)
      : (line.additionalFeeCents / 100).toFixed(2),
  );
  const [excludeImpact, setExcludeImpact] = useState(Boolean(adjustment?.excludeImpact));
  const [note, setNote] = useState(adjustment?.note ?? '');
  const [formError, setFormError] = useState('');

  const handleSave = () => {
    setFormError('');
    const parsedMult = Number(mult);
    if (!Number.isFinite(parsedMult) || parsedMult <= 0 || parsedMult > 10000) {
      setFormError('Multiplier must be a positive number up to 10000.');
      return;
    }

    let parsedQty: number;
    try {
      parsedQty = parseDecimalToMilli(qty);
      if (parsedQty < 0) {
        throw new Error('negative');
      }
    } catch {
      setFormError('Revised quantity must be a valid non-negative decimal.');
      return;
    }

    let parsedFee: number;
    try {
      parsedFee = parseDecimalToCents(fee);
      if (parsedFee < 0) {
        throw new Error('negative');
      }
    } catch {
      setFormError('Additional fee must be a valid non-negative monetary amount.');
      return;
    }

    onSave({
      multiplierFactor: parsedMult,
      revisedQtyMilli: parsedQty,
      additionalFeeCents: parsedFee,
      excludeImpact,
      note: note.trim(),
    });
  };

  return (
    <section className="line-inspector" aria-label={`Line inspector for ${line.lineId}`}>
      <div className="panel-head-row" style={{ marginBottom: '6px' }}>
        <h4>
          <span className="mono">{line.lineId}</span>: {line.description}
        </h4>
        <div className="review-actions">
          {line.linkedFindingIds.map((findingId) => (
            <button
              key={findingId}
              type="button"
              className="inline-link-btn mono"
              onClick={() => onJumpToFinding(findingId)}
            >
              View finding {findingId}
            </button>
          ))}
          {adjustment && (
            <button type="button" className="btn-link" onClick={onClear}>
              Reset line adjustment
            </button>
          )}
        </div>
      </div>

      <div className="diff-meta-strip">
        <span>
          <strong>Category:</strong> {line.category}
        </span>
        <span>
          <strong>Clause Ref:</strong> <span className="mono">{line.clauseRef}</span>
        </span>
        <span>
          <strong>Unit:</strong> {line.baselineUnit} to {line.revisedUnit}
          {line.unitFlipped ? ` (${line.appliedMultiplier}x)` : ''}
        </span>
        <span>
          <strong>Tax:</strong> {formatBps(line.taxBps)}
        </span>
        <span>
          <strong>Shipping Flag:</strong> {line.shippingFlag ? 'Yes' : 'No'}
        </span>
      </div>

      <div className="formula-box">
        Revised Cost = qty({formatQtyMilli(line.revisedQtyMilli)}) x unitCost(
        {formatCents(line.unitCostCents, currency)}) x mult({line.appliedMultiplier}) + fee(
        {formatCents(line.additionalFeeCents, currency)}) ={' '}
        <strong>{formatCents(line.revisedCostCents, currency)}</strong> (delta{' '}
        {formatCents(line.costDeltaCents, currency, true)})
        <br />
        Target Margin Bid (Ex-Tax) = revisedCost / (1 - targetMargin) ={' '}
        <strong>{formatCents(line.targetMarginBidExTaxCents, currency)}</strong> (profit{' '}
        {formatCents(line.targetMarginProfitCents, currency)})
      </div>

      {line.appliedReasons.length > 0 && (
        <ul style={{ margin: '6px 0 12px', paddingLeft: '18px', fontSize: '12.5px' }}>
          {line.appliedReasons.map((reason, idx) => (
            <li key={idx}>{reason}</li>
          ))}
        </ul>
      )}

      {line.notes && (
        <p className="muted" style={{ margin: '0 0 10px', fontSize: '12px' }}>
          <strong>BoQ note:</strong> {line.notes}
        </p>
      )}

      <div className="review-grid" style={{ marginTop: '10px' }}>
        <label className="field">
          <span>Manual Multiplier</span>
          <input
            type="text"
            inputMode="decimal"
            value={mult}
            onChange={(e) => setMult(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Manual Revised Qty</span>
          <input
            type="text"
            inputMode="decimal"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Additional Fee ({currency})</span>
          <input
            type="text"
            inputMode="decimal"
            value={fee}
            onChange={(e) => setFee(e.target.value)}
          />
        </label>
        <label className="field field-wide">
          <span>Adjustment Note</span>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Supplier quote ref or packaging confirmation"
          />
        </label>
      </div>

      <label className="checkbox-label" style={{ marginBottom: '10px' }}>
        <input
          type="checkbox"
          checked={excludeImpact}
          onChange={(e) => setExcludeImpact(e.target.checked)}
        />
        <span>Ignore automated clause finding impacts on this line (keep manual values below)</span>
      </label>

      {formError && (
        <p className="inline-error" role="alert">
          {formError}
        </p>
      )}

      <div className="review-actions">
        <button type="button" className="btn btn-primary" onClick={handleSave}>
          Apply line adjustment
        </button>
      </div>
    </section>
  );
}

export function BoqTab({
  lines,
  summary,
  currency,
  selectedLineId,
  onSelectLine,
  targetMarginBps,
  onChangeTargetMarginBps,
  lineAdjustments,
  onSaveLineAdjustment,
  onClearLineAdjustment,
  onJumpToFinding,
}: BoqTabProps) {
  const [lineFilter, setLineFilter] = useState<'all' | 'affected' | 'review'>('all');
  const [query, setQuery] = useState('');

  const filteredLines = lines.filter((line) => {
    if (lineFilter === 'affected' && !line.affected) {
      return false;
    }
    if (lineFilter === 'review' && !line.needsReview) {
      return false;
    }
    const q = query.trim().toLowerCase();
    if (!q) {
      return true;
    }
    return `${line.lineId} ${line.category} ${line.clauseRef} ${line.description} ${line.notes}`
      .toLowerCase()
      .includes(q);
  });

  const activeLine =
    filteredLines.find((l) => l.lineId === selectedLineId) ??
    lines.find((l) => l.lineId === selectedLineId) ??
    filteredLines[0] ??
    null;

  const sliderValue = targetMarginBps ?? summary.targetMarginBps;

  return (
    <div>
      <section className="margin-panel" aria-label="Target margin sensitivity">
        <div>
          <div className="slider-label-row">
            <label htmlFor="target-margin-slider">Target Gross Margin Sensitivity</label>
            <span className="slider-readout">{formatBps(summary.targetMarginBps)}</span>
          </div>
          <input
            id="target-margin-slider"
            className="margin-slider"
            type="range"
            min={-500}
            max={6000}
            step={5}
            value={Math.max(-500, Math.min(6000, sliderValue))}
            onChange={(e) => onChangeTargetMarginBps(Number(e.target.value))}
          />
          <div className="slider-bounds">
            <span>-5.00%</span>
            <button
              type="button"
              className="btn-link"
              onClick={() => onChangeTargetMarginBps(undefined)}
            >
              Match baseline margin ({formatBps(summary.baselineMarginBps)})
            </button>
            <span>60.00%</span>
          </div>
        </div>

        <div className="margin-kpis">
          <div className="mini-kpi">
            <div className="mini-kpi-label">Target Bid (Ex-Tax)</div>
            <div className="mini-kpi-value">
              {formatCents(summary.targetMarginBidExTaxCents, currency)}
            </div>
          </div>
          <div className="mini-kpi">
            <div className="mini-kpi-label">Target Profit</div>
            <div
              className={`mini-kpi-value ${summary.targetMarginProfitCents < 0 ? 'tone-neg' : 'tone-pos'}`}
            >
              {formatCents(summary.targetMarginProfitCents, currency)}
            </div>
          </div>
          <div className="mini-kpi">
            <div className="mini-kpi-label">Vs Baseline Bid</div>
            <div
              className={`mini-kpi-value ${summary.targetMarginDeltaVsBaselineBidCents > 0 ? 'tone-warn' : 'tone-pos'}`}
            >
              {formatCents(summary.targetMarginDeltaVsBaselineBidCents, currency, true)}
            </div>
          </div>
          <div className="mini-kpi">
            <div className="mini-kpi-label">Unrepriced Rev. (Inc-Tax)</div>
            <div className="mini-kpi-value">
              {formatCents(summary.revisedBidIncTaxCents, currency)}
            </div>
          </div>
        </div>
      </section>

      <CostBarChart lines={lines} currency={currency} />

      <section className="panel-card" style={{ marginTop: 0 }}>
        <div className="panel-head-row">
          <h3>Bill of Quantities Recost Ledger</h3>
          <div className="filter-bar" style={{ marginBottom: 0 }}>
            <div className="filter-chips">
              <button
                type="button"
                className={`chip ${lineFilter === 'all' ? 'active' : ''}`}
                onClick={() => setLineFilter('all')}
              >
                All ({lines.length})
              </button>
              <button
                type="button"
                className={`chip ${lineFilter === 'affected' ? 'active' : ''}`}
                onClick={() => setLineFilter('affected')}
              >
                Impacted ({lines.filter((l) => l.affected).length})
              </button>
              <button
                type="button"
                className={`chip ${lineFilter === 'review' ? 'active' : ''}`}
                onClick={() => setLineFilter('review')}
              >
                Needs review ({lines.filter((l) => l.needsReview).length})
              </button>
            </div>
            <input
              type="search"
              className="search-input"
              aria-label="Filter BoQ lines"
              placeholder="Search line, clause, description..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        <div
          className="table-scroll"
          tabIndex={0}
          role="region"
          aria-label="Bill of Quantities recost ledger table"
        >
          <table className="data-table">
            <thead>
              <tr>
                <th>Line</th>
                <th>Description</th>
                <th>Clause</th>
                <th className="num">Qty (Base to Rev.)</th>
                <th className="num">Base Cost</th>
                <th className="num">Rev. Cost</th>
                <th className="num">Cost Delta</th>
                <th className="num">Rev. Margin</th>
                <th className="num">Target Bid Ex-Tax</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredLines.length === 0 ? (
                <tr>
                  <td colSpan={10} className="empty-state">
                    No BoQ lines match the active filter.
                  </td>
                </tr>
              ) : (
                filteredLines.map((line) => {
                  const isSelected = activeLine?.lineId === line.lineId;
                  const rowClasses = [
                    'boq-row',
                    line.affected ? 'affected' : '',
                    isSelected ? 'selected' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  const hasAdj = Boolean(lineAdjustments[line.lineId]);

                  return (
                    <tr
                      key={line.lineId}
                      className={rowClasses}
                      tabIndex={0}
                      aria-current={isSelected ? 'true' : undefined}
                      onClick={() => onSelectLine(line.lineId)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectLine(line.lineId);
                        }
                      }}
                    >
                      <td className="mono">
                        <strong>{line.lineId}</strong>
                        {hasAdj && (
                          <div>
                            <span className="pill chained" style={{ marginTop: '3px' }}>
                              Adjusted
                            </span>
                          </div>
                        )}
                      </td>
                      <td>
                        <div>{line.description}</div>
                        <div className="muted" style={{ fontSize: '11.5px' }}>
                          {line.category}
                        </div>
                        {line.unitFlipped && (
                          <div className="unit-flag-inline">
                            Unit flip: {line.baselineUnit} to {line.revisedUnit} ({line.appliedMultiplier}x)
                          </div>
                        )}
                      </td>
                      <td className="mono">{line.clauseRef}</td>
                      <td className="num">
                        {formatQtyMilli(line.baselineQtyMilli)} to {formatQtyMilli(line.revisedQtyMilli)}
                      </td>
                      <td className="num">{formatCents(line.baselineCostCents, currency)}</td>
                      <td className="num">{formatCents(line.revisedCostCents, currency)}</td>
                      <td
                        className={`num ${line.costDeltaCents > 0 ? 'tone-neg' : line.costDeltaCents < 0 ? 'tone-pos' : ''}`}
                      >
                        <strong>{formatCents(line.costDeltaCents, currency, true)}</strong>
                      </td>
                      <td
                        className={`num ${line.revisedMarginBps < 0 ? 'tone-neg' : line.marginDriftBps < 0 ? 'tone-warn' : ''}`}
                      >
                        {formatBps(line.revisedMarginBps)}
                      </td>
                      <td className="num">
                        {formatCents(line.targetMarginBidExTaxCents, currency)}
                      </td>
                      <td>
                        {line.needsReview ? (
                          <span className="pill status-needs_review">Needs review</span>
                        ) : line.affected ? (
                          <span className={`pill ${line.maxSeverity ? `sev-${line.maxSeverity}` : 'neutral'}`}>
                            Impacted
                          </span>
                        ) : (
                          <span className="pill neutral">Unchanged</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {activeLine && (
          <LineInspector
            key={`${activeLine.lineId}:${JSON.stringify(lineAdjustments[activeLine.lineId] ?? null)}:${activeLine.appliedMultiplier}:${activeLine.revisedQtyMilli}:${activeLine.additionalFeeCents}`}
            line={activeLine}
            currency={currency}
            adjustment={lineAdjustments[activeLine.lineId]}
            onSave={(adj) => onSaveLineAdjustment(activeLine.lineId, adj)}
            onClear={() => onClearLineAdjustment(activeLine.lineId)}
            onJumpToFinding={onJumpToFinding}
          />
        )}
      </section>
    </div>
  );
}
