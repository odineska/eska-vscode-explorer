import { copyPeriodicMatrix, createPeriodicProject } from './metadata-periodic-string-attribute-fixture.mjs';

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
  const fixture = await copyPeriodicMatrix(root, 'ESKA_PERIODIC_DATE_FIXTURE', 'F_Date', 7);
  for (const profile of fixture.owners) {
    profile.fractions = fixture.owners.filter(other => ['mode', 'period', 'main', 'first', 'last'].every(key => profile[key] === other[key]))
      .map(row => ({ Date: 'date', DateTime: 'dateTime' })[row.fraction]);
  }
  return fixture;
}
