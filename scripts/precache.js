// Bind the offline shell and its assets to the same build.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const assets = (await readdir('dist/assets')).sort().map(file => '/assets/' + file);
const trackerFiles = (await readdir('dist/alcohol-tracker')).filter(file => file !== 'sw.js').sort();
const files = ['/alcohol-tracker/', ...assets, ...trackerFiles.map(file => '/alcohol-tracker/' + file)];
const source = await readFile('scripts/sw.js', 'utf8');
const hash = createHash('sha256').update(source).update(await readFile('worker/index.js'));
for (const file of ['/index.html', ...files.slice(1)]) hash.update(await readFile('dist' + file));
await writeFile('dist/alcohol-tracker/sw.js', source.replace('"BUILD_HASH"', JSON.stringify(hash.digest('hex').slice(0, 16))).replace('/* BUILD_FILES */ []', JSON.stringify(files)));
