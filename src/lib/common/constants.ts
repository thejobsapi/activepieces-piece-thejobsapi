export const API_BASE_URL = 'https://api.thejobsapi.com';

export const LINKS = {
  home: 'https://thejobsapi.com',
  signUp: 'https://thejobsapi.com/sign-up',
  pricing: 'https://thejobsapi.com/pricing',
  docs: 'https://thejobsapi.com/docs',
  docsJobs: 'https://thejobsapi.com/docs/jobs',
  docsErrors: 'https://thejobsapi.com/docs/errors',
  keys: 'https://thejobsapi.com/dashboard/keys',
  billing: 'https://thejobsapi.com/dashboard/billing',
} as const;

export const COUNTRIES = [
  { label: 'United States', value: 'US' },
  { label: 'Canada', value: 'CA' },
  { label: 'United Kingdom', value: 'GB' },
  { label: 'Australia', value: 'AU' },
  { label: 'Germany', value: 'DE' },
] as const;

export type CountryCode = (typeof COUNTRIES)[number]['value'];

export const MAX_PAGE_SIZE = 1000;

export const REQUEST_TIMEOUT_MS = 30_000;
