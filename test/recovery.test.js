import assert from 'node:assert/strict';
import test from 'node:test';
import { runFrames } from '../public/frames.js';
import { faultFields } from '../shared/diagnostics.js';

test('a bad frame retries; persistent faults slow retries and clear the notice on recovery', () => {
  const queue = [], timers = [], faults = [], notices = [];
  let works = false, good = 0;
  runFrames(() => {
    if (!works) throw new Error('drawing');
    good++;
  }, (e) => faults.push(e.message), (paused) => notices.push(paused), (cb) => queue.push(cb), (cb, ms) => {
    assert.equal(ms, 1000);
    timers.push(cb);
  });
  for (works of [false, false, true, false, false, false]) queue.shift()(0);
  assert.equal(good, 1);
  assert.deepEqual(faults, Array(5).fill('drawing'));
  assert.equal(queue.length, 0);
  assert.deepEqual(notices, [true]);
  timers.shift()();
  queue.shift()(1000);
  assert.equal(timers.length, 1);
  timers.shift()();
  works = true;
  queue.shift()(2000);
  assert.equal(good, 2);
  assert.deepEqual(notices, [true, false]);
  assert.equal(timers.length, 0);
  assert.equal(queue.length, 1);
});

test('journal records accept bundle coordinates and bounded durations, never free text', () => {
  const fields = { kind: 'frame-error', error: 'ReferenceError', file: 'main-XPRDCLGK.js', line: 12, col: 843 };
  assert.deepEqual(faultFields({ ...fields, stack: 'private', name: 'private' }), fields);
  assert.deepEqual(faultFields({ kind: 'frame-gap', ms: 2300 }), { kind: 'frame-gap', ms: 2300 });
  assert.deepEqual(faultFields({ kind: 'message-error', error: 'arbitrary', file: 'private.js', ms: Infinity }), { kind: 'message-error' });
  assert.equal(faultFields({ kind: 'invented' }), null);
});
