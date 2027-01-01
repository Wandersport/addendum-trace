import { useMemo, useRef, useState } from 'react';
import { TENDER_CASES, getCaseById } from './engine/cases.ts';
import {
  buildBidRevisionBriefPayload,
  renderBidRevisionBriefHtml,
  renderBidRevisionBriefJson,
  sanitizeExternalUrl,
} from './engine/export.ts';
import {
  createCustomStarterDraft,
  detectScheduleFormat,
  linesToCanonicalCsv,
  parseBoqJson,
} from './engine/import.ts';
import { formatBps, formatCents } from './engine/money.ts';
import { traceTender } from './engine/tracer.ts';
import {
  DEFAULT_NEBIUS_BASE_URL,
  DEFAULT_NEBIUS_FAST_MODEL,
  DEFAULT_NEBIUS_REASONING_MODEL,
  DEFAULT_TAVILY_URL,
  safeAdapterEndpointLabel,
  SELECTABLE_MODEL_OPTIONS,
  UNCONFIGURED_AI_CLOUD_LABEL,
  type BudgetSnapshot,
  type ProviderTraceSnapshot,
} from './engine/providerTrace.ts';
import type {
  BoqLineAdjustment,
  ExternalStandardEvidence,
  NebiusProviderAdapter,
  ReviewDecision,
  TenderCaseDefinition,
  TraceRequest,
  TraceResult,
} from './engine/types.ts';
import { BoqTab } from './components/BoqTab.tsx';
import { DiffView } from './components/DiffView.tsx';
import { ProviderTraceDrawer } from './components/ProviderTraceDrawer.tsx';
import {
  isAllowedLoopbackServerUrl,
  ServerPanel,
  type ServerHealthSnapshot,
} from './components/ServerPanel.tsx';
import { SourceEditor, type EditableCaseDraft } from './components/SourceEditor.tsx';

type WorkspaceTab = 'diff' | 'boq' | 'risks' | 'sources' | 'server';
type FindingFilter = 'all' | 'review' | 'high' | 'unit_flip' | 'chained' | 'freight_mandate';
type RiskFilter = 'all' | 'critical' | 'high' | 'review_required' | 'mitigated';

const CUSTOM_CASE_ID = 'custom-upload';
const EMPTY_FIXTURES: ExternalStandardEvidence[] = [];

interface CaseWorkspaceState {
  draft: EditableCaseDraft;
  reviewDecisions: Record<string, ReviewDecision>;
  lineAdjustments: Record<string, BoqLineAdjustment>;
  targetMarginBps: number | undefined;
  useOfflineSampleFixtures: boolean;
  serverResult: TraceResult | null;
  lastServerTrace: ProviderTraceSnapshot | null;
  lastServerUrl: string | null;
  serverStale: boolean;
}

function normalizeServerBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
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
    lastServerTrace: null,
    lastServerUrl: null,
    serverStale: false,
  };
}

function createCustomCaseState(): CaseWorkspaceState {
  return {
    draft: createCustomStarterDraft(),
    reviewDecisions: {},
    lineAdjustments: {},
    targetMarginBps: undefined,
    useOfflineSampleFixtures: false,
    serverResult: null,
    lastServerTrace: null,
    lastServerUrl: null,
    serverStale: false,
  };
}

function buildInitialStore(): Record<string, CaseWorkspaceState> {
  const store: Record<string, CaseWorkspaceState> = {};
  for (const def of TENDER_CASES) {
    store[def.id] = createInitialCaseState(def);
  }
  store[CUSTOM_CASE_ID] = createCustomCaseState();
  return store;
}

function buildTraceRequestFromDraft(
  draft: EditableCaseDraft,
  fixtures: ExternalStandardEvidence[],
  opts: {
    targetMarginBps?: number;
    reviewDecisions?: Record<string, ReviewDecision>;
    lineAdjustments?: Record<string, BoqLineAdjustment>;
    useOfflineSampleFixtures?: boolean;
    useNebius?: boolean;
    nebiusProvider?: NebiusProviderAdapter;
    selectedModel?: string;
    lookupStandards?: boolean;
    boqCsvOverride?: string;
  },
): TraceRequest {
  return {
    caseId: draft.caseId,
    title: draft.title,
    buyer: draft.buyer,
    jurisdiction: draft.jurisdiction,
    referenceCode: draft.referenceCode,
    currency: draft.currency,
    baseline: draft.baseline,
    addenda: draft.addenda,
    boqCsv: opts.boqCsvOverride ?? draft.boqCsv,
    targetMarginBps: opts.targetMarginBps,
    reviewDecisions: opts.reviewDecisions,
    lineAdjustments: opts.lineAdjustments,
    useOfflineSampleFixtures: Boolean(opts.useOfflineSampleFixtures),
    externalStandards: opts.useOfflineSampleFixtures ? fixtures : undefined,
    useNebius: Boolean(opts.useNebius),
    nebiusProvider: opts.nebiusProvider,
    selectedModel: opts.selectedModel,
    lookupStandards: Boolean(opts.lookupStandards),
  };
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
  fixtures: ExternalStandardEvidence[],
  options: {
    useNebius?: boolean;
    nebiusProvider?: NebiusProviderAdapter;
    selectedModel?: string;
    lookupStandards?: boolean;
    boqCsvOverride?: string;
  } = {},
): TraceRequest {
  return buildTraceRequestFromDraft(state.draft, fixtures, {
    targetMarginBps: state.targetMarginBps,
    reviewDecisions: state.reviewDecisions,
    lineAdjustments: state.lineAdjustments,
    useOfflineSampleFixtures: state.useOfflineSampleFixtures,
    useNebius: options.useNebius,
    nebiusProvider: options.nebiusProvider,
    selectedModel: options.selectedModel,
    lookupStandards: options.lookupStandards,
    boqCsvOverride: options.boqCsvOverride,
  });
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
  const [nebiusProvider, setNebiusProvider] = useState<NebiusProviderAdapter>('token_factory');
  const [selectedModelOption, setSelectedModelOption] = useState<string>('tier_auto');
  const [useNebius, setUseNebius] = useState(false);
  const [lookupStandards, setLookupStandards] = useState(false);
  const [serverHealth, setServerHealth] = useState<ServerHealthSnapshot | null>(null);
  const [latestServerBudget, setLatestServerBudget] = useState<BudgetSnapshot | null>(null);
  const [serverBusy, setServerBusy] = useState(false);
  const [serverError, setServerError] = useState('');
  const [serverStatus, setServerStatus] = useState('');
  const [traceDrawerOpen, setTraceDrawerOpen] = useState(false);
  const [sourceResetSeq, setSourceResetSeq] = useState(0);
  const traceTriggerRef = useRef<HTMLButtonElement | null>(null);

  const activeCaseIdRef = useRef<string>(activeCaseId);
  const caseEpochRef = useRef<Record<string, number>>({});
  const traceSeqByCaseRef = useRef<Record<string, number>>({});
  const serverUrlRef = useRef<string>(normalizeServerBaseUrl('http://127.0.0.1:8787'));
  const healthSeqRef = useRef<number>(0);
  const budgetSeqRef = useRef<number>(0);
  const latestServerBudgetRef = useRef<BudgetSnapshot | null>(null);
  const busyCountRef = useRef<number>(0);

  activeCaseIdRef.current = activeCaseId;

  const bumpCaseEpoch = (caseId: string): number => {
    const next = (caseEpochRef.current[caseId] ?? 0) + 1;
    caseEpochRef.current[caseId] = next;
    return next;
  };

  const beginBusy = () => {
    busyCountRef.current += 1;
    setServerBusy(true);
  };

  const endBusy = () => {
    busyCountRef.current = Math.max(0, busyCountRef.current - 1);
    setServerBusy(busyCountRef.current > 0);
  };

  const isCustomMode = activeCaseId === CUSTOM_CASE_ID;
  const activeCaseDef = isCustomMode ? null : getCaseById(activeCaseId);
  const activeFixtures = activeCaseDef ? activeCaseDef.offlineStandardFixtures : EMPTY_FIXTURES;
  const activeState =
    store[activeCaseId] ?? (isCustomMode ? createCustomCaseState() : createInitialCaseState(activeCaseDef!));

  const localTrace = useMemo(
    () => traceTender(buildTraceRequest(activeState, activeFixtures)),
    [activeState, activeFixtures],
  );

  // Keep document digests and Clause Diff findings live even when the cost schedule has validation errors.
  const activeTrace = activeState.serverResult ?? localTrace;
  const serverActive = Boolean(activeState.serverResult);
  const liveCsvErrors = activeState.serverResult ? activeState.serverResult.csvErrors : localTrace.csvErrors;
  const hasInvalidSchedule =
    localTrace.csvErrors.length > 0 ||
    localTrace.lines.length === 0 ||
    (activeState.serverResult !== null &&
      (activeState.serverResult.csvErrors.length > 0 || activeState.serverResult.lines.length === 0));
  const scheduleBlockedMessage = hasInvalidSchedule
    ? liveCsvErrors.length > 0
      ? `Blocked: fix ${liveCsvErrors.length} cost schedule error(s) in Edit Sources & CSV (${liveCsvErrors[0]?.message ?? 'invalid schedule'}).`
      : 'Blocked: cost schedule contains zero valid rows. Add valid rows in Edit Sources & CSV.'
    : '';
  const currentServerBase = normalizeServerBaseUrl(serverUrl);
  const effectiveServerBudget = serverHealth?.budget ?? latestServerBudget;

  const updateCaseById = (
    caseId: string,
    updater: (prev: CaseWorkspaceState) => CaseWorkspaceState,
  ) => {
    setStore((prev) => {
      const custom = caseId === CUSTOM_CASE_ID;
      const current =
        prev[caseId] ?? (custom ? createCustomCaseState() : createInitialCaseState(getCaseById(caseId)));
      return {
        ...prev,
        [caseId]: updater(current),
      };
    });
  };

  const updateActiveCase = (updater: (prev: CaseWorkspaceState) => CaseWorkspaceState) => {
    updateCaseById(activeCaseId, updater);
  };

  const applyLocalMutation = (updater: (prev: CaseWorkspaceState) => CaseWorkspaceState) => {
    bumpCaseEpoch(activeCaseId);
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

  const markAllServerResultsStale = () => {
    bumpCaseEpoch(activeCaseIdRef.current);
    setStore((prev) => {
      let changed = false;
      const next: Record<string, CaseWorkspaceState> = { ...prev };
      for (const [id, item] of Object.entries(prev)) {
        bumpCaseEpoch(id);
        if (item.serverResult) {
          next[id] = { ...item, serverResult: null, serverStale: true };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  };

  const handleChangeUseNebius = (checked: boolean) => {
    setUseNebius(checked);
    bumpCaseEpoch(activeCaseIdRef.current);
  };

  const handleChangeLookupStandards = (checked: boolean) => {
    setLookupStandards(checked);
    bumpCaseEpoch(activeCaseIdRef.current);
  };

  const handleChangeNebiusProvider = (nextProvider: NebiusProviderAdapter) => {
    setNebiusProvider(nextProvider);
    markAllServerResultsStale();
  };

  const handleChangeSelectedModelOption = (nextOption: string) => {
    setSelectedModelOption(nextOption);
    markAllServerResultsStale();
  };

  const effectiveSelectedModel =
    selectedModelOption === 'tier_auto' ? undefined : selectedModelOption;

  const handleChangeServerUrl = (nextUrl: string) => {
    const prevBase = serverUrlRef.current;
    const nextBase = normalizeServerBaseUrl(nextUrl);
    setServerUrl(nextUrl);
    if (nextBase !== prevBase) {
      serverUrlRef.current = nextBase;
      healthSeqRef.current += 1;
      budgetSeqRef.current += 1;
      latestServerBudgetRef.current = null;
      setServerHealth(null);
      setLatestServerBudget(null);
      setServerError('');
      setServerStatus('');
    }
  };

  const handleSelectCase = (caseId: string) => {
    const enteringCustom = caseId === CUSTOM_CASE_ID && activeCaseId !== CUSTOM_CASE_ID;
    activeCaseIdRef.current = caseId;
    setActiveCaseId(caseId);
    setFindingFilter('all');
    setFindingQuery('');
    setSelectedFindingId(null);
    setSelectedLineId(null);
    setRiskFilter('all');
    setExportNotice('');
    setServerError('');
    setServerStatus('');
    if (enteringCustom) {
      setActiveTab('sources');
    }
  };

  const handleResetActiveCase = (remountSourceEditor = true) => {
    bumpCaseEpoch(activeCaseId);
    updateActiveCase(() => (isCustomMode ? createCustomCaseState() : createInitialCaseState(activeCaseDef!)));
    setSelectedFindingId(null);
    setSelectedLineId(null);
    setServerError('');
    setServerStatus('');
    if (remountSourceEditor) {
      setSourceResetSeq((n) => n + 1);
    }
    setExportNotice(
      isCustomMode
        ? 'Loaded bilingual ES/EN custom starter sample.'
        : `Reset ${activeCaseDef!.shortLabel} to its built-in sample documents.`,
    );
  };

  const handleClearCustom = () => {
    const today = new Date().toISOString().slice(0, 10);
    bumpCaseEpoch(activeCaseId);
    updateActiveCase(() => ({
      draft: {
        caseId: CUSTOM_CASE_ID,
        title: 'Custom Tender Analysis',
        buyer: 'Custom Contracting Authority',
        jurisdiction: 'EU',
        referenceCode: 'CUSTOM-2027-01',
        currency: 'EUR',
        submissionWindow: 'Local browser session only',
        scenarioSummary:
          'Paste or upload arbitrary baseline RFP text, addendum files (.txt/.md), and a CSV or JSON cost schedule.',
        baseline: {
          id: 'custom-baseline',
          kind: 'baseline',
          addendumSeq: 0,
          title: 'Custom Baseline RFP',
          reference: 'RFP-CUSTOM-0',
          issuedDate: today,
          text: '',
        },
        addenda: [
          {
            id: 'custom-add-1',
            kind: 'addendum',
            addendumSeq: 1,
            title: 'Custom Addendum 1',
            reference: 'ADD-CUSTOM-1',
            issuedDate: today,
            text: '',
          },
        ],
        boqCsv: '',
      },
      reviewDecisions: {},
      lineAdjustments: {},
      targetMarginBps: undefined,
      useOfflineSampleFixtures: false,
      serverResult: null,
      lastServerTrace: null,
      lastServerUrl: null,
      serverStale: false,
    }));
    setSelectedFindingId(null);
    setSelectedLineId(null);
    setExportNotice('Cleared custom inputs.');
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
    if (hasInvalidSchedule) {
      setExportNotice(`HTML export blocked. ${scheduleBlockedMessage}`);
      return;
    }
    const payload = buildBidRevisionBriefPayload(
      activeTrace,
      activeState.reviewDecisions,
      undefined,
      activeState.lineAdjustments,
    );
    const html = renderBidRevisionBriefHtml(payload);
    const filename = `addendum-trace-${safeFileSlug(activeTrace.referenceCode)}.html`;
    downloadTextFile(filename, html, 'text/html;charset=utf-8');
    setExportNotice(`Downloaded self-contained HTML brief (${filename}).`);
  };

  const handleDownloadJson = () => {
    if (hasInvalidSchedule) {
      setExportNotice(`JSON export blocked. ${scheduleBlockedMessage}`);
      return;
    }
    const payload = buildBidRevisionBriefPayload(
      activeTrace,
      activeState.reviewDecisions,
      undefined,
      activeState.lineAdjustments,
    );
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
    const base = normalizeServerBaseUrl(serverUrl);
    serverUrlRef.current = base;
    const reqSeq = (healthSeqRef.current += 1);
    const startBudgetSeq = budgetSeqRef.current;
    beginBusy();
    try {
      const res = await fetch(`${base}/health`, { method: 'GET' });
      if (!res.ok) {
        throw new Error(`Health endpoint returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as Partial<ServerHealthSnapshot>;
      if (!data.ok || typeof data.service !== 'string') {
        throw new Error('Unexpected health payload from server.');
      }
      if (reqSeq !== healthSeqRef.current || base !== serverUrlRef.current) {
        return;
      }
      const keepNewerBudget = budgetSeqRef.current > startBudgetSeq;
      const safeNebiusUrl = String(data.nebiusBaseUrl ?? '').trim()
        ? safeAdapterEndpointLabel(String(data.nebiusBaseUrl), 'token_factory')
        : DEFAULT_NEBIUS_BASE_URL;
      const safeTavilyUrl = String(data.tavilyEndpointUrl ?? '').trim()
        ? safeAdapterEndpointLabel(String(data.tavilyEndpointUrl), 'tavily')
        : DEFAULT_TAVILY_URL;

      setServerHealth((prev) => ({
        ok: true,
        service: data.service!,
        nebiusConfigured: Boolean(data.nebiusConfigured),
        nebiusAiCloudConfigured: Boolean(data.nebiusAiCloudConfigured),
        tavilyConfigured: Boolean(data.tavilyConfigured),
        nebiusBaseUrl: safeNebiusUrl,
        nebiusAiCloudBaseUrl: data.nebiusAiCloudBaseUrl,
        tavilyEndpointUrl: safeTavilyUrl,
        configuredModelFast: String(data.configuredModelFast ?? ''),
        configuredModelReasoning: String(data.configuredModelReasoning ?? ''),
        adapters: data.adapters,
        budget: keepNewerBudget
          ? (prev?.budget ?? latestServerBudgetRef.current ?? data.budget)
          : data.budget,
        checkedAt: new Date().toISOString(),
      }));
      if (!keepNewerBudget && data.budget) {
        latestServerBudgetRef.current = data.budget;
        setLatestServerBudget(data.budget);
      }
      setServerStatus(`Connected to ${data.service} at ${base}.`);
    } catch (err) {
      if (reqSeq !== healthSeqRef.current || base !== serverUrlRef.current) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Connection failed.';
      setServerHealth(null);
      latestServerBudgetRef.current = null;
      setLatestServerBudget(null);
      setServerError(`Local server unreachable (${msg}). Start it with "npm run server".`);
    } finally {
      endBusy();
    }
  };

  const handleRunServerTrace = async () => {
    setServerError('');
    setServerStatus('');
    if (!isAllowedLoopbackServerUrl(serverUrl)) {
      setServerError('Server URL must be http://127.0.0.1 or http://localhost.');
      return;
    }
    if (hasInvalidSchedule) {
      setServerError(`Server trace blocked. ${scheduleBlockedMessage}`);
      return;
    }
    const reqCaseId = activeCaseId;
    const reqEpoch = caseEpochRef.current[reqCaseId] ?? 0;
    const reqTraceSeq = (traceSeqByCaseRef.current[reqCaseId] ?? 0) + 1;
    traceSeqByCaseRef.current[reqCaseId] = reqTraceSeq;
    const reqState = activeState;
    const reqFixtures = activeFixtures;
    const base = normalizeServerBaseUrl(serverUrl);
    serverUrlRef.current = base;

    beginBusy();
    try {
      let boqCsvOverride: string | undefined;
      if (detectScheduleFormat(reqState.draft.boqCsv) === 'json') {
        const parsed = parseBoqJson(reqState.draft.boqCsv);
        if (parsed.errors.length > 0 || parsed.lines.length === 0) {
          throw new Error(parsed.errors[0]?.message ?? 'Invalid JSON cost schedule.');
        }
        boqCsvOverride = linesToCanonicalCsv(parsed.lines);
      }
      const reqBody = buildTraceRequest(reqState, reqFixtures, {
        useNebius,
        nebiusProvider,
        selectedModel: effectiveSelectedModel,
        lookupStandards,
        boqCsvOverride,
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

      const sameServerUrl = serverUrlRef.current === base;
      const sameCaseAndEpoch =
        (caseEpochRef.current[reqCaseId] ?? 0) === reqEpoch &&
        (traceSeqByCaseRef.current[reqCaseId] ?? 0) === reqTraceSeq;

      // Always record the latest server budget snapshot for the active URL, even if local edits discarded the trace payload.
      if (sameServerUrl && traceRes.integration.providerTrace?.budget) {
        const freshBudget = traceRes.integration.providerTrace.budget;
        budgetSeqRef.current += 1;
        latestServerBudgetRef.current = freshBudget;
        setLatestServerBudget(freshBudget);
        setServerHealth((prev) => (prev ? { ...prev, budget: freshBudget } : prev));
      }

      if (!sameCaseAndEpoch || !sameServerUrl) {
        if (activeCaseIdRef.current === reqCaseId) {
          setServerStatus(
            !sameCaseAndEpoch
              ? 'Discarded delayed server trace because local inputs changed while the request was in flight.'
              : 'Discarded delayed server trace from previous server URL.',
          );
        }
        return;
      }

      updateCaseById(reqCaseId, (prev) => ({
        ...prev,
        serverResult: traceRes,
        lastServerTrace: traceRes.integration.providerTrace ?? null,
        lastServerUrl: base,
        serverStale: false,
      }));
      if (activeCaseIdRef.current === reqCaseId) {
        setServerStatus(
          `Server trace complete (${traceRes.integration.engineMode}). ${traceRes.findings.length} finding(s), ${traceRes.spanValidation.validSpans}/${traceRes.spanValidation.totalSpans} spans exact.`,
        );
      }
    } catch (err) {
      const sameServerUrl = serverUrlRef.current === base;
      const sameCaseAndEpoch =
        (caseEpochRef.current[reqCaseId] ?? 0) === reqEpoch &&
        (traceSeqByCaseRef.current[reqCaseId] ?? 0) === reqTraceSeq;
      if (!sameServerUrl || !sameCaseAndEpoch || activeCaseIdRef.current !== reqCaseId) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Request failed.';
      setServerError(`Server trace failed (${msg}). Remaining in offline deterministic mode.`);
    } finally {
      endBusy();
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
    activeTrace.integration.engineMode === 'deterministic-local'
      ? 'Offline deterministic'
      : activeTrace.integration.engineMode === 'server-deterministic'
        ? 'Server deterministic'
        : 'Server + opt-in integrations';

  const currentBoqLineIds = useMemo(
    () => localTrace.lines.map((line) => line.lineId),
    [localTrace.lines],
  );
  const currentStandardRefs = useMemo(
    () => localTrace.standards.map((std) => ({ code: std.code, clauseIds: std.clauseIds })),
    [localTrace.standards],
  );
  const drawerLiveTrace = activeState.lastServerTrace;
  const drawerTriggerBadge =
    drawerLiveTrace && !activeState.serverStale
      ? drawerLiveTrace.totals.outboundAttempts > 0
        ? `Live: ${drawerLiveTrace.totals.outboundAttempts}`
        : 'Server: 0'
      : drawerLiveTrace && activeState.serverStale
        ? 'Stale'
        : 'Preview';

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
            <button
              ref={traceTriggerRef}
              type="button"
              className="btn btn-secondary trace-trigger-btn"
              aria-haspopup="dialog"
              aria-expanded={traceDrawerOpen}
              onClick={() => setTraceDrawerOpen(true)}
            >
              Trace & Budget
              <span
                className={`trace-trigger-pill ${
                  drawerLiveTrace && !activeState.serverStale && drawerLiveTrace.totals.outboundAttempts > 0
                    ? 'is-live'
                    : drawerLiveTrace && activeState.serverStale
                      ? 'is-stale'
                      : ''
                }`}
              >
                {drawerTriggerBadge}
              </span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={hasInvalidSchedule}
              title={hasInvalidSchedule ? scheduleBlockedMessage : undefined}
              onClick={handleDownloadHtml}
            >
              Download HTML brief
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={hasInvalidSchedule}
              title={hasInvalidSchedule ? scheduleBlockedMessage : undefined}
              onClick={handleDownloadJson}
            >
              Download JSON
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => handleResetActiveCase(true)}>
              Reset case
            </button>
          </div>
        </div>
      </header>

      <section className="case-bar" aria-label="Tender case selection">
        <div className="case-bar-inner">
          <div className="case-selector-row">
            <div className="case-tabs" role="group" aria-label="Fictional procurement cases and custom import">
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
              <button
                type="button"
                className={`case-tab case-tab-custom ${isCustomMode ? 'active' : ''}`}
                aria-pressed={isCustomMode}
                onClick={() => handleSelectCase(CUSTOM_CASE_ID)}
              >
                <span className="juris-tag">BYO</span>
                <span>Custom Import</span>
              </button>
            </div>
            <span className="muted mono" style={{ fontSize: '11.5px' }}>
              {activeState.draft.referenceCode} | {activeState.draft.currency} | {activeState.draft.submissionWindow}
            </span>
          </div>

          <div className="case-headline-row">
            <h2 className="case-title">{activeState.draft.title}</h2>
            <div className="case-meta">
              <span>{activeState.draft.buyer}</span>
              <span className="mono">{localTrace.documents.length} docs</span>
              <span className="mono">{s.latencyMs.toFixed(2)} ms trace</span>
            </div>
          </div>

          <p className="case-scenario">{activeState.draft.scenarioSummary}</p>

          <div className="preview-model-bar" aria-label="Provider adapter and model selection for request previews and server">
            <label className="preview-inline-field">
              <span>Adapter</span>
              <select
                aria-label="Preview and server provider adapter"
                value={nebiusProvider}
                onChange={(e) => handleChangeNebiusProvider(e.target.value as NebiusProviderAdapter)}
              >
                <option value="token_factory">Nebius Token Factory</option>
                <option value="ai_cloud">Nebius AI Cloud</option>
              </select>
            </label>
            <label className="preview-inline-field">
              <span>Model</span>
              <select
                aria-label="Preview and server model"
                value={selectedModelOption}
                onChange={(e) => handleChangeSelectedModelOption(e.target.value)}
              >
                {SELECTABLE_MODEL_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <span className="preview-model-note">
              {nebiusProvider === 'ai_cloud' && !serverHealth?.adapters?.ai_cloud.endpointConfigured
                ? 'AI Cloud endpoint unconfigured (set in local .env); '
                : ''}
              Catalog verification pending; availability unverified. Hard $1.00 shared cap when live.
            </span>
          </div>
        </div>
      </section>

      <main className="main-content">
        {exportNotice && (
          <div className="server-notice" role="status" style={{ marginBottom: '12px' }}>
            {exportNotice}
          </div>
        )}

        {hasInvalidSchedule && (
          <div className="upload-alert upload-alert-error" role="alert">
            <strong>
              {liveCsvErrors.length > 0
                ? `Cost schedule validation failed (${liveCsvErrors.length} issue${liveCsvErrors.length === 1 ? '' : 's'}).`
                : 'Cost schedule has zero valid rows.'}
            </strong>{' '}
            {liveCsvErrors.length > 0
              ? `${liveCsvErrors[0]?.message} `
              : 'Add at least one valid row. '}
            Document digests and Clause Diff stay live; monetary totals, cost chart, HTML/JSON exports, and server dispatch are blocked until resolved.{' '}
            {activeTab !== 'sources' && (
              <button
                type="button"
                className="btn-link"
                onClick={() => setActiveTab('sources')}
              >
                Fix in Edit Sources & CSV
              </button>
            )}
          </div>
        )}

        <section className="kpi-strip" aria-label="Recost summary metrics">
          <div className="kpi-cell">
            <div className="kpi-label">Baseline Cost</div>
            <div className={`kpi-value ${hasInvalidSchedule ? 'tone-neg' : ''}`}>
              {hasInvalidSchedule ? 'Unavailable' : formatCents(s.baselineCostCents, c)}
            </div>
            <div className="kpi-sub">
              {hasInvalidSchedule
                ? 'Schedule invalid'
                : `Bid ex-tax ${formatCents(s.baselineBidExTaxCents, c)}`}
            </div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Revised Cost</div>
            <div className={`kpi-value ${hasInvalidSchedule ? 'tone-neg' : ''}`}>
              {hasInvalidSchedule ? 'Unavailable' : formatCents(s.revisedCostCents, c)}
            </div>
            <div
              className={`kpi-sub ${hasInvalidSchedule ? 'tone-neg' : s.costDeltaCents > 0 ? 'tone-neg' : 'tone-pos'}`}
            >
              {hasInvalidSchedule
                ? liveCsvErrors.length > 0
                  ? `Fix ${liveCsvErrors.length} error(s)`
                  : 'Add valid rows'
                : `Delta ${formatCents(s.costDeltaCents, c, true)}`}
            </div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Unrepriced Margin</div>
            <div
              className={`kpi-value ${hasInvalidSchedule || s.revisedMarginBps < 0 ? 'tone-neg' : ''}`}
            >
              {hasInvalidSchedule ? 'Unavailable' : formatBps(s.revisedMarginBps)}
            </div>
            <div
              className={`kpi-sub ${hasInvalidSchedule ? 'tone-warn' : s.marginDriftBps < 0 ? 'tone-neg' : 'tone-pos'}`}
            >
              {hasInvalidSchedule ? 'Totals withheld' : `Drift ${formatBps(s.marginDriftBps, true)}`}
            </div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label">Target Margin Bid</div>
            <div className={`kpi-value ${hasInvalidSchedule ? 'tone-neg' : ''}`}>
              {hasInvalidSchedule ? 'Unavailable' : formatCents(s.targetMarginBidExTaxCents, c)}
            </div>
            <div className="kpi-sub">
              {hasInvalidSchedule
                ? 'Totals withheld'
                : `${formatBps(s.targetMarginBps)} (${formatCents(s.targetMarginDeltaVsBaselineBidCents, c, true)})`}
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
                          {finding.decisionStale && (
                            <span className="pill status-needs_review">Stale</span>
                          )}
                          {finding.status === 'needs_review' && !finding.decisionStale && (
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
                              : hasInvalidSchedule
                                ? 'Schedule err'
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
                  key={[
                    activeCaseId,
                    sourceResetSeq,
                    selectedFinding.findingId,
                    selectedFinding.oldSpan.sha256,
                    selectedFinding.newSpan.sha256,
                    selectedFinding.oldSpan.start,
                    selectedFinding.oldSpan.end,
                    selectedFinding.newSpan.start,
                    selectedFinding.newSpan.end,
                    selectedFinding.proposedMultiplierFactor ?? 'none',
                    selectedFinding.proposedQuantityMilli ?? 'none',
                    selectedFinding.proposedFlatFeeCents ?? 'none',
                    selectedFinding.sourceHash ?? 'nohash',
                    selectedFinding.decisionStale ? 'stale' : 'fresh',
                    JSON.stringify(activeState.reviewDecisions[selectedFinding.findingId] ?? null),
                  ].join(':')}
                  finding={selectedFinding}
                  decision={activeState.reviewDecisions[selectedFinding.findingId]}
                  scheduleInvalid={hasInvalidSchedule}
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
              scheduleInvalid={hasInvalidSchedule}
              csvErrorsCount={liveCsvErrors.length}
              csvFirstError={liveCsvErrors[0]?.message}
              onOpenSources={() => setActiveTab('sources')}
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
                            className={`num ${hasInvalidSchedule ? 'tone-warn' : risk.financialExposureCents > 0 ? 'tone-neg' : risk.financialExposureCents < 0 ? 'tone-pos' : ''}`}
                          >
                            {hasInvalidSchedule
                              ? 'Unavailable'
                              : risk.financialExposureCents === 0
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
              key={`${activeCaseId}:${sourceResetSeq}`}
              draft={activeState.draft}
              documents={localTrace.documents}
              csvErrors={liveCsvErrors}
              isCustomMode={isCustomMode}
              scheduleInvalid={hasInvalidSchedule}
              onChangeDraft={(nextDraft) =>
                applyLocalMutation((prev) => ({
                  ...prev,
                  draft: nextDraft,
                }))
              }
              onResetCase={() => handleResetActiveCase(false)}
              onClearCustom={isCustomMode ? handleClearCustom : undefined}
            />
          </div>
        )}

        {activeTab === 'server' && (
          <div id="panel-server" role="tabpanel" aria-labelledby="tab-server">
            <ServerPanel
              serverUrl={serverUrl}
              onChangeServerUrl={handleChangeServerUrl}
              nebiusProvider={nebiusProvider}
              onChangeNebiusProvider={handleChangeNebiusProvider}
              selectedModelOption={selectedModelOption}
              onChangeSelectedModelOption={handleChangeSelectedModelOption}
              useNebius={useNebius}
              onChangeUseNebius={handleChangeUseNebius}
              lookupStandards={lookupStandards}
              onChangeLookupStandards={handleChangeLookupStandards}
              useOfflineSampleFixtures={activeState.useOfflineSampleFixtures}
              onChangeUseOfflineSampleFixtures={(checked) =>
                applyLocalMutation((prev) => ({
                  ...prev,
                  useOfflineSampleFixtures: checked,
                }))
              }
              health={serverHealth}
              effectiveBudget={effectiveServerBudget}
              integration={activeTrace.integration}
              serverActive={serverActive}
              serverStale={activeState.serverStale}
              busy={serverBusy}
              scheduleBlockedMessage={scheduleBlockedMessage}
              errorMessage={serverError}
              statusMessage={serverStatus}
              onCheckHealth={handleCheckHealth}
              onRunServerTrace={handleRunServerTrace}
              onClearServerResult={() => {
                bumpCaseEpoch(activeCaseId);
                updateActiveCase((prev) => ({
                  ...prev,
                  serverResult: null,
                  lastServerTrace: null,
                  lastServerUrl: null,
                  serverStale: false,
                }));
                setServerStatus('Returned to local offline deterministic calculation.');
              }}
              onOpenTraceDrawer={() => setTraceDrawerOpen(true)}
            />
          </div>
        )}
      </main>

      <ProviderTraceDrawer
        isOpen={traceDrawerOpen}
        onClose={() => setTraceDrawerOpen(false)}
        triggerRef={traceTriggerRef}
        caseTitle={activeState.draft.title}
        referenceCode={activeState.draft.referenceCode}
        baseline={activeState.draft.baseline}
        addenda={activeState.draft.addenda}
        boqLineIds={currentBoqLineIds}
        standards={currentStandardRefs}
        useNebius={useNebius}
        nebiusProvider={nebiusProvider}
        lookupStandards={lookupStandards}
        serverHealthBudget={effectiveServerBudget}
        serverHealthModels={{
          baseUrl:
            nebiusProvider === 'ai_cloud'
              ? serverHealth?.adapters?.ai_cloud.endpointConfigured
                ? serverHealth.adapters.ai_cloud.baseUrl
                : UNCONFIGURED_AI_CLOUD_LABEL
              : serverHealth?.adapters?.token_factory.baseUrl ??
                serverHealth?.nebiusBaseUrl ??
                DEFAULT_NEBIUS_BASE_URL,
          endpointConfigured:
            nebiusProvider === 'ai_cloud'
              ? Boolean(serverHealth?.adapters?.ai_cloud.endpointConfigured)
              : true,
          endpointAllowed:
            nebiusProvider === 'ai_cloud'
              ? serverHealth?.adapters?.ai_cloud.endpointAllowed
              : serverHealth?.adapters?.token_factory.endpointAllowed,
          tavilyEndpointUrl: serverHealth?.tavilyEndpointUrl,
          fastModel:
            effectiveSelectedModel ??
            (nebiusProvider === 'ai_cloud'
              ? serverHealth?.adapters?.ai_cloud.fastModel
              : serverHealth?.adapters?.token_factory.fastModel ??
                serverHealth?.configuredModelFast) ??
            DEFAULT_NEBIUS_FAST_MODEL,
          reasoningModel:
            effectiveSelectedModel ??
            (nebiusProvider === 'ai_cloud'
              ? serverHealth?.adapters?.ai_cloud.reasoningModel
              : serverHealth?.adapters?.token_factory.reasoningModel ??
                serverHealth?.configuredModelReasoning) ??
            DEFAULT_NEBIUS_REASONING_MODEL,
        }}
        liveTrace={drawerLiveTrace}
        liveTraceBudgetMatchesUrl={Boolean(
          activeState.lastServerUrl && activeState.lastServerUrl === currentServerBase,
        )}
        serverStale={activeState.serverStale}
        onOpenServerTab={() => setActiveTab('server')}
      />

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
