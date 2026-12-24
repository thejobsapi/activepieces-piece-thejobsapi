import { it, expect } from 'vitest';
import { cityOptions } from '../src/lib/common/city';
import { stubApi } from './helpers';

it('keeps sample, country and region suggestions separate without sending typed text or credentials', async () => {
  const api = stubApi([
    { status: 200, body: { cities: ['Springfield, IL'] } },
    {
      status: 200,
      body: {
        places: ['Springfield, MO', 'Springfield, MA', 'Springfield, IL'],
      },
    },
    { status: 200, body: { places: ['Montréal, QC'] } },
  ]);
  expect((await cityOptions('demo', '')).options).toEqual([]);
  expect(api.requests).toHaveLength(0);
  expect(
    (await cityOptions('demo', 'Spr')).options.map((x) => x.value),
  ).toEqual(['Springfield, IL', 'Spr']);
  expect(
    (await cityOptions('US', 'Spr', 'ma, MO')).options.map((x) => x.value),
  ).toEqual(['Springfield, MO', 'Springfield, MA', 'Spr']);
  expect((await cityOptions('US', 'Springfield, IL')).options).toHaveLength(1);
  expect((await cityOptions('CA', 'montre')).options[0].value).toBe(
    'Montréal, QC',
  );
  expect(api.requests.map((r) => r.url)).toEqual([
    'https://thejobsapi.com/api/job-boards/demo/search',
    'https://thejobsapi.com/integration-cities/US.json',
    'https://thejobsapi.com/integration-cities/CA.json',
  ]);
  for (const r of api.requests) {
    expect(r.headers?.authorization).toBeUndefined();
    expect(JSON.stringify(r.queryParams)).not.toMatch(/spr|montre/i);
  }
});

it('supports manual entry when the city index is offline', async () => {
  stubApi([{ networkError: true }]);
  expect((await cityOptions('AU', 'Perth, WA')).options).toEqual([
    { label: 'Perth, WA', value: 'Perth, WA' },
  ]);
});
