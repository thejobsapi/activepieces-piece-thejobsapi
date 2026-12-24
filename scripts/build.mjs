// Builds dist/: one self-contained src/index.js and a package.json without
// dependencies, the layout Activepieces uses for its own pieces.
import { build } from 'esbuild';
import {
  cp,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const bundle = join(dist, 'src', 'index.js');
const MAX_BUNDLE_BYTES = 3 * 1024 * 1024;

await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, 'src'), { recursive: true });

const result = await build({
  entryPoints: [join(root, 'src', 'index.ts')],
  outfile: bundle,
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  // The engine looks for an export whose constructor is named "Piece".
  keepNames: true,
  treeShaking: true,
  legalComments: 'eof',
  metafile: true,
  logLevel: 'warning',
});
if (result.warnings.length > 0) {
  throw new Error(`esbuild reported ${result.warnings.length} warning(s)`);
}

const { size } = await stat(bundle);
if (size > MAX_BUNDLE_BYTES) {
  throw new Error(
    `Bundle is ${size} bytes, over the ${MAX_BUNDLE_BYTES} limit`,
  );
}

// Collect copyright and license text for the code shipped in the bundle.
const modules = new Set(
  Object.keys(result.metafile.inputs)
    .map((name) => name.match(/^node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0])
    .filter(Boolean),
);
const notices = [];
for (const folder of [...modules].sort()) {
  const dir = join(root, folder);
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  const licenseName = (await readdir(dir)).find((f) =>
    /^license(\..+)?$/i.test(f),
  );
  const licensePath = licenseName
    ? join(dir, licenseName)
    : pkg.name.startsWith('@activepieces/')
      ? join(root, 'LICENSE-Activepieces')
      : null;
  if (!licensePath) throw new Error('Missing license for ' + pkg.name);
  notices.push(
    pkg.name + ' ' + pkg.version + '\n' + (await readFile(licensePath, 'utf8')),
  );
}
await writeFile(join(dist, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n'));
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const published = {
  name: manifest.name,
  version: manifest.version,
  description: manifest.description,
  keywords: manifest.keywords,
  homepage: manifest.homepage,
  bugs: manifest.bugs,
  repository: manifest.repository,
  license: manifest.license,
  author: manifest.author,
  main: './src/index.js',
  files: [
    'THIRD-PARTY-NOTICES.txt',
    'src/index.js',
    'README.md',
    'LICENSE',
    'CHANGELOG.md',
  ],
  engines: manifest.engines,
  publishConfig: manifest.publishConfig,
};
await writeFile(
  join(dist, 'package.json'),
  `${JSON.stringify(published, null, 2)}\n`,
);
for (const file of ['README.md', 'LICENSE', 'CHANGELOG.md']) {
  await cp(join(root, file), join(dist, file));
}

console.log(
  `Built ${manifest.name}@${manifest.version}: dist/src/index.js, ${(size / 1024).toFixed(0)} kB`,
);
