import test from 'node:test';
import assert from 'node:assert/strict';
import { CronError, nextRun, parseCron, upcomingRuns } from './cron.js';

const at = (value) => Date.parse(value);
const iso = (ms) => new Date(ms).toISOString();

test('next runs are strictly after the given instant', () => {
  assert.deepEqual(upcomingRuns('*/10 * * * *', 'UTC', at('2026-12-04T12:10:00Z'), 2).map(iso), [
    '2026-12-04T12:20:00.000Z', '2026-12-04T12:30:00.000Z',
  ]);
  assert.equal(iso(nextRun('*/10 * * * *', 'UTC', at('2026-12-04T12:09:59.999Z'))), '2026-12-04T12:10:00.000Z');
});

test('schedules follow the job time zone, including weekday ranges and names', () => {
  assert.deepEqual(upcomingRuns('0 8 * * mon-fri', 'America/New_York', at('2026-12-04T14:00:00Z'), 2).map(iso), [
    '2026-12-07T13:00:00.000Z', '2026-12-08T13:00:00.000Z',
  ]);
  assert.equal(iso(nextRun('@monthly', 'Asia/Kolkata', at('2026-12-04T00:00:00Z'))), '2026-12-31T18:30:00.000Z');
});

test('DST gaps are skipped and repeated hours run once', () => {
  assert.deepEqual(upcomingRuns('30 2 * * *', 'America/New_York', at('2026-03-07T12:00:00Z'), 2).map(iso), [
    '2026-03-09T06:30:00.000Z', '2026-03-10T06:30:00.000Z',
  ]);
  assert.deepEqual(upcomingRuns('30 1 * * *', 'America/New_York', at('2026-10-31T12:00:00Z'), 2).map(iso), [
    '2026-11-01T05:30:00.000Z', '2026-11-02T06:30:00.000Z',
  ]);
});

test('restricted day-of-month and day-of-week match either field', () => {
  assert.deepEqual(upcomingRuns('0 0 1 * 1', 'UTC', at('2026-12-01T00:00:00Z'), 2).map(iso), [
    '2026-12-07T00:00:00.000Z', '2026-12-14T00:00:00.000Z',
  ]);
});

test('invalid and impossible schedules are reported', () => {
  for (const bad of ['* * *', '60 * * * *', '5-1 * * * *', '*/0 * * * *', 'x * * * *']) {
    assert.throws(() => parseCron(bad), CronError);
  }
  assert.equal(nextRun('0 0 30 2 *', 'UTC', Date.now()), null);
});
