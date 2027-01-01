import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Hex } from '../src/engine/sha256.ts';
import {
  computeReportedLlmCostNanoUsd,
  computeWorstCaseLlmCostNanoUsd,
  DEFAULT_USD_HARD_CAP,
  formatNanoUsd,
  HARD_CEILING_TAVILY_USD_PER_REQUEST_NANO,
  HARD_CEILING_USD_CAP_NANO,
  makeModelRateKey,
  parseModelRatesConfig,
  parseUsdDecimalToNanoUsd,
  resolveBudgetConfig,
  serializeModelRates,
  type BudgetSnapshot,
  type ModelRateEntry,
  type ParsedModelRates,
  type ProviderReportedUsage,
  type ResolvedBudgetConfig,
  type TokenEstimateBreakdown,
  type UsdBudgetSnapshot,
} from '../src/engine/providerTrace.ts';
import type { NebiusProviderAdapter } from '../src/engine/types.ts';

export const DEFAULT_LEDGER_FILENAME = '.addendum-trace-ledger.json';
const SERVER_PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_LEDGER_PATH = resolve(SERVER_PACKAGE_ROOT, DEFAULT_LEDGER_FILENAME);
const LEDGER_SCHEMA_VERSION = 1;
const MAX_LEDGER_ENTRIES = 100;
const MAX_LEDGER_FILE_BYTES = 2 * 1024 * 1024;
const DEFAULT_LOCK_TIMEOUT_MS = 5000;
const LOCK_RETRY_MS = 10;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface DurableReservationRecord {
  id: string;
  kind: 'nebius' | 'tavily';
  adapter: NebiusProviderAdapter | null;
  model: string | null;
  reservedTokens: number;
  reservedNanoUsd: string;
  createdAt: string;
}

export interface DurableAuditEntry {
  id: string;
  kind: 'nebius' | 'tavily';
  adapter: NebiusProviderAdapter | null;
  model: string | null;
  outcome: string;
  outboundAttempted: boolean;
  reservedNanoUsd: string;
  committedNanoUsd: string;
  overrunObserved: boolean;
  at: string;
}

interface PersistedLedgerBody {
  schemaVersion: 1;
  hardCapNanoUsd: string;
  spentNanoUsd: string;
  reservedNanoUsd: string;
  nebiusRequestsUsed: number;
  nebiusTokensCommitted: number;
  tavilyRequestsUsed: number;
  activeReservations: Record<string, DurableReservationRecord>;
  entries: DurableAuditEntry[];
  updatedAt: string;
}

interface PersistedLedgerFile extends PersistedLedgerBody {
  checksum: string;
}

export interface DurableLedgerOptions {
  ledgerPath?: string;
  budgetConfig: ResolvedBudgetConfig;
  usdHardCap?: unknown;
  modelRatesJson?: unknown;
  tavilyUsdPerRequest?: unknown;
  lockTimeoutMs?: number;
  nowIso?: () => string;
}

export type DurableFinalizeOutcome = {
  committedTokens: number;
  committedNanoUsd: bigint;
  overrunObserved: boolean;
  persistOk: boolean;
};

export type DurableFinalizeInput = {
  outboundAttempted: boolean;
  reportedUsage?: ProviderReportedUsage | null;
  outcomeLabel?: string;
};

export type DurableReservationResult =
  | {
      ok: true;
      reservationId: string;
      reservedTokens: number;
      reservedNanoUsd: bigint;
      finalize: (outcome: DurableFinalizeInput) => DurableFinalizeOutcome;
      finalizeAsync: (outcome: DurableFinalizeInput) => Promise<DurableFinalizeOutcome>;
    }
  | {
      ok: false;
      outcome:
        | 'blocked_invalid_budget'
        | 'blocked_zero_cap'
        | 'blocked_request_limit'
        | 'blocked_token_budget'
        | 'blocked_usd_cap';
      budgetReasonCode: string;
      message: string;
    };

function sleepSync(ms: number): void {
  const buf = new SharedArrayBuffer(4);
  const view = new Int32Array(buf);
  Atomics.wait(view, 0, 0, ms);
}

function sleepAsync(ms: number): Promise<void> {
  return new Promise((resolveTimer) => setTimeout(resolveTimer, ms));
}

function saturatingAddSafeInt(a: number, b: number): { value: number; overflowed: boolean } {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) {
    return { value: Number.MAX_SAFE_INTEGER, overflowed: true };
  }
  return { value: sum, overflowed: false };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseNonNegativeBigIntString(raw: unknown): bigint | null {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    return null;
  }
  try {
    const val = BigInt(raw);
    return val >= 0n ? val : null;
  } catch {
    return null;
  }
}

function computeLedgerChecksum(body: PersistedLedgerBody): string {
  const sortedActive: Record<string, DurableReservationRecord> = {};
  for (const key of Object.keys(body.activeReservations).sort()) {
    const rec = body.activeReservations[key]!;
    sortedActive[key] = {
      id: rec.id,
      kind: rec.kind,
      adapter: rec.adapter,
      model: rec.model,
      reservedTokens: rec.reservedTokens,
      reservedNanoUsd: rec.reservedNanoUsd,
      createdAt: rec.createdAt,
    };
  }
  const canonical: PersistedLedgerBody = {
    schemaVersion: body.schemaVersion,
    hardCapNanoUsd: body.hardCapNanoUsd,
    spentNanoUsd: body.spentNanoUsd,
    reservedNanoUsd: body.reservedNanoUsd,
    nebiusRequestsUsed: body.nebiusRequestsUsed,
    nebiusTokensCommitted: body.nebiusTokensCommitted,
    tavilyRequestsUsed: body.tavilyRequestsUsed,
    activeReservations: sortedActive,
    entries: body.entries.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      adapter: entry.adapter,
      model: entry.model,
      outcome: entry.outcome,
      outboundAttempted: entry.outboundAttempted,
      reservedNanoUsd: entry.reservedNanoUsd,
      committedNanoUsd: entry.committedNanoUsd,
      overrunObserved: entry.overrunObserved,
      at: entry.at,
    })),
    updatedAt: body.updatedAt,
  };
  return sha256Hex(JSON.stringify(canonical));
}

function validatePersistedLedger(rawText: string):
  | { ok: true; state: PersistedLedgerBody }
  | { ok: false; error: string } {
  if (!rawText || rawText.trim().length === 0) {
    return { ok: false, error: 'Durable budget ledger file is empty.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Durable budget ledger file contains invalid JSON.' };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Durable budget ledger must be a JSON object.' };
  }
  if (parsed['schemaVersion'] !== LEDGER_SCHEMA_VERSION) {
    return { ok: false, error: 'Durable budget ledger schemaVersion is unsupported.' };
  }
  if (typeof parsed['checksum'] !== 'string' || !/^[0-9a-f]{64}$/.test(parsed['checksum'])) {
    return { ok: false, error: 'Durable budget ledger checksum is missing or malformed.' };
  }

  const hardCapNano = parseNonNegativeBigIntString(parsed['hardCapNanoUsd']);
  const spentNano = parseNonNegativeBigIntString(parsed['spentNanoUsd']);
  const reservedNano = parseNonNegativeBigIntString(parsed['reservedNanoUsd']);
  if (
    hardCapNano === null ||
    hardCapNano <= 0n ||
    hardCapNano > HARD_CEILING_USD_CAP_NANO ||
    spentNano === null ||
    reservedNano === null
  ) {
    return { ok: false, error: 'Durable budget ledger USD counters are invalid or exceed $1.00 ceiling.' };
  }

  const nebiusRequestsUsed = parsed['nebiusRequestsUsed'];
  const nebiusTokensCommitted = parsed['nebiusTokensCommitted'];
  const tavilyRequestsUsed = parsed['tavilyRequestsUsed'];
  if (
    typeof nebiusRequestsUsed !== 'number' ||
    !Number.isSafeInteger(nebiusRequestsUsed) ||
    nebiusRequestsUsed < 0 ||
    typeof nebiusTokensCommitted !== 'number' ||
    !Number.isSafeInteger(nebiusTokensCommitted) ||
    nebiusTokensCommitted < 0 ||
    typeof tavilyRequestsUsed !== 'number' ||
    !Number.isSafeInteger(tavilyRequestsUsed) ||
    tavilyRequestsUsed < 0
  ) {
    return { ok: false, error: 'Durable budget ledger request/token counters are invalid.' };
  }

  if (typeof parsed['updatedAt'] !== 'string' || parsed['updatedAt'].length === 0) {
    return { ok: false, error: 'Durable budget ledger updatedAt timestamp is invalid.' };
  }

  const rawActive = parsed['activeReservations'];
  if (!isPlainObject(rawActive)) {
    return { ok: false, error: 'Durable budget ledger activeReservations must be an object.' };
  }
  const activeReservations: Record<string, DurableReservationRecord> = {};
  let recomputedReserved = 0n;
  for (const key of Object.keys(rawActive)) {
    if (FORBIDDEN_KEYS.has(key) || !key) {
      return { ok: false, error: 'Durable budget ledger activeReservations contains forbidden key.' };
    }
    const item = rawActive[key];
    if (!isPlainObject(item)) {
      return { ok: false, error: 'Durable budget ledger reservation entry must be an object.' };
    }
    const kind = item['kind'];
    if (kind !== 'nebius' && kind !== 'tavily') {
      return { ok: false, error: 'Durable budget ledger reservation kind is invalid.' };
    }
    const adapter = item['adapter'];
    if (adapter !== null && adapter !== 'token_factory' && adapter !== 'ai_cloud') {
      return { ok: false, error: 'Durable budget ledger reservation adapter is invalid.' };
    }
    const model = item['model'];
    if (model !== null && typeof model !== 'string') {
      return { ok: false, error: 'Durable budget ledger reservation model is invalid.' };
    }
    const resTokens = item['reservedTokens'];
    if (typeof resTokens !== 'number' || !Number.isSafeInteger(resTokens) || resTokens < 0) {
      return { ok: false, error: 'Durable budget ledger reservation token count is invalid.' };
    }
    const resNano = parseNonNegativeBigIntString(item['reservedNanoUsd']);
    if (resNano === null || resNano <= 0n) {
      return { ok: false, error: 'Durable budget ledger reservation USD amount is invalid.' };
    }
    if (typeof item['id'] !== 'string' || item['id'] !== key || typeof item['createdAt'] !== 'string') {
      return { ok: false, error: 'Durable budget ledger reservation metadata is invalid.' };
    }
    recomputedReserved += resNano;
    activeReservations[key] = {
      id: item['id'],
      kind,
      adapter,
      model,
      reservedTokens: resTokens,
      reservedNanoUsd: item['reservedNanoUsd'] as string,
      createdAt: item['createdAt'],
    };
  }
  if (recomputedReserved !== reservedNano) {
    return {
      ok: false,
      error: 'Durable budget ledger reservedNanoUsd does not match activeReservations sum.',
    };
  }

  const rawEntries = parsed['entries'];
  if (!Array.isArray(rawEntries) || rawEntries.length > MAX_LEDGER_ENTRIES) {
    return { ok: false, error: 'Durable budget ledger entries array is invalid.' };
  }
  const entries: DurableAuditEntry[] = [];
  for (const item of rawEntries) {
    if (!isPlainObject(item)) {
      return { ok: false, error: 'Durable budget ledger audit entry must be an object.' };
    }
    const kind = item['kind'];
    const adapter = item['adapter'];
    if (
      typeof item['id'] !== 'string' ||
      (kind !== 'nebius' && kind !== 'tavily') ||
      (adapter !== null && adapter !== 'token_factory' && adapter !== 'ai_cloud') ||
      (item['model'] !== null && typeof item['model'] !== 'string') ||
      typeof item['outcome'] !== 'string' ||
      typeof item['outboundAttempted'] !== 'boolean' ||
      parseNonNegativeBigIntString(item['reservedNanoUsd']) === null ||
      parseNonNegativeBigIntString(item['committedNanoUsd']) === null ||
      typeof item['overrunObserved'] !== 'boolean' ||
      typeof item['at'] !== 'string'
    ) {
      return { ok: false, error: 'Durable budget ledger audit entry failed validation.' };
    }
    entries.push({
      id: item['id'],
      kind,
      adapter,
      model: item['model'],
      outcome: item['outcome'],
      outboundAttempted: item['outboundAttempted'],
      reservedNanoUsd: item['reservedNanoUsd'] as string,
      committedNanoUsd: item['committedNanoUsd'] as string,
      overrunObserved: item['overrunObserved'],
      at: item['at'],
    });
  }

  const body: PersistedLedgerBody = {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    hardCapNanoUsd: parsed['hardCapNanoUsd'] as string,
    spentNanoUsd: parsed['spentNanoUsd'] as string,
    reservedNanoUsd: parsed['reservedNanoUsd'] as string,
    nebiusRequestsUsed,
    nebiusTokensCommitted,
    tavilyRequestsUsed,
    activeReservations,
    entries,
    updatedAt: parsed['updatedAt'],
  };

  const expectedChecksum = computeLedgerChecksum(body);
  if (expectedChecksum !== parsed['checksum']) {
    return {
      ok: false,
      error: 'Durable budget ledger checksum mismatch. State may be corrupted or tampered.',
    };
  }
  return { ok: true, state: body };
}

function makeFreshState(hardCapNanoUsd: bigint, nowIso: string): PersistedLedgerBody {
  return {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    hardCapNanoUsd: hardCapNanoUsd.toString(),
    spentNanoUsd: '0',
    reservedNanoUsd: '0',
    nebiusRequestsUsed: 0,
    nebiusTokensCommitted: 0,
    tavilyRequestsUsed: 0,
    activeReservations: {},
    entries: [],
    updatedAt: nowIso,
  };
}

function fsyncDirectoryBestEffort(dirPath: string): void {
  let fd: number | null = null;
  try {
    fd = openSync(dirPath, 'r');
    fsyncSync(fd);
  } catch {
    // Some filesystems do not allow fsync on directories; file fsync and rename remain enforced.
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close failure on best-effort dir handle.
      }
    }
  }
}

export class DurableBudgetLedger {
  readonly ledgerPath: string;
  readonly ledgerPathValid: boolean;
  readonly lockPath: string;
  readonly config: ResolvedBudgetConfig;
  readonly usdCapValid: boolean;
  readonly configuredHardCapNanoUsd: bigint;
  readonly ratesConfig: ParsedModelRates;
  readonly tavilyUsdPerRequestNanoUsd: bigint | null;
  readonly tavilyRateValid: boolean;
  readonly configErrors: string[];
  private readonly lockTimeoutMs: number;
  private readonly nowIso: () => string;
  private seqCounter = 0;
  private poisonedError: string | null = null;

  constructor(options: DurableLedgerOptions) {
    const errors: string[] = [...options.budgetConfig.errors];

    if (options.ledgerPath === undefined) {
      this.ledgerPath = DEFAULT_LEDGER_PATH;
      this.ledgerPathValid = true;
    } else if (typeof options.ledgerPath !== 'string' || options.ledgerPath.trim() === '') {
      this.ledgerPath = DEFAULT_LEDGER_PATH;
      this.ledgerPathValid = false;
      errors.push('BUDGET_LEDGER_PATH must be a non-empty file path when specified.');
    } else {
      this.ledgerPath = resolve(options.ledgerPath.trim());
      this.ledgerPathValid = true;
    }
    this.lockPath = `${this.ledgerPath}.lock`;
    this.config = options.budgetConfig;
    this.lockTimeoutMs =
      typeof options.lockTimeoutMs === 'number' &&
      Number.isFinite(options.lockTimeoutMs) &&
      options.lockTimeoutMs > 0
        ? Math.min(options.lockTimeoutMs, 15_000)
        : DEFAULT_LOCK_TIMEOUT_MS;
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());

    const capRaw = options.usdHardCap === undefined ? DEFAULT_USD_HARD_CAP : options.usdHardCap;
    const capCheck = parseUsdDecimalToNanoUsd(capRaw, 'USD_HARD_CAP', {
      maxNano: HARD_CEILING_USD_CAP_NANO,
      allowZero: false,
    });
    if (capCheck.ok) {
      this.usdCapValid = true;
      this.configuredHardCapNanoUsd = capCheck.nanoUsd;
    } else {
      this.usdCapValid = false;
      this.configuredHardCapNanoUsd = 0n;
      errors.push(capCheck.error);
    }

    this.ratesConfig = parseModelRatesConfig(options.modelRatesJson);
    if (!this.ratesConfig.valid) {
      errors.push(...this.ratesConfig.errors);
    }

    if (
      options.tavilyUsdPerRequest === undefined ||
      options.tavilyUsdPerRequest === null ||
      (typeof options.tavilyUsdPerRequest === 'string' && options.tavilyUsdPerRequest.trim() === '')
    ) {
      this.tavilyRateValid = true;
      this.tavilyUsdPerRequestNanoUsd = null;
    } else {
      const tavCheck = parseUsdDecimalToNanoUsd(options.tavilyUsdPerRequest, 'TAVILY_USD_PER_REQUEST', {
        maxNano: HARD_CEILING_TAVILY_USD_PER_REQUEST_NANO,
        allowZero: false,
      });
      if (tavCheck.ok) {
        this.tavilyRateValid = true;
        this.tavilyUsdPerRequestNanoUsd = tavCheck.nanoUsd;
      } else {
        this.tavilyRateValid = false;
        this.tavilyUsdPerRequestNanoUsd = null;
        errors.push(tavCheck.error);
      }
    }

    this.configErrors = errors;
  }

  static createDefaultZero(ledgerPath?: string): DurableBudgetLedger {
    return new DurableBudgetLedger({
      ledgerPath,
      budgetConfig: resolveBudgetConfig(),
    });
  }

  getModelRate(adapter: NebiusProviderAdapter, model: string): ModelRateEntry | null {
    if (!this.ratesConfig.valid) {
      return null;
    }
    return this.ratesConfig.entries.get(makeModelRateKey(adapter, model)) ?? null;
  }

  private withExclusiveLock<T>(
    fn: () => T,
  ): { ok: true; value: T } | { ok: false; state: 'unavailable'; error: string } {
    const start = performance.now();
    let lockFd: number | null = null;

    while (lockFd === null) {
      try {
        lockFd = openSync(this.lockPath, 'wx', 0o600);
        writeSync(lockFd, `${process.pid}:${this.nowIso()}\n`);
        fsyncSync(lockFd);
      } catch (err) {
        const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
        if (code === 'EEXIST') {
          if (performance.now() - start >= this.lockTimeoutMs) {
            return {
              ok: false,
              state: 'unavailable',
              error: 'Timed out acquiring durable budget ledger lock; failing closed without overwriting lock.',
            };
          }
          sleepSync(LOCK_RETRY_MS);
          continue;
        }
        return {
          ok: false,
          state: 'unavailable',
          error: 'Durable budget ledger lock path is unavailable; failing closed.',
        };
      }
    }

    try {
      return { ok: true, value: fn() };
    } finally {
      try {
        closeSync(lockFd);
      } catch {
        // Ignore close failure on lock release.
      }
      try {
        unlinkSync(this.lockPath);
      } catch {
        // Do not swallow lock corruption silently; subsequent attempts fail closed if stuck.
      }
    }
  }

  private async withExclusiveLockAsync<T>(
    fn: () => T,
  ): Promise<{ ok: true; value: T } | { ok: false; state: 'unavailable'; error: string }> {
    const start = performance.now();
    let lockFd: number | null = null;

    while (lockFd === null) {
      try {
        lockFd = openSync(this.lockPath, 'wx', 0o600);
        writeSync(lockFd, `${process.pid}:${this.nowIso()}\n`);
        fsyncSync(lockFd);
      } catch (err) {
        const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
        if (code === 'EEXIST') {
          if (performance.now() - start >= this.lockTimeoutMs) {
            return {
              ok: false,
              state: 'unavailable',
              error: 'Timed out acquiring durable budget ledger lock; failing closed without overwriting lock.',
            };
          }
          await sleepAsync(LOCK_RETRY_MS);
          continue;
        }
        return {
          ok: false,
          state: 'unavailable',
          error: 'Durable budget ledger lock path is unavailable; failing closed.',
        };
      }
    }

    try {
      return { ok: true, value: fn() };
    } finally {
      try {
        closeSync(lockFd);
      } catch {
        // Ignore close failure on lock release.
      }
      try {
        unlinkSync(this.lockPath);
      } catch {
        // Do not swallow lock corruption silently; subsequent attempts fail closed if stuck.
      }
    }
  }

  private readStateUnsafe():
    | { ok: true; state: PersistedLedgerBody; existed: boolean }
    | { ok: false; kind: 'corrupt' | 'unavailable'; error: string } {
    if (!this.ledgerPathValid) {
      return {
        ok: false,
        kind: 'unavailable',
        error: 'Invalid BUDGET_LEDGER_PATH configuration prevents accessing durable ledger.',
      };
    }
    if (this.poisonedError) {
      return { ok: false, kind: 'unavailable', error: this.poisonedError };
    }
    try {
      if (!existsSync(this.ledgerPath)) {
        if (!this.usdCapValid) {
          return {
            ok: false,
            kind: 'unavailable',
            error: 'Invalid USD_HARD_CAP configuration prevents initializing durable ledger.',
          };
        }
        return {
          ok: true,
          state: makeFreshState(this.configuredHardCapNanoUsd, this.nowIso()),
          existed: false,
        };
      }
      const stat = lstatSync(this.ledgerPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        return {
          ok: false,
          kind: 'corrupt',
          error: 'Durable budget ledger path must be a regular non-symlink file.',
        };
      }
      if (stat.size > MAX_LEDGER_FILE_BYTES) {
        return {
          ok: false,
          kind: 'corrupt',
          error: 'Durable budget ledger file exceeds maximum size limit.',
        };
      }
      const content = readFileSync(this.ledgerPath, 'utf8');
      const validated = validatePersistedLedger(content);
      if (!validated.ok) {
        return { ok: false, kind: 'corrupt', error: validated.error };
      }
      return { ok: true, state: validated.state, existed: true };
    } catch {
      return {
        ok: false,
        kind: 'unavailable',
        error: 'Durable budget ledger file could not be read; failing closed.',
      };
    }
  }

  private writeStateAtomicUnsafe(state: PersistedLedgerBody):
    | { ok: true }
    | { ok: false; error: string } {
    const dir = dirname(this.ledgerPath);
    const tmpPath = `${this.ledgerPath}.tmp.${process.pid}.${Date.now()}.${this.seqCounter++}.${randomUUID()}`;
    const payload: PersistedLedgerFile = {
      ...state,
      checksum: computeLedgerChecksum(state),
    };
    const serialized = JSON.stringify(payload, null, 2);

    let fd: number | null = null;
    try {
      fd = openSync(tmpPath, 'wx', 0o600);
      writeSync(fd, serialized);
      fsyncSync(fd);
      closeSync(fd);
      fd = null;
      renameSync(tmpPath, this.ledgerPath);
      fsyncDirectoryBestEffort(dir);
      return { ok: true };
    } catch {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // Ignore close cleanup failure.
        }
      }
      try {
        if (existsSync(tmpPath)) {
          unlinkSync(tmpPath);
        }
      } catch {
        // Ignore temp cleanup failure.
      }
      return {
        ok: false,
        error: 'Failed to persist durable budget ledger atomically; failing closed.',
      };
    }
  }

  private nextReservationId(kind: 'nebius' | 'tavily'): string {
    this.seqCounter += 1;
    return `${kind}-${process.pid}-${Date.now()}-${this.seqCounter}-${randomUUID()}`;
  }

  private pushEntry(state: PersistedLedgerBody, entry: DurableAuditEntry): void {
    state.entries.push(entry);
    if (state.entries.length > MAX_LEDGER_ENTRIES) {
      state.entries.splice(0, state.entries.length - MAX_LEDGER_ENTRIES);
    }
  }

  private effectiveCapNano(state: PersistedLedgerBody): bigint {
    const fileCap = BigInt(state.hardCapNanoUsd);
    const cappedFile = fileCap <= HARD_CEILING_USD_CAP_NANO ? fileCap : HARD_CEILING_USD_CAP_NANO;
    if (!this.usdCapValid) {
      return 0n;
    }
    return cappedFile < this.configuredHardCapNanoUsd ? cappedFile : this.configuredHardCapNanoUsd;
  }

  private countActiveNebius(state: PersistedLedgerBody): { count: number; tokens: number } {
    let count = 0;
    let tokens = 0;
    for (const rec of Object.values(state.activeReservations)) {
      if (rec.kind === 'nebius') {
        count += 1;
        tokens = saturatingAddSafeInt(tokens, rec.reservedTokens).value;
      }
    }
    return { count, tokens };
  }

  private countActiveTavily(state: PersistedLedgerBody): number {
    let count = 0;
    for (const rec of Object.values(state.activeReservations)) {
      if (rec.kind === 'tavily') {
        count += 1;
      }
    }
    return count;
  }

  private precheckNebiusReservation(params: {
    adapter: NebiusProviderAdapter;
    model: string;
    estimate: TokenEstimateBreakdown;
  }):
    | { ok: true; rate: ModelRateEntry; reservedTokens: number; reservedNanoUsd: bigint }
    | { ok: false; result: Extract<DurableReservationResult, { ok: false }> } {
    if (
      !this.ledgerPathValid ||
      !this.config.valid ||
      !this.usdCapValid ||
      !this.ratesConfig.valid ||
      !this.tavilyRateValid
    ) {
      return {
        ok: false,
        result: {
          ok: false,
          outcome: 'blocked_invalid_budget',
          budgetReasonCode: 'invalid_budget_config',
          message: `Blocked pre-flight: invalid server budget or rate configuration (${this.configErrors.join(' ')}).`,
        },
      };
    }
    if (this.config.nebiusMaxRequests <= 0 || this.config.nebiusMaxTokensBudget <= 0) {
      return {
        ok: false,
        result: {
          ok: false,
          outcome: 'blocked_zero_cap',
          budgetReasonCode: 'zero_cap',
          message: 'Blocked pre-flight: Nebius budget cap defaults to 0. Set finite NEBIUS_MAX_REQUESTS and NEBIUS_MAX_TOKENS_BUDGET on the server to enable outbound calls.',
        },
      };
    }

    const rate = this.getModelRate(params.adapter, params.model);
    if (!rate) {
      return {
        ok: false,
        result: {
          ok: false,
          outcome: 'blocked_invalid_budget',
          budgetReasonCode: 'unknown_model_rate',
          message: `Blocked pre-flight: pricing rate for ${params.adapter}:${params.model} is not configured. Unknown rates are disabled to enforce the shared USD $1.00 limit.`,
        },
      };
    }

    const reservedTokens = params.estimate.totalReservedTokens;
    if (!Number.isSafeInteger(reservedTokens) || reservedTokens <= 0) {
      return {
        ok: false,
        result: {
          ok: false,
          outcome: 'blocked_invalid_budget',
          budgetReasonCode: 'invalid_token_estimate',
          message: 'Blocked pre-flight: computed token reservation was invalid.',
        },
      };
    }

    let reservedNanoUsd: bigint;
    try {
      reservedNanoUsd = computeWorstCaseLlmCostNanoUsd(params.estimate, rate);
    } catch {
      return {
        ok: false,
        result: {
          ok: false,
          outcome: 'blocked_invalid_budget',
          budgetReasonCode: 'invalid_cost_estimate',
          message: 'Blocked pre-flight: worst-case USD cost calculation failed.',
        },
      };
    }
    if (reservedNanoUsd <= 0n) {
      return {
        ok: false,
        result: {
          ok: false,
          outcome: 'blocked_invalid_budget',
          budgetReasonCode: 'invalid_cost_estimate',
          message: 'Blocked pre-flight: worst-case USD cost reservation must be strictly positive.',
        },
      };
    }

    return { ok: true, rate, reservedTokens, reservedNanoUsd };
  }

  private applyNebiusFinalizeUnsafe(
    reservationId: string,
    params: { adapter: NebiusProviderAdapter; model: string },
    rate: ModelRateEntry,
    reservedTokens: number,
    reservedNanoUsd: bigint,
    args: DurableFinalizeInput,
  ): DurableFinalizeOutcome {
    const { outboundAttempted, reportedUsage, outcomeLabel } = args;
    const cur = this.readStateUnsafe();
    if (!cur.ok) {
      this.poisonedError = cur.error;
      return {
        committedTokens: outboundAttempted ? reservedTokens : 0,
        committedNanoUsd: outboundAttempted ? reservedNanoUsd : 0n,
        overrunObserved: false,
        persistOk: false,
      };
    }
    const curState = cur.state;
    const rec = curState.activeReservations[reservationId];
    if (!rec) {
      return {
        committedTokens: outboundAttempted ? reservedTokens : 0,
        committedNanoUsd: outboundAttempted ? reservedNanoUsd : 0n,
        overrunObserved: false,
        persistOk: true,
      };
    }
    delete curState.activeReservations[reservationId];
    const prevReserved = BigInt(curState.reservedNanoUsd);
    const recReserved = BigInt(rec.reservedNanoUsd);
    curState.reservedNanoUsd = (prevReserved >= recReserved ? prevReserved - recReserved : 0n).toString();

    const finNow = this.nowIso();
    curState.updatedAt = finNow;

    if (!outboundAttempted) {
      this.pushEntry(curState, {
        id: reservationId,
        kind: 'nebius',
        adapter: params.adapter,
        model: params.model,
        outcome: outcomeLabel ?? 'cancelled_preflight',
        outboundAttempted: false,
        reservedNanoUsd: recReserved.toString(),
        committedNanoUsd: '0',
        overrunObserved: false,
        at: finNow,
      });
      const w = this.writeStateAtomicUnsafe(curState);
      if (!w.ok) this.poisonedError = w.error;
      return {
        committedTokens: 0,
        committedNanoUsd: 0n,
        overrunObserved: false,
        persistOk: w.ok,
      };
    }

    const usageOverflowed = Boolean(reportedUsage?.overflowed);
    const reportedTotal = reportedUsage?.totalTokens ?? null;
    const safeReportedTokens = usageOverflowed
      ? Number.MAX_SAFE_INTEGER
      : typeof reportedTotal === 'number' &&
          Number.isFinite(reportedTotal) &&
          reportedTotal > 0 &&
          Number.isSafeInteger(Math.ceil(reportedTotal))
        ? Math.ceil(reportedTotal)
        : 0;
    const committedTokens = Math.max(reservedTokens, safeReportedTokens);

    const reportedCostNano = computeReportedLlmCostNanoUsd(reportedUsage ?? null, rate);
    const committedNanoUsd = reportedCostNano > recReserved ? reportedCostNano : recReserved;
    const tokenSum = saturatingAddSafeInt(curState.nebiusTokensCommitted, committedTokens);
    const overrunObserved = reportedCostNano > recReserved || usageOverflowed || tokenSum.overflowed;

    curState.spentNanoUsd = (BigInt(curState.spentNanoUsd) + committedNanoUsd).toString();
    curState.nebiusRequestsUsed = saturatingAddSafeInt(curState.nebiusRequestsUsed, 1).value;
    curState.nebiusTokensCommitted = tokenSum.value;
    this.pushEntry(curState, {
      id: reservationId,
      kind: 'nebius',
      adapter: params.adapter,
      model: params.model,
      outcome: outcomeLabel ?? 'outbound_finalized',
      outboundAttempted: true,
      reservedNanoUsd: recReserved.toString(),
      committedNanoUsd: committedNanoUsd.toString(),
      overrunObserved,
      at: finNow,
    });
    const w = this.writeStateAtomicUnsafe(curState);
    if (!w.ok) this.poisonedError = w.error;
    return {
      committedTokens,
      committedNanoUsd,
      overrunObserved,
      persistOk: w.ok,
    };
  }

  private applyNebiusReserveUnsafe(
    params: { adapter: NebiusProviderAdapter; model: string },
    rate: ModelRateEntry,
    reservedTokens: number,
    reservedNanoUsd: bigint,
  ): DurableReservationResult {
    const readRes = this.readStateUnsafe();
    if (!readRes.ok) {
      return {
        ok: false,
        outcome: 'blocked_invalid_budget',
        budgetReasonCode: readRes.kind === 'corrupt' ? 'ledger_corrupt' : 'ledger_unavailable',
        message: `Blocked pre-flight: ${readRes.error}`,
      };
    }
    const state = readRes.state;
    const capNano = this.effectiveCapNano(state);
    const spentNano = BigInt(state.spentNanoUsd);
    const currentlyReservedNano = BigInt(state.reservedNanoUsd);
    const activeNeb = this.countActiveNebius(state);

    if (state.nebiusRequestsUsed + activeNeb.count + 1 > this.config.nebiusMaxRequests) {
      return {
        ok: false,
        outcome: 'blocked_request_limit',
        budgetReasonCode: 'request_limit',
        message: `Blocked pre-flight: Nebius request cap reached (${state.nebiusRequestsUsed} used, ${activeNeb.count} in-flight, cap ${this.config.nebiusMaxRequests}).`,
      };
    }
    const projectedTokens = BigInt(state.nebiusTokensCommitted) + BigInt(activeNeb.tokens) + BigInt(reservedTokens);
    if (projectedTokens > BigInt(this.config.nebiusMaxTokensBudget)) {
      return {
        ok: false,
        outcome: 'blocked_token_budget',
        budgetReasonCode: 'token_limit',
        message: `Blocked pre-flight: reserving ${reservedTokens} tokens exceeds Nebius token cap (${state.nebiusTokensCommitted} committed, ${activeNeb.tokens} in-flight, cap ${this.config.nebiusMaxTokensBudget}).`,
      };
    }
    if (spentNano + currentlyReservedNano + reservedNanoUsd > capNano) {
      return {
        ok: false,
        outcome: 'blocked_usd_cap',
        budgetReasonCode: 'usd_hard_cap',
        message: `Blocked pre-flight: worst-case reserve ${formatNanoUsd(reservedNanoUsd)} would exceed shared hard USD limit ${formatNanoUsd(capNano)} (${formatNanoUsd(spentNano)} spent, ${formatNanoUsd(currentlyReservedNano)} reserved).`,
      };
    }

    const reservationId = this.nextReservationId('nebius');
    if (Object.prototype.hasOwnProperty.call(state.activeReservations, reservationId)) {
      return {
        ok: false,
        outcome: 'blocked_invalid_budget',
        budgetReasonCode: 'ledger_unavailable',
        message: 'Blocked pre-flight: generated reservation identifier collided with an existing active reservation.',
      };
    }
    const now = this.nowIso();
    state.activeReservations[reservationId] = {
      id: reservationId,
      kind: 'nebius',
      adapter: params.adapter,
      model: params.model,
      reservedTokens,
      reservedNanoUsd: reservedNanoUsd.toString(),
      createdAt: now,
    };
    state.reservedNanoUsd = (currentlyReservedNano + reservedNanoUsd).toString();
    state.updatedAt = now;

    const writeRes = this.writeStateAtomicUnsafe(state);
    if (!writeRes.ok) {
      return {
        ok: false,
        outcome: 'blocked_invalid_budget',
        budgetReasonCode: 'ledger_unavailable',
        message: `Blocked pre-flight: ${writeRes.error}`,
      };
    }

    let finalized = false;
    return {
      ok: true,
      reservationId,
      reservedTokens,
      reservedNanoUsd,
      finalize: (args) => {
        if (finalized) {
          return { committedTokens: 0, committedNanoUsd: 0n, overrunObserved: false, persistOk: true };
        }
        finalized = true;
        const finLock = this.withExclusiveLock(() =>
          this.applyNebiusFinalizeUnsafe(reservationId, params, rate, reservedTokens, reservedNanoUsd, args),
        );
        if (!finLock.ok) {
          this.poisonedError = finLock.error;
          return {
            committedTokens: args.outboundAttempted ? reservedTokens : 0,
            committedNanoUsd: args.outboundAttempted ? reservedNanoUsd : 0n,
            overrunObserved: false,
            persistOk: false,
          };
        }
        return finLock.value;
      },
      finalizeAsync: async (args) => {
        if (finalized) {
          return { committedTokens: 0, committedNanoUsd: 0n, overrunObserved: false, persistOk: true };
        }
        finalized = true;
        const finLock = await this.withExclusiveLockAsync(() =>
          this.applyNebiusFinalizeUnsafe(reservationId, params, rate, reservedTokens, reservedNanoUsd, args),
        );
        if (!finLock.ok) {
          this.poisonedError = finLock.error;
          return {
            committedTokens: args.outboundAttempted ? reservedTokens : 0,
            committedNanoUsd: args.outboundAttempted ? reservedNanoUsd : 0n,
            overrunObserved: false,
            persistOk: false,
          };
        }
        return finLock.value;
      },
    };
  }

  reserveNebiusAttempt(params: {
    adapter: NebiusProviderAdapter;
    model: string;
    estimate: TokenEstimateBreakdown;
  }): DurableReservationResult {
    const check = this.precheckNebiusReservation(params);
    if (!check.ok) {
      return check.result;
    }
    const locked = this.withExclusiveLock<DurableReservationResult>(() =>
      this.applyNebiusReserveUnsafe(params, check.rate, check.reservedTokens, check.reservedNanoUsd),
    );
    if (!locked.ok) {
      return {
        ok: false,
        outcome: 'blocked_invalid_budget',
        budgetReasonCode: 'ledger_unavailable',
        message: `Blocked pre-flight: ${locked.error}`,
      };
    }
    return locked.value;
  }

  async reserveNebiusAttemptAsync(params: {
    adapter: NebiusProviderAdapter;
    model: string;
    estimate: TokenEstimateBreakdown;
  }): Promise<DurableReservationResult> {
    const check = this.precheckNebiusReservation(params);
    if (!check.ok) {
      return check.result;
    }
    const locked = await this.withExclusiveLockAsync<DurableReservationResult>(() =>
      this.applyNebiusReserveUnsafe(params, check.rate, check.reservedTokens, check.reservedNanoUsd),
    );
    if (!locked.ok) {
      return {
        ok: false,
        outcome: 'blocked_invalid_budget',
        budgetReasonCode: 'ledger_unavailable',
        message: `Blocked pre-flight: ${locked.error}`,
      };
    }
    return locked.value;
  }

  private precheckTavilyReservation():
    | { ok: true; perReqNano: bigint }
    | { ok: false; result: Extract<DurableReservationResult, { ok: false }> } {
    if (
      !this.ledgerPathValid ||
      !this.config.valid ||
      !this.usdCapValid ||
      !this.ratesConfig.valid ||
      !this.tavilyRateValid
    ) {
      return {
        ok: false,
        result: {
          ok: false,
          outcome: 'blocked_invalid_budget',
          budgetReasonCode: 'invalid_budget_config',
          message: `Blocked pre-flight: invalid server budget or rate configuration (${this.configErrors.join(' ')}).`,
        },
      };
    }
    if (this.config.tavilyMaxRequests <= 0) {
      return {
        ok: false,
        result: {
          ok: false,
          outcome: 'blocked_zero_cap',
          budgetReasonCode: 'zero_cap',
          message: 'Blocked pre-flight: Tavily request cap defaults to 0. Set finite TAVILY_MAX_REQUESTS on the server to enable outbound search queries.',
        },
      };
    }
    if (this.tavilyUsdPerRequestNanoUsd === null || this.tavilyUsdPerRequestNanoUsd <= 0n) {
      return {
        ok: false,
        result: {
          ok: false,
          outcome: 'blocked_invalid_budget',
          budgetReasonCode: 'unknown_tavily_rate',
          message: 'Blocked pre-flight: TAVILY_USD_PER_REQUEST is not configured. Unknown rates are disabled to enforce the shared USD $1.00 limit.',
        },
      };
    }
    return { ok: true, perReqNano: this.tavilyUsdPerRequestNanoUsd };
  }

  private applyTavilyFinalizeUnsafe(
    reservationId: string,
    perReqNano: bigint,
    args: DurableFinalizeInput,
  ): DurableFinalizeOutcome {
    const { outboundAttempted, outcomeLabel } = args;
    const cur = this.readStateUnsafe();
    if (!cur.ok) {
      this.poisonedError = cur.error;
      return {
        committedTokens: 0,
        committedNanoUsd: outboundAttempted ? perReqNano : 0n,
        overrunObserved: false,
        persistOk: false,
      };
    }
    const curState = cur.state;
    const rec = curState.activeReservations[reservationId];
    if (!rec) {
      return {
        committedTokens: 0,
        committedNanoUsd: outboundAttempted ? perReqNano : 0n,
        overrunObserved: false,
        persistOk: true,
      };
    }
    delete curState.activeReservations[reservationId];
    const prevReserved = BigInt(curState.reservedNanoUsd);
    const recReserved = BigInt(rec.reservedNanoUsd);
    curState.reservedNanoUsd = (prevReserved >= recReserved ? prevReserved - recReserved : 0n).toString();
    const finNow = this.nowIso();
    curState.updatedAt = finNow;

    if (!outboundAttempted) {
      this.pushEntry(curState, {
        id: reservationId,
        kind: 'tavily',
        adapter: null,
        model: null,
        outcome: outcomeLabel ?? 'cancelled_preflight',
        outboundAttempted: false,
        reservedNanoUsd: recReserved.toString(),
        committedNanoUsd: '0',
        overrunObserved: false,
        at: finNow,
      });
      const w = this.writeStateAtomicUnsafe(curState);
      if (!w.ok) this.poisonedError = w.error;
      return {
        committedTokens: 0,
        committedNanoUsd: 0n,
        overrunObserved: false,
        persistOk: w.ok,
      };
    }

    curState.spentNanoUsd = (BigInt(curState.spentNanoUsd) + recReserved).toString();
    curState.tavilyRequestsUsed = saturatingAddSafeInt(curState.tavilyRequestsUsed, 1).value;
    this.pushEntry(curState, {
      id: reservationId,
      kind: 'tavily',
      adapter: null,
      model: null,
      outcome: outcomeLabel ?? 'outbound_finalized',
      outboundAttempted: true,
      reservedNanoUsd: recReserved.toString(),
      committedNanoUsd: recReserved.toString(),
      overrunObserved: false,
      at: finNow,
    });
    const w = this.writeStateAtomicUnsafe(curState);
    if (!w.ok) this.poisonedError = w.error;
    return {
      committedTokens: 0,
      committedNanoUsd: recReserved,
      overrunObserved: false,
      persistOk: w.ok,
    };
  }

  private applyTavilyReserveUnsafe(perReqNano: bigint): DurableReservationResult {
    const readRes = this.readStateUnsafe();
    if (!readRes.ok) {
      return {
        ok: false,
        outcome: 'blocked_invalid_budget',
        budgetReasonCode: readRes.kind === 'corrupt' ? 'ledger_corrupt' : 'ledger_unavailable',
        message: `Blocked pre-flight: ${readRes.error}`,
      };
    }
    const state = readRes.state;
    const capNano = this.effectiveCapNano(state);
    const spentNano = BigInt(state.spentNanoUsd);
    const currentlyReservedNano = BigInt(state.reservedNanoUsd);
    const activeTavCount = this.countActiveTavily(state);

    if (state.tavilyRequestsUsed + activeTavCount + 1 > this.config.tavilyMaxRequests) {
      return {
        ok: false,
        outcome: 'blocked_request_limit',
        budgetReasonCode: 'request_limit',
        message: `Blocked pre-flight: Tavily request cap reached (${state.tavilyRequestsUsed} used, ${activeTavCount} in-flight, cap ${this.config.tavilyMaxRequests}).`,
      };
    }
    if (spentNano + currentlyReservedNano + perReqNano > capNano) {
      return {
        ok: false,
        outcome: 'blocked_usd_cap',
        budgetReasonCode: 'usd_hard_cap',
        message: `Blocked pre-flight: Tavily query reserve ${formatNanoUsd(perReqNano)} would exceed shared hard USD limit ${formatNanoUsd(capNano)} (${formatNanoUsd(spentNano)} spent, ${formatNanoUsd(currentlyReservedNano)} reserved).`,
      };
    }

    const reservationId = this.nextReservationId('tavily');
    if (Object.prototype.hasOwnProperty.call(state.activeReservations, reservationId)) {
      return {
        ok: false,
        outcome: 'blocked_invalid_budget',
        budgetReasonCode: 'ledger_unavailable',
        message: 'Blocked pre-flight: generated reservation identifier collided with an existing active reservation.',
      };
    }
    const now = this.nowIso();
    state.activeReservations[reservationId] = {
      id: reservationId,
      kind: 'tavily',
      adapter: null,
      model: null,
      reservedTokens: 0,
      reservedNanoUsd: perReqNano.toString(),
      createdAt: now,
    };
    state.reservedNanoUsd = (currentlyReservedNano + perReqNano).toString();
    state.updatedAt = now;

    const writeRes = this.writeStateAtomicUnsafe(state);
    if (!writeRes.ok) {
      return {
        ok: false,
        outcome: 'blocked_invalid_budget',
        budgetReasonCode: 'ledger_unavailable',
        message: `Blocked pre-flight: ${writeRes.error}`,
      };
    }

    let finalized = false;
    return {
      ok: true,
      reservationId,
      reservedTokens: 0,
      reservedNanoUsd: perReqNano,
      finalize: (args) => {
        if (finalized) {
          return { committedTokens: 0, committedNanoUsd: 0n, overrunObserved: false, persistOk: true };
        }
        finalized = true;
        const finLock = this.withExclusiveLock(() =>
          this.applyTavilyFinalizeUnsafe(reservationId, perReqNano, args),
        );
        if (!finLock.ok) {
          this.poisonedError = finLock.error;
          return {
            committedTokens: 0,
            committedNanoUsd: args.outboundAttempted ? perReqNano : 0n,
            overrunObserved: false,
            persistOk: false,
          };
        }
        return finLock.value;
      },
      finalizeAsync: async (args) => {
        if (finalized) {
          return { committedTokens: 0, committedNanoUsd: 0n, overrunObserved: false, persistOk: true };
        }
        finalized = true;
        const finLock = await this.withExclusiveLockAsync(() =>
          this.applyTavilyFinalizeUnsafe(reservationId, perReqNano, args),
        );
        if (!finLock.ok) {
          this.poisonedError = finLock.error;
          return {
            committedTokens: 0,
            committedNanoUsd: args.outboundAttempted ? perReqNano : 0n,
            overrunObserved: false,
            persistOk: false,
          };
        }
        return finLock.value;
      },
    };
  }

  reserveTavilyRequest(): DurableReservationResult {
    const check = this.precheckTavilyReservation();
    if (!check.ok) {
      return check.result;
    }
    const locked = this.withExclusiveLock<DurableReservationResult>(() =>
      this.applyTavilyReserveUnsafe(check.perReqNano),
    );
    if (!locked.ok) {
      return {
        ok: false,
        outcome: 'blocked_invalid_budget',
        budgetReasonCode: 'ledger_unavailable',
        message: `Blocked pre-flight: ${locked.error}`,
      };
    }
    return locked.value;
  }

  async reserveTavilyRequestAsync(): Promise<DurableReservationResult> {
    const check = this.precheckTavilyReservation();
    if (!check.ok) {
      return check.result;
    }
    const locked = await this.withExclusiveLockAsync<DurableReservationResult>(() =>
      this.applyTavilyReserveUnsafe(check.perReqNano),
    );
    if (!locked.ok) {
      return {
        ok: false,
        outcome: 'blocked_invalid_budget',
        budgetReasonCode: 'ledger_unavailable',
        message: `Blocked pre-flight: ${locked.error}`,
      };
    }
    return locked.value;
  }

  snapshot(): BudgetSnapshot {
    const readRes = this.readStateUnsafe();
    const configValid =
      this.ledgerPathValid &&
      this.config.valid &&
      this.usdCapValid &&
      this.ratesConfig.valid &&
      this.tavilyRateValid;
    const configuredRates = serializeModelRates(this.ratesConfig.entries);
    const tavilyRateStr =
      this.tavilyUsdPerRequestNanoUsd !== null ? formatNanoUsd(this.tavilyUsdPerRequestNanoUsd) : null;

    if (!readRes.ok) {
      const displayCapNano = this.usdCapValid ? this.configuredHardCapNanoUsd : 0n;
      const usdSnap: UsdBudgetSnapshot = {
        valid: false,
        errors: [...this.configErrors, readRes.error],
        durable: true,
        ledgerState: readRes.kind,
        hardCapUsd: formatNanoUsd(displayCapNano),
        hardCapNanoUsd: displayCapNano.toString(),
        spentUsd: '$0.00',
        spentNanoUsd: '0',
        reservedUsd: '$0.00',
        reservedNanoUsd: '0',
        remainingUsd: '$0.00',
        remainingNanoUsd: '0',
        activeReservationCount: 0,
        configuredModelRates: configuredRates,
        tavilyUsdPerRequest: tavilyRateStr,
        note: `Durable ledger ${readRes.kind}: failing closed with zero outbound traffic allowed.`,
      };
      return {
        valid: false,
        errors: [...this.configErrors, readRes.error],
        configured: {
          nebiusMaxRequests: 0,
          nebiusMaxTokensBudget: 0,
          nebiusMaxOutputTokens: this.config.nebiusMaxOutputTokens,
          tavilyMaxRequests: 0,
        },
        used: { nebiusRequests: 0, nebiusTokensCommitted: 0, tavilyRequests: 0 },
        reserved: { nebiusRequests: 0, nebiusTokens: 0, tavilyRequests: 0 },
        remaining: { nebiusRequests: 0, nebiusTokens: 0, tavilyRequests: 0 },
        note: `Durable budget ledger ${readRes.kind}. Server failed closed with all outbound caps forced to 0.`,
        usd: usdSnap,
      };
    }

    const state = readRes.state;
    const capNano = this.effectiveCapNano(state);
    const spentNano = BigInt(state.spentNanoUsd);
    const reservedNano = BigInt(state.reservedNanoUsd);
    const remainingNano = capNano > spentNano + reservedNano ? capNano - spentNano - reservedNano : 0n;
    const activeNeb = this.countActiveNebius(state);
    const activeTav = this.countActiveTavily(state);

    const remainingNebiusRequests = configValid
      ? Math.max(0, this.config.nebiusMaxRequests - state.nebiusRequestsUsed - activeNeb.count)
      : 0;
    const remainingNebiusTokens = configValid
      ? Math.max(0, this.config.nebiusMaxTokensBudget - state.nebiusTokensCommitted - activeNeb.tokens)
      : 0;
    const remainingTavilyRequests = configValid
      ? Math.max(0, this.config.tavilyMaxRequests - state.tavilyRequestsUsed - activeTav)
      : 0;

    const nebiusZeroCap =
      this.config.nebiusMaxRequests === 0 || this.config.nebiusMaxTokensBudget === 0;
    const tavilyZeroCap = this.config.tavilyMaxRequests === 0;
    const allLiteralZero =
      this.config.nebiusMaxRequests === 0 &&
      this.config.nebiusMaxTokensBudget === 0 &&
      this.config.tavilyMaxRequests === 0;

    const note = !configValid
      ? 'Invalid budget or rate config detected. Server failed closed with all outbound caps forced to 0.'
      : allLiteralZero
        ? `Default zero caps active with shared durable ${formatNanoUsd(capNano)} hard ceiling. Server performs zero outbound provider calls until explicit finite limits and rates are configured.`
        : nebiusZeroCap && tavilyZeroCap
          ? 'Zero effective caps active (Nebius requires both request and token caps above 0). Server performs zero outbound provider calls until explicit finite limits and rates are configured.'
          : nebiusZeroCap
            ? `Tavily cap is configured; Nebius fails closed because both request and token caps must be above 0. Shared durable hard ceiling: ${formatNanoUsd(capNano)}.`
            : `Server enforces request, conservative token, and shared durable ${formatNanoUsd(capNano)} USD caps atomically before every outbound attempt, including retries and restarts. Unknown model or search rates remain disabled.`;

    const usdSnap: UsdBudgetSnapshot = {
      valid: configValid,
      errors: [...this.configErrors],
      durable: true,
      ledgerState: 'ok',
      hardCapUsd: formatNanoUsd(capNano),
      hardCapNanoUsd: capNano.toString(),
      spentUsd: formatNanoUsd(spentNano),
      spentNanoUsd: spentNano.toString(),
      reservedUsd: formatNanoUsd(reservedNano),
      reservedNanoUsd: reservedNano.toString(),
      remainingUsd: formatNanoUsd(remainingNano),
      remainingNanoUsd: remainingNano.toString(),
      activeReservationCount: Object.keys(state.activeReservations).length,
      configuredModelRates: configuredRates,
      tavilyUsdPerRequest: tavilyRateStr,
      note:
        configuredRates.length === 0 && tavilyRateStr === null
          ? 'No explicit provider rates configured. All outbound calls are disabled until explicit bounded rates are supplied in local .env.'
          : `Shared durable limit ${formatNanoUsd(capNano)} across models, adapters, retries, concurrent requests, and restarts. No refund on failure.`,
    };

    return {
      valid: configValid,
      errors: [...this.configErrors],
      configured: {
        nebiusMaxRequests: configValid ? this.config.nebiusMaxRequests : 0,
        nebiusMaxTokensBudget: configValid ? this.config.nebiusMaxTokensBudget : 0,
        nebiusMaxOutputTokens: this.config.nebiusMaxOutputTokens,
        tavilyMaxRequests: configValid ? this.config.tavilyMaxRequests : 0,
      },
      used: {
        nebiusRequests: state.nebiusRequestsUsed,
        nebiusTokensCommitted: state.nebiusTokensCommitted,
        tavilyRequests: state.tavilyRequestsUsed,
      },
      reserved: {
        nebiusRequests: activeNeb.count,
        nebiusTokens: activeNeb.tokens,
        tavilyRequests: activeTav,
      },
      remaining: {
        nebiusRequests: remainingNebiusRequests,
        nebiusTokens: remainingNebiusTokens,
        tavilyRequests: remainingTavilyRequests,
      },
      note,
      usd: usdSnap,
    };
  }
}
