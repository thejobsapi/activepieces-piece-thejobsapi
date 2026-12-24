import { describe, expect, it } from 'vitest';
import {
  ACTION_RETRY,
  NO_RETRY,
  TheJobsApiError,
  apiGet,
} from '../src/lib/common/client';
import { FAKE_KEY, everythingIn, problem, stubApi } from './helpers';

const call = (retry = ACTION_RETRY) =>
  apiGet({
    apiKey: FAKE_KEY,
    path: '/v1/jobs',
    query: { country: 'CA' },
    retry,
  });

async function failure(promise: Promise<unknown>): Promise<TheJobsApiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(TheJobsApiError);
    return error as TheJobsApiError;
  }
  throw new Error('Expected the call to fail');
}

describe('request', () => {
  it('sends a GET to the production API with the key as a bearer token only', async () => {
    const api = stubApi([{ status: 200, body: { ok: true } }]);
    const result = await call();
    expect(result.body).toEqual({ ok: true });
    expect(api.requests).toHaveLength(1);
    const [request] = api.requests;
    expect(request.method).toBe('GET');
    expect(request.url).toBe('https://api.thejobsapi.com/v1/jobs');
    expect(request.queryParams).toEqual({ country: 'CA' });
    expect(request.headers).toEqual({
      accept: 'application/json',
      authorization: 'Bearer ' + FAKE_KEY,
    });
    expect(request.signal).toBeInstanceOf(AbortSignal);
    expect(request.redirect).toBe('error');
    expect(JSON.stringify({ ...request, headers: undefined })).not.toContain(
      FAKE_KEY,
    );
  });

  it('trims the key and refuses an empty one before any request', async () => {
    const api = stubApi([{ status: 200, body: {} }]);
    await apiGet({ apiKey: `  ${FAKE_KEY}\n`, path: '/v1/stats' });
    expect(api.requests[0].headers?.authorization).toBe('Bearer ' + FAKE_KEY);

    const empty = stubApi([]);
    const error = await failure(apiGet({ apiKey: '   ', path: '/v1/stats' }));
    expect(error.status).toBe(401);
    expect(error.message).toContain('https://thejobsapi.com/dashboard/keys');
    expect(empty.requests).toHaveLength(0);
  });

  it('reads plan usage from the answer headers, whatever their case', async () => {
    stubApi([
      {
        status: 200,
        body: {},
        headers: {
          'X-Plan': 'starter_10k',
          'x-period-end': '2027-01-01T00:00:00.000Z',
          'x-jobs-remaining': '9990',
          'X-Requests-Remaining': '4999',
        },
      },
    ]);
    expect((await call()).usage).toEqual({
      plan: 'starter_10k',
      period_end: '2027-01-01T00:00:00.000Z',
      jobs_remaining: 9990,
      requests_remaining: 4999,
    });
  });
});

describe('errors', () => {
  it.each([
    [400, 'did not accept a search value', 'https://thejobsapi.com/docs/jobs'],
    [401, 'rejected the API key', 'https://thejobsapi.com/dashboard/keys'],
    [402, 'free trial has ended', 'https://thejobsapi.com/pricing'],
    [
      403,
      'does not include this country',
      'https://thejobsapi.com/dashboard/billing',
    ],
    [404, 'nothing at this address', ''],
    [500, 'unexpected status (500)', 'https://thejobsapi.com/docs/errors'],
  ])('explains a %i without retrying', async (status, text, link) => {
    const api = stubApi([problem(status)]);
    const error = await failure(call());
    expect(error.status).toBe(status);
    expect(error.message).toContain(text);
    expect(error.message).toContain(link);
    expect(api.requests).toHaveLength(1);
    expect(api.sleeps).toEqual([]);
  });

  it("passes on the API's own explanation of a bad parameter", async () => {
    stubApi([problem(400, { detail: 'Unknown region in "Austin, XX".' })]);
    const error = await failure(call());
    expect(error.message).toContain(
      'The API said: Unknown region in "Austin, XX".',
    );
  });

  it('uses billing_url only when it points at thejobsapi.com', async () => {
    stubApi([
      problem(402, {
        billing_url: 'https://thejobsapi.com/dashboard/billing?x=1',
      }),
    ]);
    expect((await failure(call())).message).toContain(
      'https://thejobsapi.com/dashboard/billing?x=1',
    );
    stubApi([problem(402, { billing_url: 'https://evil.example/pay' })]);
    const error = await failure(call());
    expect(error.message).not.toContain('evil.example');
    expect(error.message).toContain('https://thejobsapi.com/dashboard/billing');
  });

  it('does not retry a 429 that means the allowance is used up', async () => {
    const api = stubApi([
      problem(429, { quota_exceeded: 'job' }, { 'retry-after': '1' }),
    ]);
    const error = await failure(call());
    expect(error.status).toBe(429);
    expect(error.quotaExceeded).toBe('job');
    expect(error.message).toContain('job allowance for this period is used up');
    expect(api.requests).toHaveLength(1);
    expect(api.sleeps).toEqual([]);
  });

  it('waits for Retry-After on a rate limit, then succeeds', async () => {
    const api = stubApi([
      problem(429, {}, { 'Retry-After': '7' }),
      { status: 200, body: { ok: true } },
    ]);
    expect((await call()).body).toEqual({ ok: true });
    expect(api.sleeps).toEqual([7000]);
  });

  it('gives up on a rate limit after the allowed retries', async () => {
    const api = stubApi([
      problem(429, {}, { 'retry-after': '2' }),
      problem(429, {}, { 'retry-after': '2' }),
      problem(429, {}, { 'retry-after': '2' }),
    ]);
    const error = await failure(call());
    expect(error.status).toBe(429);
    expect(error.quotaExceeded).toBeNull();
    expect(error.message).toContain('rate limit was reached');
    expect(error.message).toContain('wait 2 seconds');
    expect(api.requests).toHaveLength(3);
    expect(api.sleeps).toEqual([2000, 2000]);
  });

  it('fails at once when Retry-After is longer than it may wait', async () => {
    const api = stubApi([problem(429, {}, { 'retry-after': '120' })]);
    const error = await failure(call());
    expect(error.message).toContain('wait 120 seconds');
    expect(api.requests).toHaveLength(1);
    expect(api.sleeps).toEqual([]);
  });

  it.each([502, 503, 504])(
    'retries a %i twice, then explains it',
    async (status) => {
      const api = stubApi([problem(status), problem(status), problem(status)]);
      const error = await failure(call());
      expect(error.status).toBe(status);
      expect(error.message).toContain('temporarily unavailable');
      expect(api.requests).toHaveLength(3);
      expect(api.sleeps).toEqual([1000, 2000]);
    },
  );

  it('retries a dropped connection, then says the API could not be reached', async () => {
    const api = stubApi([
      { networkError: true },
      { networkError: true },
      { networkError: true },
    ]);
    const error = await failure(call());
    expect(error.status).toBe(0);
    expect(error.message).toContain('could not be reached');
    expect(api.requests).toHaveLength(3);
  });

  it('copes with an error body that is not JSON, or is very long', async () => {
    stubApi([{ status: 502, body: '<html>Bad gateway</html>' }]);
    expect((await failure(call(NO_RETRY))).message).toContain('(502)');

    stubApi([problem(400, { detail: 'x'.repeat(5000) })]);
    expect((await failure(call())).message.length).toBeLessThan(600);

    stubApi([{ status: 401, body: { error: 'Invalid API key' } }]);
    expect((await failure(call())).status).toBe(401);
  });
});

describe('key safety', () => {
  it('never puts the key in an error, even when the server echoes it', async () => {
    stubApi([problem(400, { detail: `Bad key ${FAKE_KEY} in request` })]);
    const echoed = await failure(call());
    expect(everythingIn(echoed)).not.toContain(FAKE_KEY);
    expect(echoed.message).toContain('[API key]');

    for (const status of [401, 402, 403, 404, 429, 500, 503]) {
      stubApi([problem(status)]);
      expect(everythingIn(await failure(call(NO_RETRY)))).not.toContain(
        FAKE_KEY,
      );
    }
  });

  it('leaves the message readable when the value given as a key is a few characters', async () => {
    stubApi([problem(401)]);
    const error = await failure(
      apiGet({ apiKey: 'a', path: '/v1/stats', retry: NO_RETRY }),
    );
    expect(error.message).toContain('rejected the API key (401)');
    expect(error.message).not.toContain('[API key]');
  });

  it('drops a client failure that carries the Authorization header', async () => {
    stubApi([{ networkError: true }]);
    const error = await failure(call(NO_RETRY));
    expect(everythingIn(error)).not.toContain(FAKE_KEY);
    expect((error as { cause?: unknown }).cause).toBeUndefined();
  });
});
