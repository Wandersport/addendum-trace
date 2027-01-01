import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_ENV_FILE_PATH = resolve(SERVER_PACKAGE_ROOT, '.env');
const FORBIDDEN_ENV_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const ALLOWED_ENV_KEYS: ReadonlySet<string> = new Set([
  'HOST',
  'PORT',
  'NEBIUS_API_KEY',
  'NEBIUS_BASE_URL',
  'NEBIUS_MODEL_FAST',
  'NEBIUS_MODEL',
  'NEBIUS_MODEL_REASONING',
  'NEBIUS_AI_CLOUD_API_KEY',
  'NEBIUS_AI_CLOUD_BASE_URL',
  'NEBIUS_AI_CLOUD_ALLOWED_ORIGINS',
  'NEBIUS_AI_CLOUD_MODEL_FAST',
  'NEBIUS_AI_CLOUD_MODEL',
  'NEBIUS_AI_CLOUD_MODEL_REASONING',
  'TAVILY_API_KEY',
  'TAVILY_ENDPOINT_URL',
  'NEBIUS_MAX_REQUESTS',
  'NEBIUS_MAX_TOKENS_BUDGET',
  'NEBIUS_MAX_OUTPUT_TOKENS',
  'TAVILY_MAX_REQUESTS',
  'USD_HARD_CAP',
  'BUDGET_LEDGER_PATH',
  'PROVIDER_MODEL_RATES_JSON',
  'TAVILY_USD_PER_REQUEST',
]);

function parseEnvValue(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }

  if (trimmed.startsWith('"')) {
    let out = '';
    let i = 1;
    let closed = false;
    while (i < trimmed.length) {
      const ch = trimmed[i]!;
      if (ch === '\\' && i + 1 < trimmed.length) {
        const next = trimmed[i + 1]!;
        if (next === '"' || next === '\\') {
          out += next;
          i += 2;
          continue;
        }
        out += ch;
        i += 1;
        continue;
      }
      if (ch === '"') {
        closed = true;
        i += 1;
        break;
      }
      out += ch;
      i += 1;
    }
    if (!closed) {
      return null;
    }
    const trailing = trimmed.slice(i).trim();
    if (trailing && !trailing.startsWith('#')) {
      return null;
    }
    return out;
  }

  if (trimmed.startsWith("'")) {
    const closeIdx = trimmed.indexOf("'", 1);
    if (closeIdx === -1) {
      return null;
    }
    const trailing = trimmed.slice(closeIdx + 1).trim();
    if (trailing && !trailing.startsWith('#')) {
      return null;
    }
    return trimmed.slice(1, closeIdx);
  }

  const inlineCommentIdx = trimmed.search(/[ \t]+#/);
  return (inlineCommentIdx === -1 ? trimmed : trimmed.slice(0, inlineCommentIdx)).trim();
}

export function parseEnvFileContent(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const line = trimmed.replace(/^export[ \t]+/, '');
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }
    const key = line.slice(0, eqIdx).trim();
    if (!VALID_ENV_KEY_RE.test(key) || FORBIDDEN_ENV_KEYS.has(key)) {
      continue;
    }
    const val = parseEnvValue(line.slice(eqIdx + 1));
    if (val === null || val.includes('\u0000')) {
      continue;
    }
    result[key] = val;
  }

  return result;
}

export function loadLocalEnvFile(filePath = DEFAULT_ENV_FILE_PATH): number {
  try {
    if (!existsSync(filePath)) {
      return 0;
    }
    const st = lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile() || st.size > 256 * 1024) {
      return 0;
    }
    const content = readFileSync(filePath, 'utf8');
    const parsed = parseEnvFileContent(content);
    let loaded = 0;
    for (const [key, value] of Object.entries(parsed)) {
      if (ALLOWED_ENV_KEYS.has(key) && process.env[key] === undefined) {
        process.env[key] = value;
        loaded += 1;
      }
    }
    return loaded;
  } catch {
    // Fail quietly without logging env contents; server caps and missing-key checks fail closed.
    return 0;
  }
}
