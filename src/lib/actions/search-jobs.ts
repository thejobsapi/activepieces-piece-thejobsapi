import { Property, createAction } from '@activepieces/pieces-framework';
import { theJobsApiAuth } from '../auth';
import { MAX_PAGE_SIZE } from '../common/constants';
import {
  buildSearchQuery,
  searchFilterProps,
  usageNotice,
} from '../common/props';
import { jobFields } from '../common/sample-data';
import { readInteger, searchJobs } from '../common/search';

export const SEARCH_MAX_REQUESTS = 10;
const DEFAULT_MAX_RESULTS = 25;
const WINDOWS = ['1h', '24h', '7d', '30d', '6m'];

export const searchJobsAction = createAction({
  auth: theJobsApiAuth,
  name: 'search_jobs',
  displayName: 'Search Jobs',
  description:
    'Finds active job postings in the United States, Canada, the United Kingdom, Australia or Germany.',
  aiMetadata: {
    description:
      'Search The Jobs API for active job postings in one country (US, CA, GB, AU or DE), newest first, filtered by keywords, title, city, state/province/region, remote, stated salary, employment type, source system and how recently the job was first seen. Returns { jobs, count, next_cursor, usage }. Each job has id, title, organization, url, locations, remote, employment_types and salary (the employer-stated figure with its currency and period, or null; never an estimate). Read-only and safe to repeat, but every request and every job returned counts toward the paid plan, so keep Max Results small. Use Get Job for the full record of one job id.',
    idempotent: true,
  },
  props: {
    notice: usageNotice,
    ...searchFilterProps,
    window: Property.StaticDropdown({
      displayName: 'First Seen Within',
      description: 'Only jobs first collected within this time.',
      required: false,
      options: {
        disabled: false,
        options: [
          { label: 'Any time', value: 'any' },
          { label: 'Last hour', value: '1h' },
          { label: 'Last 24 hours', value: '24h' },
          { label: 'Last 7 days', value: '7d' },
          { label: 'Last 30 days', value: '30d' },
          { label: 'Last 6 months', value: '6m' },
        ],
      },
    }),
    max_results: Property.Number({
      displayName: 'Max Results',
      description: `The most jobs to return, from 1 to ${MAX_PAGE_SIZE}. Every job returned counts toward your plan.`,
      required: false,
      defaultValue: DEFAULT_MAX_RESULTS,
    }),
    cursor: Property.ShortText({
      displayName: 'Cursor',
      description:
        'To continue an earlier search, the `next_cursor` it returned. Leave empty to start from the newest job.',
      required: false,
    }),
  },
  outputSchema: {
    fields: [
      {
        key: 'jobs',
        label: 'Jobs',
        labelKey: 'title',
        listItems: jobFields,
      },
      { key: 'count', label: 'Jobs Returned', format: 'number' },
      {
        key: 'next_cursor',
        label: 'Next Cursor',
        description: 'Empty when there are no more results.',
      },
      {
        key: 'usage',
        label: 'Plan Usage',
        children: [
          { key: 'plan', label: 'Plan' },
          { key: 'jobs_remaining', label: 'Jobs Remaining', format: 'number' },
          {
            key: 'requests_remaining',
            label: 'Requests Remaining',
            format: 'number',
          },
          { key: 'period_end', label: 'Period Ends', format: 'datetime' },
        ],
      },
    ],
  },
  async run(context) {
    const { max_results, cursor, window, ...filters } = context.propsValue;
    const query = buildSearchQuery(filters);
    if (typeof window === 'string' && WINDOWS.includes(window)) {
      query['window'] = window;
    }
    const maxJobs = readInteger(max_results, 'Max Results', {
      min: 1,
      max: MAX_PAGE_SIZE,
      fallback: DEFAULT_MAX_RESULTS,
    });

    return searchJobs({
      apiKey: context.auth.secret_text,
      query,
      maxJobs,
      maxRequests: SEARCH_MAX_REQUESTS,
      cursor:
        typeof cursor === 'string' && cursor.trim() !== ''
          ? cursor.trim()
          : null,
    });
  },
});
