import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as entry from '../src';
import { theJobsApi } from '../src';

const root = join(__dirname, '..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const metadata = theJobsApi.metadata();

/** Every piece of text the builder shows for the piece. */
function shownText(): string {
  const parts: string[] = [
    metadata.description,
    String(
      metadata.auth && 'description' in metadata.auth
        ? metadata.auth.description
        : '',
    ),
  ];
  for (const step of [
    ...Object.values(metadata.actions),
    ...Object.values(metadata.triggers),
  ]) {
    parts.push(
      step.displayName,
      step.description,
      step.aiMetadata?.description ?? '',
    );
    for (const prop of Object.values(step.props) as Array<
      Record<string, unknown>
    >) {
      parts.push(
        String(prop['displayName'] ?? ''),
        String(prop['description'] ?? ''),
        String(prop['value'] ?? ''),
      );
    }
  }
  return parts.join('\n');
}

describe('the piece', () => {
  it('is found the way the Activepieces engine finds a piece', () => {
    expect(theJobsApi.constructor.name).toBe('Piece');
    expect(Object.keys(entry)).toEqual(['theJobsApi']);
  });

  it('describes itself', () => {
    expect(metadata.displayName).toBe('The Jobs API');
    expect(metadata.logoUrl).toBe('https://thejobsapi.com/icon.svg');
    expect(metadata.categories).toEqual(['HUMAN_RESOURCES']);
    expect(metadata.minimumSupportedRelease).toBe('0.82.0');
    expect(metadata.description).toMatch(
      /United States, Canada, the United Kingdom, Australia and Germany/,
    );
  });

  it('only the sample runs without a connection', () => {
    expect(Object.keys(metadata.actions).sort()).toEqual([
      'get_job',
      'sample_jobs',
      'search_jobs',
    ]);
    expect(Object.keys(metadata.triggers)).toEqual(['new_job']);
    for (const step of [
      ...Object.values(metadata.actions),
      ...Object.values(metadata.triggers),
    ]) {
      expect(step.requireAuth).toBe(step !== metadata.actions['sample_jobs']);
      expect(step.aiMetadata?.description?.length).toBeGreaterThan(80);
    }
    expect(metadata.triggers['new_job'].type).toBe('POLLING');
    expect(metadata.actions['search_jobs'].aiMetadata?.idempotent).toBe(true);
    expect(metadata.actions['get_job'].aiMetadata?.idempotent).toBe(true);
  });

  it('offers exactly the five covered countries', () => {
    const country = metadata.actions['search_jobs'].props[
      'country'
    ] as unknown as {
      options: { options: Array<{ value: string }> };
      defaultValue: string;
    };
    expect(country.options.options.map((option) => option.value)).toEqual([
      'US',
      'CA',
      'GB',
      'AU',
      'DE',
    ]);
    expect(country.defaultValue).toBe('US');
  });

  it('keeps use small by default', () => {
    const search = metadata.actions['search_jobs'].props as Record<
      string,
      { defaultValue?: unknown }
    >;
    expect(search['max_results'].defaultValue).toBe(25);
    expect(search['description'].defaultValue).toBe('none');
    expect(search['include_organization'].defaultValue).toBe(false);
    const trigger = metadata.triggers['new_job'].props as Record<
      string,
      { defaultValue?: unknown }
    >;
    expect(trigger['check_interval'].defaultValue).toBe('1h');
    expect(trigger['max_new_jobs'].defaultValue).toBe(10);
    expect(trigger['description'].defaultValue).toBe('none');
  });

  it('distinguishes sample and account usage with first-party links', () => {
    const text = shownText();
    expect(text).toContain('14-day free trial');
    expect(text).toContain('uses no key or credits');
    const links = text.match(/https?:\/\/[^\s)"'`]+/g) ?? [];
    expect(links.length).toBeGreaterThanOrEqual(6);
    for (const link of links) {
      expect(link).toMatch(/^https:\/\/thejobsapi\.com(\/|$)/);
    }
    for (const page of [
      '/sign-up',
      '/pricing',
      '/dashboard/keys',
      '/docs/jobs',
    ]) {
      expect(text).toContain(`https://thejobsapi.com${page}`);
    }
  });
});

describe('the repository', () => {
  const manifest = JSON.parse(read('package.json'));

  it('cannot be published from its root or run code on install', () => {
    expect(manifest.private).toBe(true);
    expect(manifest.dependencies).toBeUndefined();
    for (const hook of [
      'preinstall',
      'install',
      'postinstall',
      'prepare',
      'prepublish',
      'prepublishOnly',
    ]) {
      expect(manifest.scripts[hook]).toBeUndefined();
    }
  });
});
