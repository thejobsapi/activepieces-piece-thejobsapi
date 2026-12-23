import {
  Property,
  Store,
  StoreScope,
  TriggerStrategy,
  createTrigger,
} from '@activepieces/pieces-framework';
import { theJobsApiAuth } from '../auth';
import { TRIGGER_RETRY, isRecord } from '../common/client';
import { LINKS } from '../common/constants';
import {
  SearchFilterInput,
  buildSearchQuery,
  searchFilterProps,
} from '../common/props';
import { jobFields, sampleJob } from '../common/sample-data';
import { Job, fetchJobsPage, jobKey, readInteger } from '../common/search';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const CHECK_INTERVALS = {
  '15m': { label: 'Every 15 minutes', ms: 15 * MINUTE },
  '30m': { label: 'Every 30 minutes', ms: 30 * MINUTE },
  '1h': { label: 'Every hour', ms: HOUR },
  '6h': { label: 'Every 6 hours', ms: 6 * HOUR },
  '24h': { label: 'Once a day', ms: DAY },
} as const;

export type CheckInterval = keyof typeof CHECK_INTERVALS;
export const DEFAULT_CHECK_INTERVAL: CheckInterval = '1h';
export const DEFAULT_MAX_NEW_JOBS = 10;
export const MAX_NEW_JOBS = 100;
export const CHECK_MAX_REQUESTS = 3;
export const SEEN_IDS_KEPT = 2000;
export const STATE_KEY = 'thejobsapi_new_job_state';

const WINDOWS = [
  { value: '1h', ms: HOUR },
  { value: '24h', ms: DAY },
  { value: '7d', ms: 7 * DAY },
  { value: '30d', ms: 30 * DAY },
  { value: '6m', ms: 183 * DAY },
] as const;
// Reach back a little further, for jobs that became searchable late.
const WINDOW_OVERLAP_MS = 20 * MINUTE;
// Schedules are never exact: a check this early still runs.
const SCHEDULE_SLACK_MS = 2 * MINUTE;

export type TriggerState = {
  version: 1;
  enabledAt: number;
  lastAttemptAt: number | null;
  lastSuccessAt: number | null;
  seenIds: string[];
};

export const clock = {
  now: (): number => Date.now(),
  random: (): number => Math.random(),
};

export const newJobTrigger = createTrigger({
  auth: theJobsApiAuth,
  name: 'new_job',
  displayName: 'New Job',
  description:
    'Runs when a job matching your search is first seen. Use it for job alerts.',
  aiMetadata: {
    description:
      'Fires once for each job posting newly collected by The Jobs API that matches a saved search (one country of US, CA, GB, AU or DE, plus optional keywords, title, city, region, remote, salary and employment-type filters). Polls on the chosen schedule, de-duplicates by job id and emits at most Max New Jobs Per Check jobs per check so that plan usage stays bounded. Only jobs first seen after the trigger was turned on are emitted.',
  },
  type: TriggerStrategy.POLLING,
  props: {
    notice: Property.MarkDown({
      value: `[The Jobs API](${LINKS.home}) is a paid API with a 14-day free trial. Each check is normally one request (never more than three), and every job it returns counts toward your plan. **Every hour** with **10** jobs is about 744 requests and at most 7,440 jobs in a month; the smallest plan allows 5,000 requests and 10,000 jobs. [Plans and prices](${LINKS.pricing})`,
    }),
    ...searchFilterProps,
    check_interval: Property.StaticDropdown({
      displayName: 'Check For New Jobs',
      description:
        'How often to ask The Jobs API. Checking more often uses more of your plan.',
      required: true,
      defaultValue: DEFAULT_CHECK_INTERVAL,
      options: {
        disabled: false,
        options: Object.entries(CHECK_INTERVALS).map(([value, interval]) => ({
          label: interval.label,
          value,
        })),
      },
    }),
    max_new_jobs: Property.Number({
      displayName: 'Max New Jobs Per Check',
      description: `The most new jobs to send in one check, from 1 to ${MAX_NEW_JOBS}. When more arrive between two checks, the newest are sent first and older ones can be skipped.`,
      required: true,
      defaultValue: DEFAULT_MAX_NEW_JOBS,
    }),
  },
  sampleData: sampleJob,
  outputSchema: { fields: jobFields },

  async onEnable(context) {
    const interval = readInterval(context.propsValue.check_interval);
    context.setSchedule({
      cronExpression: cronFor(interval, clock.random()),
      timezone: 'UTC',
    });

    // Upgrading the piece version re-runs this hook; keep what is remembered.
    const isRepublish =
      (context as { isRepublish?: unknown }).isRepublish === true;
    if (isRepublish && (await loadState(context.store)) !== null) {
      return;
    }
    await saveState(context.store, {
      version: 1,
      enabledAt: clock.now(),
      lastAttemptAt: null,
      lastSuccessAt: null,
      seenIds: [],
    });
  },

  async onDisable(context) {
    await context.store.delete(STATE_KEY, StoreScope.FLOW);
  },

  async run(context) {
    const props = context.propsValue;
    const query = buildSearchQuery(props as SearchFilterInput);
    const interval = readInterval(props.check_interval);
    const maxNewJobs = readInteger(
      props.max_new_jobs,
      'Max New Jobs Per Check',
      { min: 1, max: MAX_NEW_JOBS, fallback: DEFAULT_MAX_NEW_JOBS },
    );

    const now = clock.now();
    const stored = await loadState(context.store);
    if (stored === null) {
      await saveState(context.store, {
        version: 1,
        enabledAt: now,
        lastAttemptAt: null,
        lastSuccessAt: null,
        seenIds: [],
      });
      return [];
    }
    // In case the platform runs the trigger more often than the schedule asks.
    const sinceLastAttempt =
      stored.lastAttemptAt === null ? null : now - stored.lastAttemptAt;
    if (
      sinceLastAttempt !== null &&
      sinceLastAttempt >= 0 &&
      sinceLastAttempt < CHECK_INTERVALS[interval].ms - SCHEDULE_SLACK_MS
    ) {
      return [];
    }

    // Recorded before asking, so that a failing check is not repeated early.
    const state: TriggerState = { ...stored, lastAttemptAt: now };
    await saveState(context.store, state);

    const since = state.lastSuccessAt ?? state.enabledAt;
    query['window'] = windowFor(now - since);

    const known = new Set(state.seenIds);
    const fresh: Job[] = [];
    let cursor: string | null = null;
    let reachedKnownJobs = false;
    for (let request = 0; request < CHECK_MAX_REQUESTS; request++) {
      const page = await fetchJobsPage({
        apiKey: context.auth.secret_text,
        query,
        limit: maxNewJobs - fresh.length,
        cursor,
        retry: TRIGGER_RETRY,
      });
      for (const job of page.jobs) {
        const key = jobKey(job) as string;
        if (known.has(key)) {
          reachedKnownJobs = true;
          continue;
        }
        known.add(key);
        if (isOlderThan(job, state.enabledAt)) {
          reachedKnownJobs = true;
          continue;
        }
        if (fresh.length < maxNewJobs) {
          fresh.push(job);
        }
      }
      cursor = page.nextCursor;
      // Results come newest first: after a job that is not new, the rest are older.
      if (cursor === null || reachedKnownJobs || fresh.length >= maxNewJobs) {
        break;
      }
    }

    await saveState(context.store, {
      ...state,
      lastSuccessAt: now,
      seenIds: rememberIds(state.seenIds, fresh),
    });
    return fresh;
  },

  async test(context) {
    const page = await fetchJobsPage({
      apiKey: context.auth.secret_text,
      query: buildSearchQuery(context.propsValue as SearchFilterInput),
      limit: 5,
      retry: TRIGGER_RETRY,
    });
    return page.jobs.slice(0, 5);
  },
});

function readInterval(value: unknown): CheckInterval {
  return typeof value === 'string' && value in CHECK_INTERVALS
    ? (value as CheckInterval)
    : DEFAULT_CHECK_INTERVAL;
}

// A random minute, so not every flow asks the API at the top of the hour.
export function cronFor(interval: CheckInterval, random: number): string {
  const minute = Math.min(59, Math.max(0, Math.floor(random * 60)));
  switch (interval) {
    case '15m':
      return `${minute % 15}-59/15 * * * *`;
    case '30m':
      return `${minute % 30}-59/30 * * * *`;
    case '1h':
      return `${minute} * * * *`;
    case '6h':
      return `${minute} */6 * * *`;
    case '24h':
      return `${minute} 0 * * *`;
  }
}

export function windowFor(elapsedMs: number): string {
  const needed = Math.max(0, elapsedMs) + WINDOW_OVERLAP_MS;
  const match = WINDOWS.find((window) => window.ms >= needed);
  return (match ?? WINDOWS[WINDOWS.length - 1]).value;
}

function isOlderThan(job: Job, timeMs: number): boolean {
  const firstSeen = job['first_seen_at'];
  if (typeof firstSeen !== 'string') {
    return false;
  }
  const seenAt = Date.parse(firstSeen);
  return !Number.isNaN(seenAt) && seenAt < timeMs;
}

function rememberIds(previous: string[], fresh: Job[]): string[] {
  const all = [...previous, ...fresh.map((job) => jobKey(job) as string)];
  return all.slice(Math.max(0, all.length - SEEN_IDS_KEPT));
}

async function loadState(store: Store): Promise<TriggerState | null> {
  const value = await store.get<unknown>(STATE_KEY, StoreScope.FLOW);
  if (
    !isRecord(value) ||
    value['version'] !== 1 ||
    typeof value['enabledAt'] !== 'number' ||
    !Array.isArray(value['seenIds'])
  ) {
    return null;
  }
  return {
    version: 1,
    enabledAt: value['enabledAt'],
    lastAttemptAt: numberOrNull(value['lastAttemptAt']),
    lastSuccessAt: numberOrNull(value['lastSuccessAt']),
    seenIds: value['seenIds'].filter(
      (id): id is string => typeof id === 'string',
    ),
  };
}

async function saveState(store: Store, state: TriggerState): Promise<void> {
  await store.put(STATE_KEY, state, StoreScope.FLOW);
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
