import { copyPeriodicMatrix } from './metadata-periodic-string-attribute-fixture.mjs';

export async function createFixture(root) {
  const fixture = await copyPeriodicMatrix(root, 'ESKA_PERIODIC_NUMBER_FIXTURE', 'F_Num', 7);
  if (process.env.ESKA_NUMBER_RESOURCE === '1') fixture.owners = [{ ...fixture.owners[1], kind: 'resource' }];
  return fixture;
}
