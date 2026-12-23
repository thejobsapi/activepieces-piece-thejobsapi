import { Property, createAction } from '@activepieces/pieces-framework';
import { theJobsApiAuth } from '../auth';
import { TheJobsApiError, apiGet, isRecord } from '../common/client';
import { LINKS } from '../common/constants';
import { usageNotice } from '../common/props';
import { jobFields } from '../common/sample-data';
import { readInteger } from '../common/search';

export const getJobAction = createAction({
  auth: theJobsApiAuth,
  name: 'get_job',
  displayName: 'Get Job',
  description:
    'Gets one job by its ID, with its full description, whatever its status.',
  aiMetadata: {
    description:
      'Fetch one job from The Jobs API by its numeric id (the `id` field of a job from Search Jobs or the New Job trigger). Returns the full record including description_text and description_html, even when the job has expired. Read-only and safe to repeat; counts as one request and one job toward the paid plan. Fails with a clear message when no job has that id.',
    idempotent: true,
  },
  props: {
    notice: usageNotice,
    job_id: Property.Number({
      displayName: 'Job ID',
      description:
        'The `id` of a job, as returned by Search Jobs or the New Job trigger.',
      required: true,
    }),
    include_organization: Property.Checkbox({
      displayName: 'Include Employer Profile',
      description: 'Adds a short profile of the employer.',
      required: false,
      defaultValue: false,
    }),
  },
  outputSchema: {
    fields: [
      ...jobFields,
      { key: 'description_text', label: 'Description (Text)' },
      { key: 'description_html', label: 'Description (HTML)', format: 'html' },
    ],
  },
  async run(context) {
    const jobId = readInteger(context.propsValue.job_id, 'Job ID', {
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
    });
    const query: Record<string, string> = {};
    if (context.propsValue.include_organization === true) {
      query['include_organization'] = 'true';
    }

    let body: unknown;
    try {
      ({ body } = await apiGet<unknown>({
        apiKey: context.auth.secret_text,
        path: `/v1/jobs/${jobId}`,
        query,
      }));
    } catch (error) {
      if (error instanceof TheJobsApiError && error.status === 404) {
        throw new TheJobsApiError(
          `The Jobs API has no job with ID ${jobId} (404).`,
          404,
        );
      }
      throw error;
    }
    if (!isRecord(body)) {
      throw new TheJobsApiError(
        `The Jobs API sent an answer that is not a job. See ${LINKS.docsJobs}`,
        502,
      );
    }
    return body;
  },
});
