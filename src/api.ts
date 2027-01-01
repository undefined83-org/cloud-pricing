import { API_ORIGIN, VERSION, type OffersResponse } from './generated/openapi-types.ts';
import { extractApiError, parseOffersResponse, UnexpectedBodyError } from './validate.ts';

export const DEFAULT_TIMEOUT_MS = 15_000;
export const USER_AGENT = `cloud-pricing/${VERSION}`;

export class ApiRequestError extends Error {
  readonly status: number | null;
  readonly retryAfter: string | null;
  readonly detail: string | null;

  constructor(
    message: string,
    opts: { status?: number | null; retryAfter?: string | null; detail?: string | null } = {},
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = opts.status ?? null;
    this.retryAfter = opts.retryAfter ?? null;
    this.detail = opts.detail ?? null;
  }
}

export interface FetchOffersOptions {
  origin?: string;
  timeoutMs?: number;
}

async function readErrorDetail(response: Response): Promise<string | null> {
  let text: string;
  try {
    text = await response.text();
  } catch (err) {
    return err instanceof Error ? err.message : null;
  }
  if (!text.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return extractApiError(parsed);
  } catch {
    return null;
  }
}

export async function fetchOffers(
  params: URLSearchParams,
  options: FetchOffersOptions = {},
): Promise<OffersResponse> {
  const origin = options.origin ?? API_ORIGIN;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = `${origin}/api/offers?${params.toString()}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        'user-agent': USER_AGENT,
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      const secs = Math.ceil(timeoutMs / 1000);
      throw new ApiRequestError(`Request timed out after ${secs}s.`);
    }
    const reason = err instanceof Error ? err.message : 'unknown network error';
    throw new ApiRequestError(`Network error calling API: ${reason}`);
  }

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    const retryAfter = response.headers.get('retry-after');
    if (response.status === 429) {
      const wait = retryAfter ? ` Retry after ${retryAfter}s.` : '';
      const suffix = detail ? ` ${detail}` : '';
      throw new ApiRequestError(`API rate limit exceeded (HTTP 429).${wait}${suffix}`, {
        status: 429,
        retryAfter,
        detail,
      });
    }
    const suffix = detail ? `: ${detail}` : '.';
    throw new ApiRequestError(`API error (HTTP ${response.status})${suffix}`, {
      status: response.status,
      retryAfter,
      detail,
    });
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'invalid JSON';
    throw new UnexpectedBodyError(`Unexpected API response: body is not valid JSON (${reason}).`);
  }

  return parseOffersResponse(body);
}
