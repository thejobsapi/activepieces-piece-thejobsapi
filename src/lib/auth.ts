import { PieceAuth } from '@activepieces/pieces-framework';
import { NO_RETRY, apiGet, errorMessage } from './common/client';
import { LINKS } from './common/constants';

export const theJobsApiAuth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: `Create a key on the [API keys page](${LINKS.keys}) of your The Jobs API dashboard and paste it here. No account yet? [Start the 14-day free trial](${LINKS.signUp}). The Jobs API is a paid service: see [plans and prices](${LINKS.pricing}).`,
  required: true,
  validate: async ({ auth }) => {
    try {
      // One request that returns no job records, so checking a key costs no jobs.
      await apiGet({ apiKey: auth, path: '/v1/stats', retry: NO_RETRY });
      return { valid: true };
    } catch (error) {
      return { valid: false, error: errorMessage(error) };
    }
  },
});
