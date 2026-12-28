import assert from 'node:assert/strict';
import { cp, mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

// Copy only the synthetic exported project; leave its native stand untouched.
export async function createFixture(root) {
  const fixture = process.env.ESKA_PERIODIC_ENUM_FIXTURE;
  assert.ok(fixture && isAbsolute(fixture), 'Set ESKA_PERIODIC_ENUM_FIXTURE to the absolute ui-source path');
  const matrix = JSON.parse(await readFile(join(fixture, '..', 'matrix.json'), 'utf8'));
  assert.deepEqual(matrix, [
    ['F_Second', 'Second', 'false'], ['F_DayMain', 'Day', 'true'],
    ['F_Day', 'Day', 'false'], ['F_MonthMain', 'Month', 'true'],
  ].map(([name, period, main]) => ({ name, mode: 'Independent', period, main, first: 'false', last: 'false' })));
  const source = join(root, 'src');
  await mkdir(root, { recursive: true });
  await cp(join(fixture, 'eska.toml'), join(root, 'eska.toml'));
  await cp(join(fixture, 'src'), source, { recursive: true });
  return { root, source, owners: matrix.map(({ name: ownerName, ...profile }) => ({ ownerName, ...profile })), controls: [] };
}
