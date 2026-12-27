import { useRef, useState } from 'react';
import { appendSampleBoqCsvRow, MAX_BOQ_ROWS } from '../engine/csv.ts';
import {
  detectScheduleFormat,
  linesToCanonicalCsv,
  MAX_SCHEDULE_UPLOAD_BYTES,
  MAX_TEXT_UPLOAD_BYTES,
  MAX_TOTAL_IMPORT_BYTES,
  parseBoqJson,
  SCHEDULE_UPLOAD_EXTENSIONS,
  stripBom,
  TEXT_UPLOAD_EXTENSIONS,
  validateUploadFile,
} from '../engine/import.ts';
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
  isCustomMode: boolean;
  scheduleInvalid: boolean;
  onChangeDraft: (next: EditableCaseDraft) => void;
  onResetCase: () => void;
  onClearCustom?: () => void;
}

function digestFor(documents: DocumentDigest[], id: string): DocumentDigest | undefined {
  return documents.find((d) => d.id === id);
}

function byteLengthUtf8(text: string): number {
  return new TextEncoder().encode(text).length;
}

function formatKb(bytes: number): string {
  if (bytes < 1000) {
    return `${bytes} B`;
  }
  return `${(bytes / 1000).toFixed(1)} KB`;
}

export function SourceEditor({
  draft,
  documents,
  csvErrors,
  isCustomMode,
  scheduleInvalid,
  onChangeDraft,
  onResetCase,
  onClearCustom,
}: SourceEditorProps) {
  const [newRowError, setNewRowError] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [uploadNotice, setUploadNotice] = useState('');
  const [uploadedNames, setUploadedNames] = useState<Record<string, string>>({});

  const baseFileRef = useRef<HTMLInputElement>(null);
  const newAddFileRef = useRef<HTMLInputElement>(null);
  const scheduleFileRef = useRef<HTMLInputElement>(null);

  const scheduleFormat = detectScheduleFormat(draft.boqCsv);
  const totalBytes =
    byteLengthUtf8(draft.baseline.text) +
    draft.addenda.reduce((sum, doc) => sum + byteLengthUtf8(doc.text), 0) +
    byteLengthUtf8(draft.boqCsv);

  const checkTotalBudget = (replacedBytes: number, incomingBytes: number, label: string): boolean => {
    const projected = totalBytes - replacedBytes + incomingBytes;
    if (projected > MAX_TOTAL_IMPORT_BYTES) {
      setUploadError(
        `${label}: total workspace size (${formatKb(projected)}) would exceed the ${Math.round(MAX_TOTAL_IMPORT_BYTES / 1000)} KB safety limit.`,
      );
      return false;
    }
    return true;
  };

  const readFileText = async (
    file: File,
    allowedExtensions: readonly string[],
    maxBytes: number,
    replacedBytes: number,
    label: string,
  ): Promise<{ safeName: string; text: string } | null> => {
    setUploadError('');
    setUploadNotice('');
    const check = validateUploadFile(file, allowedExtensions, maxBytes, label);
    if (!check.ok) {
      setUploadError(check.error);
      return null;
    }
    if (!checkTotalBudget(replacedBytes, file.size, label)) {
      return null;
    }
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const hadUtf8Bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
      const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
      if (raw.includes('\u0000')) {
        setUploadError(`${label}: "${check.safeName}" appears to be binary rather than UTF-8 plain text.`);
        return null;
      }
      const hadBom = hadUtf8Bom || raw.startsWith('\uFEFF');
      const cleaned = stripBom(raw);
      if (!cleaned.trim()) {
        setUploadError(`${label}: "${check.safeName}" contains no readable text.`);
        return null;
      }
      const bomNote = hadBom ? ' (UTF-8 BOM stripped)' : '';
      setUploadNotice(`Loaded "${check.safeName}" (${formatKb(file.size)})${bomNote} into ${label}.`);
      return { safeName: check.safeName, text: cleaned };
    } catch (err) {
      if (err instanceof TypeError) {
        setUploadError(
          `${label}: "${check.safeName}" contains invalid UTF-8 bytes (re-save as UTF-8 instead of Latin-1 or Windows-1252 and try again).`,
        );
      } else {
        setUploadError(`${label}: could not read "${check.safeName}".`);
      }
      return null;
    }
  };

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

  const handleUploadBaseline = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const loaded = await readFileText(
      file,
      TEXT_UPLOAD_EXTENSIONS,
      MAX_TEXT_UPLOAD_BYTES,
      byteLengthUtf8(draft.baseline.text),
      'Baseline RFP',
    );
    if (!loaded) return;
    setUploadedNames((prev) => ({ ...prev, [draft.baseline.id]: loaded.safeName }));
    updateBaseline({
      text: loaded.text,
      title: isCustomMode && draft.baseline.title === 'Custom Baseline RFP' ? loaded.safeName : draft.baseline.title,
    });
  };

  const handleUploadExistingAddendum = async (
    index: number,
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const target = draft.addenda[index];
    if (!target) return;
    const loaded = await readFileText(
      file,
      TEXT_UPLOAD_EXTENSIONS,
      MAX_TEXT_UPLOAD_BYTES,
      byteLengthUtf8(target.text),
      `Addendum ${target.addendumSeq}`,
    );
    if (!loaded) return;
    setUploadedNames((prev) => ({ ...prev, [target.id]: loaded.safeName }));
    updateAddendum(index, { text: loaded.text });
  };

  const handleUploadNewAddendum = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const maxSeq = draft.addenda.reduce((max, doc) => Math.max(max, doc.addendumSeq), 0);
    const nextSeq = maxSeq + 1;
    const loaded = await readFileText(
      file,
      TEXT_UPLOAD_EXTENSIONS,
      MAX_TEXT_UPLOAD_BYTES,
      0,
      `New Addendum ${nextSeq}`,
    );
    if (!loaded) return;
    const today = new Date().toISOString().slice(0, 10);
    const id = `add${nextSeq}-${draft.caseId}-${Date.now().toString(36)}`;
    setUploadedNames((prev) => ({ ...prev, [id]: loaded.safeName }));
    onChangeDraft({
      ...draft,
      addenda: [
        ...draft.addenda,
        {
          id,
          kind: 'addendum',
          addendumSeq: nextSeq,
          title: loaded.safeName,
          reference: `ADD-UPLOAD-${String(nextSeq).padStart(2, '0')}`,
          issuedDate: today,
          text: loaded.text,
        },
      ],
    });
  };

  const handleUploadSchedule = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const loaded = await readFileText(
      file,
      SCHEDULE_UPLOAD_EXTENSIONS,
      MAX_SCHEDULE_UPLOAD_BYTES,
      byteLengthUtf8(draft.boqCsv),
      'Cost Schedule',
    );
    if (!loaded) return;
    setUploadedNames((prev) => ({ ...prev, schedule: loaded.safeName }));
    onChangeDraft({ ...draft, boqCsv: loaded.text });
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

  const clearLocalFeedback = () => {
    setNewRowError('');
    setUploadError('');
    setUploadNotice('');
    setUploadedNames({});
  };

  const appendSampleBoqRow = () => {
    setNewRowError('');
    if (scheduleFormat === 'json') {
      try {
        const parsed = parseBoqJson(draft.boqCsv);
        const onlyEmptyArrayError =
          parsed.errors.length === 1 &&
          parsed.errors[0]?.column === 'json' &&
          parsed.errors[0]?.message === 'JSON cost schedule contains zero rows.';
        if (parsed.errors.length > 0 && parsed.lines.length === 0 && !onlyEmptyArrayError) {
          setNewRowError('Fix JSON syntax errors before appending a row.');
          return;
        }
        const rawParsed = JSON.parse(stripBom(draft.boqCsv).trim()) as unknown;
        const existingIds = new Set(parsed.lines.map((line) => line.lineId));
        let nextNum = 500 + parsed.lines.length;
        let nextId = `ITEM-${nextNum}`;
        while (existingIds.has(nextId)) {
          nextNum += 1;
          nextId = `ITEM-${nextNum}`;
        }
        const sampleRow = {
          line_id: nextId,
          category: 'Misc',
          clause_ref: 'C-1.1',
          description: 'Additional editable scope line',
          unit: 'unit',
          quantity: 1,
          unit_cost: 250,
          unit_price: 325,
          tax_percent: 21,
          shipping_flag: false,
          notes: 'Added in offline editor',
        };
        if (Array.isArray(rawParsed)) {
          if (rawParsed.length >= MAX_BOQ_ROWS) {
            setNewRowError(`JSON cost schedule already has ${MAX_BOQ_ROWS} rows (maximum safe limit).`);
            return;
          }
          onChangeDraft({ ...draft, boqCsv: JSON.stringify([...rawParsed, sampleRow], null, 2) });
          return;
        }
        if (rawParsed && typeof rawParsed === 'object') {
          const obj = rawParsed as Record<string, unknown>;
          for (const key of ['lines', 'items', 'boq', 'partidas', 'schedule']) {
            if (Array.isArray(obj[key])) {
              const arr = obj[key] as unknown[];
              if (arr.length >= MAX_BOQ_ROWS) {
                setNewRowError(`JSON cost schedule already has ${MAX_BOQ_ROWS} rows (maximum safe limit).`);
                return;
              }
              onChangeDraft({
                ...draft,
                boqCsv: JSON.stringify({ ...obj, [key]: [...arr, sampleRow] }, null, 2),
              });
              return;
            }
          }
        }
        setNewRowError('Could not locate array field inside JSON schedule.');
      } catch {
        setNewRowError('Could not append a row to the JSON schedule.');
      }
      return;
    }

    const appended = appendSampleBoqCsvRow(draft.boqCsv, {
      jurisdiction: draft.jurisdiction,
    });
    if (!appended.ok) {
      setNewRowError(appended.error);
      return;
    }
    onChangeDraft({
      ...draft,
      boqCsv: appended.csv,
    });
  };

  const handleLoadJsonExample = () => {
    setUploadError('');
    setNewRowError('');
    const sampleJson = JSON.stringify(
      {
        partidas: [
          {
            codigo: 'CUST-101',
            categoria: 'Alumbrado',
            clausula: 'C-1.1',
            descripcion: 'Luminaire LED 60W plaza',
            unidad: 'unidad',
            cantidad: 100,
            coste_unitario: '120,00 €',
            precio_unitario: '160,00 €',
            iva: '21%',
            transporte: false,
            notas: 'Ejemplo JSON bilingüe',
          },
          {
            codigo: 'CUST-201',
            categoria: 'Compliance',
            clausula: 'C-2.1',
            descripcion: 'Energy audit certification',
            unidad: 'lote',
            cantidad: 1,
            coste_unitario: 0,
            precio_unitario: 0,
            iva: 21,
            transporte: false,
            notas: 'Optional in baseline RFP',
          },
          {
            codigo: 'CUST-401',
            categoria: 'Logística',
            clausula: 'C-4.1',
            descripcion: 'Municipal warehouse delivery',
            unidad: 'lote',
            cantidad: 1,
            coste_unitario: '1.200,00 €',
            precio_unitario: '1.550,00 €',
            iva: 21,
            transporte: true,
            notas: 'Freight target line',
          },
        ],
      },
      null,
      2,
    );
    onChangeDraft({ ...draft, boqCsv: sampleJson });
    setUploadNotice('Loaded sample JSON cost schedule with Spanish currency and field aliases.');
  };

  const handleConvertJsonToCsv = () => {
    setNewRowError('');
    const parsed = parseBoqJson(draft.boqCsv);
    if (parsed.errors.length > 0 || parsed.lines.length === 0) {
      setNewRowError('Fix JSON schedule errors before converting to canonical CSV.');
      return;
    }
    onChangeDraft({ ...draft, boqCsv: linesToCanonicalCsv(parsed.lines) });
    setUploadNotice(`Converted ${parsed.lines.length} JSON schedule row(s) to canonical CSV.`);
  };

  const baseDigest = digestFor(documents, draft.baseline.id);

  return (
    <div className="editor-stack">
      <div className="editor-card">
        <div className="panel-head-row">
          <h3>{isCustomMode ? 'Custom Paste & Upload Workspace' : 'Case Metadata & Offline Recompute'}</h3>
          <div className="review-actions">
            <input
              ref={newAddFileRef}
              type="file"
              accept=".txt,.md,.text"
              className="sr-only"
              aria-label="Upload new addendum file"
              onChange={handleUploadNewAddendum}
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => newAddFileRef.current?.click()}
            >
              Upload addendum file
            </button>
            <button type="button" className="btn btn-primary" onClick={addAddendum}>
              Add addendum
            </button>
            {isCustomMode && onClearCustom && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  clearLocalFeedback();
                  onClearCustom();
                }}
              >
                Clear inputs
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                clearLocalFeedback();
                onResetCase();
              }}
            >
              {isCustomMode ? 'Load ES/EN starter' : 'Reset built-in case'}
            </button>
          </div>
        </div>
        <p className="muted" style={{ margin: '0 0 10px', fontSize: '12.5px' }}>
          All text edits and file uploads stay inside the browser, using integer-cents math and live SHA-256 Unicode citation verification with zero server requests. Max 500 KB per file ({formatKb(totalBytes)} / 1.5 MB used).
        </p>

        {uploadError && (
          <div className="upload-alert upload-alert-error" role="alert">
            {uploadError}
          </div>
        )}
        {uploadNotice && (
          <div className="server-notice" role="status" style={{ marginBottom: '12px' }}>
            {uploadNotice}
          </div>
        )}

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
          <div className="review-actions">
            <input
              ref={baseFileRef}
              type="file"
              accept=".txt,.md,.text"
              className="sr-only"
              aria-label="Upload baseline RFP file"
              onChange={handleUploadBaseline}
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => baseFileRef.current?.click()}
            >
              Upload baseline (.txt/.md)
            </button>
            <span className="pill neutral">Sequence 0</span>
          </div>
        </div>
        {uploadedNames[draft.baseline.id] && (
          <p className="muted mono" style={{ margin: '0 0 8px', fontSize: '11.5px' }}>
            Uploaded file: {uploadedNames[draft.baseline.id]}
          </p>
        )}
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
            placeholder="Paste arbitrary RFP plain text, headings (Sección 1 / Section 1 / # Heading), or bracketed clauses like [C-1.1]..."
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
                <label className="btn btn-secondary file-btn-label">
                  Upload (.txt/.md)
                  <input
                    type="file"
                    accept=".txt,.md,.text"
                    className="sr-only"
                    aria-label={`Upload Addendum ${doc.addendumSeq} file`}
                    onChange={(e) => handleUploadExistingAddendum(idx, e)}
                  />
                </label>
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
            {uploadedNames[doc.id] && (
              <p className="muted mono" style={{ margin: '0 0 8px', fontSize: '11.5px' }}>
                Uploaded file: {uploadedNames[doc.id]}
              </p>
            )}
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
                placeholder="Paste addendum text in plain prose or bracketed [C-1.1] (amends C-1.1) / (modifica C-1.1) format..."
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

      <section className="editor-card" aria-label="BoQ CSV or JSON editor">
        <div className="panel-head-row">
          <div className="schedule-title-group">
            <h3>Cost Schedule (CSV or JSON)</h3>
            <span className={`pill ${scheduleFormat === 'json' ? 'chained' : 'neutral'}`}>
              {scheduleFormat === 'json' ? 'JSON schedule' : 'CSV schedule'}
            </span>
          </div>
          <div className="review-actions">
            <input
              ref={scheduleFileRef}
              type="file"
              accept=".csv,.tsv,.json,.txt"
              className="sr-only"
              aria-label="Upload CSV or JSON cost schedule"
              onChange={handleUploadSchedule}
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => scheduleFileRef.current?.click()}
            >
              Upload CSV / JSON
            </button>
            {isCustomMode && (
              <button type="button" className="btn btn-secondary" onClick={handleLoadJsonExample}>
                Load JSON example
              </button>
            )}
            {scheduleFormat === 'json' && (
              <button type="button" className="btn btn-secondary" onClick={handleConvertJsonToCsv}>
                Convert to CSV
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={appendSampleBoqRow}>
              Add sample row
            </button>
          </div>
        </div>
        {uploadedNames.schedule && (
          <p className="muted mono" style={{ margin: '0 0 8px', fontSize: '11.5px' }}>
            Uploaded file: {uploadedNames.schedule}
          </p>
        )}
        <p className="muted wrap-anywhere" style={{ margin: '0 0 8px', fontSize: '12px' }}>
          CSV supports <span className="mono">,</span> or <span className="mono">;</span> delimiters and Spanish decimals/currency (<span className="mono">1.234,56 €</span>). Columns: <span className="mono wrap-anywhere">line_id,category,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent,shipping_flag,notes</span> (aliases: <span className="mono">vat_percent</span>, <span className="mono">iva</span>, <span className="mono">categoria</span>, <span className="mono">clausula</span>, <span className="mono">coste_unitario</span>, <span className="mono">precio_unitario</span>). JSON accepts an array or <span className="mono">{'{ lines | items | boq | partidas | schedule }'}</span>. UTF-8 BOM stripped automatically.
        </p>
        {newRowError && (
          <p className="inline-error" role="alert">
            {newRowError}
          </p>
        )}
        {scheduleInvalid && (
          <div className="upload-alert upload-alert-error" role="alert">
            Schedule validation failed. Monetary totals, cost chart, exports, and server trace dispatch are blocked until resolved. Document digests and Clause Diff remain live.
          </div>
        )}
        {csvErrors.length > 0 && (
          <div className="review-notes-box" role="alert" style={{ marginBottom: '10px', marginTop: 0 }}>
            <h4>Schedule Validation Issues ({csvErrors.length})</h4>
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
          <span className="sr-only">Bill of Quantities CSV or JSON</span>
          <textarea
            className="doc-textarea csv-textarea"
            aria-label="Bill of Quantities CSV or JSON"
            placeholder="Paste CSV (comma or semicolon) or JSON cost schedule..."
            value={draft.boqCsv}
            onChange={(e) => onChangeDraft({ ...draft, boqCsv: e.target.value })}
          />
        </label>
      </section>
    </div>
  );
}
