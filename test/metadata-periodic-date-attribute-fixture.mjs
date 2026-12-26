import assert from 'node:assert/strict';
import { cp, mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createPeriodicProject } from './metadata-periodic-string-attribute-fixture.mjs';

// Only copy the small synthetic project. Neither the native stand nor its data directory is needed.
export async function createFixture(root) {
  // Independent controls for the same date wizard on already supported fields.
  if (process.env.ESKA_DATE_CONTROL === '1') {
    const owners = ['Date', 'DateTime'].map(fraction => ({
      ownerName: 'Legacy' + fraction, fraction, writeMode: 'Independent', period: 'Nonperiodical', main: false,
    }));
    if (process.env.ESKA_DATE_PROGRESS === '1') return createPeriodicProject(root, owners.slice(0, 1));
    if (process.env.ESKA_CREATE_MODE !== 'guard') owners.push({
      ownerName: 'Recorder', kind: 'resource', fraction: 'Time',
      writeMode: 'RecorderSubordinate', period: 'RecorderPosition', main: false,
    });
    return createPeriodicProject(root, owners);
  }
  const fixture = process.env.ESKA_PERIODIC_DATE_FIXTURE;
  assert.ok(fixture && isAbsolute(fixture), 'Set ESKA_PERIODIC_DATE_FIXTURE to the synthetic F_Date project');
  const source = join(root, 'src');
  await mkdir(root, { recursive: true });
  await cp(join(fixture, 'eska.toml'), join(root, 'eska.toml'));
  await cp(join(fixture, 'src'), source, { recursive: true });
  const matrix = JSON.parse(await readFile(join(fixture, '..', 'matrix.json'), 'utf8'));
  assert.deepEqual(matrix.map(row => row.name), Array.from({ length: 7 }, (_, i) => 'F_Date0' + (i + 1)));
  const owners = matrix.map(({ name: ownerName, fraction, ...profile }) => ({
    ownerName, fraction, ...profile,
    fractions: matrix.filter(other => ['mode', 'period', 'main', 'first', 'last'].every(key => profile[key] === other[key]))
      .map(row => ({ Date: 'date', DateTime: 'dateTime' })[row.fraction]),
  }));
  return { root, source, owners: process.env.ESKA_CREATE_MODE === 'guard' ? owners.slice(0, 2) : owners };
}
