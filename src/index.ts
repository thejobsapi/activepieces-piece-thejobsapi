import { createPiece } from '@activepieces/pieces-framework';
import { PieceCategory } from '@activepieces/shared';
import { sampleJobsAction } from './lib/actions/sample-jobs';
import { getJobAction } from './lib/actions/get-job';
import { searchJobsAction } from './lib/actions/search-jobs';
import { theJobsApiAuth } from './lib/auth';
import { newJobTrigger } from './lib/triggers/new-job';

export const theJobsApi = createPiece({
  displayName: 'The Jobs API',
  description:
    'Search job postings collected from employer career sites in the United States, Canada, the United Kingdom, Australia and Germany, and get alerts for new ones.',
  minimumSupportedRelease: '0.82.0',
  logoUrl: 'https://thejobsapi.com/icon.svg',
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: theJobsApiAuth,
  authors: ['thejobsapi'],
  actions: [sampleJobsAction, searchJobsAction, getJobAction],
  triggers: [newJobTrigger],
});
