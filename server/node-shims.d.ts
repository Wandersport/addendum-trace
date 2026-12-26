declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exit(code?: number): never;
  on(event: string, listener: () => void): void;
  stdout: { write(chunk: string): boolean };
  stderr: { write(chunk: string): boolean };
};

declare module 'node:http' {
  export interface IncomingMessage {
    method?: string;
    url?: string;
    headers: Record<string, string | string[] | undefined>;
    on(event: 'data', listener: (chunk: Uint8Array) => void): this;
    on(event: 'end', listener: () => void): this;
    on(event: 'error', listener: (err: Error) => void): this;
    pause(): this;
    resume(): this;
    destroy(): void;
  }

  export interface ServerResponse {
    statusCode: number;
    setHeader(name: string, value: string): void;
    writeHead(statusCode: number, headers?: Record<string, string>): this;
    end(body?: string, callback?: () => void): this;
  }

  export interface Server {
    listen(port: number, host?: string, listeningListener?: () => void): this;
    address(): { port: number; address: string; family: string } | string | null;
    close(callback?: (err?: Error) => void): this;
  }

  export function createServer(handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>): Server;
}

declare module 'node:url' {
  export function pathToFileURL(path: string): URL;
}

interface ImportMeta {
  readonly url: string;
}
