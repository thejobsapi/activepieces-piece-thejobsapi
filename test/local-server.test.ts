import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

// These tests use the real HTTP client against a server on 127.0.0.1 that
// imitates the API. Nothing leaves this machine and no real key exists.
const target = vi.hoisted(() => ({ baseUrl: '' }));
vi.mock('../src/lib/common/constants', async (original) => ({
  ...(await original<typeof import('../src/lib/common/constants')>()),
  get API_BASE_URL() {
    return target.baseUrl;
  },
  REQUEST_TIMEOUT_MS: 400,
}));

import { sampleJobsAction } from '../src/lib/actions/sample-jobs';
import { searchJobsAction } from '../src/lib/actions/search-jobs';
import {
  NO_RETRY,
  TheJobsApiError,
  apiGet,
  timing,
} from '../src/lib/common/client';
import { AUTH, FAKE_KEY, everythingIn, job } from './helpers';

type Reply = {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
  hang?: boolean;
};

let server: Server;
let replies: Reply[] = [];
const received: Array<{
  url: string;
  method: string;
  headers: IncomingMessage['headers'];
}> = [];
const errorLog = vi.spyOn(console, 'error');

beforeAll(async () => {
  server = createServer((request, response) => {
    received.push({
      url: request.url ?? '',
      method: request.method ?? '',
      headers: request.headers,
    });
    const reply = replies.shift() ?? {
      status: 500,
      body: { detail: 'No reply prepared' },
    };
    if (reply.hang) {
      return; // never answers; the client must time out
    }
    const isProblem = reply.status >= 400;
    response.writeHead(reply.status, {
      'content-type': isProblem
        ? 'application/problem+json'
        : 'application/json',
      ...reply.headers,
    });
    response.end(
      typeof reply.body === 'string'
        ? reply.body
        : JSON.stringify(reply.body ?? {}),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  target.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  replies = [];
  received.length = 0;
  errorLog.mockClear();
  vi.spyOn(timing, 'sleep').mockResolvedValue();
});

const problem = (status: number, extra: Record<string, unknown> = {}) => ({
  type: `https://httpproblems.com/http-status/${status}`,
  title: 'Problem',
  status,
  detail: `Detail for ${status}.`,
  instance: '/v1/jobs',
  ...extra,
});

describe('over real HTTP, against a local imitation of the API', () => {
  it('does not send credentials or change TLS settings for a sample request', async () => {
    const tls = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    replies = [
      {
        status: 200,
        body: { jobs: [], sample: { country: 'US', size: 500, matched: 0 } },
      },
    ];
    await sampleJobsAction.run({
      auth: AUTH,
      propsValue: { title: 'test' },
    } as never);
    expect(received).toHaveLength(1);
    expect(received[0].headers.authorization).toBeUndefined();
    expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBe(tls);
  });

  it('does not follow redirects with account credentials', async () => {
    replies = [
      { status: 302, headers: { Location: target.baseUrl + '/other' } },
    ];
    await expect(
      apiGet({ apiKey: FAKE_KEY, path: '/v1/jobs', retry: NO_RETRY }),
    ).rejects.toThrow();
    expect(received).toHaveLength(1);
  });

  it('sends the key in the Authorization header and the filters in the query string', async () => {
    replies = [
      {
        status: 200,
        body: { jobs: [job(1), job(2)], next_cursor: null },
        headers: {
          'X-Plan': 'trial',
          'X-Jobs-Remaining': '9998',
          'X-Requests-Remaining': '9999',
        },
      },
    ];
    const result = (await searchJobsAction.run({
      auth: AUTH,
      propsValue: {
        country: 'CA',
        q: '"software engineer" OR dev',
        regions: 'ON,QC',
        remote: 'true',
        max_results: 2,
      },
    } as never)) as { count: number; usage: Record<string, unknown> };

    expect(result.count).toBe(2);
    expect(result.usage).toMatchObject({
      plan: 'trial',
      jobs_remaining: 9998,
      requests_remaining: 9999,
    });
    expect(received).toHaveLength(1);
    expect(received[0].method).toBe('GET');
    expect(received[0].headers.authorization).toBe(`Bearer ${FAKE_KEY}`);
    expect(received[0].headers.accept).toContain('application/json');
    const url = new URL(received[0].url, target.baseUrl);
    expect(url.pathname).toBe('/v1/jobs');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      country: 'CA',
      q: '"software engineer" OR dev',
      province: 'ON,QC',
      remote: 'true',
      limit: '2',
    });
    // The key travels in the header only.
    expect(received[0].url).not.toContain(FAKE_KEY);
  });

  it('reads a problem+json error and never logs or throws the key', async () => {
    replies = [
      {
        status: 403,
        body: problem(403, {
          billing_url: 'https://thejobsapi.com/dashboard/billing',
        }),
      },
    ];
    const error = await apiGet({ apiKey: FAKE_KEY, path: '/v1/jobs' }).catch(
      (e) => e,
    );
    expect(error).toBeInstanceOf(TheJobsApiError);
    expect(error.status).toBe(403);
    expect(error.message).toContain('The API said: Detail for 403.');
    expect(everythingIn(error)).not.toContain(FAKE_KEY);
    expect(errorLog).not.toHaveBeenCalled();
  });

  it('honours a real Retry-After header', async () => {
    replies = [
      { status: 429, body: problem(429), headers: { 'Retry-After': '3' } },
      { status: 200, body: { jobs: [], next_cursor: null } },
    ];
    await apiGet({ apiKey: FAKE_KEY, path: '/v1/jobs' });
    expect(timing.sleep).toHaveBeenCalledExactlyOnceWith(3000);
    expect(received).toHaveLength(2);
  });

  it('times out on a server that never answers, without leaking the key', async () => {
    replies = [{ status: 0, hang: true }];
    const error = await apiGet({
      apiKey: FAKE_KEY,
      path: '/v1/jobs',
      retry: NO_RETRY,
    }).catch((e) => e);
    expect(error).toBeInstanceOf(TheJobsApiError);
    expect(error.status).toBe(0);
    expect(error.message).toContain('could not be reached');
    expect(everythingIn(error)).not.toContain(FAKE_KEY);
    // The framework's client logs its own failure line; it must not hold the key.
    expect(
      JSON.stringify(errorLog.mock.calls.map((call) => call.map(String))),
    ).not.toContain(FAKE_KEY);
  });
});
