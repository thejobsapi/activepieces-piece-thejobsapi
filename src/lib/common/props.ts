import { Property } from '@activepieces/pieces-framework';
import { TheJobsApiError } from './client';
import { COUNTRIES, CountryCode, LINKS } from './constants';

const yesNoAny = (yes: string, no: string) => ({
  disabled: false,
  options: [
    { label: 'Any', value: 'any' },
    { label: yes, value: 'true' },
    { label: no, value: 'false' },
  ],
});

export const searchFilterProps = {
  country: Property.StaticDropdown({
    displayName: 'Country',
    description: 'Each search reads one country.',
    required: true,
    defaultValue: 'US',
    options: { disabled: false, options: [...COUNTRIES] },
  }),
  q: Property.ShortText({
    displayName: 'Search',
    description: `Words to find in the title, employer and description. All words must match unless you write \`OR\`. You can also use \`"an exact phrase"\`, \`-exclude\` and \`prefix*\`. See the [search guide](${LINKS.docsJobs}).`,
    required: false,
  }),
  title: Property.ShortText({
    displayName: 'Job Title',
    description:
      'Words to find in the title only, with the same syntax as Search. Example: `nurse -senior`.',
    required: false,
  }),
  city: Property.ShortText({
    displayName: 'City',
    description:
      'A city in the chosen country, ideally with its region: `Toronto, ON`, `Houston, TX`, `Glasgow, Scotland`, `Perth, WA`, `München`.',
    required: false,
  }),
  regions: Property.ShortText({
    displayName: 'States, Provinces or Regions',
    description:
      'Codes or names, separated by commas: US states (`NY,TX`), Canadian provinces (`ON,BC`), UK nations (`SCT`), Australian states (`NSW`) or German Länder (`BY`).',
    required: false,
  }),
  remote: Property.StaticDropdown({
    displayName: 'Remote',
    required: false,
    defaultValue: 'any',
    options: yesNoAny('Remote jobs only', 'Exclude remote jobs'),
  }),
  has_salary: Property.StaticDropdown({
    displayName: 'Salary',
    description:
      "Pay is the employer's stated figure, never an estimate. Many postings state none.",
    required: false,
    defaultValue: 'any',
    options: yesNoAny(
      'Only jobs with a stated salary',
      'Only jobs without one',
    ),
  }),
  employment_types: Property.StaticMultiSelectDropdown({
    displayName: 'Employment Types',
    required: false,
    options: {
      disabled: false,
      options: [
        { label: 'Full time', value: 'FULL_TIME' },
        { label: 'Part time', value: 'PART_TIME' },
        { label: 'Contractor', value: 'CONTRACTOR' },
        { label: 'Temporary', value: 'TEMPORARY' },
        { label: 'Intern', value: 'INTERN' },
        { label: 'Volunteer', value: 'VOLUNTEER' },
        { label: 'Per diem', value: 'PER_DIEM' },
      ],
    },
  }),
  sources: Property.ShortText({
    displayName: 'Sources',
    description:
      'Hiring systems to read, separated by commas, for example `workday,greenhouse`. Leave empty for all.',
    required: false,
  }),
  description: Property.StaticDropdown({
    displayName: 'Job Description',
    description:
      'Descriptions make each job much larger. Leave off unless you need them.',
    required: false,
    defaultValue: 'none',
    options: {
      disabled: false,
      options: [
        { label: 'Leave out', value: 'none' },
        { label: 'Plain text', value: 'text' },
        { label: 'HTML', value: 'html' },
        { label: 'Both', value: 'both' },
      ],
    },
  }),
  include_organization: Property.Checkbox({
    displayName: 'Include Employer Profile',
    description: 'Adds a short profile of the employer to each job.',
    required: false,
    defaultValue: false,
  }),
};

export const usageNotice = Property.MarkDown({
  value: `[The Jobs API](${LINKS.home}) is a paid API with a 14-day free trial. On the trial and the monthly allowance plans, every request and every job returned counts toward your plan, so ask only for what you need. [Plans and prices](${LINKS.pricing})`,
});

export type SearchFilterInput = {
  country?: unknown;
  q?: unknown;
  title?: unknown;
  city?: unknown;
  regions?: unknown;
  remote?: unknown;
  has_salary?: unknown;
  employment_types?: unknown;
  sources?: unknown;
  description?: unknown;
  include_organization?: unknown;
};

export function normalizeCountry(value: unknown): CountryCode {
  const text =
    typeof value === 'string' && value.trim() !== ''
      ? value.trim().toUpperCase()
      : 'US';
  const code = text === 'UK' ? 'GB' : text;
  const match = COUNTRIES.find((country) => country.value === code);
  if (!match) {
    throw new TheJobsApiError(
      `The Jobs API does not cover the country "${text.slice(0, 40)}". It covers US, CA, GB, AU and DE, one country per search. See ${LINKS.docsJobs}`,
      400,
    );
  }
  return match.value;
}

export function buildSearchQuery(
  input: SearchFilterInput,
): Record<string, string> {
  const country = normalizeCountry(input.country);
  const query: Record<string, string> = { country };

  setText(query, 'q', input.q);
  setText(query, 'title', input.title);
  setText(query, 'city', input.city);
  setText(query, regionParameter(country), toList(input.regions));
  setText(query, 'source', toList(input.sources));
  setText(query, 'employment_type', toList(input.employment_types));
  setBoolean(query, 'remote', input.remote);
  setBoolean(query, 'has_salary', input.has_salary);

  const description = text(input.description);
  if (description && ['text', 'html', 'both'].includes(description)) {
    query['description'] = description;
  }
  if (input.include_organization === true) {
    query['include_organization'] = 'true';
  }
  return query;
}

function regionParameter(country: CountryCode): string {
  if (country === 'US') {
    return 'state';
  }
  return country === 'CA' ? 'province' : 'region';
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function setText(
  query: Record<string, string>,
  name: string,
  value: unknown,
): void {
  const cleaned = text(value);
  if (cleaned !== null) {
    query[name] = cleaned;
  }
}

function setBoolean(
  query: Record<string, string>,
  name: string,
  value: unknown,
): void {
  if (value === true || value === 'true') {
    query[name] = 'true';
  } else if (value === false || value === 'false') {
    query[name] = 'false';
  }
}

function toList(value: unknown): string | null {
  const parts = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [];
  const cleaned = parts
    .filter((part): part is string => typeof part === 'string')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return cleaned.length > 0 ? cleaned.join(',') : null;
}
