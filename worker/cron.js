// A small five-field cron parser (minute hour day-of-month month day-of-week) that finds the
// next matching minute in an IANA time zone. Supports *, lists, ranges, steps, month and weekday
// names, and the @hourly/@daily/@weekly/@monthly/@yearly macros.

const MACROS = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, names: MONTHS, offset: 1 },
  { name: 'day of week', min: 0, max: 7, names: DAYS, offset: 0 },
];
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export class CronError extends Error {}

function value(text, field) {
  const lower = text.toLowerCase();
  const named = field.names?.indexOf(lower) ?? -1;
  if (named >= 0) return named + field.offset;
  if (!/^\d+$/.test(text)) throw new CronError(`Invalid ${field.name} value “${text}”.`);
  const number = Number(text);
  if (number < field.min || number > field.max) {
    throw new CronError(`${field.name[0].toUpperCase()}${field.name.slice(1)} must be between ${field.min} and ${field.max}.`);
  }
  return number;
}

function parseField(text, field) {
  const values = new Set();
  for (const item of text.split(',')) {
    const [range, stepText, extra] = item.split('/');
    if (extra !== undefined || !range) throw new CronError(`Invalid ${field.name} “${item}”.`);
    let step = 1;
    if (stepText !== undefined) {
      if (!/^\d+$/.test(stepText) || Number(stepText) < 1) throw new CronError(`Invalid ${field.name} step “${stepText}”.`);
      step = Number(stepText);
    }
    let start;
    let end;
    if (range === '*') {
      [start, end] = [field.min, field.max];
    } else if (range.includes('-')) {
      const [left, right, more] = range.split('-');
      if (more !== undefined) throw new CronError(`Invalid ${field.name} range “${range}”.`);
      [start, end] = [value(left, field), value(right, field)];
      if (start > end) throw new CronError(`Invalid ${field.name} range “${range}”.`);
    } else {
      start = value(range, field);
      end = stepText === undefined ? start : field.max;
    }
    for (let number = start; number <= end; number += step) values.add(number);
  }
  return values;
}

/** Parses a cron expression, throwing CronError with a readable message when it is invalid. */
export function parseCron(expression) {
  if (typeof expression !== 'string') throw new CronError('Schedule must be a cron expression.');
  const trimmed = expression.trim().replace(/\s+/g, ' ');
  const source = MACROS[trimmed.toLowerCase()] ?? trimmed;
  const parts = source.split(' ');
  if (parts.length !== 5) {
    throw new CronError('Use five cron fields: minute hour day-of-month month day-of-week (for example “0 8 * * 1-5”).');
  }
  const [minutes, hours, days, months, weekdays] = parts.map((part, index) => parseField(part, FIELDS[index]));
  if (weekdays.delete(7)) weekdays.add(0);
  return {
    minutes, hours, days, months, weekdays,
    // Standard cron: when both day fields are restricted, a day matches either of them.
    anyDay: !parts[2].startsWith('*') && !parts[4].startsWith('*'),
  };
}

const formatters = new Map();
function formatter(timeZone) {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    });
    formatters.set(timeZone, format);
  }
  return format;
}

export function isValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone) return false;
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** Returns the local wall-clock time of an instant, encoded as a UTC timestamp. */
function wallTime(instant, timeZone) {
  const parts = Object.fromEntries(
    formatter(timeZone).formatToParts(new Date(instant)).map(({ type, value: part }) => [type, Number(part)]),
  );
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
}

/** Converts a wall-clock time to its earliest real instant, or null inside a DST gap. */
function instantFor(wall, timeZone) {
  const candidates = [wall - 12 * 60 * MINUTE, wall + 12 * 60 * MINUTE]
    .map((probe) => wall - (wallTime(probe, timeZone) - Math.floor(probe / MINUTE) * MINUTE))
    .filter((instant) => wallTime(instant, timeZone) === wall);
  return candidates.length ? Math.min(...candidates) : null;
}

function dayMatches(spec, date) {
  const dom = spec.days.has(date.getUTCDate());
  const dow = spec.weekdays.has(date.getUTCDay());
  return spec.anyDay ? dom || dow : dom && dow;
}

/** Returns the first matching minute strictly after `afterMs`, as epoch milliseconds, or null. */
export function nextRun(spec, timeZone, afterMs) {
  const parsed = typeof spec === 'string' ? parseCron(spec) : spec;
  let wall = Math.floor(wallTime(afterMs, timeZone) / MINUTE) * MINUTE + MINUTE;
  const limit = wall + 5 * 366 * DAY;
  while (wall < limit) {
    const date = new Date(wall);
    if (!parsed.months.has(date.getUTCMonth() + 1)) {
      wall = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    } else if (!dayMatches(parsed, date)) {
      wall = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
    } else if (!parsed.hours.has(date.getUTCHours())) {
      wall = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours() + 1);
    } else if (!parsed.minutes.has(date.getUTCMinutes())) {
      wall += MINUTE;
    } else {
      const instant = instantFor(wall, timeZone);
      // Skip wall times that do not exist (spring forward) or already happened (fall back).
      if (instant !== null && instant > afterMs) return instant;
      wall += MINUTE;
    }
  }
  return null;
}

/** Returns up to `count` upcoming runs after `afterMs`. */
export function upcomingRuns(spec, timeZone, afterMs, count = 3) {
  const parsed = typeof spec === 'string' ? parseCron(spec) : spec;
  const runs = [];
  let cursor = afterMs;
  while (runs.length < count) {
    const next = nextRun(parsed, timeZone, cursor);
    if (next === null) break;
    runs.push(next);
    cursor = next;
  }
  return runs;
}
