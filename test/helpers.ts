import { Store } from '@activepieces/pieces-framework';
import { vi } from 'vitest';
import { timing } from '../src/lib/common/client';

/** An invented value. It only has to be recognisable if it ever leaks. */
export const FAKE_KEY = 'tja_test_FAKE-KEY-0000';
export const AUTH = { type: 'SECRET_TEXT', secret_text: FAKE_KEY };

export type StubResponse =
  | { status: number; body?: unknown; headers?: Record<string, string> }
  | { networkError: true };

export type SentRequest = {
  url: string;
  method: string;
  queryParams: Record<string, string>;
  headers?: Record<string, string>;
  redirect?: string;
  signal?: AbortSignal | null;
};

/**
 * Replaces the HTTP layer. Nothing in the test suite reaches the network:
 * a request with no prepared answer fails the test.
 */
export function stubApi(responses: StubResponse[]) {
  const queue = [...responses];
  const requests: SentRequest[] = [];
  const sleeps: number[] = [];
  vi.spyOn(timing, 'sleep').mockImplementation(async (ms: number) => {
    sleeps.push(ms);
  });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    requests.push({
      url: url.origin + url.pathname,
      queryParams: Object.fromEntries(url.searchParams),
      headers: Object.fromEntries(new Headers(init?.headers)),
      method: init?.method ?? 'GET',
      signal: init?.signal,
      redirect: init?.redirect,
    });
    const next = queue.shift();
    if (!next) {
      throw new Error(`Unexpected request ${requests.length}: ${url.pathname}`);
    }
    if ('networkError' in next) {
      // Shaped like a real client failure, to prove none of it is passed on.
      throw Object.assign(new Error(`connect ETIMEDOUT ${FAKE_KEY}`), {
        config: { headers: { Authorization: `Bearer ${FAKE_KEY}` } },
      });
    }
    return new Response(
      typeof next.body === 'string' ? next.body : JSON.stringify(next.body),
      { status: next.status, headers: next.headers },
    );
  });
  return { requests, sleeps, remaining: () => queue.length };
}

export function job(id: number | string, extra: Record<string, unknown> = {}) {
  return {
    id,
    title: `Job ${id}`,
    organization: 'Example Logistics Co.',
    url: `https://careers.example.com/jobs/${id}`,
    first_seen_at: '2026-12-10T12:00:00.000Z',
    ...extra,
  };
}

export function page(
  jobs: unknown[],
  nextCursor: string | null = null,
  headers: Record<string, string> = {},
): StubResponse {
  return { status: 200, body: { jobs, next_cursor: nextCursor }, headers };
}

export function problem(
  status: number,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
): StubResponse {
  return {
    status,
    headers: { 'content-type': 'application/problem+json', ...headers },
    body: {
      type: `https://httpproblems.com/http-status/${status}`,
      title: 'Problem',
      status,
      detail: `Detail for ${status}.`,
      instance: '/v1/jobs',
      ...extra,
    },
  };
}

export function memoryStore() {
  const data = new Map<string, unknown>();
  const store: Store = {
    put: async <T>(key: string, value: T) => {
      data.set(key, JSON.parse(JSON.stringify(value)));
      return value;
    },
    get: async <T>(key: string) => (data.get(key) as T | undefined) ?? null,
    delete: async (key: string) => {
      data.delete(key);
    },
  };
  return { store, data };
}

/** Everything a thrown error could show to a user or a log. */
export function everythingIn(error: unknown): string {
  const record = error as Record<string, unknown>;
  return [
    String(error),
    (error as Error)?.message,
    (error as Error)?.stack,
    JSON.stringify(error),
    JSON.stringify(
      Object.getOwnPropertyNames(record ?? {}).map((k) => record[k]),
    ),
  ].join('\n');
}
