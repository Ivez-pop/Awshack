import type { ZodType } from 'zod';
import type { ErrorCode } from '@contracts/shared/validation';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: ErrorCode | 'NETWORK', message: string, readonly requestId?: string, readonly details?: unknown) {
    super(message);
    this.name = 'ApiError';
  }
  get notImplemented() { return this.code === 'NOT_IMPLEMENTED'; }
}

export interface ApiClientOptions {
  baseUrl: string;
  /** Access token lives in memory only (never localStorage) to limit XSS exposure. */
  getToken: () => string | null;
  fetch?: typeof fetch;
}

export interface RequestOptions<T> {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  /** Validates the `data` payload so contract drift fails loudly instead of rendering garbage. */
  schema?: ZodType<T>;
  signal?: AbortSignal;
}

export function createApiClient(opts: ApiClientOptions) {
  const doFetch = opts.fetch ?? fetch;

  /** Sends the request and turns any non-2xx answer into an ApiError. */
  async function send(method: string, path: string, o: RequestOptions<unknown>, accept: string): Promise<Response> {
    const url = new URL(path, opts.baseUrl);
    for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = { accept };
    const token = opts.getToken();
    if (token) headers.authorization = `Bearer ${token}`;
    if (o.body !== undefined) headers['content-type'] = 'application/json';

    let res: Response;
    try {
      res = await doFetch(url, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body), signal: o.signal });
    } catch {
      throw new ApiError(0, 'NETWORK', 'Could not reach the server.');
    }
    if (!res.ok) {
      const e = ((await res.json().catch(() => null)) as { error?: { code: ErrorCode; message: string; requestId?: string; details?: unknown } } | null)?.error;
      throw new ApiError(res.status, e?.code ?? 'INTERNAL', e?.message ?? `Request failed (${res.status}).`, e?.requestId, e?.details);
    }
    return res;
  }

  async function request<T = unknown>(method: string, path: string, o: RequestOptions<T> = {}): Promise<T> {
    const json = (await (await send(method, path, o, 'application/json')).json().catch(() => null)) as { data?: unknown } | null;
    return (o.schema ? o.schema.parse(json?.data) : json?.data) as T;
  }

  /** For endpoints that answer with a file (CSV) instead of the JSON envelope. */
  async function requestText(path: string, signal?: AbortSignal): Promise<string> {
    return (await send('GET', path, { signal }, 'text/csv')).text();
  }
  return { request, requestText };
}
export type ApiClient = ReturnType<typeof createApiClient>;
