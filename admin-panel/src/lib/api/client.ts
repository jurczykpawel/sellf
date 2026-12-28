/**
 * Frontend API Client for /api/v1/*
 *
 * Centralized client for all REST API v1 calls from the admin panel.
 * Provides consistent error handling, pagination, and type safety.
 */

import { createClient } from '@/lib/supabase/client';
import { isLeavingPage } from '@/lib/page-lifecycle';
const API_VERSION = 'v1';

export interface PaginationParams {
  cursor?: string;
  limit?: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    next_cursor: string | null;
    has_more: boolean;
    total?: number;
  };
}

export interface SingleResponse<T> {
  data: T;
}

// Safety ceiling for listAll(): the number of items fetched before the loop
// gives up and reports `truncated: true` instead of continuing forever
// against an unbounded (or adversarial) dataset.
export const DEFAULT_LIST_ALL_MAX_ITEMS = 5000;

export interface ListAllOptions {
  /** Stop following the cursor once this many items have been collected. */
  maxItems?: number;
}

export interface ListAllResult<T> {
  data: T[];
  /** True when the safety ceiling was hit before the API reported `has_more: false`. */
  truncated: boolean;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: Record<string, string[]>;
  };
}

export class ApiError extends Error {
  code: string;
  status: number;
  details?: Record<string, string[]>;

  constructor(code: string, message: string, status: number, details?: Record<string, string[]>) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/**
 * Errors that are not failures: cancelled requests, an expired session (announced once by
 * SessionExpiryNotice), and reads interrupted by leaving the page. A dropped fetch or Next's
 * "unexpected response" (also returned for a real server error) counts only while the page is
 * unloading. Reads that must survive client-side navigation use `readDashboard` (abortable
 * fetch) instead of server actions, so they never depend on this check for that case.
 */
export function isExpectedApiError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'AbortError') return true;
  if (error instanceof ApiError) return error.code === 'SESSION_EXPIRED';
  if (isLeavingPage()) {
    return error instanceof TypeError || error.message.includes('An unexpected response was received from the server');
  }
  return false;
}
/**
 * Panel server actions report a missing session as `errorCode: 'UNAUTHORIZED'` (withAdminAuth). This
 * announces it like a 401 from the API (SessionExpiryNotice offers sign-in) and tells the caller to show
 * the session message instead of its own failure text.
 */
export function announceSessionExpiry(result: { errorCode?: unknown } | null | undefined): boolean {
  if (result?.errorCode !== 'UNAUTHORIZED') return false;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('sellf:session-expired'));
  return true;
}
/** A read with no answer after this long fails with `TIMEOUT`, so a loading state can offer a retry. */
export const READ_TIMEOUT_MS = 30_000;

/**
 * Reads (GET) end after READ_TIMEOUT_MS. Writes keep only the caller's signal: the server may
 * still apply a slow write, and a client-side timeout would report it as failed.
 */
async function fetchWithReadTimeout(url: string, options: RequestInit): Promise<Response> {
  if ((options.method ?? 'GET') !== 'GET') return fetch(url, options);
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), READ_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout.signal]) : timeout.signal;
  try {
    return await fetch(url, { ...options, signal });
  } catch (error) {
    if (timeout.signal.aborted && !options.signal?.aborted) {
      throw new ApiError('TIMEOUT', 'The server did not answer in time', 0);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

let sessionRefresh: Promise<boolean> | null = null;
async function request(url: string, options: RequestInit): Promise<Response> {
  let response = await fetchWithReadTimeout(url, options);
  if (response.status !== 401) return response;
  sessionRefresh ??= Promise.resolve().then(createClient).then(client => client.auth.refreshSession())
    .then(({ data, error }) => !error && !!data.session).catch(() => false)
    .finally(() => { sessionRefresh = null; });
  if (await sessionRefresh) response = await fetchWithReadTimeout(url, options);
  if (response.status !== 401) return response;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('sellf:session-expired'));
  throw new ApiError('SESSION_EXPIRED', 'Session expired — sign in again', 401);
}
/**
 * Build query string from params object
 */
function buildQueryString(params: Record<string, unknown>): string {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, String(value));
    }
  });
  return query.toString();
}

/**
 * Handle API response and throw ApiError if not ok
 */
async function handleResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let errorData: ApiErrorResponse;
    try {
      errorData = await response.json();
    } catch {
      throw new ApiError(
        'NETWORK_ERROR',
        `Request failed with status ${response.status}`,
        response.status
      );
    }
    throw new ApiError(
      errorData.error?.code || 'UNKNOWN_ERROR',
      errorData.error?.message || 'An unknown error occurred',
      response.status,
      errorData.error?.details
    );
  }

  // Handle 204 No Content
  if (response.status === 204) {
    return undefined as T;
  }

  return response.json();
}

/**
 * API Client for v1 endpoints
 */
class ApiClient {
  private baseUrl = `/api/${API_VERSION}`;

  /**
   * GET request for paginated list
   */
  async list<T>(
    resource: string,
    params: PaginationParams & Record<string, unknown> = {}
  ): Promise<PaginatedResponse<T>> {
    const queryString = buildQueryString(params);
    const url = queryString
      ? `${this.baseUrl}/${resource}?${queryString}`
      : `${this.baseUrl}/${resource}`;

    const response = await request(url, {
      method: 'GET',
      credentials: 'include',
      headers: {
        'Accept': 'application/json',
      },
    });

    return handleResponse<PaginatedResponse<T>>(response);
  }

  /**
   * GET request that follows cursor pagination until the API reports no
   * more pages (`has_more: false`), instead of taking only the first page.
   *
   * The v1 API clamps `limit` to `MAX_LIMIT` (100, see `lib/api/pagination.ts`)
   * regardless of what a caller requests, so a single `list()` call silently
   * truncates any result set larger than that. Use `listAll` for screens that
   * genuinely need the full collection (e.g. a picker/dropdown rendering
   * every product, or a flat management table with no paging UI of its own).
   * Screens that already have real paging UI (page/cursor controls) should
   * keep using `list()` directly — fetching everything defeats the point of
   * paging.
   *
   * Bounded by `options.maxItems` (default `DEFAULT_LIST_ALL_MAX_ITEMS`) so a
   * huge or adversarial dataset can't turn this into an unbounded loop; when
   * the ceiling is hit before the API reports `has_more: false`, the result
   * is returned with `truncated: true` rather than continuing forever.
   */
  async listAll<T>(
    resource: string,
    params: PaginationParams & Record<string, unknown> = {},
    options: ListAllOptions = {}
  ): Promise<ListAllResult<T>> {
    const maxItems = options.maxItems ?? DEFAULT_LIST_ALL_MAX_ITEMS;
    const pageParams = { ...params };
    let cursor = params.cursor;
    const allItems: T[] = [];

    for (;;) {
      const response = await this.list<T>(resource, { ...pageParams, cursor });
      allItems.push(...response.data);

      if (allItems.length >= maxItems) {
        return { data: allItems, truncated: response.pagination.has_more };
      }

      if (!response.pagination.has_more) {
        return { data: allItems, truncated: false };
      }

      cursor = response.pagination.next_cursor ?? undefined;
      if (!cursor) {
        // has_more was true but no cursor was provided — nothing more we can
        // ask for, so stop rather than looping on the same page forever.
        return { data: allItems, truncated: false };
      }
    }
  }

  /**
   * GET request for single resource
   */
  async get<T>(resource: string, id: string): Promise<T> {
    const response = await request(`${this.baseUrl}/${resource}/${encodeURIComponent(id)}`, {
      method: 'GET',
      credentials: 'include',
      headers: {
        'Accept': 'application/json',
      },
    });

    const result = await handleResponse<SingleResponse<T>>(response);
    return result.data;
  }

  /**
   * GET request for custom endpoint (e.g., analytics/dashboard)
   */
  async getCustom<T>(
    path: string,
    params: Record<string, unknown> = {}
  ): Promise<T> {
    const queryString = buildQueryString(params);
    const url = queryString
      ? `${this.baseUrl}/${path}?${queryString}`
      : `${this.baseUrl}/${path}`;

    const response = await request(url, {
      method: 'GET',
      credentials: 'include',
      headers: {
        'Accept': 'application/json',
      },
    });

    const result = await handleResponse<SingleResponse<T>>(response);
    return result.data;
  }

  /**
   * GET request for a session-authenticated internal route outside `/api/v1`; resolves to its `data`.
   */
  async getInternal<T>(
    path: string,
    params: Record<string, unknown> = {},
    signal?: AbortSignal
  ): Promise<T> {
    const response = await request(`/api/${path}?${buildQueryString(params)}`, {
      method: 'GET',
      credentials: 'include',
      headers: { 'Accept': 'application/json' },
      signal,
    });

    const result = await handleResponse<SingleResponse<T>>(response);
    return result.data;
  }

  /**
   * POST request to a session-authenticated internal route outside `/api/v1`; resolves to its `data`.
   */
  async postInternal<T>(path: string, data: Record<string, unknown> = {}): Promise<T> {
    const response = await request(`/api/${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(data),
    });

    const result = await handleResponse<SingleResponse<T>>(response);
    return result.data;
  }

  /**
   * POST request to create resource
   */
  async create<T>(resource: string, data: Record<string, unknown>): Promise<T> {
    const response = await request(`${this.baseUrl}/${resource}`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify(data),
    });

    const result = await handleResponse<SingleResponse<T>>(response);
    return result.data;
  }

  /**
   * POST request to custom endpoint
   */
  async postCustom<T>(
    path: string,
    data: Record<string, unknown> = {}
  ): Promise<T> {
    const response = await request(`${this.baseUrl}/${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify(data),
    });

    const result = await handleResponse<SingleResponse<T>>(response);
    return result.data;
  }

  /**
   * PATCH request to update resource
   */
  async update<T>(
    resource: string,
    id: string,
    data: Record<string, unknown>
  ): Promise<T> {
    const response = await request(`${this.baseUrl}/${resource}/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify(data),
    });

    const result = await handleResponse<SingleResponse<T>>(response);
    return result.data;
  }

  /**
   * PUT request to custom endpoint
   */
  async putCustom<T>(
    path: string,
    data: Record<string, unknown> = {}
  ): Promise<T> {
    const response = await request(`${this.baseUrl}/${path}`, {
      method: 'PUT',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify(data),
    });

    const result = await handleResponse<SingleResponse<T>>(response);
    return result.data;
  }

  /**
   * DELETE request
   */
  async delete(resource: string, id: string): Promise<void> {
    const response = await request(`${this.baseUrl}/${resource}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'include',
      headers: {
        'Accept': 'application/json',
      },
    });

    await handleResponse<void>(response);
  }

  /**
   * DELETE request to custom endpoint with query params
   */
  async deleteCustom(
    path: string,
    params: Record<string, unknown> = {}
  ): Promise<void> {
    const queryString = buildQueryString(params);
    const url = queryString
      ? `${this.baseUrl}/${path}?${queryString}`
      : `${this.baseUrl}/${path}`;

    const response = await request(url, {
      method: 'DELETE',
      credentials: 'include',
      headers: {
        'Accept': 'application/json',
      },
    });

    await handleResponse<void>(response);
  }
}

// Export singleton instance
export const api = new ApiClient();

// Export types for use in components
export type { ApiClient };
