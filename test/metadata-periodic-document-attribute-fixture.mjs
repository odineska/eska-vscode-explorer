import assert from 'node:assert/strict';
import { chmod, cp, mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

// Copy the synthetic export only. A run may edit several fields of one owner.
export async function createFixture(root) {
  const fixture = process.env.ESKA_PERIODIC_DOCUMENT_FIXTURE;
  assert.ok(fixture && isAbsolute(fixture), 'Set ESKA_PERIODIC_DOCUMENT_FIXTURE to the absolute ui-source path');
  const matrix = JSON.parse(await readFile(join(fixture, '..', 'matrix.json'), 'utf8'));
  assert.deepEqual(matrix, [
    ['Month', ['ДокументОснование']], ['Second', ['Отправитель', 'Получатель']],
  ].map(([period, fields]) => ({
    name: 'F_' + period, mode: 'Independent', period, main: 'false', first: 'false', last: 'false', fields,
  })));
  const source = join(root, 'src');
  await mkdir(root, { recursive: true });
  await cp(join(fixture, 'eska.toml'), join(root, 'eska.toml'));
  await cp(join(fixture, 'src'), source, { recursive: true });
  let owners = matrix.flatMap(({ name: ownerName, fields, ...profile }) =>
    fields.map(field => ({ ownerName, field, ...profile })));
  const mode = process.env.ESKA_CREATE_MODE;
  if (process.env.ESKA_DOCUMENT_OWNER)
    owners = owners.filter(row => row.ownerName === process.env.ESKA_DOCUMENT_OWNER);
  assert.ok(owners.length);
  // Give every conflict its own fresh project.
  if (['stale', 'guard', 'unsaved'].includes(mode)) owners = owners.slice(0, 1);
  if (mode === 'readonly') {
    const [first] = owners;
    await chmod(join(source, 'InformationRegisters', first.ownerName + '.xml'), 0o444);
    owners = [{ ...first, readonly: true }];
  }
  return { root, source, owners, controls: [] };
}
