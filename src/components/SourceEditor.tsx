import { useState } from 'react';
import type {
  CsvParseError,
  CurrencyCode,
  DocumentDigest,
  TenderDocumentInput,
} from '../engine/types.ts';

export interface EditableCaseDraft {
  caseId: string;
  title: string;
  buyer: string;
  jurisdiction: 'EU' | 'US';
  referenceCode: string;
  currency: CurrencyCode;
  submissionWindow: string;
  scenarioSummary: string;
  baseline: TenderDocumentInput;
  addenda: TenderDocumentInput[];
  boqCsv: string;
}

interface SourceEditorProps {
  draft: EditableCaseDraft;
  documents: DocumentDigest[];
  csvErrors: CsvParseError[];
  onChangeDraft: (next: EditableCaseDraft) => void;
  onResetCase: () => void;
}

function digestFor(documents: DocumentDigest[], id: string): DocumentDigest | undefined {
  return documents.find((d) => d.id === id);
}

export function SourceEditor({
  draft,
  documents,
  csvErrors,
  onChangeDraft,
  onResetCase,
}: SourceEditorProps) {
  const [newRowError, setNewRowError] = useState('');

  const updateBaseline = (patch: Partial<TenderDocumentInput>) => {
    onChangeDraft({
      ...draft,
      baseline: {
        ...draft.baseline,
        ...patch,
        kind: 'baseline',
        addendumSeq: 0,
      },
    });
  };

  const updateAddendum = (index: number, patch: Partial<TenderDocumentInput>) => {
    const nextAddenda = draft.addenda.map((doc, idx) =>
      idx === index ? { ...doc, ...patch, kind: 'addendum' as const } : doc,
    );
    onChangeDraft({ ...draft, addenda: nextAddenda });
  };

  const addAddendum = () => {
    const maxSeq = draft.addenda.reduce((max, doc) => Math.max(max, doc.addendumSeq), 0);
    const nextSeq = maxSeq + 1;
    const today = new Date().toISOString().slice(0, 10);
    const id = `add${nextSeq}-${draft.caseId}-${Date.now().toString(36)}`;
    const nextDoc: TenderDocumentInput = {
      id,
      kind: 'addendum',
      addendumSeq: nextSeq,
      title: `Addendum ${nextSeq}: Additional Clarification`,
      reference: `ADD-CUSTOM-${String(nextSeq).padStart(2, '0')}`,
      issuedDate: today,
      text: `# Official Addendum ${nextSeq} (ADD-CUSTOM-${String(nextSeq).padStart(2, '0')})\n\n## Section 1: Scope Update\n[C-1.1] (amends C-1.1) Replace text here with the exact official amendment clause.`,
    };
    onChangeDraft({ ...draft, addenda: [...draft.addenda, nextDoc] });
  };

  const removeAddendum = (index: number) => {
    const nextAddenda = draft.addenda.filter((_, idx) => idx !== index);
    onChangeDraft({ ...draft, addenda: nextAddenda });
  };

  const moveAddendum = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= draft.addenda.length) {
      return;
    }
    const copy = [...draft.addenda];
    const current = copy[index]!;
    const neighbor = copy[target]!;
    const currentSeq = current.addendumSeq;
    copy[index] = { ...neighbor, addendumSeq: currentSeq };
    copy[target] = { ...current, addendumSeq: neighbor.addendumSeq };
    copy.sort((a, b) => a.addendumSeq - b.addendumSeq);
    onChangeDraft({ ...draft, addenda: copy });
  };

  const appendSampleBoqRow = () => {
    setNewRowError('');
    try {
      const lines = draft.boqCsv.trimEnd().split(/\r?\n/);
      const nextNum = 500 + lines.length;
      const prefix = draft.jurisdiction === 'US' ? 'US' : 'BOQ';
      const newLine = `${prefix}-${nextNum},Misc,C-1.1,"Additional editable scope line",unit,1,250.00,325.00,0,false,"Added in offline editor"`;
      onChangeDraft({
        ...draft,
        boqCsv: `${draft.boqCsv.trimEnd()}\n${newLine}`,
      });
    } catch {
      setNewRowError('Could not append a BoQ CSV row.');
    }
  };

  const baseDigest = digestFor(documents, draft.baseline.id);

  return (
    <div className="editor-stack">
      <div className="editor-card">
        <div className="panel-head-row">
          <h3>Case Metadata & Offline Recompute</h3>
          <div className="review-actions">
            <button type="button" className="btn btn-primary" onClick={addAddendum}>
              Add addendum
            </button>
            <button type="button" className="btn btn-ghost" onClick={onResetCase}>
              Reset built-in case
            </button>
          </div>
        </div>
        <p className="muted" style={{ margin: '0 0 12px', fontSize: '12.5px' }}>
          All text edits recalculate deterministically in the browser using integer-cents math and live SHA-256 Unicode citation verification. Zero external network traffic is used.
        </p>
        <div className="editor-meta-grid">
          <label className="field">
            <span>Tender Title</span>
            <input
              type="text"
              value={draft.title}
              onChange={(e) => onChangeDraft({ ...draft, title: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Contracting Authority / Buyer</span>
            <input
              type="text"
              value={draft.buyer}
              onChange={(e) => onChangeDraft({ ...draft, buyer: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Reference Code</span>
            <input
              type="text"
              className="mono"
              value={draft.referenceCode}
              onChange={(e) => onChangeDraft({ ...draft, referenceCode: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Jurisdiction</span>
            <select
              value={draft.jurisdiction}
              onChange={(e) =>
                onChangeDraft({ ...draft, jurisdiction: e.target.value === 'US' ? 'US' : 'EU' })
              }
            >
              <option value="EU">EU</option>
              <option value="US">US</option>
            </select>
          </label>
          <label className="field">
            <span>Currency</span>
            <select
              value={draft.currency}
              onChange={(e) =>
                onChangeDraft({ ...draft, currency: e.target.value === 'USD' ? 'USD' : 'EUR' })
              }
            >
              <option value="EUR">EUR</option>
              <option value="USD">USD</option>
            </select>
          </label>
          <label className="field">
            <span>Submission Window</span>
            <input
              type="text"
              value={draft.submissionWindow}
              onChange={(e) => onChangeDraft({ ...draft, submissionWindow: e.target.value })}
            />
          </label>
        </div>
      </div>

      <section className="editor-card" aria-label="Baseline RFP editor">
        <div className="panel-head-row">
          <h3>Baseline RFP Document</h3>
          <span className="pill neutral">Sequence 0</span>
        </div>
        <div className="editor-meta-grid">
          <label className="field">
            <span>Title</span>
            <input
              type="text"
              value={draft.baseline.title}
              onChange={(e) => updateBaseline({ title: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Reference</span>
            <input
              type="text"
              className="mono"
              value={draft.baseline.reference}
              onChange={(e) => updateBaseline({ reference: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Issued Date</span>
            <input
              type="text"
              className="mono"
              value={draft.baseline.issuedDate}
              onChange={(e) => updateBaseline({ issuedDate: e.target.value })}
            />
          </label>
        </div>
        <label className="field">
          <span className="sr-only">Baseline RFP Text</span>
          <textarea
            className="doc-textarea"
            aria-label="Baseline RFP text"
            value={draft.baseline.text}
            onChange={(e) => updateBaseline({ text: e.target.value })}
          />
        </label>
        {baseDigest && (
          <div className="digest-line mono">
            id:{baseDigest.id} | sha256:{baseDigest.sha256} | {baseDigest.lineCount} lines | {baseDigest.charCount} chars | {baseDigest.clauseCount} clauses
          </div>
        )}
      </section>

      {draft.addenda.map((doc, idx) => {
        const digest = digestFor(documents, doc.id);
        return (
          <section
            key={doc.id}
            className="editor-card"
            aria-label={`Addendum ${doc.addendumSeq} editor`}
          >
            <div className="panel-head-row">
              <h3>
                Addendum {doc.addendumSeq}: {doc.reference || 'Untitled'}
              </h3>
              <div className="review-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={idx === 0}
                  onClick={() => moveAddendum(idx, -1)}
                >
                  Move earlier
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={idx === draft.addenda.length - 1}
                  onClick={() => moveAddendum(idx, 1)}
                >
                  Move later
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => removeAddendum(idx)}
                >
                  Remove
                </button>
              </div>
            </div>
            <div className="editor-meta-grid">
              <label className="field">
                <span>Title</span>
                <input
                  type="text"
                  value={doc.title}
                  onChange={(e) => updateAddendum(idx, { title: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Reference</span>
                <input
                  type="text"
                  className="mono"
                  value={doc.reference}
                  onChange={(e) => updateAddendum(idx, { reference: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Issued Date</span>
                <input
                  type="text"
                  className="mono"
                  value={doc.issuedDate}
                  onChange={(e) => updateAddendum(idx, { issuedDate: e.target.value })}
                />
              </label>
            </div>
            <label className="field">
              <span className="sr-only">Addendum {doc.addendumSeq} Text</span>
              <textarea
                className="doc-textarea"
                aria-label={`Addendum ${doc.addendumSeq} text`}
                value={doc.text}
                onChange={(e) => updateAddendum(idx, { text: e.target.value })}
              />
            </label>
            {digest && (
              <div className="digest-line mono">
                id:{digest.id} | seq:{digest.addendumSeq} | sha256:{digest.sha256} | {digest.lineCount} lines | {digest.charCount} chars | {digest.clauseCount} clauses
              </div>
            )}
          </section>
        );
      })}

      <section className="editor-card" aria-label="BoQ CSV editor">
        <div className="panel-head-row">
          <h3>Bill of Quantities (BoQ CSV)</h3>
          <button type="button" className="btn btn-secondary" onClick={appendSampleBoqRow}>
            Add sample BoQ row
          </button>
        </div>
        <p className="muted wrap-anywhere" style={{ margin: '0 0 8px', fontSize: '12px' }}>
          Columns: <span className="mono wrap-anywhere">line_id,category,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent,shipping_flag,notes</span> (EU <span className="mono">vat_percent</span> alias supported).
        </p>
        {newRowError && (
          <p className="inline-error" role="alert">
            {newRowError}
          </p>
        )}
        {csvErrors.length > 0 && (
          <div className="review-notes-box" role="alert" style={{ marginBottom: '10px', marginTop: 0 }}>
            <h4>CSV Validation Issues ({csvErrors.length})</h4>
            <ul>
              {csvErrors.map((err, idx) => (
                <li key={idx}>
                  Row {err.row} ({err.column}): {err.message}
                </li>
              ))}
            </ul>
          </div>
        )}
        <label className="field">
          <span className="sr-only">Bill of Quantities CSV</span>
          <textarea
            className="doc-textarea csv-textarea"
            aria-label="Bill of Quantities CSV"
            value={draft.boqCsv}
            onChange={(e) => onChangeDraft({ ...draft, boqCsv: e.target.value })}
          />
        </label>
      </section>
    </div>
  );
}
