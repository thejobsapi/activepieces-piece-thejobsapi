import { describe, expect, it } from 'vitest';
import { sampleJobsAction } from '../src/lib/actions/sample-jobs';
import { AUTH, job, stubApi } from './helpers';

const run = (propsValue: Record<string, unknown> = {}) =>
  sampleJobsAction.run({ auth: AUTH, propsValue } as never);

describe('free sample', () => {
  it('keeps a saved connection off the request and preserves the cursor and sample metadata', async () => {
    const body = {
      jobs: [job(42, { country: 'US' })],
      sample: { country: 'US', size: 42, matched: 2 },
      next_cursor: 'b+c',
    };
    const { requests } = stubApi([{ status: 200, body }]);
    expect(
      await run({ title: ' Engineer ', city: ' Houston, TX ', cursor: 'a+b' }),
    ).toEqual({
      ...body,
      count: 1,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('https://api.thejobsapi.com/v1/demo/jobs');
    expect(requests[0].queryParams).toEqual({
      limit: '5',
      title: 'Engineer',
      city: 'Houston, TX',
      cursor: 'a+b',
    });

    expect(requests[0].headers).toEqual({ accept: 'application/json' });
    expect(requests[0].redirect).toBe('error');
  });
  it('rejects invalid page sizes before a request', async () => {
    const { requests } = stubApi([]);
    await expect(run({ limit: 101 })).rejects.toThrow();
    expect(requests).toHaveLength(0);
  });
  it('rejects a page without sample metadata', async () => {
    stubApi([{ status: 200, body: { jobs: [] } }]);
    await expect(run()).rejects.toThrow('sample jobs');
  });
});
