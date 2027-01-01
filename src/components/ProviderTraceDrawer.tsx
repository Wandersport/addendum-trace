import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildOfflineProviderPreview,
  computeWorstCaseLlmCostNanoUsd,
  DEFAULT_NEBIUS_BASE_URL,
  DEFAULT_NEBIUS_FAST_MODEL,
  DEFAULT_NEBIUS_REASONING_MODEL,
  DEFAULT_NEBIUS_MAX_OUTPUT_TOKENS,
  DEFAULT_TAVILY_URL,
  formatNanoUsd,
  HARD_CEILING_NEBIUS_MAX_OUTPUT_TOKENS,
  HARD_CEILING_NEBIUS_MAX_REQUESTS,
  HARD_CEILING_NEBIUS_MAX_TOKENS_BUDGET,
  HARD_CEILING_TAVILY_MAX_REQUESTS,
  makeModelRateKey,
  MAX_STANDARDS_PER_REQUEST,
  parseModelRatesConfig,
  parseUsdDecimalToNanoUsd,
  PROVIDER_ADAPTER_META,
  safeAdapterEndpointLabel,
  UNCONFIGURED_AI_CLOUD_LABEL,
  type BudgetSnapshot,
  type ProviderAttemptOutcome,
  type ProviderTraceEntry,
  type ProviderTraceSnapshot,
} from '../engine/providerTrace.ts';
import type { NebiusProviderAdapter, TenderDocumentInput } from '../engine/types.ts';

type DrawerTab = 'overview' | 'nebius' | 'tavily' | 'ledger';

const DRAWER_TABS: DrawerTab[] = ['overview', 'nebius', 'tavily', 'ledger'];

export interface ProviderTraceDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
  caseTitle: string;
  referenceCode: string;
  baseline: TenderDocumentInput;
  addenda: TenderDocumentInput[];
  boqLineIds: string[];
  standards: Array<{ code: string; clauseIds: string[] }>;
  useNebius: boolean;
  nebiusProvider?: NebiusProviderAdapter;
  lookupStandards: boolean;
  serverHealthBudget: BudgetSnapshot | null;
  serverHealthModels: {
    baseUrl: string;
    endpointConfigured?: boolean;
    endpointAllowed?: boolean;
    tavilyEndpointUrl?: string;
    fastModel: string;
    reasoningModel: string;
  } | null;
  liveTrace: ProviderTraceSnapshot | null;
  liveTraceBudgetMatchesUrl?: boolean;
  serverStale: boolean;
  onOpenServerTab: () => void;
}

function outcomeTone(outcome: ProviderAttemptOutcome): string {
  if (outcome === 'ok' || outcome === 'partial_review' || outcome === 'retrieved_unverified') {
    return 'status-accepted';
  }
  if (outcome === 'skipped_missing_key') {
    return 'neutral';
  }
  if (outcome.startsWith('blocked_')) {
    return 'status-needs_review';
  }
  return 'sev-critical';
}

function outcomeLabel(outcome: ProviderAttemptOutcome, budgetReasonCode?: string | null): string {
  switch (outcome) {
    case 'ok':
      return 'OK (validated)';
    case 'partial_review':
      return 'OK (partial review)';
    case 'retrieved_unverified':
      return 'Retrieved (unverified)';
    case 'invalid_response':
      return 'Invalid response';
    case 'http_error':
      return 'HTTP error';
    case 'redirect_blocked':
      return 'Redirect blocked';
    case 'network_error':
      return 'Network error';
    case 'skipped_missing_key':
      return 'Skipped (no key)';
    case 'blocked_zero_cap':
      return 'Blocked (0 cap)';
    case 'blocked_invalid_budget':
      if (budgetReasonCode === 'unknown_model_rate') return 'Blocked (no model rate)';
      if (budgetReasonCode === 'unknown_tavily_rate') return 'Blocked (no Tavily rate)';
      if (budgetReasonCode === 'ledger_corrupt') return 'Blocked (ledger corrupt)';
      if (budgetReasonCode === 'ledger_unavailable') return 'Blocked (ledger unavailable)';
      if (budgetReasonCode === 'invalid_api_key') return 'Blocked (bad key)';
      if (budgetReasonCode === 'invalid_model_id') return 'Blocked (bad model ID)';
      return 'Blocked (bad budget)';
    case 'blocked_request_limit':
      return 'Blocked (req cap)';
    case 'blocked_token_budget':
      return 'Blocked (token cap)';
    case 'blocked_usd_cap':
      return 'Blocked (USD cap)';
    case 'blocked_invalid_endpoint':
      return 'Blocked (bad URL)';
    case 'blocked_per_request_cap':
      return 'Skipped (per-req cap)';
  }
}

function formatInt(n: number): string {
  return n.toLocaleString('en-US');
}

function pctWidth(value: number, max: number): string {
  if (max <= 0 || value <= 0) {
    return '0%';
  }
  return `${Math.min(100, Math.round((value / max) * 100))}%`;
}

function BudgetAttemptCard({ entry }: { entry: ProviderTraceEntry }) {
  return (
    <article className="trace-attempt-card">
      <div className="trace-attempt-head">
        <div className="trace-attempt-badges">
          <span className="pill neutral mono">{entry.provider}</span>
          {entry.adapter && <span className="pill neutral mono">{entry.adapter}</span>}
          <strong>{entry.operation}</strong>
          <span className="muted mono">#{entry.attemptNumber}</span>
          {entry.isRetry && <span className="pill chained">Retry</span>}
          {entry.standardCode && <span className="pill neutral mono">{entry.standardCode}</span>}
          {entry.model && <span className="pill neutral mono">{entry.model}</span>}
        </div>
        <div className="trace-attempt-badges">
          <span className={`pill ${entry.outboundAttempted ? 'status-overridden' : 'neutral'}`}>
            {entry.outboundAttempted ? 'Outbound: YES' : 'Outbound: NO (0 traffic)'}
          </span>
          <span className={`pill ${outcomeTone(entry.outcome)}`}>
            {outcomeLabel(entry.outcome, entry.budgetReasonCode)}
          </span>
        </div>
      </div>

      <p className="trace-attempt-msg">{entry.message}</p>

      <div className="trace-attempt-meta mono">
        <span>
          HTTP: <strong>{entry.httpStatus === null ? 'None' : entry.httpStatus}</strong>
        </span>
        <span>
          Latency: <strong>{entry.latencyMs.toFixed(2)} ms</strong>
        </span>
        <span>
          At: <strong>{entry.requestedAt}</strong>
        </span>
        {entry.budgetReasonCode && (
          <span>
            Reason: <strong>{entry.budgetReasonCode}</strong>
          </span>
        )}
        <span>Endpoint: {entry.endpoint}</span>
      </div>

      {(entry.reservedNanoUsd !== undefined || entry.committedNanoUsd !== undefined) && (
        <div className="trace-token-row mono">
          <span>
            USD reserved:{' '}
            <strong>
              {entry.reservedNanoUsd != null ? formatNanoUsd(entry.reservedNanoUsd) : 'n/a'}
            </strong>
          </span>
          <span>
            USD committed:{' '}
            <strong>
              {entry.committedNanoUsd != null ? formatNanoUsd(entry.committedNanoUsd) : 'n/a'}
            </strong>
          </span>
        </div>
      )}

      {entry.provider === 'nebius' && (
        <div className="trace-token-row mono">
          <span>
            Est. input:{' '}
            <strong>
              {entry.estimatedInputTokens === null ? 'n/a' : formatInt(entry.estimatedInputTokens)}
            </strong>
          </span>
          {entry.worstCaseInputTokens != null && (
            <span>
              Worst-case input: <strong>{formatInt(entry.worstCaseInputTokens)}</strong>
            </span>
          )}
          <span>
            max_tokens:{' '}
            <strong>{entry.maxOutputTokens === null ? 'n/a' : formatInt(entry.maxOutputTokens)}</strong>
          </span>
          <span>
            Reserved:{' '}
            <strong>{entry.reservedTokens === null ? '0' : formatInt(entry.reservedTokens)}</strong>
          </span>
          <span>
            Committed:{' '}
            <strong>{entry.committedTokens === null ? '0' : formatInt(entry.committedTokens)}</strong>
          </span>
          <span>
            Provider usage:{' '}
            <strong>
              {entry.reportedUsage?.totalTokens != null
                ? `${formatInt(entry.reportedUsage.totalTokens)} tok (in ${entry.reportedUsage.promptTokens ?? '?'}, out ${entry.reportedUsage.completionTokens ?? '?'})`
                : 'Not returned'}
            </strong>
          </span>
        </div>
      )}

      {entry.requestBody && (
        <details className="trace-json-details">
          <summary>Inspect request body JSON (no credentials included)</summary>
          <pre
            className="trace-json-pre"
            tabIndex={0}
            aria-label={`Request body JSON for ${entry.id}`}
          >
            {JSON.stringify(entry.requestBody, null, 2)}
          </pre>
        </details>
      )}
    </article>
  );
}

export function ProviderTraceDrawer({
  isOpen,
  onClose,
  triggerRef,
  caseTitle,
  referenceCode,
  baseline,
  addenda,
  boqLineIds,
  standards,
  useNebius,
  nebiusProvider = 'token_factory',
  lookupStandards,
  serverHealthBudget,
  serverHealthModels,
  liveTrace,
  liveTraceBudgetMatchesUrl = false,
  serverStale,
  onOpenServerTab,
}: ProviderTraceDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>('overview');
  const [showRetryPayload, setShowRetryPayload] = useState(false);
  const [copyNotice, setCopyNotice] = useState('');
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);
  const openerRef = useRef<HTMLElement | null>(null);
  const focusServerTabOnCloseRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const adapterMeta = PROVIDER_ADAPTER_META[nebiusProvider];
  const effectiveBudget: BudgetSnapshot | null =
    serverHealthBudget ??
    (liveTrace && !serverStale && liveTraceBudgetMatchesUrl ? liveTrace.budget : null);

  const preview = useMemo(() => {
    if (!isOpen) {
      return null;
    }
    const rawNebiusBase =
      nebiusProvider === 'ai_cloud'
        ? serverHealthModels?.endpointConfigured
          ? serverHealthModels.baseUrl.trim()
          : UNCONFIGURED_AI_CLOUD_LABEL
        : safeAdapterEndpointLabel(
            serverHealthModels?.baseUrl?.trim() || DEFAULT_NEBIUS_BASE_URL,
            'token_factory',
          );
    const rawTavilyUrl = safeAdapterEndpointLabel(
      serverHealthModels?.tavilyEndpointUrl?.trim() || DEFAULT_TAVILY_URL,
      'tavily',
    );
    return buildOfflineProviderPreview({
      baseline,
      addenda,
      boqLineIds,
      standards,
      nebiusProvider,
      nebiusBaseUrl: rawNebiusBase,
      aiCloudEndpointAllowed:
        nebiusProvider === 'ai_cloud' ? serverHealthModels?.endpointAllowed : undefined,
      fastModel: serverHealthModels?.fastModel || DEFAULT_NEBIUS_FAST_MODEL,
      reasoningModel: serverHealthModels?.reasoningModel || DEFAULT_NEBIUS_REASONING_MODEL,
      maxOutputTokens:
        effectiveBudget?.configured.nebiusMaxOutputTokens ?? DEFAULT_NEBIUS_MAX_OUTPUT_TOKENS,
      tavilyEndpointUrl: rawTavilyUrl,
    });
  }, [isOpen, baseline, addenda, boqLineIds, standards, nebiusProvider, serverHealthModels, effectiveBudget]);

  useEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true;
      focusServerTabOnCloseRef.current = false;
      openerRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setCopyNotice('');
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      const frameId = window.requestAnimationFrame(() => {
        closeBtnRef.current?.focus();
      });

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onCloseRef.current();
          return;
        }
        if (e.key === 'Tab' && dialogRef.current) {
          const focusables = Array.from(
            dialogRef.current.querySelectorAll<HTMLElement>(
              'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
            ),
          ).filter((el) => el.offsetParent !== null);
          if (focusables.length === 0) {
            return;
          }
          const first = focusables[0]!;
          const last = focusables[focusables.length - 1]!;
          const active = document.activeElement;
          if (!active || !dialogRef.current.contains(active)) {
            e.preventDefault();
            (e.shiftKey ? last : first).focus();
          } else if (e.shiftKey && active === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && active === last) {
            e.preventDefault();
            first.focus();
          }
        }
      };

      document.addEventListener('keydown', handleKeyDown);
      return () => {
        window.cancelAnimationFrame(frameId);
        document.body.style.overflow = prevOverflow;
        document.removeEventListener('keydown', handleKeyDown);
      };
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      if (focusServerTabOnCloseRef.current) {
        focusServerTabOnCloseRef.current = false;
        document.getElementById('tab-server')?.focus();
      } else if (openerRef.current && openerRef.current.isConnected) {
        openerRef.current.focus();
      } else {
        triggerRef?.current?.focus();
      }
      openerRef.current = null;
    }
    return undefined;
  }, [isOpen, triggerRef]);

  if (!isOpen || !preview) {
    return null;
  }

  const handleCopyJson = async (label: string, payload: unknown) => {
    const text = JSON.stringify(payload, null, 2);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopyNotice(`Copied ${label} JSON (no credentials included).`);
      } else {
        setCopyNotice('Clipboard API unavailable in this context. Select text directly inside the JSON block.');
      }
    } catch {
      setCopyNotice('Could not write to clipboard. Select text directly inside the JSON block.');
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx = idx;
    if (e.key === 'ArrowRight') {
      nextIdx = (idx + 1) % DRAWER_TABS.length;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (idx - 1 + DRAWER_TABS.length) % DRAWER_TABS.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = DRAWER_TABS.length - 1;
    } else {
      return;
    }
    e.preventDefault();
    const target = DRAWER_TABS[nextIdx]!;
    setActiveTab(target);
    document.getElementById(`trace-tab-${target}`)?.focus();
  };

  const displayedNebiusBody = showRetryPayload
    ? preview.nebius.attempt2RetryBody
    : preview.nebius.attempt1Body;
  const displayedNebiusEstimate = showRetryPayload
    ? preview.nebius.attempt2RetryEstimate
    : preview.nebius.attempt1Estimate;

  const budgetKnown = effectiveBudget !== null;
  const nebCapReq = effectiveBudget?.configured.nebiusMaxRequests ?? 0;
  const nebCapTok = effectiveBudget?.configured.nebiusMaxTokensBudget ?? 0;
  const nebMaxOut = effectiveBudget?.configured.nebiusMaxOutputTokens ?? DEFAULT_NEBIUS_MAX_OUTPUT_TOKENS;
  const tavCapReq = effectiveBudget?.configured.tavilyMaxRequests ?? 0;

  const nebRemainingReq = effectiveBudget?.remaining.nebiusRequests ?? 0;
  const nebRemainingTok = effectiveBudget?.remaining.nebiusTokens ?? 0;
  const tavRemainingReq = effectiveBudget?.remaining.tavilyRequests ?? 0;
  const nebEffectivelyZero = nebCapReq === 0 || nebCapTok === 0;
  const allEffectivelyZero = nebEffectivelyZero && tavCapReq === 0;

  const usdBudget = effectiveBudget?.usd ?? null;
  const usdHealthy = Boolean(usdBudget && usdBudget.valid && usdBudget.ledgerState === 'ok');
  const usdCapNano = (() => {
    try {
      return usdBudget ? BigInt(usdBudget.hardCapNanoUsd) : 0n;
    } catch {
      return 0n;
    }
  })();
  const usdUsedNano = (() => {
    try {
      return usdBudget ? BigInt(usdBudget.spentNanoUsd) + BigInt(usdBudget.reservedNanoUsd) : 0n;
    } catch {
      return 0n;
    }
  })();
  const usdRemainingNano = (() => {
    try {
      return usdBudget ? BigInt(usdBudget.remainingNanoUsd) : 0n;
    } catch {
      return 0n;
    }
  })();
  const usdWidthPct =
    usdCapNano > 0n && usdUsedNano > 0n
      ? `${Math.min(100, Number((usdUsedNano * 100n) / usdCapNano))}%`
      : '0%';

  const parsedRatesMap = (() => {
    if (!usdBudget || usdBudget.configuredModelRates.length === 0) {
      return new Map();
    }
    const obj: Record<string, { inputUsdPer1M: string; outputUsdPer1M: string }> = {};
    for (const r of usdBudget.configuredModelRates) {
      obj[makeModelRateKey(r.adapter, r.model)] = {
        inputUsdPer1M: r.inputUsdPer1M.replace(/^\$/, ''),
        outputUsdPer1M: r.outputUsdPer1M.replace(/^\$/, ''),
      };
    }
    return parseModelRatesConfig(obj).entries;
  })();
  const activeModelRate = parsedRatesMap.get(makeModelRateKey(nebiusProvider, preview.nebius.model)) ?? null;
  const nebiusAttempt1Nano = activeModelRate
    ? computeWorstCaseLlmCostNanoUsd(preview.nebius.attempt1Estimate, activeModelRate)
    : null;
  const nebiusAttempt2Nano = activeModelRate
    ? computeWorstCaseLlmCostNanoUsd(preview.nebius.attempt2RetryEstimate, activeModelRate)
    : null;
  const tavilyPerReqNano = (() => {
    if (!usdBudget?.tavilyUsdPerRequest) {
      return null;
    }
    const checked = parseUsdDecimalToNanoUsd(
      usdBudget.tavilyUsdPerRequest.replace(/^\$/, ''),
      'TAVILY_USD_PER_REQUEST',
    );
    return checked.ok ? checked.nanoUsd : null;
  })();
  const tavilyPlannedTotalNano =
    tavilyPerReqNano !== null ? tavilyPerReqNano * BigInt(preview.tavily.plannedCount) : null;

  const aiCloudUnconfigured =
    nebiusProvider === 'ai_cloud' && preview.nebius.endpoint === UNCONFIGURED_AI_CLOUD_LABEL;

  const nebiusAttempt1Fit = (() => {
    if (!budgetKnown) return { ok: false, label: 'Cap 0 default' };
    if (!effectiveBudget.valid) return { ok: false, label: usdBudget && usdBudget.ledgerState !== 'ok' ? `Ledger ${usdBudget.ledgerState}` : 'Invalid budget' };
    if (nebEffectivelyZero) return { ok: false, label: 'Cap 0' };
    if (aiCloudUnconfigured) return { ok: false, label: 'Endpoint unset' };
    if (!usdHealthy) return { ok: false, label: usdBudget ? `Ledger ${usdBudget.ledgerState}` : 'USD cap unavailable' };
    if (activeModelRate === null || nebiusAttempt1Nano === null) return { ok: false, label: 'Unknown model rate' };
    if (nebRemainingReq < 1) return { ok: false, label: 'Req cap reached' };
    if (nebRemainingTok < preview.nebius.attempt1Estimate.totalReservedTokens) return { ok: false, label: 'Token cap exceeded' };
    if (usdRemainingNano < nebiusAttempt1Nano) return { ok: false, label: 'Exceeds USD cap' };
    return { ok: true, label: 'Fits cap' };
  })();

  const nebiusRetryFit = (() => {
    if (!budgetKnown) return { ok: false, label: 'Cap 0 default' };
    if (!effectiveBudget.valid) return { ok: false, label: usdBudget && usdBudget.ledgerState !== 'ok' ? `Ledger ${usdBudget.ledgerState}` : 'Invalid budget' };
    if (nebEffectivelyZero) return { ok: false, label: 'Cap 0' };
    if (aiCloudUnconfigured) return { ok: false, label: 'Endpoint unset' };
    if (!usdHealthy) return { ok: false, label: usdBudget ? `Ledger ${usdBudget.ledgerState}` : 'USD cap unavailable' };
    if (activeModelRate === null || nebiusAttempt1Nano === null || nebiusAttempt2Nano === null) return { ok: false, label: 'Unknown model rate' };
    if (nebRemainingReq < 2) return { ok: false, label: 'Retry gated (req cap)' };
    if (nebRemainingTok < preview.nebius.worstCaseTwoAttemptTokens) return { ok: false, label: 'Retry gated (tokens)' };
    if (usdRemainingNano < nebiusAttempt1Nano + nebiusAttempt2Nano) return { ok: false, label: 'Exceeds USD cap' };
    return { ok: true, label: 'Fits cap' };
  })();

  const tavilyFit = (() => {
    if (preview.tavily.plannedCount === 0) return { ok: true, neutral: true, label: 'No queries' };
    if (!budgetKnown) return { ok: false, neutral: false, label: 'Cap 0 default' };
    if (!effectiveBudget.valid) return { ok: false, neutral: false, label: usdBudget && usdBudget.ledgerState !== 'ok' ? `Ledger ${usdBudget.ledgerState}` : 'Invalid budget' };
    if (tavCapReq === 0) return { ok: false, neutral: false, label: 'Cap 0' };
    if (!usdHealthy) return { ok: false, neutral: false, label: usdBudget ? `Ledger ${usdBudget.ledgerState}` : 'USD cap unavailable' };
    if (tavilyPerReqNano === null || tavilyPlannedTotalNano === null) return { ok: false, neutral: false, label: 'Unknown Tavily rate' };
    if (tavRemainingReq < preview.tavily.plannedCount) return { ok: false, neutral: false, label: 'Partial/req cap' };
    if (usdRemainingNano < tavilyPlannedTotalNano) return { ok: false, neutral: false, label: 'Exceeds USD cap' };
    return { ok: true, neutral: false, label: 'Fits cap' };
  })();

  const hasAnyConfiguredRate = Boolean(
    usdBudget && (usdBudget.configuredModelRates.length > 0 || usdBudget.tavilyUsdPerRequest !== null),
  );

  const liveOutbound = liveTrace?.totals.outboundAttempts ?? 0;
  const liveBlocked = liveTrace?.totals.blockedAttempts ?? 0;

  return (
    <div
      className="trace-drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="trace-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="trace-drawer-title"
        aria-describedby="trace-drawer-desc"
      >
        <div className="trace-drawer-header">
          <div className="trace-drawer-title-group">
            <h2 id="trace-drawer-title" className="trace-drawer-title">
              {liveTrace ? 'Provider Trace & Budget' : 'Offline Request Preview & Budget'}
            </h2>
            <p id="trace-drawer-desc" className="trace-drawer-sub">
              {referenceCode} | {caseTitle}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn btn-secondary trace-close-btn"
            aria-label="Close provider trace and budget drawer"
            onClick={onClose}
          >
            Close (Esc)
          </button>
        </div>

        <div className="trace-drawer-banner-wrap">
          {!liveTrace && (
            <div className="trace-banner trace-banner-preview" role="status">
              <span className="pill neutral">Offline preview</span>
              <span>
                These are request previews, not provider responses. They use your current inputs locally. No live search or inference ran, and no credits were spent on this preview.
              </span>
            </div>
          )}
          {liveTrace && serverStale && (
            <div className="trace-banner trace-banner-warn" role="status">
              <span className="pill status-needs_review">Stale server trace</span>
              <span>
                Local edits superseded the server run captured at <span className="mono">{liveTrace.capturedAt}</span>. Payload tabs reflect your current edits; Attempt Ledger shows the prior run.
              </span>
            </div>
          )}
          {liveTrace && !serverStale && liveOutbound > 0 && (
            <div className="trace-banner trace-banner-live" role="status">
              <span className="pill status-accepted">Live server run</span>
              <span>
                Recorded <strong>{liveOutbound}</strong> outbound attempt(s)
                {liveBlocked > 0 ? ` and blocked ${liveBlocked} pre-flight` : ''} at{' '}
                <span className="mono">{liveTrace.capturedAt}</span>. Payload tabs also display the shared builder output for current inputs.
              </span>
            </div>
          )}
          {liveTrace && !serverStale && liveOutbound === 0 && (
            <div className="trace-banner trace-banner-preview" role="status">
              <span className="pill neutral">0 outbound calls</span>
              <span>
                Server trace executed at <span className="mono">{liveTrace.capturedAt}</span> with zero outbound provider requests
                {liveBlocked > 0 ? ` (${liveBlocked} blocked pre-flight by budget cap)` : ''}.
              </span>
            </div>
          )}
        </div>

        <div className="trace-tablist" role="tablist" aria-label="Provider trace drawer sections">
          {(
            [
              ['overview', 'Overview & Budget'],
              ['nebius', 'Nebius Payload'],
              ['tavily', `Tavily Queries (${preview.tavily.plannedCount})`],
              ['ledger', `Attempt Ledger (${liveTrace?.attempts.length ?? 0})`],
            ] as Array<[DrawerTab, string]>
          ).map(([key, label], idx) => (
            <button
              key={key}
              id={`trace-tab-${key}`}
              type="button"
              role="tab"
              className="trace-tab"
              aria-selected={activeTab === key}
              aria-controls={`trace-panel-${key}`}
              tabIndex={activeTab === key ? 0 : -1}
              onClick={() => setActiveTab(key)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="trace-drawer-body">
          {copyNotice && (
            <div className="trace-copy-status" role="status">
              {copyNotice}
            </div>
          )}

          {activeTab === 'overview' && (
            <div id="trace-panel-overview" role="tabpanel" aria-labelledby="trace-tab-overview" className="trace-section-stack">
              <section className="trace-card">
                <div className="trace-card-head">
                  <h3>Server Budget Guard Status</h3>
                  <span
                    className={`pill ${
                      !budgetKnown
                        ? 'neutral'
                        : !effectiveBudget.valid || (usdBudget && usdBudget.ledgerState !== 'ok')
                          ? 'sev-critical'
                          : allEffectivelyZero || nebEffectivelyZero || !hasAnyConfiguredRate
                            ? 'status-needs_review'
                            : 'status-accepted'
                    }`}
                  >
                    {!budgetKnown
                      ? 'Default 0 (unchecked)'
                      : !effectiveBudget.valid || (usdBudget && usdBudget.ledgerState !== 'ok')
                        ? 'Invalid config (fail closed)'
                        : allEffectivelyZero
                          ? 'Fail-closed cap: 0'
                          : !hasAnyConfiguredRate
                            ? 'No rates configured (disabled)'
                            : nebEffectivelyZero
                              ? 'Partial caps (Nebius 0)'
                              : 'Finite caps configured'}
                  </span>
                </div>

                {!budgetKnown && (
                  <p className="trace-copy">
                    Server health has not been checked yet. By default, <span className="mono">server/index.ts</span> enforces <strong>0 Nebius requests</strong>, <strong>0 Nebius tokens</strong>, and <strong>0 Tavily queries</strong> until an operator sets explicit finite limits in server environment variables.
                  </p>
                )}

                {effectiveBudget && (
                  <p className="trace-copy">{effectiveBudget.note}</p>
                )}

                {effectiveBudget && !effectiveBudget.valid && effectiveBudget.errors.length > 0 && (
                  <div className="trace-error-box" role="alert">
                    <strong>Malformed server budget configuration:</strong>
                    <ul>
                      {effectiveBudget.errors.map((err) => (
                        <li key={err}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="trace-meter-grid">
                  <div className="trace-meter-box">
                    <div className="trace-meter-top">
                      <span className="mini-kpi-label">Nebius Request Cap</span>
                      <span className="mono">
                        {effectiveBudget ? `${effectiveBudget.used.nebiusRequests + effectiveBudget.reserved.nebiusRequests} / ${nebCapReq}` : '0 / 0'}
                      </span>
                    </div>
                    <div className="trace-meter-track" aria-hidden="true">
                      <div
                        className="trace-meter-fill"
                        style={{
                          width: effectiveBudget
                            ? pctWidth(
                                effectiveBudget.used.nebiusRequests + effectiveBudget.reserved.nebiusRequests,
                                nebCapReq,
                              )
                            : '0%',
                        }}
                      />
                    </div>
                    <div className="trace-meter-sub">
                      Remaining: <strong>{nebRemainingReq}</strong> | Hard ceiling: {HARD_CEILING_NEBIUS_MAX_REQUESTS}
                    </div>
                  </div>

                  <div className="trace-meter-box">
                    <div className="trace-meter-top">
                      <span className="mini-kpi-label">Nebius Token Cap</span>
                      <span className="mono">
                        {effectiveBudget
                          ? `${formatInt(effectiveBudget.used.nebiusTokensCommitted + effectiveBudget.reserved.nebiusTokens)} / ${formatInt(nebCapTok)}`
                          : '0 / 0'}
                      </span>
                    </div>
                    <div className="trace-meter-track" aria-hidden="true">
                      <div
                        className="trace-meter-fill"
                        style={{
                          width: effectiveBudget
                            ? pctWidth(
                                effectiveBudget.used.nebiusTokensCommitted + effectiveBudget.reserved.nebiusTokens,
                                nebCapTok,
                              )
                            : '0%',
                        }}
                      />
                    </div>
                    <div className="trace-meter-sub">
                      Remaining: <strong>{formatInt(nebRemainingTok)}</strong> | Hard ceiling: {formatInt(HARD_CEILING_NEBIUS_MAX_TOKENS_BUDGET)}
                    </div>
                  </div>

                  <div className="trace-meter-box">
                    <div className="trace-meter-top">
                      <span className="mini-kpi-label">Output Cap (max_tokens)</span>
                      <span className="mono">{formatInt(nebMaxOut)}</span>
                    </div>
                    <div className="trace-meter-track" aria-hidden="true">
                      <div
                        className="trace-meter-fill trace-meter-accent"
                        style={{ width: pctWidth(nebMaxOut, HARD_CEILING_NEBIUS_MAX_OUTPUT_TOKENS) }}
                      />
                    </div>
                    <div className="trace-meter-sub">
                      Sent on every Nebius request | Ceiling: {formatInt(HARD_CEILING_NEBIUS_MAX_OUTPUT_TOKENS)}
                    </div>
                  </div>

                  <div className="trace-meter-box">
                    <div className="trace-meter-top">
                      <span className="mini-kpi-label">Tavily Query Cap</span>
                      <span className="mono">
                        {effectiveBudget ? `${effectiveBudget.used.tavilyRequests + effectiveBudget.reserved.tavilyRequests} / ${tavCapReq}` : '0 / 0'}
                      </span>
                    </div>
                    <div className="trace-meter-track" aria-hidden="true">
                      <div
                        className="trace-meter-fill"
                        style={{
                          width: effectiveBudget
                            ? pctWidth(
                                effectiveBudget.used.tavilyRequests + effectiveBudget.reserved.tavilyRequests,
                                tavCapReq,
                              )
                            : '0%',
                        }}
                      />
                    </div>
                    <div className="trace-meter-sub">
                      Remaining: <strong>{tavRemainingReq}</strong> | Hard ceiling: {HARD_CEILING_TAVILY_MAX_REQUESTS}
                    </div>
                  </div>

                  <div className="trace-meter-box">
                    <div className="trace-meter-top">
                      <span className="mini-kpi-label">Shared USD Hard Cap</span>
                      <span className="mono">
                        {usdBudget
                          ? `${formatNanoUsd(usdUsedNano)} / ${usdBudget.hardCapUsd}`
                          : '$0.00 / $1.00'}
                      </span>
                    </div>
                    <div className="trace-meter-track" aria-hidden="true">
                      <div
                        className="trace-meter-fill"
                        style={{ width: usdWidthPct }}
                      />
                    </div>
                    <div className="trace-meter-sub">
                      {usdBudget ? (
                        <>
                          State: <strong className="mono">{usdBudget.ledgerState}</strong> | Remaining:{' '}
                          <strong>{usdBudget.remainingUsd}</strong> | Active res.:{' '}
                          <strong>{usdBudget.activeReservationCount}</strong>
                          <br />
                          Model rates: <strong>{usdBudget.configuredModelRates.length}</strong> | Tavily rate:{' '}
                          <strong>{usdBudget.tavilyUsdPerRequest ?? 'Unset (disabled)'}</strong>
                        </>
                      ) : (
                        <>Hard ceiling: <strong>$1.00</strong> shared across adapters, retries, and restarts (unknown rates disabled).</>
                      )}
                    </div>
                  </div>
                </div>

                {usdBudget && usdBudget.errors.length > 0 && (
                  <div className="trace-error-box" role="alert">
                    <strong>Durable USD ledger issues:</strong>
                    <ul>
                      {usdBudget.errors.map((err) => (
                        <li key={err}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              <section className="trace-card">
                <div className="trace-card-head">
                  <h3>Conservative Estimate for Current Case</h3>
                  <span className="pill neutral">Preview math only</span>
                </div>

                <div className="table-scroll" tabIndex={0} role="region" aria-label="Estimated request limits table">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Operation</th>
                        <th className="num">Planned</th>
                        <th className="num">Est. Tokens</th>
                        <th className="num">Worst-Case USD</th>
                        <th>Opt-in State</th>
                        <th>Last-known Fit</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>
                          <strong>{adapterMeta.label} attempt 1</strong>
                          <div className="muted mono" style={{ fontSize: '11px' }}>
                            {preview.nebius.tier} | {preview.nebius.model}
                          </div>
                        </td>
                        <td className="num">1 req</td>
                        <td className="num">{formatInt(preview.nebius.attempt1Estimate.totalReservedTokens)}</td>
                        <td className="num mono">
                          {nebiusAttempt1Nano !== null ? formatNanoUsd(nebiusAttempt1Nano) : 'Rate unset'}
                        </td>
                        <td>{useNebius ? 'Checked' : 'Off'}</td>
                        <td>
                          <span className={`pill ${nebiusAttempt1Fit.ok ? 'status-accepted' : 'status-needs_review'}`}>
                            {nebiusAttempt1Fit.label}
                          </span>
                        </td>
                      </tr>
                      <tr>
                        <td>
                          <strong>{adapterMeta.label} worst case (1 retry)</strong>
                          <div className="muted" style={{ fontSize: '11px' }}>
                            Retry runs only on invalid JSON or non-redirect error
                          </div>
                        </td>
                        <td className="num">2 reqs</td>
                        <td className="num">{formatInt(preview.nebius.worstCaseTwoAttemptTokens)}</td>
                        <td className="num mono">
                          {nebiusAttempt1Nano !== null && nebiusAttempt2Nano !== null
                            ? formatNanoUsd(nebiusAttempt1Nano + nebiusAttempt2Nano)
                            : 'Rate unset'}
                        </td>
                        <td>{useNebius ? 'Checked' : 'Off'}</td>
                        <td>
                          <span className={`pill ${nebiusRetryFit.ok ? 'status-accepted' : 'status-needs_review'}`}>
                            {nebiusRetryFit.label}
                          </span>
                        </td>
                      </tr>
                      <tr>
                        <td>
                          <strong>Tavily standards search</strong>
                          <div className="muted" style={{ fontSize: '11px' }}>
                            {preview.tavily.overflowCount > 0
                              ? `${preview.tavily.overflowCount} overflow skipped (> ${MAX_STANDARDS_PER_REQUEST})`
                              : `${preview.tavily.totalStandardsDetected} standard code(s) detected`}
                          </div>
                        </td>
                        <td className="num">{preview.tavily.plannedCount} req(s)</td>
                        <td className="num">n/a</td>
                        <td className="num mono">
                          {preview.tavily.plannedCount === 0
                            ? '$0.00'
                            : tavilyPlannedTotalNano !== null
                              ? formatNanoUsd(tavilyPlannedTotalNano)
                              : 'Rate unset'}
                        </td>
                        <td>{lookupStandards ? 'Checked' : 'Off'}</td>
                        <td>
                          <span
                            className={`pill ${
                              tavilyFit.neutral
                                ? 'neutral'
                                : tavilyFit.ok
                                  ? 'status-accepted'
                                  : 'status-needs_review'
                            }`}
                          >
                            {tavilyFit.label}
                          </span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="trace-disclaimer-box">
                  <h4>Important Limits Notice</h4>
                  <ul>
                    <li>
                      Token counts are <strong>conservative local estimates</strong> (<span className="mono">{preview.nebius.attempt1Estimate.formulaSummary}</span>), not an exact model tokenizer and <strong>not provider prices or currency billing</strong>.
                    </li>
                    <li>
                      All caps default to <strong>0</strong>. Negative numbers, <span className="mono">NaN</span>, <span className="mono">Infinity</span>, floats, blanks, or excess values fail closed so no outbound traffic occurs.
                    </li>
                    <li>
                      The server reserves requests and tokens synchronously before every outbound call, including retries and per-standard Tavily queries, so concurrent requests cannot overspend the cap.
                    </li>
                    <li>
                      If an upstream call fails or omits usage tokens, the conservative reservation stays committed rather than silently refunding headroom.
                    </li>
                  </ul>
                </div>

                <div className="trace-actions-row">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      focusServerTabOnCloseRef.current = true;
                      onOpenServerTab();
                      onClose();
                    }}
                  >
                    Open Server & Integrations tab
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setActiveTab('nebius')}
                  >
                    Inspect Nebius JSON
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setActiveTab('tavily')}
                  >
                    Inspect Tavily queries
                  </button>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'nebius' && (
            <div id="trace-panel-nebius" role="tabpanel" aria-labelledby="trace-tab-nebius" className="trace-section-stack">
              <section className="trace-card">
                <div className="trace-card-head">
                  <h3>{adapterMeta.label} Request Schema</h3>
                  <span className="pill neutral">Offline preview (shared builder)</span>
                </div>

                <div className="trace-meta-grid">
                  <div>
                    <div className="mini-kpi-label">Endpoint</div>
                    <div className="mono wrap-anywhere" style={{ fontSize: '12px' }}>
                      {preview.nebius.endpoint === UNCONFIGURED_AI_CLOUD_LABEL
                        ? UNCONFIGURED_AI_CLOUD_LABEL
                        : `POST ${preview.nebius.endpoint}`}
                    </div>
                  </div>
                  <div>
                    <div className="mini-kpi-label">Tier Selection</div>
                    <div className="mono" style={{ fontSize: '12px' }}>
                      {preview.nebius.tier} ({addenda.length} addenda; &gt;=2 uses reasoning)
                    </div>
                  </div>
                  <div>
                    <div className="mini-kpi-label">Auth Header (server only)</div>
                    <div className="mono wrap-anywhere" style={{ fontSize: '12px' }}>
                      Authorization: Bearer [{adapterMeta.envApiKeyName} in server env]
                    </div>
                  </div>
                </div>

                <div className="trace-token-row mono">
                  <span>UTF-8 bytes: <strong>{formatInt(displayedNebiusEstimate.totalUtf8Bytes)}</strong></span>
                  <span>Chars: <strong>{formatInt(displayedNebiusEstimate.totalChars)}</strong></span>
                  <span>Content est.: <strong>{formatInt(displayedNebiusEstimate.baseContentTokens)}</strong></span>
                  <span>Framing: <strong>{formatInt(displayedNebiusEstimate.framingOverheadTokens)}</strong></span>
                  <span>Buffer: <strong>{formatInt(displayedNebiusEstimate.safetyMarginTokens)}</strong></span>
                  <span>Input est.: <strong>{formatInt(displayedNebiusEstimate.estimatedInputTokens)}</strong></span>
                  <span>max_tokens: <strong>{formatInt(displayedNebiusEstimate.maxOutputTokens)}</strong></span>
                  <span>Reserved: <strong>{formatInt(displayedNebiusEstimate.totalReservedTokens)}</strong></span>
                </div>

                <div className="trace-controls-row">
                  <div className="filter-chips" role="group" aria-label="Select Nebius payload attempt">
                    <button
                      type="button"
                      className={`chip ${!showRetryPayload ? 'active' : ''}`}
                      onClick={() => setShowRetryPayload(false)}
                    >
                      Attempt 1 payload
                    </button>
                    <button
                      type="button"
                      className={`chip ${showRetryPayload ? 'active' : ''}`}
                      onClick={() => setShowRetryPayload(true)}
                    >
                      Retry attempt 2 payload
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() =>
                      handleCopyJson(
                        showRetryPayload ? 'Nebius retry payload' : 'Nebius attempt 1 payload',
                        displayedNebiusBody,
                      )
                    }
                  >
                    Copy JSON
                  </button>
                </div>

                <pre
                  className="trace-json-pre trace-json-pre-tall"
                  tabIndex={0}
                  aria-label={`Exact ${adapterMeta.label} OpenAI-compatible JSON payload preview`}
                >
                  {JSON.stringify(displayedNebiusBody, null, 2)}
                </pre>

                <p className="muted" style={{ margin: '8px 0 0', fontSize: '11.5px' }}>
                  Exact payload constructed by <span className="mono">buildNebiusChatRequestBody()</span> in <span className="mono">src/engine/providerTrace.ts</span>, reused verbatim by{' '}
                  <span className="mono">
                    {nebiusProvider === 'ai_cloud' ? 'server/nebiusAiCloudClient.ts' : 'server/nebiusClient.ts'}
                  </span>{' '}
                  via <span className="mono">server/openaiAdapterShared.ts</span>. <span className="mono">redirect: &quot;error&quot;</span> is enforced on every call.
                </p>
              </section>
            </div>
          )}

          {activeTab === 'tavily' && (
            <div id="trace-panel-tavily" role="tabpanel" aria-labelledby="trace-tab-tavily" className="trace-section-stack">
              <section className="trace-card">
                <div className="trace-card-head">
                  <h3>Tavily Search Query Payloads</h3>
                  <span className="pill neutral">Offline preview (shared builder)</span>
                </div>

                <div className="trace-meta-grid">
                  <div>
                    <div className="mini-kpi-label">Endpoint</div>
                    <div className="mono wrap-anywhere" style={{ fontSize: '12px' }}>
                      POST {preview.tavily.endpoint}
                    </div>
                  </div>
                  <div>
                    <div className="mini-kpi-label">Per-Request Limit</div>
                    <div className="mono" style={{ fontSize: '12px' }}>
                      {preview.tavily.plannedCount} planned / {MAX_STANDARDS_PER_REQUEST} ceiling
                    </div>
                  </div>
                  <div>
                    <div className="mini-kpi-label">Auth Header (server only)</div>
                    <div className="mono wrap-anywhere" style={{ fontSize: '12px' }}>
                      Authorization: Bearer [TAVILY_API_KEY in server env]
                    </div>
                  </div>
                </div>

                {preview.tavily.overflowCount > 0 && (
                  <div className="review-notes-box" style={{ marginTop: 0 }}>
                    <h4>{preview.tavily.overflowCount} standard(s) exceed per-request limit</h4>
                    <p style={{ margin: 0, fontSize: '12px' }}>
                      The server caps lookups at {MAX_STANDARDS_PER_REQUEST} standards per request in addition to <span className="mono">TAVILY_MAX_REQUESTS</span>.
                    </p>
                  </div>
                )}

                {preview.tavily.items.length === 0 ? (
                  <div className="empty-state">
                    No external standard references detected in the current baseline or addenda. Tavily would issue 0 queries.
                  </div>
                ) : (
                  <>
                    <div className="trace-controls-row">
                      <span className="muted" style={{ fontSize: '12px' }}>
                        Retrieved search snippets remain marked <span className="mono">retrieved_unverified</span>; official standard text is never auto-verified.
                      </span>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() =>
                          handleCopyJson(
                            'Tavily query payloads',
                            preview.tavily.items.filter((i) => i.included).map((i) => i.requestBody),
                          )
                        }
                      >
                        Copy all planned JSON
                      </button>
                    </div>

                    <div className="trace-attempt-list">
                      {preview.tavily.items.map((item) => (
                        <article key={item.code} className="trace-attempt-card">
                          <div className="trace-attempt-head">
                            <div className="trace-attempt-badges">
                              <strong className="mono">{item.code}</strong>
                              <span className="muted" style={{ fontSize: '11.5px' }}>
                                Clauses: {item.clauseIds.join(', ') || 'None'}
                              </span>
                            </div>
                            <span className={`pill ${item.included ? 'status-accepted' : 'status-needs_review'}`}>
                              {item.included ? 'Planned' : 'Overflow skipped'}
                            </span>
                          </div>
                          {item.skipReason && (
                            <p className="trace-attempt-msg">{item.skipReason}</p>
                          )}
                          <pre
                            className="trace-json-pre"
                            tabIndex={0}
                            aria-label={`Tavily JSON payload for ${item.code}`}
                          >
                            {JSON.stringify(item.requestBody, null, 2)}
                          </pre>
                        </article>
                      ))}
                    </div>
                  </>
                )}
              </section>
            </div>
          )}

          {activeTab === 'ledger' && (
            <div id="trace-panel-ledger" role="tabpanel" aria-labelledby="trace-tab-ledger" className="trace-section-stack">
              {!liveTrace ? (
                <section className="trace-card empty-state">
                  <h3 style={{ marginTop: 0, fontFamily: 'var(--font-serif)' }}>
                    No live server attempts recorded
                  </h3>
                  <p style={{ maxWidth: '52ch', margin: '0 auto 14px', fontSize: '13px' }}>
                    This workspace is currently in offline deterministic mode. Preview payloads in the other tabs are generated locally with zero network traffic.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      focusServerTabOnCloseRef.current = true;
                      onOpenServerTab();
                      onClose();
                    }}
                  >
                    Go to Server & Integrations
                  </button>
                </section>
              ) : (
                <>
                  <section className="trace-card">
                    <div className="trace-card-head">
                      <h3>Executed Server Trace Summary</h3>
                      <span className={`pill ${serverStale ? 'status-needs_review' : 'status-accepted'}`}>
                        {serverStale ? 'Stale snapshot' : 'Latest server run'}
                      </span>
                    </div>
                    <div className="trace-summary-grid">
                      <div className="mini-kpi">
                        <div className="mini-kpi-label">Outbound Calls</div>
                        <div className="mini-kpi-value">{liveTrace.totals.outboundAttempts}</div>
                      </div>
                      <div className="mini-kpi">
                        <div className="mini-kpi-label">Blocked Pre-Flight</div>
                        <div className="mini-kpi-value">{liveTrace.totals.blockedAttempts}</div>
                      </div>
                      <div className="mini-kpi">
                        <div className="mini-kpi-label">Skipped (No Key)</div>
                        <div className="mini-kpi-value">{liveTrace.totals.skippedMissingKeyAttempts}</div>
                      </div>
                      <div className="mini-kpi">
                        <div className="mini-kpi-label">Committed Tokens</div>
                        <div className="mini-kpi-value">{formatInt(liveTrace.totals.committedTokensThisTrace)}</div>
                      </div>
                      <div className="mini-kpi">
                        <div className="mini-kpi-label">Provider Reported</div>
                        <div className="mini-kpi-value">
                          {liveTrace.totals.reportedTokensThisTrace === null
                            ? 'None'
                            : formatInt(liveTrace.totals.reportedTokensThisTrace)}
                        </div>
                      </div>
                    </div>
                  </section>

                  {liveTrace.attempts.length === 0 ? (
                    <section className="trace-card empty-state">
                      Server ran in deterministic-only mode with both provider opt-ins unchecked. Zero provider attempts were queued or sent.
                    </section>
                  ) : (
                    <div className="trace-attempt-list">
                      {liveTrace.attempts.map((entry) => (
                        <BudgetAttemptCard key={entry.id} entry={entry} />
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
