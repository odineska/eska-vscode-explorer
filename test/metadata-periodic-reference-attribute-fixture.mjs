import { copyPeriodicMatrix, createPeriodicProject } from './metadata-periodic-string-attribute-fixture.mjs';

// IDs correspond to the seven native XML 2.20 cases. Controls exercise adjacent
// profiles, including the four remaining owners of the earlier string matrix.
export function createFixture(root) {
  if (process.env.ESKA_PERIODIC_CHARACTERISTIC_FIXTURE)
    return copyPeriodicMatrix(root, 'ESKA_PERIODIC_CHARACTERISTIC_FIXTURE', 'F_Recorder');
  const independent = 'Independent', recorder = 'RecorderSubordinate';
  const profile = (ownerName, writeMode, period, main = false, first = false, last = false) =>
    ({ ownerName, writeMode, period, main, first, last });
  // Exercise the same picker and XML path separately on an already supported owner.
  if (process.env.ESKA_REFERENCE_CONTROL === '1')
    return createPeriodicProject(root, [profile('Legacy', independent, 'Nonperiodical')], [
      profile('DayFilter', recorder, 'Day', true),
    ]);
  return createPeriodicProject(root, [
    profile('F_Probe01', independent, 'Day', true),
    profile('F_Probe02', recorder, 'Day'),
    profile('F_Probe03', recorder, 'Month'),
    profile('F_Probe04', recorder, 'RecorderPosition'),
    profile('F_Probe05', recorder, 'RecorderPosition', false, false, true),
    profile('F_Probe06', recorder, 'RecorderPosition', false, true),
    profile('F_Probe07', recorder, 'Second'),
  ], [
    profile('NoFilter', independent, 'Day'),
    profile('MonthFilter', independent, 'Month', true),
    profile('Named', independent, 'Second'),
    profile('SecondFilter', independent, 'Second', true),
    profile('NoPeriod', recorder, 'Nonperiodical'),
    profile('Annual', recorder, 'Year'),
    profile('DayFilter', recorder, 'Day', true),
    profile('DayFirst', recorder, 'Day', false, true),
    profile('DayLast', recorder, 'Day', false, false, true),
    profile('SecondFirst', recorder, 'Second', false, true),
    profile('BothSlices', recorder, 'RecorderPosition', false, true, true),
  ]);
}
