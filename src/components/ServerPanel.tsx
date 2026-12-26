import { isAllowedLoopbackServerUrl } from '../engine/export.ts';
import {
  DEFAULT_NEBIUS_BASE_URL,
  DEFAULT_TAVILY_URL,
  safeEndpointLabel,
  type BudgetSnapshot,
} from '../engine/providerTrace.ts';
import type { IntegrationReport } from '../engine/types.ts';

export { isAllowedLoopbackServerUrl };

export interface ServerHealthSnapshot {
  ok: boolean;
  service: string;
  nebiusConfigured: boolean;
  tavilyConfigured: boolean;
  nebiusBaseUrl: string;
  tavilyEndpointUrl?: string;
  configuredModelFast: string;
  configuredModelReasoning: string;
  budget?: BudgetSnapshot;
  checkedAt: string;
}

interface ServerPanelProps {
  serverUrl: string;
  onChangeServerUrl: (url: string) => void;
  useNebius: boolean;
  onChangeUseNebius: (checked: boolean) => void;
  lookupStandards: boolean;
  onChangeLookupStandards: (checked: boolean) => void;
  useOfflineSampleFixtures: boolean;
  onChangeUseOfflineSampleFixtures: (checked: boolean) => void;
  health: ServerHealthSnapshot | null;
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
  useNebius,
  onChangeUseNebius,
  lookupStandards,
  onChangeLookupStandards,
  useOfflineSampleFixtures,
  onChangeUseOfflineSampleFixtures,
  health,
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
        Optional Nebius Token Factory (<span className="mono">NEBIUS_API_KEY</span>) and Tavily Search
        (<span className="mono">TAVILY_API_KEY</span>) run exclusively inside the standalone Node 22 server
        started locally with <span className="code-cmd">npm run server</span>.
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
            Opt in: Request Nebius Token Factory extraction on local server (<span className="mono">useNebius</span>). Extracted quotes are strictly re-verified for exact Unicode spans; model-supplied pricing is never accepted.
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
                Nebius key configured: <strong>{health.nebiusConfigured ? 'Yes' : 'No'}</strong>
                <br />
                Tavily key configured: <strong>{health.tavilyConfigured ? 'Yes' : 'No'}</strong>
                <br />
                Models: <span className="mono">{health.configuredModelFast}</span>, <span className="mono">{health.configuredModelReasoning}</span>
                <br />
                Nebius URL: <span className="mono wrap-anywhere">{safeEndpointLabel(health.nebiusBaseUrl.trim() || DEFAULT_NEBIUS_BASE_URL)}</span>
                <br />
                Tavily URL: <span className="mono wrap-anywhere">{safeEndpointLabel((health.tavilyEndpointUrl ?? '').trim() || DEFAULT_TAVILY_URL)}</span>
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
          <div className="mini-kpi-label">Nebius Token Factory Report</div>
          <div className="mini-kpi-value mono">{integration.nebius.status}</div>
          <p style={{ margin: '6px 0 0', fontSize: '12px' }}>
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
