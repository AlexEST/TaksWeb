// Copies the shared golden dataset from the Android repo (spec §5.4). The files are committed in
// taks-web, so CI never needs access to the Android repo; re-run this after the dataset changes.
//
//   node scripts/sync-golden.mjs [path-to-android-repo]   (default: ../Taks)
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const android = resolve(process.argv[2] ?? '../Taks');
const from = join(android, 'engine', 'src', 'test', 'resources', 'golden');
const to = resolve('tests', 'golden');

if (!existsSync(from)) {
  console.error(`golden dataset not found at ${from}`);
  process.exit(1);
}
mkdirSync(to, { recursive: true });
for (const name of ['prices.csv', 'consumption.csv', 'expected.json']) {
  copyFileSync(join(from, name), join(to, name));
  console.log(`copied ${name}`);
}
copyFileSync(join(android, 'tools', 'golden', 'build_golden.py'), join(to, 'build_golden.py'));
console.log('copied build_golden.py (reference only — run it in the Android repo)');
