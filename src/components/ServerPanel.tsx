import { isAllowedLoopbackServerUrl } from '../engine/export.ts';
import {
  DEFAULT_NEBIUS_BASE_URL,
  DEFAULT_TAVILY_URL,
  PROVIDER_ADAPTER_META,
  safeAdapterEndpointLabel,
  SELECTABLE_MODEL_OPTIONS,
  UNCONFIGURED_AI_CLOUD_LABEL,
  type BudgetSnapshot,
} from '../engine/providerTrace.ts';
import type { IntegrationReport, NebiusProviderAdapter } from '../engine/types.ts';

export { isAllowedLoopbackServerUrl };

export interface ServerHealthSnapshot {
  ok: boolean;
  service: string;
  nebiusConfigured: boolean;
  nebiusAiCloudConfigured?: boolean;
  tavilyConfigured: boolean;
  nebiusBaseUrl: string;
  nebiusAiCloudBaseUrl?: string;
  tavilyEndpointUrl?: string;
  configuredModelFast: string;
  configuredModelReasoning: string;
  adapters?: {
    token_factory: {
      keyConfigured: boolean;
      baseUrl: string;
      endpointAllowed: boolean;
      fastModel: string;
      reasoningModel: string;
      modelConfigValid?: boolean;
    };
    ai_cloud: {
      keyConfigured: boolean;
      baseUrl: string;
      endpointConfigured: boolean;
      endpointAllowed: boolean;
      allowedOriginsConfigured: number;
      allowedOriginsValid?: boolean;
      allowedOriginsErrors?: string[];
      fastModel: string;
      reasoningModel: string;
      modelConfigValid?: boolean;
    };
  };
  budget?: BudgetSnapshot;
  checkedAt: string;
}

interface ServerPanelProps {
  serverUrl: string;
  onChangeServerUrl: (url: string) => void;
  nebiusProvider: NebiusProviderAdapter;
  onChangeNebiusProvider: (provider: NebiusProviderAdapter) => void;
  selectedModelOption: string;
  onChangeSelectedModelOption: (modelOption: string) => void;
  useNebius: boolean;
  onChangeUseNebius: (checked: boolean) => void;
  lookupStandards: boolean;
  onChangeLookupStandards: (checked: boolean) => void;
  useOfflineSampleFixtures: boolean;
  onChangeUseOfflineSampleFixtures: (checked: boolean) => void;
  health: ServerHealthSnapshot | null;
  effectiveBudget?: BudgetSnapshot | null;
  integration: IntegrationReport;
  serverActive: boolean;
  serverStale: boolean;
  busy: boolean;
  scheduleBlockedMessage?: string;
  errorMessage: string;
  statusMessage: string;
  onCheckHealth: () => void;
  onRunServerTrace: () => void;
  onClearServerResult: () => void;
  onOpenTraceDrawer: () => void;
}

export function ServerPanel({
  serverUrl,
  onChangeServerUrl,
  nebiusProvider,
  onChangeNebiusProvider,
  selectedModelOption,
  onChangeSelectedModelOption,
  useNebius,
  onChangeUseNebius,
  lookupStandards,
  onChangeLookupStandards,
  useOfflineSampleFixtures,
  onChangeUseOfflineSampleFixtures,
  health,
  effectiveBudget,
  integration,
  serverActive,
  serverStale,
  busy,
  scheduleBlockedMessage,
  errorMessage,
  statusMessage,
  onCheckHealth,
  onRunServerTrace,
  onClearServerResult,
  onOpenTraceDrawer,
}: ServerPanelProps) {
  const urlValid = isAllowedLoopbackServerUrl(serverUrl);
  const adapterMeta = PROVIDER_ADAPTER_META[nebiusProvider];
  const selectedModelMeta =
    SELECTABLE_MODEL_OPTIONS.find((opt) => opt.id === selectedModelOption) ??
    SELECTABLE_MODEL_OPTIONS[0]!;
  const resolvedBudget = effectiveBudget ?? health?.budget ?? null;
  const usdBudget = resolvedBudget?.usd;
  const capsAllZero = Boolean(
    resolvedBudget &&
      (resolvedBudget.configured.nebiusMaxRequests === 0 ||
        resolvedBudget.configured.nebiusMaxTokensBudget === 0) &&
      resolvedBudget.configured.tavilyMaxRequests === 0,
  );
  const noRatesConfigured = Boolean(
    usdBudget &&
      usdBudget.configuredModelRates.length === 0 &&
      usdBudget.tavilyUsdPerRequest === null,
  );
  const usdSpendEnabled = Boolean(
    usdBudget &&
      usdBudget.valid &&
      usdBudget.ledgerState === 'ok' &&
      !capsAllZero &&
      !noRatesConfigured,
  );

  return (
    <section className="server-card" aria-label="Local server and optional integrations">
      <div className="panel-head-row" style={{ marginBottom: 0 }}>
        <h3>Local Server & Explicit Opt-In Integrations</h3>
        <span className={`pill ${serverActive ? 'status-accepted' : 'neutral'}`}>
          {serverActive ? 'Server trace active' : 'Offline deterministic active'}
        </span>
      </div>

      <div className="server-notice">
        Static browser builds never include API keys and never contact external APIs directly.
        Separate OpenAI-compatible adapters for <strong>Nebius Token Factory</strong> (<span className="mono">NEBIUS_API_KEY</span>)
        and <strong>Nebius AI Cloud</strong> (<span className="mono">NEBIUS_AI_CLOUD_API_KEY</span>), plus Tavily Search
        (<span className="mono">TAVILY_API_KEY</span>), run exclusively inside the standalone Node 22 server
        started locally with <span className="code-cmd">npm run server</span> using a local gitignored <span className="mono">.env</span> file.
      </div>

      <div className="adapter-select-grid">
        <label className="field">
          <span>Provider Adapter (OpenAI-compatible)</span>
          <select
            aria-label="Provider adapter"
            value={nebiusProvider}
            onChange={(e) => onChangeNebiusProvider(e.target.value as NebiusProviderAdapter)}
          >
            <option value="token_factory">Nebius Token Factory (strict api.tokenfactory.nebius.com)</option>
            <option value="ai_cloud">Nebius AI Cloud (explicit .env endpoint required)</option>
          </select>
        </label>
        <label className="field">
          <span>Model Selection (for Request Preview & Server)</span>
          <select
            aria-label="Model selection"
            value={selectedModelOption}
            onChange={(e) => onChangeSelectedModelOption(e.target.value)}
          >
            {SELECTABLE_MODEL_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="model-meta-note" role="status">
        <strong>{adapterMeta.label}:</strong> {adapterMeta.originPolicySummary}
        <br />
        <strong>Selected model:</strong>{' '}
        <span className="mono">{selectedModelMeta.modelId ?? 'tier_auto'}</span> ({selectedModelMeta.availabilityNote})
      </div>

      <div className="server-controls">
        <label className="field" style={{ flex: '1 1 280px' }}>
          <span>Local Loopback Server URL (127.0.0.1 or localhost only)</span>
          <input
            type="url"
            className="mono"
            value={serverUrl}
            onChange={(e) => onChangeServerUrl(e.target.value)}
            placeholder="http://127.0.0.1:8787"
          />
        </label>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy || !urlValid}
          onClick={onCheckHealth}
        >
          {busy ? 'Working...' : 'Check server health'}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !urlValid || Boolean(scheduleBlockedMessage)}
          title={scheduleBlockedMessage || undefined}
          onClick={onRunServerTrace}
        >
          Run server trace
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={onOpenTraceDrawer}
        >
          Open Trace & Budget Drawer
        </button>
        {serverActive && (
          <button type="button" className="btn btn-ghost" onClick={onClearServerResult}>
            Return to local offline trace
          </button>
        )}
      </div>

      {!urlValid && (
        <p className="inline-error" role="alert">
          Only loopback URLs on http://127.0.0.1 or http://localhost are allowed from the browser UI.
        </p>
      )}

      {scheduleBlockedMessage && (
        <p className="inline-error" role="alert">
          {scheduleBlockedMessage}
        </p>
      )}

      <div className="checkbox-row">
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={useNebius}
            onChange={(e) => onChangeUseNebius(e.target.checked)}
          />
          <span>
            Opt in: Request {adapterMeta.label} extraction on local server (<span className="mono">useNebius</span>, adapter <span className="mono">{nebiusProvider}</span>). Extracted quotes are strictly re-verified for exact Unicode spans; model-supplied pricing is never accepted.
          </span>
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={lookupStandards}
            onChange={(e) => onChangeLookupStandards(e.target.checked)}
          />
          <span>
            Opt in: Request Tavily standard evidence lookup on local server (<span className="mono">lookupStandards</span>). Retrieved search snippets remain marked <span className="mono">retrieved_unverified</span> until official standard text is checked.
          </span>
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={useOfflineSampleFixtures}
            onChange={(e) => onChangeUseOfflineSampleFixtures(e.target.checked)}
          />
          <span>
            Demo only: Load synthetic offline sample standard fixtures (<span className="mono">offline_sample_fixture</span>, clearly distinct from live web verification).
          </span>
        </label>
      </div>

      {serverStale && (
        <div className="review-notes-box" role="status">
          <h4>Local edits superseded prior server response</h4>
          <p style={{ margin: 0, fontSize: '12.5px' }}>
            You edited documents, decisions, adjustments, or target margin after the last server run. The desk automatically switched back to local deterministic calculation so KPIs and exports always reflect your current edits. Re-run server trace when ready.
          </p>
        </div>
      )}

      {errorMessage && (
        <p className="inline-error" role="alert">
          {errorMessage}
        </p>
      )}

      {statusMessage && !errorMessage && (
        <p className="muted" role="status" style={{ margin: 0, fontSize: '12.5px' }}>
          {statusMessage}
        </p>
      )}

      <div className="server-status-grid">
        <div className="status-box">
          <div className="mini-kpi-label">Active Engine Mode</div>
          <div className="mini-kpi-value mono">{integration.engineMode}</div>
          <p className="muted" style={{ margin: '6px 0 0', fontSize: '12px' }}>
            Reported strictly from the executed trace response. No external calls occur unless you click Run server trace.
          </p>
        </div>

        <div className="status-box">
          <div className="mini-kpi-label">Server Health Snapshot</div>
          {health ? (
            <>
              <div className="mini-kpi-value tone-pos">Reachable ({health.service})</div>
              <p style={{ margin: '6px 0 0', fontSize: '12px' }}>
                Token Factory key configured: <strong>{health.nebiusConfigured ? 'Yes' : 'No'}</strong>
                <br />
                AI Cloud key configured: <strong>{health.nebiusAiCloudConfigured ? 'Yes' : 'No'}</strong>
                <br />
                Tavily key configured: <strong>{health.tavilyConfigured ? 'Yes' : 'No'}</strong>
                <br />
                Token Factory URL: <span className="mono wrap-anywhere">{safeAdapterEndpointLabel(health.nebiusBaseUrl.trim() || DEFAULT_NEBIUS_BASE_URL, 'token_factory')}</span>
                {health.adapters?.token_factory.endpointAllowed === false && (
                  <strong className="tone-neg"> (disallowed endpoint)</strong>
                )}
                <br />
                AI Cloud URL:{' '}
                <span className="mono wrap-anywhere">
                  {health.adapters?.ai_cloud.endpointConfigured
                    ? health.adapters.ai_cloud.endpointAllowed
                      ? health.adapters.ai_cloud.baseUrl
                      : '[invalid endpoint URL redacted]'
                    : UNCONFIGURED_AI_CLOUD_LABEL}
                </span>
                {health.adapters?.ai_cloud.endpointConfigured &&
                  health.adapters.ai_cloud.endpointAllowed === false && (
                    <strong className="tone-neg"> (endpointAllowed: false)</strong>
                  )}
                {health.adapters?.ai_cloud.allowedOriginsValid === false && (
                  <>
                    <br />
                    <strong className="tone-neg">
                      AI Cloud allowlist invalid:{' '}
                      {(health.adapters.ai_cloud.allowedOriginsErrors ?? []).join(' ') ||
                        'Check NEBIUS_AI_CLOUD_ALLOWED_ORIGINS.'}
                    </strong>
                  </>
                )}
                <br />
                Tavily URL: <span className="mono wrap-anywhere">{safeAdapterEndpointLabel((health.tavilyEndpointUrl ?? '').trim() || DEFAULT_TAVILY_URL, 'tavily')}</span>
                {health.budget && (
                  <>
                    <br />
                    Budget caps:{' '}
                    {health.budget.valid ? (
                      <strong>
                        Nebius {health.budget.configured.nebiusMaxRequests} req /{' '}
                        {health.budget.configured.nebiusMaxTokensBudget.toLocaleString('en-US')} tok (max_tokens {health.budget.configured.nebiusMaxOutputTokens}) | Tavily {health.budget.configured.tavilyMaxRequests} req
                      </strong>
                    ) : (
                      <strong className="tone-neg">Invalid (failed closed to 0)</strong>
                    )}
                  </>
                )}
                <br />
                Checked: <span className="mono">{health.checkedAt}</span>
              </p>
            </>
          ) : (
            <>
              <div className="mini-kpi-value muted">Not checked</div>
              <p className="muted" style={{ margin: '6px 0 0', fontSize: '12px' }}>
                Click Check server health while <span className="mono">npm run server</span> is running locally.
              </p>
            </>
          )}
        </div>

        <div className="status-box">
          <div className="mini-kpi-label">Shared USD $1.00 Durable Ledger</div>
          {usdBudget ? (
            <>
              <div
                className={`mini-kpi-value ${
                  !usdBudget.valid || usdBudget.ledgerState !== 'ok'
                    ? 'tone-neg'
                    : usdSpendEnabled
                      ? 'tone-pos'
                      : 'muted'
                }`}
              >
                {usdBudget.remainingUsd} / {usdBudget.hardCapUsd} remaining
                {!usdSpendEnabled && usdBudget.valid && usdBudget.ledgerState === 'ok'
                  ? ' (disabled)'
                  : ''}
              </div>
              <p style={{ margin: '6px 0 0', fontSize: '12px' }}>
                Ledger state: <strong className="mono">{usdBudget.ledgerState}</strong> ({usdBudget.durable ? 'durable disk lock' : 'in-memory'})
                <br />
                Spent: <strong>{usdBudget.spentUsd}</strong> | Reserved: <strong>{usdBudget.reservedUsd}</strong>
                <br />
                Explicit model rates: <strong>{usdBudget.configuredModelRates.length}</strong> | Tavily rate:{' '}
                <strong>{usdBudget.tavilyUsdPerRequest ?? 'Unset (disabled)'}</strong>
                {!usdSpendEnabled && usdBudget.valid && usdBudget.ledgerState === 'ok' && (
                  <>
                    <br />
                    <strong>
                      Disabled: {capsAllZero ? 'all outbound caps are 0' : 'no explicit provider rates configured'}.
                    </strong>
                  </>
                )}
                <br />
                <span className="muted">{usdBudget.note}</span>
              </p>
            </>
          ) : (
            <>
              <div className="mini-kpi-value muted">Hard ceiling: $1.00</div>
              <p className="muted" style={{ margin: '6px 0 0', fontSize: '12px' }}>
                Atomic durable ledger enforces a shared $1.00 limit across models, adapters, retries, restarts, and concurrent calls. Unknown rates are disabled.
              </p>
            </>
          )}
        </div>

        <div className="status-box">
          <div className="mini-kpi-label">LLM Adapter Report</div>
          <div className="mini-kpi-value mono">{integration.nebius.status}</div>
          <p style={{ margin: '6px 0 0', fontSize: '12px' }}>
            Adapter: <strong className="mono">{integration.nebius.providerAdapter ?? nebiusProvider}</strong>
            {integration.nebius.selectedModel && (
              <>
                {' '} | Model: <span className="mono">{integration.nebius.selectedModel}</span>
              </>
            )}
            <br />
            {integration.nebius.message}
            <br />
            Accepted: <strong>{integration.nebius.findingsAccepted}</strong> | Quarantined: <strong>{integration.nebius.findingsQuarantined}</strong> | Retries: <strong>{integration.nebius.retriesUsed}</strong>
          </p>
        </div>

        <div className="status-box">
          <div className="mini-kpi-label">Tavily Standards Report</div>
          <div className="mini-kpi-value mono">{integration.tavily.status}</div>
          <p style={{ margin: '6px 0 0', fontSize: '12px' }}>
            {integration.tavily.message}
            <br />
            Checked: <strong>{integration.tavily.standardsChecked}</strong> | Retrieved: <strong>{integration.tavily.standardsRetrieved ?? 0}</strong> | Verified: <strong>{integration.tavily.standardsVerified}</strong>
          </p>
        </div>
      </div>
    </section>
  );
}
