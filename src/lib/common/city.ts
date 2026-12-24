import { Property } from '@activepieces/pieces-framework';
import { LINKS, CountryCode } from './constants';
import { isRecord } from './client';

const normalize = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[,\s-]+/g, ' ')
    .trim();
const cache = new Map<string, { until: number; places: string[] }>();

async function placesFor(country: CountryCode | 'demo') {
  const cached = cache.get(country);
  const now = Date.now();
  if (cached && cached.until > now) return cached.places;
  const sample = country === 'demo';
  const endpoint = sample
    ? '/api/job-boards/demo/search?q=__city_suggestions_only__'
    : '/integration-cities/' + country + '.json';
  const response = await fetch(LINKS.home + endpoint, {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return [];
  const body: unknown = await response.json();
  const places = isRecord(body)
    ? body[sample ? 'cities' : 'places']
    : undefined;
  if (!Array.isArray(places)) return [];
  const labels = places.filter((p): p is string => typeof p === 'string');
  cache.set(country, {
    places: labels,
    until: sample
      ? Math.min(now + 300000, (Math.floor(now / 86400000) + 1) * 86400000)
      : now + 3600000,
  });
  return labels;
}

export async function cityOptions(
  country: CountryCode | 'demo',
  input?: string,
  regions?: unknown,
) {
  const typed = input?.trim() ?? '';
  const prefix = normalize(typed);
  if (!prefix) return { options: [], placeholder: 'Start typing a city' };
  const codes =
    typeof regions === 'string'
      ? regions
          .toUpperCase()
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const results: string[] = [];
  try {
    for (const place of await placesFor(country)) {
      if (!normalize(place).startsWith(prefix)) continue;
      const region = place.split(', ').pop();
      if (codes.length && !codes.includes(region ?? '')) continue;
      results.push(place);
      if (results.length === 8) break;
    }
  } catch {
    // The typed value is still usable if the city index is unavailable.
  }
  if (!results.some((p) => normalize(p) === prefix)) results.push(typed);
  return { options: results.map((value) => ({ label: value, value })) };
}

export function cityInput(source: 'demo' | ((raw: unknown) => CountryCode)) {
  return Property.Dropdown<string, false>({
    auth: undefined,
    displayName: 'City',
    required: false,
    description:
      source === 'demo'
        ? 'Type to find cities in the current US sample, or use your own value.'
        : 'Type to find cities in the selected country. Use region codes for narrower suggestions or enter a city manually. City index adapted from GeoNames (CC BY 4.0).',
    refreshers: source === 'demo' ? [] : ['country', 'regions'],
    refreshOnSearch: true,
    options: async (props, context) =>
      cityOptions(
        source === 'demo' ? 'demo' : source(props['country']),
        context.searchValue,
        source === 'demo' ? undefined : props['regions'],
      ),
  });
}
