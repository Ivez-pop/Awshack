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

  async function request<T = unknown>(method: string, path: string, o: RequestOptions<T> = {}): Promise<T> {
    const url = new URL(path, opts.baseUrl);
    for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = { accept: 'application/json' };
    const token = opts.getToken();
    if (token) headers.authorization = `Bearer ${token}`;
    if (o.body !== undefined) headers['content-type'] = 'application/json';

    let res: Response;
    try {
      res = await doFetch(url, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body), signal: o.signal });
    } catch {
      throw new ApiError(0, 'NETWORK', 'Could not reach the server.');
    }
    const json = (await res.json().catch(() => null)) as { data?: unknown; error?: { code: ErrorCode; message: string; requestId?: string; details?: unknown } } | null;
    if (!res.ok) {
      const e = json?.error;
      throw new ApiError(res.status, e?.code ?? 'INTERNAL', e?.message ?? `Request failed (${res.status}).`, e?.requestId, e?.details);
    }
    return (o.schema ? o.schema.parse(json?.data) : json?.data) as T;
  }
  return { request };
}
export type ApiClient = ReturnType<typeof createApiClient>;
