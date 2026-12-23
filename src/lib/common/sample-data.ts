import { OutputSchemaField } from '@activepieces/pieces-framework';

export const sampleJob = {
  id: 1000001,
  title: 'Warehouse Supervisor',
  organization: 'Example Logistics Co.',
  url: 'https://careers.example.com/jobs/1000001',
  apply_url: null,
  source: 'greenhouse',
  source_type: 'ats',
  board: 'examplelogistics',
  status: 'active',
  posted_at: '2026-12-01T14:00:00.000Z',
  first_seen_at: '2026-12-01T15:12:00.000Z',
  updated_at: '2026-12-01T15:12:00.000Z',
  expired_at: null,
  valid_through: null,
  locations: [
    {
      label: 'Columbus, OH',
      city: 'Columbus',
      state: 'OH',
      country: 'US',
      postal_code: null,
      latitude: 39.96118,
      longitude: -82.99879,
      precision: 'city',
    },
  ],
  remote: false,
  work_arrangement: 'on_site',
  employment_types: ['FULL_TIME'],
  salary: {
    min: 28,
    max: 32,
    currency: 'USD',
    period: 'HOUR',
    source: 'employer',
  },
};

export const jobFields: OutputSchemaField[] = [
  { key: 'id', label: 'Job ID', format: 'number' },
  { key: 'title', label: 'Title' },
  { key: 'organization', label: 'Employer' },
  { key: 'url', label: 'Posting URL', format: 'url' },
  { key: 'apply_url', label: 'Apply URL', format: 'url' },
  { key: 'source', label: 'Source' },
  { key: 'status', label: 'Status' },
  { key: 'posted_at', label: 'Posted At', format: 'datetime' },
  { key: 'first_seen_at', label: 'First Seen At', format: 'datetime' },
  { key: 'remote', label: 'Remote', format: 'boolean' },
  { key: 'work_arrangement', label: 'Work Arrangement' },
  { key: 'employment_types', label: 'Employment Types' },
  {
    key: 'locations',
    label: 'Locations',
    labelKey: 'label',
    listItems: [
      { key: 'label', label: 'Place' },
      { key: 'city', label: 'City' },
      { key: 'country', label: 'Country' },
    ],
  },
  {
    key: 'salary',
    label: 'Salary (as stated by the employer)',
    children: [
      { key: 'min', label: 'Minimum', format: 'number' },
      { key: 'max', label: 'Maximum', format: 'number' },
      { key: 'currency', label: 'Currency' },
      {
        key: 'period',
        label: 'Period',
        description: 'HOUR, DAY, WEEK, MONTH or YEAR',
      },
    ],
  },
];
