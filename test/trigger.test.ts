import { isValidCron } from 'cron-validator';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TheJobsApiError } from '../src/lib/common/client';
import {
  CHECK_INTERVALS,
  CHECK_MAX_REQUESTS,
  CheckInterval,
  SEEN_IDS_KEPT,
  STATE_KEY,
  TriggerState,
  clock,
  cronFor,
  newJobTrigger,
  windowFor,
} from '../src/lib/triggers/new-job';
import {
  AUTH,
  FAKE_KEY,
  everythingIn,
  job,
  memoryStore,
  page,
  problem,
  stubApi,
} from './helpers';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = Date.parse('2026-12-10T12:00:00.000Z');
const at = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();

/** A flow with the trigger, a store and a clock the test moves by hand. */
function flow(propsValue: Record<string, unknown> = {}) {
  const memory = memoryStore();
  const schedules: Array<{ cronExpression: string; timezone?: string }> = [];
  let now = T0;
  vi.spyOn(clock, 'now').mockImplementation(() => now);
  vi.spyOn(clock, 'random').mockReturnValue(0.62);
  const context = (extra: Record<string, unknown> = {}) =>
    ({
      auth: AUTH,
      propsValue: {
        country: 'US',
        check_interval: '1h',
        max_new_jobs: 10,
        ...propsValue,
      },
      store: memory.store,
      setSchedule: (schedule: { cronExpression: string; timezone?: string }) =>
        schedules.push(schedule),
      ...extra,
    }) as never;
  return {
    schedules,
    state: () => memory.data.get(STATE_KEY) as TriggerState | undefined,
    setState: (state: TriggerState) => memory.data.set(STATE_KEY, state),
    advance: (ms: number) => {
      now += ms;
    },
    enable: (extra?: Record<string, unknown>) =>
      newJobTrigger.onEnable(context(extra)),
    disable: () => newJobTrigger.onDisable(context()),
    run: () =>
      newJobTrigger.run(context()) as Promise<Array<{ id: number | string }>>,
    test: () =>
      newJobTrigger.test(context()) as Promise<Array<{ id: number | string }>>,
  };
}

const ids = (jobs: Array<{ id: number | string }>) => jobs.map((j) => j.id);

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('New Job: turning on and off', () => {
  it('asks the API nothing when turned on, and sets the schedule', async () => {
    const api = stubApi([]);
    const f = flow();
    await f.enable();
    expect(api.requests).toHaveLength(0);
    expect(f.schedules).toEqual([
      { cronExpression: '37 * * * *', timezone: 'UTC' },
    ]);
    expect(f.state()).toEqual({
      version: 1,
      enabledAt: T0,
      lastAttemptAt: null,
      lastSuccessAt: null,
      seenIds: [],
    });
  });

  it('produces a schedule the Activepieces engine accepts, for every interval and minute', () => {
    for (const interval of Object.keys(CHECK_INTERVALS) as CheckInterval[]) {
      for (let minute = 0; minute < 60; minute++) {
        const cron = cronFor(interval, minute / 60 + 0.001);
        expect(isValidCron(cron), `${interval} ${cron}`).toBe(true);
      }
    }
    expect(cronFor('15m', 0.62)).toBe('7-59/15 * * * *');
    expect(cronFor('30m', 0.62)).toBe('7-59/30 * * * *');
    expect(cronFor('6h', 0.62)).toBe('37 */6 * * *');
    expect(cronFor('24h', 0.62)).toBe('37 0 * * *');
    expect(cronFor('1h', 1)).toBe('59 * * * *');
    expect(cronFor('1h', -1)).toBe('0 * * * *');
  });

  it('forgets everything when turned off', async () => {
    stubApi([]);
    const f = flow();
    await f.enable();
    await f.disable();
    expect(f.state()).toBeUndefined();
  });

  it('keeps what it remembers when the piece version is upgraded', async () => {
    stubApi([page([job(1, { first_seen_at: at(10 * MINUTE) })])]);
    const f = flow();
    await f.enable();
    f.advance(HOUR);
    await f.run();
    const before = f.state();
    await f.enable({ isRepublish: true });
    expect(f.state()).toEqual(before);
    expect(f.schedules).toHaveLength(2);
    // A normal re-enable starts fresh.
    await f.enable();
    expect(f.state()?.seenIds).toEqual([]);
  });
});

describe('New Job: checks', () => {
  it('sends only jobs first seen after it was turned on', async () => {
    const api = stubApi([
      page([
        job(3, { first_seen_at: at(30 * MINUTE) }),
        job(2, { first_seen_at: at(5 * MINUTE) }),
        job(1, { first_seen_at: at(-5 * MINUTE) }),
      ]),
    ]);
    const f = flow();
    await f.enable();
    f.advance(HOUR);
    expect(ids(await f.run())).toEqual([3, 2]);
    expect(api.requests).toHaveLength(1);
    expect(api.requests[0].queryParams).toEqual({
      country: 'US',
      window: '24h',
      limit: '10',
    });
    expect(f.state()).toMatchObject({
      lastAttemptAt: T0 + HOUR,
      lastSuccessAt: T0 + HOUR,
      seenIds: ['3', '2'],
    });
  });

  it('never sends the same job twice', async () => {
    stubApi([
      page([
        job(2, { first_seen_at: at(20 * MINUTE) }),
        job(1, { first_seen_at: at(10 * MINUTE) }),
      ]),
      page([
        job(3, { first_seen_at: at(70 * MINUTE) }),
        job(2, { first_seen_at: at(20 * MINUTE) }),
        job(1, { first_seen_at: at(10 * MINUTE) }),
      ]),
      page([
        job(3, { first_seen_at: at(70 * MINUTE) }),
        job(2, { first_seen_at: at(20 * MINUTE) }),
      ]),
    ]);
    const f = flow();
    await f.enable();
    f.advance(HOUR);
    expect(ids(await f.run())).toEqual([2, 1]);
    f.advance(HOUR);
    expect(ids(await f.run())).toEqual([3]);
    f.advance(HOUR);
    expect(ids(await f.run())).toEqual([]);
    expect(f.state()?.seenIds).toEqual(['2', '1', '3']);
  });

  it('treats a number id and the same id as text as one job', async () => {
    stubApi([
      page([job(5, { first_seen_at: at(MINUTE) })]),
      page([job('5', { first_seen_at: at(MINUTE) })]),
    ]);
    const f = flow();
    await f.enable();
    f.advance(HOUR);
    expect(ids(await f.run())).toEqual([5]);
    f.advance(HOUR);
    expect(ids(await f.run())).toEqual([]);
  });

  it('drops a job repeated inside one answer and skips broken records', async () => {
    stubApi([
      page([
        job(4, { first_seen_at: at(MINUTE) }),
        null,
        { title: 'No id' },
        job(4, { first_seen_at: at(MINUTE) }),
        job(3, { first_seen_at: 'not a date' }),
        job(2, { first_seen_at: undefined }),
      ]),
    ]);
    const f = flow();
    await f.enable();
    f.advance(HOUR);
    // A job without a readable first-seen time is sent rather than lost.
    expect(ids(await f.run())).toEqual([4, 3, 2]);
  });

  it('passes the search filters on every check', async () => {
    const api = stubApi([page([])]);
    const f = flow({
      country: 'CA',
      q: 'nurse',
      regions: 'ON,QC',
      remote: 'true',
      description: 'text',
    });
    await f.enable();
    f.advance(HOUR);
    await f.run();
    expect(api.requests[0].queryParams).toEqual({
      country: 'CA',
      q: 'nurse',
      province: 'ON,QC',
      remote: 'true',
      description: 'text',
      window: '24h',
      limit: '10',
    });
  });
});

describe('New Job: plan limits', () => {
  it('does not ask the API again before the chosen interval has passed', async () => {
    const api = stubApi([page([]), page([])]);
    const f = flow({ check_interval: '1h' });
    await f.enable();
    f.advance(5 * MINUTE);
    await f.run(); // the first check always runs
    for (let i = 0; i < 11; i++) {
      f.advance(5 * MINUTE); // a platform that polls every five minutes
      expect(await f.run()).toEqual([]);
    }
    expect(api.requests).toHaveLength(1);
    f.advance(5 * MINUTE);
    await f.run();
    expect(api.requests).toHaveLength(2);
  });

  it('runs a check that arrives a minute early, as schedules do', async () => {
    const api = stubApi([page([]), page([])]);
    const f = flow({ check_interval: '15m' });
    await f.enable();
    f.advance(15 * MINUTE);
    await f.run();
    f.advance(14 * MINUTE);
    await f.run();
    expect(api.requests).toHaveLength(2);
  });

  it('makes at most 744 requests in a 31-day month at the default settings', async () => {
    const checks = 31 * 24 * 12; // polled every five minutes for a month
    const api = stubApi(Array.from({ length: 800 }, () => page([])));
    const f = flow();
    await f.enable();
    for (let i = 0; i < checks; i++) {
      f.advance(5 * MINUTE);
      await f.run();
    }
    expect(api.requests.length).toBe(744);
  });

  it('asks for no more jobs than Max New Jobs Per Check', async () => {
    const api = stubApi([
      page(
        [
          job(9, { first_seen_at: at(50 * MINUTE) }),
          job(8, { first_seen_at: at(40 * MINUTE) }),
        ],
        'c1',
      ),
      page([job(7, { first_seen_at: at(30 * MINUTE) })], 'c2'),
    ]);
    const f = flow({ max_new_jobs: 3 });
    await f.enable();
    f.advance(HOUR);
    expect(ids(await f.run())).toEqual([9, 8, 7]);
    expect(api.requests.map((r) => r.queryParams['limit'])).toEqual(['3', '1']);
    expect(api.requests[1].queryParams['cursor']).toBe('c1');
    expect(api.remaining()).toBe(0);
  });

  it('stops paging at the first job it already knows', async () => {
    const api = stubApi([
      page([job(1, { first_seen_at: at(10 * MINUTE) })], null),
      page(
        [
          job(2, { first_seen_at: at(70 * MINUTE) }),
          job(1, { first_seen_at: at(10 * MINUTE) }),
        ],
        'more',
      ),
    ]);
    const f = flow();
    await f.enable();
    f.advance(HOUR);
    await f.run();
    f.advance(HOUR);
    expect(ids(await f.run())).toEqual([2]);
    expect(api.requests).toHaveLength(2);
  });

  it(`makes at most ${CHECK_MAX_REQUESTS} requests in one check, through empty pages`, async () => {
    const api = stubApi(
      Array.from({ length: 10 }, (_, i) => page([], `c${i}`)),
    );
    const f = flow();
    await f.enable();
    f.advance(HOUR);
    expect(await f.run()).toEqual([]);
    expect(api.requests).toHaveLength(CHECK_MAX_REQUESTS);
  });

  it.each([
    [0, '1h'],
    [30 * MINUTE, '1h'],
    [40 * MINUTE, '1h'],
    [41 * MINUTE, '24h'],
    [HOUR, '24h'],
    [23 * HOUR, '24h'],
    [24 * HOUR, '7d'],
    [8 * 24 * HOUR, '30d'],
    [40 * 24 * HOUR, '6m'],
    [400 * 24 * HOUR, '6m'],
    [-5 * MINUTE, '1h'],
  ])(
    'reaches back just far enough: %i ms since the last check uses %s',
    (elapsed, window) => {
      expect(windowFor(elapsed)).toBe(window);
    },
  );

  it(`remembers the last ${SEEN_IDS_KEPT} job ids and no more`, async () => {
    const f = flow({ max_new_jobs: 100 });
    stubApi([
      page(
        Array.from({ length: 100 }, (_, i) =>
          job(5000 - i, { first_seen_at: at(MINUTE) }),
        ),
      ),
    ]);
    await f.enable();
    f.setState({
      version: 1,
      enabledAt: T0,
      lastAttemptAt: null,
      lastSuccessAt: null,
      seenIds: Array.from({ length: SEEN_IDS_KEPT }, (_, i) => String(i + 1)),
    });
    f.advance(HOUR);
    expect(await f.run()).toHaveLength(100);
    const seen = f.state()?.seenIds ?? [];
    expect(seen).toHaveLength(SEEN_IDS_KEPT);
    expect(seen[seen.length - 1]).toBe('4901');
    expect(seen[0]).toBe('101');
  });

  it.each([0, 101, 2.5, 'many'])(
    'refuses Max New Jobs Per Check of %s before any request',
    async (value) => {
      const api = stubApi([]);
      const f = flow({ max_new_jobs: value });
      await f.enable();
      f.advance(HOUR);
      await expect(f.run()).rejects.toThrow(
        'Max New Jobs Per Check must be a whole number from 1 to 100.',
      );
      expect(api.requests).toHaveLength(0);
    },
  );
});

describe('New Job: failures', () => {
  it.each([
    [401, {}],
    [402, {}],
    [403, {}],
    [429, { quota_exceeded: 'job' }],
  ])(
    'fails loudly on a %i and waits a full interval before asking again',
    async (status, extra) => {
      const api = stubApi([
        problem(status, extra),
        page([job(1, { first_seen_at: at(30 * MINUTE) })]),
      ]);
      const f = flow();
      await f.enable();
      f.advance(HOUR);
      const error = await f.run().catch((e) => e);
      expect(error).toBeInstanceOf(TheJobsApiError);
      expect(error.status).toBe(status);
      expect(everythingIn(error)).not.toContain(FAKE_KEY);
      expect(api.requests).toHaveLength(1);

      f.advance(5 * MINUTE);
      expect(await f.run()).toEqual([]);
      expect(api.requests).toHaveLength(1);

      // The next real check reaches back to the last answered one, so nothing is lost.
      f.advance(55 * MINUTE);
      expect(ids(await f.run())).toEqual([1]);
      expect(api.requests[1].queryParams['window']).toBe('24h');
    },
  );

  it('sends nothing and remembers nothing when a later page fails', async () => {
    stubApi([
      page([job(9, { first_seen_at: at(50 * MINUTE) })], 'c1'),
      problem(502),
      problem(502),
      page([job(9, { first_seen_at: at(50 * MINUTE) })]),
    ]);
    const f = flow({ max_new_jobs: 5 });
    await f.enable();
    f.advance(HOUR);
    await expect(f.run()).rejects.toThrow('temporarily unavailable');
    expect(f.state()?.seenIds).toEqual([]);
    expect(f.state()?.lastSuccessAt).toBeNull();
    f.advance(HOUR);
    expect(ids(await f.run())).toEqual([9]);
  });

  it('recovers from a stored state it cannot read', async () => {
    const api = stubApi([]);
    const f = flow();
    f.setState({ version: 9 } as never);
    expect(await f.run()).toEqual([]);
    expect(api.requests).toHaveLength(0);
    expect(f.state()?.version).toBe(1);
  });

  it('checks again if the clock went backwards', async () => {
    const api = stubApi([page([]), page([])]);
    const f = flow();
    await f.enable();
    f.advance(HOUR);
    await f.run();
    f.advance(-3 * HOUR);
    await f.run();
    expect(api.requests).toHaveLength(2);
  });
});

describe('New Job: test in the builder', () => {
  it('shows up to five of the newest matching jobs with one request, and remembers nothing', async () => {
    const api = stubApi([
      page([job(1), job(2), null, job(3), job(4), job(5), job(6)]),
    ]);
    const f = flow({ q: 'driver' });
    expect(ids(await f.test())).toEqual([1, 2, 3, 4, 5]);
    expect(api.requests).toHaveLength(1);
    expect(api.requests[0].queryParams).toEqual({
      country: 'US',
      q: 'driver',
      limit: '5',
    });
    expect(f.state()).toBeUndefined();
  });
});
