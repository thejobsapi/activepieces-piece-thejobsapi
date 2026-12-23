import {
  ACTION_RETRY,
  RetryPolicy,
  TheJobsApiError,
  Usage,
  apiGet,
  isRecord,
} from './client';
import { LINKS, MAX_PAGE_SIZE } from './constants';

export type Job = Record<string, unknown> & { id: number | string };

export type JobsPage = {
  jobs: Job[];
  skipped: number;
  nextCursor: string | null;
  usage: Usage;
};

export function jobKey(record: unknown): string | null {
  if (!isRecord(record)) {
    return null;
  }
  const id = record['id'];
  if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) {
    return String(id);
  }
  if (typeof id === 'string' && /^[1-9]\d{0,15}$/.test(id)) {
    return id;
  }
  return null;
}

export async function fetchJobsPage(params: {
  apiKey: string;
  query: Record<string, string>;
  limit: number;
  cursor?: string | null;
  retry?: RetryPolicy;
}): Promise<JobsPage> {
  const { apiKey, query, limit, cursor, retry = ACTION_RETRY } = params;
  const pageQuery: Record<string, string> = {
    ...query,
    limit: String(Math.min(Math.max(1, Math.trunc(limit)), MAX_PAGE_SIZE)),
  };
  if (cursor) {
    pageQuery['cursor'] = cursor;
  }

  const { body, usage } = await apiGet<unknown>({
    apiKey,
    path: '/v1/jobs',
    query: pageQuery,
    retry,
  });
  if (!isRecord(body) || !Array.isArray(body['jobs'])) {
    throw new TheJobsApiError(
      `The Jobs API sent an answer without a list of jobs. See ${LINKS.docsJobs}`,
      502,
    );
  }

  const jobs: Job[] = [];
  let skipped = 0;
  for (const record of body['jobs']) {
    if (jobKey(record) === null) {
      skipped++;
    } else {
      jobs.push(record as Job);
    }
  }
  const next = body['next_cursor'];
  const nextCursor =
    typeof next === 'string' && next !== ''
      ? next
      : typeof next === 'number'
        ? String(next)
        : null;
  return { jobs, skipped, nextCursor, usage };
}

export type SearchResult = {
  jobs: Job[];
  count: number;
  next_cursor: string | null;
  requests_made: number;
  skipped_records: number;
  usage: Usage;
};

// A page can be short or empty while the cursor is still set, so only a null
// cursor ends the search early. maxRequests bounds the cost.
export async function searchJobs(params: {
  apiKey: string;
  query: Record<string, string>;
  maxJobs: number;
  maxRequests: number;
  cursor?: string | null;
}): Promise<SearchResult> {
  const { apiKey, query, maxJobs, maxRequests } = params;
  const jobs: Job[] = [];
  const seen = new Set<string>();
  const cursorsUsed = new Set<string>();
  let cursor = params.cursor ?? null;
  let requests = 0;
  let skipped = 0;
  let usage: Usage = {
    plan: null,
    period_end: null,
    jobs_remaining: null,
    requests_remaining: null,
  };

  while (jobs.length < maxJobs && requests < maxRequests) {
    if (cursor !== null) {
      cursorsUsed.add(cursor);
    }
    const page = await fetchJobsPage({
      apiKey,
      query,
      limit: maxJobs - jobs.length,
      cursor,
    });
    requests++;
    skipped += page.skipped;
    usage = page.usage;
    for (const job of page.jobs) {
      const key = jobKey(job) as string;
      if (!seen.has(key) && jobs.length < maxJobs) {
        seen.add(key);
        jobs.push(job);
      }
    }
    cursor = page.nextCursor;
    // A cursor that comes back a second time would loop forever.
    if (cursor === null || cursorsUsed.has(cursor)) {
      cursor = null;
      break;
    }
  }

  return {
    jobs,
    count: jobs.length,
    next_cursor: cursor,
    requests_made: requests,
    skipped_records: skipped,
    usage,
  };
}

export function readInteger(
  value: unknown,
  name: string,
  range: { min: number; max: number; fallback?: number },
): number {
  if (value === undefined || value === null || value === '') {
    if (range.fallback !== undefined) {
      return range.fallback;
    }
    throw new TheJobsApiError(`${name} is required.`, 400);
  }
  const number =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\s*\d+\s*$/.test(value)
        ? Number(value)
        : NaN;
  if (
    !Number.isSafeInteger(number) ||
    number < range.min ||
    number > range.max
  ) {
    throw new TheJobsApiError(
      `${name} must be a whole number from ${range.min} to ${range.max}.`,
      400,
    );
  }
  return number;
}
