declare class Buffer extends Uint8Array {
  static from(input: string | Uint8Array | ArrayBuffer | readonly number[], encoding?: string): Buffer;
  static concat(list: readonly Uint8Array[], totalLength?: number): Buffer;
  static isBuffer(obj: unknown): obj is Buffer;
  static alloc(size: number, fill?: number | string): Buffer;
  toString(encoding?: string): string;
}

declare module 'node:assert/strict' {
  function ok(value: unknown, message?: string | Error): asserts value;
  function equal<T>(actual: T, expected: T, message?: string | Error): void;
  function notEqual<T>(actual: T, expected: T, message?: string | Error): void;
  function deepEqual<T>(actual: T, expected: T, message?: string | Error): void;
  function match(actual: string, regexp: RegExp, message?: string | Error): void;
  function doesNotMatch(actual: string, regexp: RegExp, message?: string | Error): void;
  function throws(fn: () => unknown, error?: RegExp | ((err: unknown) => boolean) | Error, message?: string): void;
  function rejects(fn: (() => Promise<unknown>) | Promise<unknown>, error?: RegExp | ((err: unknown) => boolean) | Error, message?: string): Promise<void>;
  function fail(message?: string | Error): never;
  const assertStrict: {
    ok: typeof ok;
    equal: typeof equal;
    notEqual: typeof notEqual;
    deepEqual: typeof deepEqual;
    match: typeof match;
    doesNotMatch: typeof doesNotMatch;
    throws: typeof throws;
    rejects: typeof rejects;
    fail: typeof fail;
  };
  export default assertStrict;
}

declare module 'node:test' {
  export function describe(name: string, fn: () => void | Promise<void>): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
  export function after(fn: () => void | Promise<void>): void;
  export function before(fn: () => void | Promise<void>): void;
}

declare module 'node:os' {
  export function tmpdir(): string;
}

declare module 'node:crypto' {
  export interface Hash {
    update(data: string | Uint8Array, encoding?: string): Hash;
    digest(encoding: 'hex'): string;
  }
  export function createHash(algorithm: string): Hash;
}

declare module 'node:fs' {
  export function mkdtempSync(prefix: string): string;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function writeFileSync(path: string, data: string | Uint8Array, encoding?: string): void;
  export function symlinkSync(target: string, path: string): void;
}

declare module 'node:http' {
  export type IncomingHttpHeaders = Record<string, string | string[] | undefined>;
  export interface ClientRequest {
    on(event: 'error', listener: (err: Error) => void): this;
    write(chunk: string | Uint8Array): boolean;
    end(): void;
  }
  export interface IncomingResponse {
    statusCode?: number;
    headers: IncomingHttpHeaders;
    on(event: 'data', listener: (chunk: Buffer | Uint8Array | string) => void): this;
    on(event: 'end', listener: () => void): this;
    on(event: 'error', listener: (err: Error) => void): this;
  }
  export interface RequestOptions {
    hostname?: string;
    port?: number;
    method?: string;
    path?: string;
    headers?: Record<string, string>;
  }
  export function request(
    options: RequestOptions,
    callback: (res: IncomingResponse) => void,
  ): ClientRequest;
}
