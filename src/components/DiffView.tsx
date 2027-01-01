import { useState } from 'react';
import { formatQtyMilli, parseDecimalToCents, parseDecimalToMilli } from '../engine/money.ts';
import type { ClauseFinding, ReviewDecision } from '../engine/types.ts';

interface DiffViewProps {
  finding: ClauseFinding;
  decision: ReviewDecision | undefined;
  scheduleInvalid?: boolean;
  onSaveDecision: (decision: ReviewDecision) => void;
  onClearDecision: (findingId: string) => void;
  onJumpToLine: (lineId: string) => void;
}

export function DiffView({
  finding,
  decision,
  scheduleInvalid = false,
  onSaveDecision,
  onClearDecision,
  onJumpToLine,
}: DiffViewProps) {
  const initialMultText =
    decision?.overrideMultiplierFactor !== undefined && !finding.decisionStale
      ? String(decision.overrideMultiplierFactor)
      : finding.proposedMultiplierFactor !== null
        ? String(finding.proposedMultiplierFactor)
        : '1';
  const [note, setNote] = useState(decision?.note ?? '');
  const [overrideMult, setOverrideMult] = useState(initialMultText);
  const [overrideQty, setOverrideQty] = useState(
    decision?.overrideQtyMilli !== undefined && !finding.decisionStale
      ? formatQtyMilli(decision.overrideQtyMilli).replace(/,/g, '')
      : finding.proposedQuantityMilli !== null
        ? formatQtyMilli(finding.proposedQuantityMilli).replace(/,/g, '')
        : '',
  );
  const [overrideFee, setOverrideFee] = useState(
    decision?.overrideFlatFeeCents !== undefined && !finding.decisionStale
      ? (decision.overrideFlatFeeCents / 100).toFixed(2)
      : finding.proposedFlatFeeCents !== null
        ? (finding.proposedFlatFeeCents / 100).toFixed(2)
        : '',
  );
  const [formError, setFormError] = useState('');

  const submitDecision = (status: ReviewDecision['status']) => {
    setFormError('');
    const next: ReviewDecision = {
      findingId: finding.findingId,
      status,
      note: note.trim(),
      decidedAt: new Date().toISOString(),
      basisHash: finding.sourceHash,
    };

    if (status === 'overridden') {
      const mult = Number(overrideMult);
      if (!Number.isFinite(mult) || mult <= 0 || mult > 10000) {
        setFormError('Override multiplier must be a positive number up to 10000.');
        return;
      }
      next.overrideMultiplierFactor = mult;
      if (overrideMult.trim() === initialMultText) {
        const preservedRatio =
          decision?.overrideMultiplierRatio && !finding.decisionStale
            ? decision.overrideMultiplierRatio
            : finding.proposedMultiplierRatio;
        if (preservedRatio) {
          next.overrideMultiplierRatio = preservedRatio;
        }
      }

      if (overrideQty.trim() !== '') {
        try {
          const q = parseDecimalToMilli(overrideQty);
          if (q < 0) {
            throw new Error('Quantity must be non-negative.');
          }
          next.overrideQtyMilli = q;
        } catch {
          setFormError('Override quantity must be a valid non-negative decimal.');
          return;
        }
      }

      if (overrideFee.trim() !== '') {
        try {
          const fee = parseDecimalToCents(overrideFee);
          if (fee < 0) {
            throw new Error('Fee must be non-negative.');
          }
          next.overrideFlatFeeCents = fee;
        } catch {
          setFormError('Override flat fee must be a valid non-negative amount.');
          return;
        }
      }
    }

    onSaveDecision(next);
  };

  return (
    <section className="diff-panel" aria-label={`Clause detail for ${finding.clauseId}`}>
      <header className="diff-header">
        <div className="diff-title-row">
          <span className={`pill sev-${finding.severity}`}>{finding.severity}</span>
          <h3 className="mono">{finding.clauseId}</h3>
          <span className="pill neutral">{finding.changeType.replace(/_/g, ' ')}</span>
          <span className={`pill status-${finding.status}`}>{finding.status.replace(/_/g, ' ')}</span>
          {finding.hasChainedOverride && (
            <span className="pill chained">Chained override ({finding.chain.length} addenda)</span>
          )}
          {finding.source === 'nebius_token_factory' && (
            <span className="pill chained">Token Factory candidate</span>
          )}
          {finding.source === 'nebius_ai_cloud' && (
            <span className="pill chained">AI Cloud candidate</span>
          )}
        </div>
        <p className="diff-summary">{finding.summary}</p>
        <div className="diff-meta-strip">
          <span>
            <strong>Section:</strong> {finding.section}
          </span>
          <span>
            <strong>Shift:</strong> {finding.oldValueLabel} to {finding.newValueLabel}
          </span>
          <span>
            <strong>Confidence:</strong> {Math.round(finding.confidence * 100)}%
          </span>
          {finding.linkedLineIds.length > 0 ? (
            <span className="linked-lines">
              <strong>BoQ:</strong>{' '}
              {finding.linkedLineIds.map((lineId) => (
                <button
                  key={lineId}
                  type="button"
                  className="inline-link-btn mono"
                  onClick={() => onJumpToLine(lineId)}
                >
                  {lineId}
                </button>
              ))}
            </span>
          ) : scheduleInvalid ? (
            <span className="tone-neg">
              <strong>BoQ:</strong> Linkage incomplete (fix schedule errors)
            </span>
          ) : null}
        </div>
      </header>

      <div className="side-by-side-diff" role="region" aria-label="Side by side clause diff">
        <article className="diff-column diff-old">
          <div className="diff-col-head">
            <span className="diff-col-title">Baseline / Prior Clause</span>
            <span className={finding.oldSpan.verified ? 'span-ok' : 'span-bad'}>
              {finding.oldSpan.verified ? 'Span exact' : 'Span failed'}
            </span>
          </div>
          <div className="citation-meta mono">
            {finding.oldSpan.documentId} | L{finding.oldSpan.startLine}-{finding.oldSpan.endLine} | u:
            {finding.oldSpan.start}..{finding.oldSpan.end} | sha:{finding.oldSpan.sha256.slice(0, 12)}
          </div>
          <p className="diff-prose">
            {finding.diffTokens.filter((t) => t.kind !== 'insert').length === 0 ? (
              <span className="muted">(No matching baseline clause)</span>
            ) : (
              finding.diffTokens.map((tok, idx) =>
                tok.kind === 'insert' ? null : tok.kind === 'delete' ? (
                  <del key={idx} className="tok-del">
                    {tok.value}
                  </del>
                ) : (
                  <span key={idx}>{tok.value}</span>
                ),
              )
            )}
          </p>
        </article>

        <article className="diff-column diff-new">
          <div className="diff-col-head">
            <span className="diff-col-title">Effective Addendum Text</span>
            <span className={finding.newSpan.verified ? 'span-ok' : 'span-bad'}>
              {finding.newSpan.verified ? 'Span exact' : 'Span failed'}
            </span>
          </div>
          <div className="citation-meta mono">
            {finding.newSpan.documentId} | L{finding.newSpan.startLine}-{finding.newSpan.endLine} | u:
            {finding.newSpan.start}..{finding.newSpan.end} | sha:{finding.newSpan.sha256.slice(0, 12)}
          </div>
          <p className="diff-prose">
            {finding.diffTokens.map((tok, idx) =>
              tok.kind === 'delete' ? null : tok.kind === 'insert' ? (
                <ins key={idx} className="tok-ins">
                  {tok.value}
                </ins>
              ) : (
                <span key={idx}>{tok.value}</span>
              ),
            )}
          </p>
        </article>
      </div>

      {finding.chain.length > 1 && (
        <div className="chain-box">
          <h4>Chained Addendum History (no double-counting)</h4>
          <ol className="chain-list">
            {finding.chain.map((step) => (
              <li key={step.stepId} className={`chain-step chain-${step.chainStatus}`}>
                <div className="chain-step-head">
                  <strong>
                    Addendum {step.addendumSeq} ({step.reference})
                  </strong>
                  <span className={`pill chain-pill-${step.chainStatus}`}>
                    {step.chainStatus.replace(/_/g, ' ')}
                  </span>
                  <span className="mono chain-loc">
                    {step.issuedDate} | L{step.newSpan.startLine}-{step.newSpan.endLine} | u:{step.newSpan.start}..
                    {step.newSpan.end}
                  </span>
                </div>
                <p>
                  {step.oldValueLabel} to <strong>{step.newValueLabel}</strong>: {step.summary}
                </p>
              </li>
            ))}
          </ol>
        </div>
      )}

      {finding.decisionStale && decision && (
        <div className="upload-alert upload-alert-error" role="alert" style={{ marginTop: '12px', marginBottom: 0 }}>
          <strong>Stale reviewer decision (ignored):</strong> Prior status was{' '}
          <span className="mono">{decision.status.replace(/_/g, ' ')}</span>
          {decision.note ? ` ("${decision.note}")` : ''}. The source clause, currency, addendum chain, or BoQ linkage changed. Re-review the updated diff below and save a new decision or reset it.
        </div>
      )}

      {finding.reviewReasons.length > 0 && (
        <div className="review-notes-box">
          <h4>Audit & Ambiguity Notes</h4>
          <ul>
            {finding.reviewReasons.map((reason, idx) => (
              <li key={idx}>{reason}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="review-controls">
        <div className="review-controls-head">
          <h4>Human Review Decision</h4>
          {decision && (
            <button
              type="button"
              className="btn-link"
              onClick={() => onClearDecision(finding.findingId)}
            >
              Reset decision
            </button>
          )}
        </div>
        <div className="review-grid">
          <label className="field">
            <span>Override Multiplier</span>
            <input
              type="text"
              inputMode="decimal"
              value={overrideMult}
              onChange={(e) => setOverrideMult(e.target.value)}
              placeholder="1"
            />
          </label>
          <label className="field">
            <span>Override Qty (optional)</span>
            <input
              type="text"
              inputMode="decimal"
              value={overrideQty}
              onChange={(e) => setOverrideQty(e.target.value)}
              placeholder="Keep parsed"
            />
          </label>
          <label className="field">
            <span>Flat Fee (optional)</span>
            <input
              type="text"
              inputMode="decimal"
              value={overrideFee}
              onChange={(e) => setOverrideFee(e.target.value)}
              placeholder="0.00"
            />
          </label>
          <label className="field field-wide">
            <span>Reviewer Note</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Document quote confirmation or supplier rationale"
            />
          </label>
        </div>
        {formError && (
          <p className="inline-error" role="alert">
            {formError}
          </p>
        )}
        <div className="review-actions">
          <button type="button" className="btn btn-primary" onClick={() => submitDecision('accepted')}>
            Accept calculated impact
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => submitDecision('overridden')}>
            Apply override
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => submitDecision('no_impact')}>
            Mark no cost impact
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => submitDecision('deferred')}>
            Defer
          </button>
        </div>
      </div>
    </section>
  );
}
