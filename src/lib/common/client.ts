import { API_BASE_URL, LINKS, REQUEST_TIMEOUT_MS } from './constants';

export class TheJobsApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly quotaExceeded: string | null = null,
  ) {
    super(message);
    this.name = 'TheJobsApiError';
  }
}

export type RetryPolicy = {
  retries: number;
  maxWaitMs: number;
};

export const ACTION_RETRY: RetryPolicy = { retries: 2, maxWaitMs: 30_000 };
export const TRIGGER_RETRY: RetryPolicy = { retries: 1, maxWaitMs: 10_000 };
export const NO_RETRY: RetryPolicy = { retries: 0, maxWaitMs: 0 };

export type Usage = {
  plan: string | null;
  period_end: string | null;
  jobs_remaining: number | null;
  requests_remaining: number | null;
};

export type ApiResult<T> = { body: T; usage: Usage };

export const timing = {
  sleep: (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms)),
};

async function get(path: string, query: Record<string, string>, key?: string) {
  const url = new URL(API_BASE_URL + path);
  url.search = new URLSearchParams(query).toString();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (key) headers['Authorization'] = 'Bearer ' + key;
  const response = await fetch(url, {
    method: 'GET',
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers),
    body: parseBody(await response.text()),
  };
}

export async function getSample(
  query: Record<string, string>,
): Promise<unknown> {
  const response = await get('/v1/demo/jobs', query);
  if (response.status === 400 || response.status === 410) {
    throw new TheJobsApiError(
      'Check the filters and start again without a cursor. The sample resets at midnight UTC.',
      response.status,
    );
  }
  if (response.status !== 200) {
    throw new TheJobsApiError(
      `Sample jobs unavailable (HTTP ${response.status}).`,
      response.status,
    );
  }
  return response.body;
}

export async function apiGet<T>(params: {
  apiKey: string;
  path: string;
  query?: Record<string, string>;
  retry?: RetryPolicy;
}): Promise<ApiResult<T>> {
  const { apiKey, path, query = {}, retry = ACTION_RETRY } = params;
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (key === '') {
    throw new TheJobsApiError(
      `The Jobs API key is missing. Create one at ${LINKS.keys} and add it to the connection.`,
      401,
    );
  }

  for (let attempt = 0; ; attempt++) {
    const attemptsLeft = retry.retries - attempt;
    let response: { status: number; headers?: unknown; body: unknown };
    try {
      response = await get(path, query, key);
    } catch {
      // Timeout or connection failure. The caught error can hold the key: drop it.
      if (attemptsLeft > 0) {
        await timing.sleep(backoffMs(attempt, retry));
        continue;
      }
      throw new TheJobsApiError(
        `The Jobs API could not be reached (no answer within ${REQUEST_TIMEOUT_MS / 1000} seconds, or the connection failed). Try again shortly.`,
        0,
      );
    }

    const { status } = response;
    const headers = normalizeHeaders(response.headers);
    if (status >= 200 && status < 300) {
      return { body: response.body as T, usage: readUsage(headers) };
    }

    const problem = readProblem(response.body);
    const retryAfterMs = readRetryAfterMs(headers['retry-after']);
    const rateLimited = status === 429 && problem.quotaExceeded === null;
    const temporary = status === 502 || status === 503 || status === 504;

    if ((rateLimited || temporary) && attemptsLeft > 0) {
      const waitMs = retryAfterMs ?? backoffMs(attempt, retry);
      if (waitMs <= retry.maxWaitMs) {
        await timing.sleep(waitMs);
        continue;
      }
    }
    throw new TheJobsApiError(
      redact(describeFailure(status, problem, retryAfterMs), key),
      status,
      problem.quotaExceeded,
    );
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof TheJobsApiError) {
    return error.message;
  }
  return 'The Jobs API request failed unexpectedly.';
}

type Problem = {
  detail: string | null;
  quotaExceeded: string | null;
  billingUrl: string | null;
};

function describeFailure(
  status: number,
  problem: Problem,
  retryAfterMs: number | null,
): string {
  const said = problem.detail ? ` The API said: ${problem.detail}` : '';
  const billing = problem.billingUrl ?? LINKS.billing;
  switch (status) {
    case 400:
      return `The Jobs API did not accept a search value (400).${said} Parameters are described at ${LINKS.docsJobs}`;
    case 401:
      return `The Jobs API rejected the API key (401). Check the key or create a new one at ${LINKS.keys}`;
    case 402:
      return `The Jobs API free trial has ended and no plan is active (402). Choose a plan at ${billing} (prices: ${LINKS.pricing})`;
    case 403:
      return `The Jobs API plan does not include this country, or access is suspended (403).${said} Plans: ${billing}`;
    case 404:
      return `The Jobs API has nothing at this address (404).${said}`;
    case 429:
      if (problem.quotaExceeded !== null) {
        return `The Jobs API plan's ${problem.quotaExceeded} allowance for this period is used up (429). It resets with the next period, or choose a larger plan at ${billing}`;
      }
      return `The Jobs API rate limit was reached (429)${
        retryAfterMs === null
          ? ''
          : `; it asked to wait ${Math.ceil(retryAfterMs / 1000)} seconds`
      }. Run fewer searches at once and try again. Limits: ${LINKS.docsErrors}`;
    case 502:
    case 503:
    case 504:
      return `The Jobs API is temporarily unavailable (${status}).${said} Try again shortly; failed requests like this one are not counted.`;
    default:
      return `The Jobs API answered with an unexpected status (${status}).${said} See ${LINKS.docsErrors}`;
  }
}

function readProblem(rawBody: unknown): Problem {
  const body = parseBody(rawBody);
  if (!isRecord(body)) {
    return { detail: null, quotaExceeded: null, billingUrl: null };
  }
  const billingUrl = body['billing_url'];
  return {
    detail: cleanText(body['detail']) ?? cleanText(body['error']),
    quotaExceeded: cleanText(body['quota_exceeded'], 20),
    billingUrl:
      typeof billingUrl === 'string' &&
      billingUrl.startsWith('https://thejobsapi.com/')
        ? billingUrl
        : null,
  };
}

function parseBody(body: unknown): unknown {
  if (typeof body !== 'string') {
    return body;
  }
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
}

function cleanText(value: unknown, maxLength = 300): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const text = value.replace(/\s+/g, ' ').trim();
  if (text === '') {
    return null;
  }
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

// In case a server ever echoes the key back.
function redact(message: string, apiKey: string): string {
  return apiKey.length >= 8 ? message.split(apiKey).join('[API key]') : message;
}

function backoffMs(attempt: number, retry: RetryPolicy): number {
  return Math.min(1000 * 2 ** attempt, retry.maxWaitMs);
}

function readRetryAfterMs(value: unknown): number | null {
  const text = Array.isArray(value) ? value[0] : value;
  if (typeof text !== 'string' && typeof text !== 'number') {
    return null;
  }
  const seconds = Number(text);
  if (Number.isFinite(seconds) && String(text).trim() !== '') {
    return Math.max(0, Math.ceil(seconds * 1000));
  }
  const date = Date.parse(String(text));
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function normalizeHeaders(headers: unknown): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  if (isRecord(headers)) {
    for (const [name, value] of Object.entries(headers)) {
      normalized[name.toLowerCase()] = value;
    }
  }
  return normalized;
}

function readUsage(headers: Record<string, unknown>): Usage {
  return {
    plan: headerText(headers['x-plan']),
    period_end: headerText(headers['x-period-end']),
    jobs_remaining: headerNumber(headers['x-jobs-remaining']),
    requests_remaining: headerNumber(headers['x-requests-remaining']),
  };
}

function headerText(value: unknown): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && first.trim() !== '' ? first.trim() : null;
}

function headerNumber(value: unknown): number | null {
  const text = headerText(value);
  if (text === null) {
    return null;
  }
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
