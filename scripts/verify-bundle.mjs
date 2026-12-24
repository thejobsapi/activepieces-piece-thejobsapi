// Loads dist/ from an empty temp folder, the way the Activepieces engine would.
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const folder = await mkdtemp(join(tmpdir(), 'piece-thejobsapi-'));

function check(condition, message) {
  if (!condition) {
    throw new Error(`Bundle check failed: ${message}`);
  }
}

try {
  await cp(dist, folder, { recursive: true });
  const manifest = JSON.parse(
    await readFile(join(folder, 'package.json'), 'utf8'),
  );
  check(manifest.main === './src/index.js', 'main must be ./src/index.js');
  check(!manifest.dependencies, 'the manifest must list no dependencies');
  check(!manifest.scripts, 'the manifest must carry no scripts');
  check(manifest.private !== true, 'the manifest must be publishable');

  const source = await readFile(join(folder, 'src', 'index.js'), 'utf8');
  check(!/\b__dirname\b/.test(source), 'the bundle must not read __dirname');

  const loaded = createRequire(join(folder, 'package.json'))(folder);
  const piece = Object.values(loaded).find(
    (value) => value != null && value.constructor.name === 'Piece',
  );
  check(piece, 'no export with a constructor named "Piece"');

  const metadata = piece.metadata();
  check(metadata.displayName === 'The Jobs API', 'wrong display name');
  check(
    Object.keys(metadata.actions).sort().join() ===
      'get_job,sample_jobs,search_jobs',
    `unexpected actions: ${Object.keys(metadata.actions)}`,
  );
  check(
    Object.keys(metadata.triggers).join() === 'new_job',
    `unexpected triggers: ${Object.keys(metadata.triggers)}`,
  );
  check(metadata.auth?.type === 'SECRET_TEXT', 'auth must be a secret text');
  check(
    typeof piece.getAction('search_jobs')?.run === 'function' &&
      typeof piece.getTrigger('new_job')?.run === 'function',
    'actions and triggers must be runnable',
  );
  console.log(
    `Bundle OK: loads on its own, ${(source.length / 1024).toFixed(0)} kB, ` +
      `${Object.keys(metadata.actions).length} actions, ${Object.keys(metadata.triggers).length} trigger.`,
  );
} finally {
  await rm(folder, { recursive: true, force: true });
}
