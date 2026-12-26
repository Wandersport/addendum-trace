import { useMemo, useState } from 'react';
import { TENDER_CASES, getCaseById } from './engine/cases.ts';
import {
  buildBidRevisionBriefPayload,
  renderBidRevisionBriefHtml,
  renderBidRevisionBriefJson,
  sanitizeExternalUrl,
} from './engine/export.ts';
import { formatBps, formatCents } from './engine/money.ts';
import { traceTender } from './engine/tracer.ts';
import type {
  BoqLineAdjustment,
  ReviewDecision,
  TenderCaseDefinition,
  TraceRequest,
  TraceResult,
} from './engine/types.ts';
import { BoqTab } from './components/BoqTab.tsx';
import { DiffView } from './components/DiffView.tsx';
import {
  isAllowedLoopbackServerUrl,
  ServerPanel,
  type ServerHealthSnapshot,
} from './components/ServerPanel.tsx';
import { SourceEditor, type EditableCaseDraft } from './components/SourceEditor.tsx';

type WorkspaceTab = 'diff' | 'boq' | 'risks' | 'sources' | 'server';
type FindingFilter = 'all' | 'review' | 'high' | 'unit_flip' | 'chained' | 'freight_mandate';
type RiskFilter = 'all' | 'critical' | 'high' | 'review_required' | 'mitigated';

interface CaseWorkspaceState {
  draft: EditableCaseDraft;
  reviewDecisions: Record<string, ReviewDecision>;
  lineAdjustments: Record<string, BoqLineAdjustment>;
  targetMarginBps: number | undefined;
  useOfflineSampleFixtures: boolean;
  serverResult: TraceResult | null;
  serverStale: boolean;
}

const WORKSPACE_TABS: WorkspaceTab[] = ['diff', 'boq', 'risks', 'sources', 'server'];

function cloneDraftFromCase(def: TenderCaseDefinition): EditableCaseDraft {
  return {
    caseId: def.id,
    title: def.title,
    buyer: def.buyer,
    jurisdiction: def.jurisdiction,
    referenceCode: def.referenceCode,
    currency: def.currency,
    submissionWindow: def.submissionWindow,
    scenarioSummary: def.scenarioSummary,
    baseline: { ...def.baseline },
    addenda: def.addenda.map((doc) => ({ ...doc })),
    boqCsv: def.boqCsv,
  };
}

function createInitialCaseState(def: TenderCaseDefinition): CaseWorkspaceState {
  return {
    draft: cloneDraftFromCase(def),
    reviewDecisions: {},
    lineAdjustments: {},
    targetMarginBps: undefined,
    useOfflineSampleFixtures: false,
    serverResult: null,
    serverStale: false,
  };
}

function buildInitialStore(): Record<string, CaseWorkspaceState> {
  const store: Record<string, CaseWorkspaceState> = {};
  for (const def of TENDER_CASES) {
    store[def.id] = createInitialCaseState(def);
  }
  return store;
}

function safeFileSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'bid-brief';
}

function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildTraceRequest(
  state: CaseWorkspaceState,
  def: TenderCaseDefinition,
  options: { useNebius?: boolean; lookupStandards?: boolean } = {},
): TraceRequest {
  return {
    caseId: state.draft.caseId,
    title: state.draft.title,
    buyer: state.draft.buyer,
    jurisdiction: state.draft.jurisdiction,
    referenceCode: state.draft.referenceCode,
    currency: state.draft.currency,
    baseline: state.draft.baseline,
    addenda: state.draft.addenda,
    boqCsv: state.draft.boqCsv,
    targetMarginBps: state.targetMarginBps,
    reviewDecisions: state.reviewDecisions,
    lineAdjustments: state.lineAdjustments,
    useOfflineSampleFixtures: state.useOfflineSampleFixtures,
    externalStandards: state.useOfflineSampleFixtures ? def.offlineStandardFixtures : undefined,
    useNebius: Boolean(options.useNebius),
    lookupStandards: Boolean(options.lookupStandards),
  };
}

export function App() {
  const [activeCaseId, setActiveCaseId] = useState<string>(TENDER_CASES[0]!.id);
  const [store, setStore] = useState<Record<string, CaseWorkspaceState>>(buildInitialStore);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('diff');
  const [findingFilter, setFindingFilter] = useState<FindingFilter>('all');
  const [findingQuery, setFindingQuery] = useState('');
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [riskFilter, setRiskFilter] = useState<RiskFilter>('all');
  const [exportNotice, setExportNotice] = useState('');

  const [serverUrl, setServerUrl] = useState('http://127.0.0.1:8787');
  const [useNebius, setUseNebius] = useState(false);
  const [lookupStandards, setLookupStandards] = useState(false);
  const [serverHealth, setServerHealth] = useState<ServerHealthSnapshot | null>(null);
  const [serverBusy, setServerBusy] = useState(false);
  const [serverError, setServerError] = useState('');
  const [serverStatus, setServerStatus] = useState('');

  const activeCaseDef = getCaseById(activeCaseId);
  const activeState = store[activeCaseDef.id] ?? createInitialCaseState(activeCaseDef);

  const localTrace = useMemo(
    () => traceTender(buildTraceRequest(activeState, activeCaseDef)),
    [activeState, activeCaseDef],
  );

  const activeTrace = activeState.serverResult ?? localTrace;
  const serverActive = Boolean(activeState.serverResult);

  const updateActiveCase = (updater: (prev: CaseWorkspaceState) => CaseWorkspaceState) => {
    setStore((prev) => {
      const current = prev[activeCaseDef.id] ?? createInitialCaseState(activeCaseDef);
      return {
        ...prev,
        [activeCaseDef.id]: updater(current),
      };
    });
  };

  const applyLocalMutation = (updater: (prev: CaseWorkspaceState) => CaseWorkspaceState) => {
    updateActiveCase((prev) => {
      const next = updater(prev);
      if (prev.serverResult) {
        return {
          ...next,
          serverResult: null,
          serverStale: true,
        };
      }
      return next;
    });
    setExportNotice('');
  };

  const handleSelectCase = (caseId: string) => {
    setActiveCaseId(caseId);
    setFindingFilter('all');
    setFindingQuery('');
    setSelectedFindingId(null);
    setSelectedLineId(null);
    setRiskFilter('all');
    setExportNotice('');
    setServerError('');
    setServerStatus('');
  };

  const handleResetActiveCase = () => {
    updateActiveCase(() => createInitialCaseState(activeCaseDef));
    setSelectedFindingId(null);
    setSelectedLineId(null);
    setServerError('');
    setServerStatus('');
    setExportNotice(`Reset ${activeCaseDef.shortLabel} to its built-in sample documents.`);
  };

  const handleSaveDecision = (decision: ReviewDecision) => {
    applyLocalMutation((prev) => ({
      ...prev,
      reviewDecisions: {
        ...prev.reviewDecisions,
        [decision.findingId]: decision,
      },
    }));
  };

  const handleClearDecision = (findingId: string) => {
    applyLocalMutation((prev) => {
      const nextDecisions = { ...prev.reviewDecisions };
      delete nextDecisions[findingId];
      return { ...prev, reviewDecisions: nextDecisions };
    });
  };

  const handleSaveLineAdjustment = (lineId: string, adjustment: BoqLineAdjustment) => {
    applyLocalMutation((prev) => ({
      ...prev,
      lineAdjustments: {
        ...prev.lineAdjustments,
        [lineId]: adjustment,
      },
    }));
  };

  const handleClearLineAdjustment = (lineId: string) => {
    applyLocalMutation((prev) => {
      const nextAdjustments = { ...prev.lineAdjustments };
      delete nextAdjustments[lineId];
      return { ...prev, lineAdjustments: nextAdjustments };
    });
  };

  const handleJumpToLine = (lineId: string) => {
    setSelectedLineId(lineId);
    setActiveTab('boq');
  };

  const handleJumpToFinding = (findingId: string) => {
    setFindingFilter('all');
    setFindingQuery('');
    setSelectedFindingId(findingId);
    setActiveTab('diff');
  };

  const handleJumpToClause = (clauseId: string) => {
    const match = activeTrace.findings.find((f) => f.clauseId === clauseId);
    if (match) {
      handleJumpToFinding(match.findingId);
    }
  };

  const handleDownloadHtml = () => {
    const payload = buildBidRevisionBriefPayload(activeTrace, activeState.reviewDecisions);
    const html = renderBidRevisionBriefHtml(payload);
    const filename = `addendum-trace-${safeFileSlug(activeTrace.referenceCode)}.html`;
    downloadTextFile(filename, html, 'text/html;charset=utf-8');
    setExportNotice(`Downloaded self-contained HTML brief (${filename}).`);
  };

  const handleDownloadJson = () => {
    const payload = buildBidRevisionBriefPayload(activeTrace, activeState.reviewDecisions);
    const json = renderBidRevisionBriefJson(payload);
    const filename = `addendum-trace-${safeFileSlug(activeTrace.referenceCode)}.json`;
    downloadTextFile(filename, json, 'application/json;charset=utf-8');
    setExportNotice(`Downloaded structured JSON brief (${filename}).`);
  };

  const handleCheckHealth = async () => {
    setServerError('');
    setServerStatus('');
    if (!isAllowedLoopbackServerUrl(serverUrl)) {
      setServerError('Server URL must be http://127.0.0.1 or http://localhost.');
      return;
    }
    const base = serverUrl.trim().replace(/\/+$/, '');
    setServerBusy(true);
    try {
      const res = await fetch(`${base}/health`, { method: 'GET' });
      if (!res.ok) {
        throw new Error(`Health endpoint returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as Partial<ServerHealthSnapshot>;
      if (!data.ok || typeof data.service !== 'string') {
        throw new Error('Unexpected health payload from server.');
      }
      setServerHealth({
        ok: true,
        service: data.service,
        nebiusConfigured: Boolean(data.nebiusConfigured),
        tavilyConfigured: Boolean(data.tavilyConfigured),
        nebiusBaseUrl: String(data.nebiusBaseUrl ?? ''),
        configuredModelFast: String(data.configuredModelFast ?? ''),
        configuredModelReasoning: String(data.configuredModelReasoning ?? ''),
        checkedAt: new Date().toISOString(),
      });
      setServerStatus(`Connected to ${data.service} at ${base}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection failed.';
      setServerHealth(null);
      setServerError(`Local server unreachable (${msg}). Start it with "npm run server".`);
    } finally {
      setServerBusy(false);
    }
  };

  const handleRunServerTrace = async () => {
    setServerError('');
    setServerStatus('');
    if (!isAllowedLoopbackServerUrl(serverUrl)) {
      setServerError('Server URL must be http://127.0.0.1 or http://localhost.');
      return;
    }
    const base = serverUrl.trim().replace(/\/+$/, '');
    setServerBusy(true);
    try {
      const reqBody = buildTraceRequest(activeState, activeCaseDef, {
        useNebius,
        lookupStandards,
      });
      const res = await fetch(`${base}/tenders/trace`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody),
      });
      const data: unknown = await res.json();
      if (!res.ok) {
        const errText =
          data && typeof data === 'object' && 'error' in data
            ? String((data as { error: unknown }).error)
            : `HTTP ${res.status}`;
        throw new Error(errText);
      }
      const traceRes = data as TraceResult;
      if (!traceRes || !Array.isArray(traceRes.findings) || !Array.isArray(traceRes.lines)) {
        throw new Error('Server returned an unexpected trace payload.');
      }
      updateActiveCase((prev) => ({
        ...prev,
        serverResult: traceRes,
        serverStale: false,
      }));
      setServerStatus(
        `Server trace complete (${traceRes.integration.engineMode}). ${traceRes.findings.length} finding(s), ${traceRes.spanValidation.validSpans}/${traceRes.spanValidation.totalSpans} spans exact.`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Request failed.';
      setServerError(`Server trace failed (${msg}). Remaining in offline deterministic mode.`);
    } finally {
      setServerBusy(false);
    }
  };

  const filteredFindings = useMemo(() => {
    const q = findingQuery.trim().toLowerCase();
    return activeTrace.findings.filter((f) => {
      if (findingFilter === 'review' && f.status !== 'needs_review') {
        return false;
      }
      if (findingFilter === 'high' && f.severity !== 'critical' && f.severity !== 'high') {
        return false;
      }
      if (findingFilter === 'unit_flip' && f.changeType !== 'unit_flip') {
        return false;
      }
      if (findingFilter === 'chained' && !f.hasChainedOverride) {
        return false;
      }
      if (
        findingFilter === 'freight_mandate' &&
        f.changeType !== 'freight_terms' &&
        f.changeType !== 'negated_mandate'
      ) {
        return false;
      }
      if (!q) {
        return true;
      }
      return `${f.clauseId} ${f.section} ${f.summary} ${f.oldSpan.quote} ${f.newSpan.quote} ${f.linkedLineIds.join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [activeTrace.findings, findingFilter, findingQuery]);

  const selectedFinding =
    filteredFindings.find((f) => f.findingId === selectedFindingId) ??
    filteredFindings[0] ??
    null;

  const filteredRisks = useMemo(() => {
    return activeTrace.risks.filter((r) => {
      if (riskFilter === 'all') {
        return true;
      }
      if (riskFilter === 'critical' || riskFilter === 'high') {
        return r.severity === riskFilter;
      }
      return r.status === riskFilter;
    });
  }, [activeTrace.risks, riskFilter]);

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx = idx;
    if (e.key === 'ArrowRight') {
      nextIdx = (idx + 1) % WORKSPACE_TABS.length;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (idx - 1 + WORKSPACE_TABS.length) % WORKSPACE_TABS.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = WORKSPACE_TABS.length - 1;
    } else {
      return;
    }
    e.preventDefault();
    const target = WORKSPACE_TABS[nextIdx]!;
    setActiveTab(target);
    const el = document.getElementById(`tab-${target}`);
    el?.focus();
  };

  const c = activeTrace.currency;
  const s = activeTrace.summary;
  const spanAllExact = activeTrace.spanValidation.invalidSpans === 0;
  const modeLabel =
    activeTrace.integration.engineMode === 'server-nebius-tavily'
      ? 'Server + opt-in integrations'
      : activeTrace.integration.engineMode === 'server-deterministic'
        ? 'Server deterministic'
        : 'Offline deterministic';

  return (
    <div className="app-shell">
      <header className="masthead">
        <div className="masthead-inner">
          <div className="brand-group">
            <img className="brand-mark" src="./icon.svg" alt="" width={34} height={34} />
            <div>
              <h1 className="brand-title">AddendumTrace</h1>
              <p className="brand-sub">Public Tender Addendum Impact Desk</p>
            </div>
          </div>

          <div className="masthead-actions">
            <span className={`mode-badge ${serverActive ? 'server' : ''}`}>
              <span className="mode-dot" aria-hidden="true" />
              {modeLabel}
            </span>
            <button type="button" className="btn btn-primary" onClick={handleDownloadHtml}>
              Download HTML brief
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleDownloadJson}>
              Download JSON
            </button>
            <button type="button" className="btn btn-ghost" onClick={handleResetActiveCase}>
              Reset case
            </button>
          </div>
        </div>
      </header>

      <section className="case-bar" aria-label="Tender case selection">
        <div className="case-bar-inner">
          <div className="case-selector-row">
            <div className="case-tabs" role="group" aria-label="Fictional procurement cases">
              {TENDER_CASES.map((def) => (
                <button
                  key={def.id}
                  type="button"
                  className={`case-tab ${def.id === activeCaseId ? 'active' : ''}`}
                  aria-pressed={def.id === activeCaseId}
                  onClick={() => handleSelectCase(def.id)}
                >
                  <span className="juris-tag">{def.jurisdiction}</span>
                  <span>{def.shortLabel}</span>
                </button>
              ))}
            </div>
            <span className="muted mono" style={{ fontSize: '11.5px' }}>
              {activeState.draft.referenceCode} | {activeState.draft.currency} | {activeState.draft.submissionWindow}
            </span>
          </div>

          <div className="case-headline-row">
            <h2 className="case-title">{activeState.draft.title}</h2>
            <div className="case-meta">
              <span>{activeState.draft.buyer}</span>
              <span className="mono">{activeTrace.documents.length} docs</span>
              <span className="mono">{s.latencyMs.toFixed(2)} ms trace</span>
            </div>
          </div>

          <p className="case-scenario">{activeState.draft.scenarioSummary}</p>
        </div>
      </section>

      <main className="main-content">
        {exportNotice && (
          <div className="server-notice" role="status" style={{ marginBottom: '12px' }}>
            {exportNotice}
          </div>
        )}

        {activeTrace.csvErrors.length > 0 && (
          <div className="review-notes-box" role="alert" style={{ marginBottom: '12px', marginTop: 0 }}>
            <h4>BoQ CSV parse issues ({activeTrace.csvErrors.length})</h4>
            <p style={{ margin: 0, fontSize: '12.5px' }}>
              Open the Edit Sources & CSV tab to inspect and resolve malformed BoQ rows.
            </p>
          </div>
        )}

        <section className="kpi-strip" aria-label="Recost summary metrics">
          <div className="kpi-cell">
            <div className="kpi-label">Baseline Cost</div>
            <div className="kpi-value">{formatCents(s.baselineCostCents, c)}</div>
            <div className="kpi-sub">Bid ex-tax {formatCents(s.baselineBidExTaxCents, c)}</div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Revised Cost</div>
            <div className="kpi-value">{formatCents(s.revisedCostCents, c)}</div>
            <div className={`kpi-sub ${s.costDeltaCents > 0 ? 'tone-neg' : 'tone-pos'}`}>
              Delta {formatCents(s.costDeltaCents, c, true)}
            </div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Unrepriced Margin</div>
            <div className={`kpi-value ${s.revisedMarginBps < 0 ? 'tone-neg' : ''}`}>
              {formatBps(s.revisedMarginBps)}
            </div>
            <div className={`kpi-sub ${s.marginDriftBps < 0 ? 'tone-neg' : 'tone-pos'}`}>
              Drift {formatBps(s.marginDriftBps, true)}
            </div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Target Margin Bid</div>
            <div className="kpi-value">{formatCents(s.targetMarginBidExTaxCents, c)}</div>
            <div className="kpi-sub">
              {formatBps(s.targetMarginBps)} ({formatCents(s.targetMarginDeltaVsBaselineBidCents, c, true)})
            </div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Findings & Review</div>
            <div className="kpi-value">{activeTrace.findings.length} clauses</div>
            <div className={`kpi-sub ${s.needsReviewCount > 0 ? 'tone-warn' : 'tone-pos'}`}>
              {s.needsReviewCount} review | {s.unitFlipCount} flip | {s.chainedOverrideCount} chained
            </div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Citation Span Gate</div>
            <div className={`kpi-value ${spanAllExact ? 'tone-pos' : 'tone-neg'}`}>
              {activeTrace.spanValidation.validSpans}/{activeTrace.spanValidation.totalSpans}
            </div>
            <div className={`kpi-sub ${spanAllExact ? 'tone-pos' : 'tone-neg'}`}>
              {spanAllExact
                ? 'Exact Unicode SHA-256'
                : `${activeTrace.spanValidation.invalidSpans} span mismatch`}
            </div>
          </div>
        </section>

        <div className="workspace-tablist" role="tablist" aria-label="Workspace views">
          <button
            id="tab-diff"
            type="button"
            role="tab"
            className="workspace-tab"
            aria-selected={activeTab === 'diff'}
            aria-controls="panel-diff"
            tabIndex={activeTab === 'diff' ? 0 : -1}
            onClick={() => setActiveTab('diff')}
            onKeyDown={(e) => handleTabKeyDown(e, 0)}
          >
            Clause Diff & Citations
            <span className="tab-count">{activeTrace.findings.length}</span>
          </button>
          <button
            id="tab-boq"
            type="button"
            role="tab"
            className="workspace-tab"
            aria-selected={activeTab === 'boq'}
            aria-controls="panel-boq"
            tabIndex={activeTab === 'boq' ? 0 : -1}
            onClick={() => setActiveTab('boq')}
            onKeyDown={(e) => handleTabKeyDown(e, 1)}
          >
            BoQ Recost & Margin
            <span className="tab-count">{activeTrace.lines.length}</span>
          </button>
          <button
            id="tab-risks"
            type="button"
            role="tab"
            className="workspace-tab"
            aria-selected={activeTab === 'risks'}
            aria-controls="panel-risks"
            tabIndex={activeTab === 'risks' ? 0 : -1}
            onClick={() => setActiveTab('risks')}
            onKeyDown={(e) => handleTabKeyDown(e, 2)}
          >
            Risks & Standards
            <span className="tab-count">{activeTrace.risks.length}</span>
          </button>
          <button
            id="tab-sources"
            type="button"
            role="tab"
            className="workspace-tab"
            aria-selected={activeTab === 'sources'}
            aria-controls="panel-sources"
            tabIndex={activeTab === 'sources' ? 0 : -1}
            onClick={() => setActiveTab('sources')}
            onKeyDown={(e) => handleTabKeyDown(e, 3)}
          >
            Edit Sources & CSV
            <span className="tab-count">{1 + activeState.draft.addenda.length}</span>
          </button>
          <button
            id="tab-server"
            type="button"
            role="tab"
            className="workspace-tab"
            aria-selected={activeTab === 'server'}
            aria-controls="panel-server"
            tabIndex={activeTab === 'server' ? 0 : -1}
            onClick={() => setActiveTab('server')}
            onKeyDown={(e) => handleTabKeyDown(e, 4)}
          >
            Server & Integrations
            <span className="tab-count">{serverActive ? 'Server' : 'Local'}</span>
          </button>
        </div>

        {activeTab === 'diff' && (
          <div id="panel-diff" role="tabpanel" aria-labelledby="tab-diff">
            <div className="filter-bar">
              <div className="filter-chips" role="group" aria-label="Filter clause findings">
                {(
                  [
                    ['all', `All (${activeTrace.findings.length})`],
                    ['review', `Needs review (${s.needsReviewCount})`],
                    ['high', 'Critical & high'],
                    ['unit_flip', `Unit flips (${s.unitFlipCount})`],
                    ['chained', `Chained (${s.chainedOverrideCount})`],
                    ['freight_mandate', 'Freight & mandates'],
                  ] as Array<[FindingFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`chip ${findingFilter === key ? 'active' : ''}`}
                    onClick={() => setFindingFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <input
                type="search"
                className="search-input"
                aria-label="Search clause findings"
                placeholder="Search clause, quote, BoQ..."
                value={findingQuery}
                onChange={(e) => setFindingQuery(e.target.value)}
              />
            </div>

            <div className="diff-workspace">
              <aside className="finding-rail" aria-label="Detected clause changes">
                <div className="rail-head">
                  Showing {filteredFindings.length} of {activeTrace.findings.length} findings
                </div>
                {filteredFindings.length === 0 ? (
                  <div className="empty-state">No findings match your current filter.</div>
                ) : (
                  filteredFindings.map((finding) => {
                    const isSelected = selectedFinding?.findingId === finding.findingId;
                    const spansOk = finding.oldSpan.verified && finding.newSpan.verified;
                    return (
                      <button
                        key={finding.findingId}
                        type="button"
                        className={`finding-item ${isSelected ? 'selected' : ''}`}
                        aria-current={isSelected ? 'true' : undefined}
                        onClick={() => setSelectedFindingId(finding.findingId)}
                      >
                        <div className="finding-item-top">
                          <span className={`pill sev-${finding.severity}`}>{finding.severity}</span>
                          <strong className="mono">{finding.clauseId}</strong>
                          {finding.hasChainedOverride && <span className="pill chained">Chained</span>}
                          {finding.status === 'needs_review' && (
                            <span className="pill status-needs_review">Review</span>
                          )}
                        </div>
                        <div className="finding-item-shift">
                          {finding.oldValueLabel} to {finding.newValueLabel}
                        </div>
                        <div className="finding-item-meta">
                          <span>{finding.changeType.replace(/_/g, ' ')}</span>
                          <span className={spansOk ? 'span-ok' : 'span-bad'}>
                            {finding.linkedLineIds.length > 0
                              ? finding.linkedLineIds.join(', ')
                              : 'Unlinked'}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </aside>

              {selectedFinding ? (
                <DiffView
                  key={`${selectedFinding.findingId}:${activeState.reviewDecisions[selectedFinding.findingId]?.decidedAt ?? 'none'}`}
                  finding={selectedFinding}
                  decision={activeState.reviewDecisions[selectedFinding.findingId]}
                  onSaveDecision={handleSaveDecision}
                  onClearDecision={handleClearDecision}
                  onJumpToLine={handleJumpToLine}
                />
              ) : (
                <section className="diff-panel empty-state">
                  Select a clause finding or edit the baseline and addenda documents to generate diffs.
                </section>
              )}
            </div>
          </div>
        )}

        {activeTab === 'boq' && (
          <div id="panel-boq" role="tabpanel" aria-labelledby="tab-boq">
            <BoqTab
              lines={activeTrace.lines}
              summary={activeTrace.summary}
              currency={c}
              selectedLineId={selectedLineId}
              onSelectLine={setSelectedLineId}
              targetMarginBps={activeState.targetMarginBps}
              onChangeTargetMarginBps={(next) =>
                applyLocalMutation((prev) => ({ ...prev, targetMarginBps: next }))
              }
              lineAdjustments={activeState.lineAdjustments}
              onSaveLineAdjustment={handleSaveLineAdjustment}
              onClearLineAdjustment={handleClearLineAdjustment}
              onJumpToFinding={handleJumpToFinding}
            />
          </div>
        )}

        {activeTab === 'risks' && (
          <div id="panel-risks" role="tabpanel" aria-labelledby="tab-risks">
            <section className="panel-card" style={{ marginTop: 0 }}>
              <div className="panel-head-row">
                <h3>Procurement Risk Register</h3>
                <div className="filter-chips" role="group" aria-label="Filter risks">
                  {(
                    [
                      ['all', `All (${activeTrace.risks.length})`],
                      ['critical', `Critical (${s.criticalCount})`],
                      ['high', `High (${s.highCount})`],
                      ['review_required', 'Review required'],
                      ['mitigated', 'Mitigated'],
                    ] as Array<[RiskFilter, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`chip ${riskFilter === key ? 'active' : ''}`}
                      onClick={() => setRiskFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div
                className="table-scroll"
                tabIndex={0}
                role="region"
                aria-label="Procurement risk register table"
              >
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Severity</th>
                      <th>Risk ID</th>
                      <th>Title & Detail</th>
                      <th>Clause</th>
                      <th>BoQ Lines</th>
                      <th className="num">Exposure</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRisks.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="empty-state">
                          No risks match this filter.
                        </td>
                      </tr>
                    ) : (
                      filteredRisks.map((risk) => (
                        <tr key={risk.riskId}>
                          <td>
                            <span className={`pill sev-${risk.severity}`}>{risk.severity}</span>
                          </td>
                          <td className="mono">{risk.riskId}</td>
                          <td>
                            <div>
                              <strong>{risk.title}</strong>
                            </div>
                            <div className="muted" style={{ fontSize: '12px', marginTop: '2px' }}>
                              {risk.detail}
                            </div>
                          </td>
                          <td className="mono">
                            {activeTrace.findings.some((f) => f.clauseId === risk.clauseId) ? (
                              <button
                                type="button"
                                className="inline-link-btn mono"
                                onClick={() => handleJumpToClause(risk.clauseId)}
                              >
                                {risk.clauseId}
                              </button>
                            ) : (
                              risk.clauseId
                            )}
                          </td>
                          <td>
                            {risk.linkedLineIds.length === 0 ? (
                              <span className="muted">None</span>
                            ) : (
                              risk.linkedLineIds.map((lineId) => (
                                <button
                                  key={lineId}
                                  type="button"
                                  className="inline-link-btn mono"
                                  onClick={() => handleJumpToLine(lineId)}
                                >
                                  {lineId}
                                </button>
                              ))
                            )}
                          </td>
                          <td
                            className={`num ${risk.financialExposureCents > 0 ? 'tone-neg' : risk.financialExposureCents < 0 ? 'tone-pos' : ''}`}
                          >
                            {risk.financialExposureCents === 0
                              ? 'Unquantified'
                              : formatCents(risk.financialExposureCents, c, true)}
                          </td>
                          <td>
                            <span
                              className={`pill ${risk.status === 'review_required' ? 'status-needs_review' : risk.status === 'mitigated' ? 'status-accepted' : 'neutral'}`}
                            >
                              {risk.status.replace(/_/g, ' ')}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="panel-card">
              <div className="panel-head-row">
                <h3>External Public Standards Verification</h3>
                <span className="pill neutral">
                  {s.externalVerifiedCount}/{s.externalStandardsCount} verified
                </span>
              </div>
              <div className="server-notice" style={{ marginBottom: '12px' }}>
                Standards default to <span className="mono">external_unverified</span> in offline mode.
                Enable live server lookup via <span className="mono">TAVILY_API_KEY</span> in the Server & Integrations tab to attach <span className="mono">retrieved_unverified</span> search snippets, or opt into clearly labeled synthetic offline fixtures for demonstration.
              </div>
              <div
                className="table-scroll"
                tabIndex={0}
                role="region"
                aria-label="External public standards verification table"
              >
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Standard</th>
                      <th>Status</th>
                      <th>Provider</th>
                      <th>Clauses</th>
                      <th>Evidence Note</th>
                      <th>Source URL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeTrace.standards.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="empty-state">
                          No external standard codes detected in the active documents.
                        </td>
                      </tr>
                    ) : (
                      activeTrace.standards.map((std) => {
                        const safeUrl = sanitizeExternalUrl(std.url);
                        const statusClass =
                          std.status === 'verified_live'
                            ? 'status-accepted'
                            : std.status === 'offline_sample_fixture'
                              ? 'chained'
                              : 'status-needs_review';
                        return (
                          <tr key={std.code}>
                            <td className="mono">
                              <strong>{std.code}</strong>
                            </td>
                            <td>
                              <span className={`pill ${statusClass}`}>{std.status}</span>
                            </td>
                            <td className="mono">{std.provider}</td>
                            <td>
                              {std.clauseIds.map((clauseId) => (
                                <button
                                  key={clauseId}
                                  type="button"
                                  className="inline-link-btn mono"
                                  onClick={() => handleJumpToClause(clauseId)}
                                >
                                  {clauseId}
                                </button>
                              ))}
                            </td>
                            <td>
                              <div>{std.snippet}</div>
                              {std.snippetSha256 && (
                                <div className="muted mono" style={{ fontSize: '10.5px', marginTop: '3px' }}>
                                  sha:{std.snippetSha256.slice(0, 16)}
                                </div>
                              )}
                            </td>
                            <td>
                              {safeUrl ? (
                                <a href={safeUrl} target="_blank" rel="noopener noreferrer">
                                  {safeUrl}
                                </a>
                              ) : (
                                <span className="muted">Not retrieved</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'sources' && (
          <div id="panel-sources" role="tabpanel" aria-labelledby="tab-sources">
            <SourceEditor
              draft={activeState.draft}
              documents={activeTrace.documents}
              csvErrors={activeTrace.csvErrors}
              onChangeDraft={(nextDraft) =>
                applyLocalMutation((prev) => ({
                  ...prev,
                  draft: nextDraft,
                }))
              }
              onResetCase={handleResetActiveCase}
            />
          </div>
        )}

        {activeTab === 'server' && (
          <div id="panel-server" role="tabpanel" aria-labelledby="tab-server">
            <ServerPanel
              serverUrl={serverUrl}
              onChangeServerUrl={setServerUrl}
              useNebius={useNebius}
              onChangeUseNebius={setUseNebius}
              lookupStandards={lookupStandards}
              onChangeLookupStandards={setLookupStandards}
              useOfflineSampleFixtures={activeState.useOfflineSampleFixtures}
              onChangeUseOfflineSampleFixtures={(checked) =>
                applyLocalMutation((prev) => ({
                  ...prev,
                  useOfflineSampleFixtures: checked,
                }))
              }
              health={serverHealth}
              integration={activeTrace.integration}
              serverActive={serverActive}
              serverStale={activeState.serverStale}
              busy={serverBusy}
              errorMessage={serverError}
              statusMessage={serverStatus}
              onCheckHealth={handleCheckHealth}
              onRunServerTrace={handleRunServerTrace}
              onClearServerResult={() => {
                updateActiveCase((prev) => ({
                  ...prev,
                  serverResult: null,
                  serverStale: false,
                }));
                setServerStatus('Returned to local offline deterministic calculation.');
              }}
            />
          </div>
        )}
      </main>

      <footer className="footer">
        <div className="footer-inner">
          <span>
            AddendumTrace (MIT License, Wandersport). All sample tenders and prices are fictional.
          </span>
          <span>
            Deterministic integer-cents math | Exact Unicode SHA-256 spans | Zero bundled API keys
          </span>
        </div>
      </footer>
    </div>
  );
}
