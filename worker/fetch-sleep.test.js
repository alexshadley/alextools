import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSleep } from './fetch-sleep.js';

test('parseSleep converts minutes to whole seconds', () => {
  assert.deepEqual(parseSleep('{"minutes":5,"reason":" waiting for a reply "}'), { seconds: 300, reason: 'waiting for a reply' });
  assert.deepEqual(parseSleep('{"minutes":0.001}'), { seconds: 1, reason: '' });
  assert.deepEqual(parseSleep('{"minutes":60}'), { seconds: 3600, reason: '' });
});

test('parseSleep rejects invalid lengths', () => {
  assert.match(parseSleep('{"minutes":61}').error, /at most 60/);
  assert.ok(parseSleep('{"minutes":0}').error);
  assert.ok(parseSleep('{"minutes":"5"}').error);
  assert.ok(parseSleep('{}').error);
  assert.ok(parseSleep('not json').error);
});
