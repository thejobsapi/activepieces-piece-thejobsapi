import { Property, createAction } from '@activepieces/pieces-framework';
import { getSample, isRecord } from '../common/client';
import { jobKey, readInteger } from '../common/search';

export const sampleJobsAction = createAction({
  name: 'sample_jobs',
  displayName: 'Try with free sample jobs',
  description:
    'Read one page from the daily US sample. No connection or plan usage.',
  requireAuth: false,
  aiMetadata: {
    description:
      'Preview US jobs without credentials. The sample rotates daily, so it cannot track new or expired jobs. Use the same filters with next_cursor to read another page.',
    idempotent: true,
  },
  props: {
    title: Property.ShortText({ displayName: 'Job Title', required: false }),
    limit: Property.Number({
      displayName: 'Page Size',
      required: false,
      defaultValue: 5,
      description: 'From 1 to 100.',
    }),
    cursor: Property.ShortText({
      displayName: 'Cursor',
      required: false,
      description:
        'Use next_cursor from the previous page with the same filters.',
    }),
  },
  async run({ propsValue: { title, limit, cursor } }) {
    const queryParams: Record<string, string> = {
      limit: String(
        readInteger(limit, 'Page Size', { min: 1, max: 100, fallback: 5 }),
      ),
    };
    if (title?.trim()) queryParams['title'] = title.trim();
    if (cursor) queryParams['cursor'] = cursor;

    const body = await getSample(queryParams);
    if (
      !isRecord(body) ||
      !isRecord(body['sample']) ||
      !Array.isArray(body['jobs']) ||
      body['jobs'].some((j) => jobKey(j) === null)
    ) {
      throw new Error('Expected a page of US sample jobs.');
    }
    return {
      jobs: body['jobs'],
      count: body['jobs'].length,
      sample: body['sample'],
      next_cursor: body['next_cursor'] ?? null,
    };
  },
});
