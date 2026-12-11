import { readHours } from './hours.js';

test.each<[string, string[] | null]>([
  ['24/7', ['Open 24 hours']],
  ['Mo-Su 06:00-22:00', ['Daily 6 AM to 10 PM']],
  ['06:00-23:30', ['Daily 6 AM to 11:30 PM']],
  ['Mo-Fr 05:30-24:00; Sa,Su 07:00-12:00,13:00-21:00', ['Mon to Fri 5:30 AM to midnight', 'Sat, Sun 7 AM to 12 PM, 1 PM to 9 PM']],
  ['Mo-Sa 06:00-22:00; Su off', ['Mon to Sat 6 AM to 10 PM', 'Sun closed']],
  ['Mo-Su 00:00-24:00', ['Daily 24 hours']],
  ['Mo-Fr 06:00-22:00; PH off', null],
  ['Apr-Oct: 06:00-22:00', null],
  ['sunrise-sunset', null],
])('%s', (text, lines) => {
  expect(readHours(text)).toEqual(lines);
});
