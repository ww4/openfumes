const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const TIMES = /^(\d{1,2}):(\d\d)-(\d{1,2}):(\d\d)$/;

/**
 * Opening hours in words, such as `Mon to Fri 6 AM to 10 PM`, one line for each set of days. Null for anything but plain
 * days and times. OpenStreetMap can also say things like "the first Sunday in May", and half of that would be wrong.
 */
export function readHours(text: string): string[] | null {
  if (text.trim() === '24/7') return ['Open 24 hours'];
  const lines: string[] = [];
  for (const rule of text.split(';').map((r) => r.trim()).filter(Boolean)) {
    const [, days, times] = /^((?:[A-Z][a-z](?:-[A-Z][a-z])?,? ?)*)(\S+)$/.exec(rule) ?? [];
    const when = days === undefined ? null : readDays(days.trim());
    const open = times === undefined ? null : readTimes(times);
    if (when === null || open === null) return null;
    lines.push(`${when} ${open}`);
  }
  return lines.length > 0 ? lines : null;
}

function readDays(text: string): string | null {
  if (text === '' || text === 'Mo-Su') return 'Daily';
  const parts = text.split(/, ?/).map((part) => {
    const days = part.split('-').map((day) => DAYS.indexOf(day));
    return days.includes(-1) ? null : days.map((day) => NAMES[day]).join(' to ');
  });
  return parts.includes(null) ? null : parts.join(', ');
}

function readTimes(text: string): string | null {
  if (text === 'off' || text === 'closed') return 'closed';
  const spans = text.split(',').map((span) => {
    const [, h1, m1, h2, m2] = TIMES.exec(span) ?? [];
    if (h1 === undefined) return null;
    if (Number(h1) === 0 && Number(m1) === 0 && Number(h2) === 24) return '24 hours';
    return `${clock(Number(h1), m1!)} to ${clock(Number(h2), m2!)}`;
  });
  return spans.includes(null) ? null : spans.join(', ');
}

function clock(hour: number, minute: string): string {
  const h = hour % 24;
  if (h === 0 && minute === '00') return 'midnight';
  return `${h % 12 || 12}${minute === '00' ? '' : `:${minute}`} ${h < 12 ? 'AM' : 'PM'}`;
}
