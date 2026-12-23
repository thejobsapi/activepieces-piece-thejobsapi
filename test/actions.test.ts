import { describe, expect, it } from 'vitest';
import { getJobAction } from '../src/lib/actions/get-job';
import {
  SEARCH_MAX_REQUESTS,
  searchJobsAction,
} from '../src/lib/actions/search-jobs';
import { theJobsApiAuth } from '../src/lib/auth';
import { TheJobsApiError } from '../src/lib/common/client';
import { AUTH, FAKE_KEY, job, page, problem, stubApi } from './helpers';

const search = (propsValue: Record<string, unknown> = {}) =>
  searchJobsAction.run({
    auth: AUTH,
    propsValue: { country: 'US', ...propsValue },
  } as never) as Promise<{
    jobs: Array<{ id: number | string }>;
    count: number;
    next_cursor: string | null;
    requests_made: number;
    skipped_records: number;
    usage: Record<string, unknown>;
  }>;

const getJob = (propsValue: Record<string, unknown>) =>
  getJobAction.run({ auth: AUTH, propsValue } as never);

describe('Search Jobs: the request', () => {
  it('asks for 25 jobs in the United States by default, with no other filter', async () => {
    const api = stubApi([page([])]);
    await searchJobsAction.run({ auth: AUTH, propsValue: {} } as never);
    expect(api.requests[0].url).toBe('https://api.thejobsapi.com/v1/jobs');
    expect(api.requests[0].queryParams).toEqual({ country: 'US', limit: '25' });
  });

  it('maps every filter to its parameter', async () => {
    const api = stubApi([page([])]);
    await search({
      country: 'CA',
      q: '  "software engineer" OR developer ',
      title: '-senior',
      city: 'Toronto, ON',
      regions: 'ON, BC ,',
      remote: 'true',
      has_salary: 'false',
      employment_types: ['FULL_TIME', 'CONTRACTOR'],
      sources: 'workday, greenhouse',
      description: 'text',
      include_organization: true,
      window: '24h',
      max_results: 40,
      cursor: ' 1834 ',
    });
    expect(api.requests[0].queryParams).toEqual({
      country: 'CA',
      q: '"software engineer" OR developer',
      title: '-senior',
      city: 'Toronto, ON',
      province: 'ON,BC',
      remote: 'true',
      has_salary: 'false',
      employment_type: 'FULL_TIME,CONTRACTOR',
      source: 'workday,greenhouse',
      description: 'text',
      include_organization: 'true',
      window: '24h',
      limit: '40',
      cursor: '1834',
    });
  });

  it.each([
    ['US', 'state'],
    ['CA', 'province'],
    ['GB', 'region'],
    ['AU', 'region'],
    ['DE', 'region'],
  ])('sends regions of %s as %s', async (country, parameter) => {
    const api = stubApi([page([])]);
    await search({ country, regions: 'A,B' });
    expect(api.requests[0].queryParams[parameter]).toBe('A,B');
  });

  it('leaves out "any", empty and unknown values', async () => {
    const api = stubApi([page([])]);
    await search({
      q: '   ',
      title: null,
      remote: 'any',
      has_salary: undefined,
      employment_types: [],
      sources: ' , ',
      description: 'none',
      include_organization: false,
      window: 'any',
      cursor: '',
    });
    expect(api.requests[0].queryParams).toEqual({ country: 'US', limit: '25' });

    const odd = stubApi([page([])]);
    await search({ description: 'markdown', window: '2w', remote: 'maybe' });
    expect(odd.requests[0].queryParams).toEqual({ country: 'US', limit: '25' });
  });

  it('accepts UK and lower case for the country', async () => {
    const api = stubApi([page([]), page([])]);
    await search({ country: 'uk' });
    await search({ country: ' de ' });
    expect(api.requests[0].queryParams['country']).toBe('GB');
    expect(api.requests[1].queryParams['country']).toBe('DE');
  });

  it('refuses a country the API does not cover, before any request', async () => {
    const api = stubApi([]);
    await expect(search({ country: 'FR' })).rejects.toThrow(
      /does not cover the country "FR".*US, CA, GB, AU and DE.*thejobsapi\.com\/docs\/jobs/,
    );
    expect(api.requests).toHaveLength(0);
  });

  it.each([0, -1, 1001, 2.5, 'ten', Number.NaN])(
    'refuses Max Results of %s before any request',
    async (value) => {
      const api = stubApi([]);
      await expect(search({ max_results: value })).rejects.toThrow(
        'Max Results must be a whole number from 1 to 1000.',
      );
      expect(api.requests).toHaveLength(0);
    },
  );
});

describe('Search Jobs: pages, bounds and records', () => {
  it('returns the jobs with a count, the cursor and plan usage', async () => {
    stubApi([
      page([job(1), job(2)], null, {
        'x-plan': 'trial',
        'x-jobs-remaining': '9998',
        'x-requests-remaining': '9999',
      }),
    ]);
    const result = await search();
    expect(result.jobs.map((j) => j.id)).toEqual([1, 2]);
    expect(result).toMatchObject({
      count: 2,
      next_cursor: null,
      requests_made: 1,
      skipped_records: 0,
      usage: { plan: 'trial', jobs_remaining: 9998, requests_remaining: 9999 },
    });
  });

  it('follows the cursor and asks only for the jobs still needed', async () => {
    const api = stubApi([
      page([job(1), job(2)], 'c1'),
      page([job(3)], 'c2'),
      page([job(4), job(5)], 'c3'),
    ]);
    const result = await search({ max_results: 5 });
    expect(result.jobs.map((j) => j.id)).toEqual([1, 2, 3, 4, 5]);
    expect(api.requests.map((r) => r.queryParams['limit'])).toEqual([
      '5',
      '3',
      '2',
    ]);
    expect(api.requests.map((r) => r.queryParams['cursor'])).toEqual([
      undefined,
      'c1',
      'c2',
    ]);
    // Enough jobs: it stops, and hands back the cursor to continue from.
    expect(result.next_cursor).toBe('c3');
    expect(api.remaining()).toBe(0);
  });

  it('keeps going through short and empty pages until the cursor is null', async () => {
    const api = stubApi([
      page([], 'c1'),
      page([job(1)], 'c2'),
      page([], 'c3'),
      page([job(2)], null),
    ]);
    const result = await search({ max_results: 10 });
    expect(result.jobs.map((j) => j.id)).toEqual([1, 2]);
    expect(result.next_cursor).toBeNull();
    expect(api.requests).toHaveLength(4);
  });

  it(`stops after ${SEARCH_MAX_REQUESTS} requests and returns the cursor to resume`, async () => {
    const api = stubApi(
      Array.from({ length: SEARCH_MAX_REQUESTS + 5 }, (_, i) =>
        page([], `c${i}`),
      ),
    );
    const result = await search({ max_results: 1000 });
    expect(api.requests).toHaveLength(SEARCH_MAX_REQUESTS);
    expect(result.requests_made).toBe(SEARCH_MAX_REQUESTS);
    expect(result.count).toBe(0);
    expect(result.next_cursor).toBe(`c${SEARCH_MAX_REQUESTS - 1}`);
  });

  it('stops when the API hands back a cursor it already used', async () => {
    const api = stubApi([
      page([job(1)], 'same'),
      page([job(2)], 'same'),
      page([job(3)], 'same'),
    ]);
    const result = await search({ max_results: 50 });
    expect(api.requests).toHaveLength(2);
    expect(result.next_cursor).toBeNull();
  });

  it('drops a job that appears twice', async () => {
    stubApi([
      page([job(1), job(2), job(1)], 'c1'),
      page([job(2), job(3)], null),
    ]);
    const result = await search({ max_results: 10 });
    expect(result.jobs.map((j) => j.id)).toEqual([1, 2, 3]);
  });

  it('skips broken records without losing the rest of the page', async () => {
    stubApi([
      page([
        job(1),
        null,
        'not a job',
        { title: 'No id' },
        job(0),
        job(-4),
        job(1.5),
        job('abc'),
        ['array'],
        job('22'),
        job(3),
      ]),
    ]);
    const result = await search();
    expect(result.jobs.map((j) => j.id)).toEqual([1, '22', 3]);
    expect(result.skipped_records).toBe(8);
  });

  it.each([
    [{ status: 200, body: { next_cursor: null } }],
    [{ status: 200, body: { jobs: 'none' } }],
    [{ status: 200, body: [] }],
    [{ status: 200, body: '<html></html>' }],
    [{ status: 200, body: null }],
  ])('fails clearly on an answer without a list of jobs', async (response) => {
    stubApi([response]);
    await expect(search()).rejects.toThrow('answer without a list of jobs');
  });

  it('fails the whole run when a later page fails, rather than returning half', async () => {
    stubApi([page([job(1)], 'c1'), problem(402)]);
    await expect(search({ max_results: 10 })).rejects.toThrow(
      'free trial has ended',
    );
  });
});

describe('Get Job', () => {
  it('fetches /v1/jobs/{id} and returns the job unchanged', async () => {
    const full = job(42, { description_text: 'Lift, stack and count.' });
    const api = stubApi([{ status: 200, body: full }]);
    expect(await getJob({ job_id: 42 })).toEqual(full);
    expect(api.requests[0].url).toBe('https://api.thejobsapi.com/v1/jobs/42');
    expect(api.requests[0].queryParams).toEqual({});
  });

  it('adds the employer profile on request and accepts the id as text', async () => {
    const api = stubApi([{ status: 200, body: job(42) }]);
    await getJob({ job_id: ' 42 ', include_organization: true });
    expect(api.requests[0].url).toBe('https://api.thejobsapi.com/v1/jobs/42');
    expect(api.requests[0].queryParams).toEqual({
      include_organization: 'true',
    });
  });

  it.each([
    undefined,
    null,
    '',
    0,
    -3,
    1.5,
    'abc',
    '12/../stats',
    '12?x=1',
    '1e3',
    Number.MAX_SAFE_INTEGER + 2,
    {},
  ])('refuses the Job ID %s before any request', async (value) => {
    const api = stubApi([]);
    await expect(getJob({ job_id: value })).rejects.toBeInstanceOf(
      TheJobsApiError,
    );
    expect(api.requests).toHaveLength(0);
  });

  it('says which job is missing on a 404', async () => {
    stubApi([problem(404)]);
    await expect(getJob({ job_id: 7 })).rejects.toThrow(
      'The Jobs API has no job with ID 7 (404).',
    );
  });
});

describe('API key check', () => {
  const validate = (auth: string) =>
    (
      theJobsApiAuth as unknown as {
        validate: (p: {
          auth: string;
        }) => Promise<{ valid: boolean; error?: string }>;
      }
    ).validate({ auth });

  it('accepts a key with one request that returns no job records', async () => {
    const api = stubApi([{ status: 200, body: { generated_at: 'now' } }]);
    expect(await validate(FAKE_KEY)).toEqual({ valid: true });
    expect(api.requests).toHaveLength(1);
    expect(api.requests[0].url).toBe('https://api.thejobsapi.com/v1/stats');
  });

  it.each([
    [401, 'rejected the API key'],
    [402, 'free trial has ended'],
    [503, 'temporarily unavailable'],
  ])(
    'rejects on a %i with the reason, without retrying',
    async (status, text) => {
      const api = stubApi([problem(status)]);
      const result = await validate(FAKE_KEY);
      expect(result.valid).toBe(false);
      expect(result.error).toContain(text);
      expect(result.error).not.toContain(FAKE_KEY);
      expect(api.requests).toHaveLength(1);
    },
  );

  it('rejects an empty key and an unreachable API without throwing', async () => {
    stubApi([]);
    expect((await validate('')).valid).toBe(false);
    stubApi([{ networkError: true }]);
    const result = await validate(FAKE_KEY);
    expect(result).toEqual({
      valid: false,
      error: expect.stringContaining('could not be reached'),
    });
    expect(result.error).not.toContain(FAKE_KEY);
  });
});
