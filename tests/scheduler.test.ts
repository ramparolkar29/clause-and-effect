import test from 'node:test';
import assert from 'node:assert/strict';

import { dueForAutoSweep, startLoop } from '../src/server/scheduler';

test('due when enabled, armed and the clock day has not run yet', () => {
  assert.equal(
    dueForAutoSweep({ enabled: true, killSwitch: false, today: '2026-11-19', lastRun: null }),
    true,
  );
});

test('not due twice on the same clock day', () => {
  assert.equal(
    dueForAutoSweep({ enabled: true, killSwitch: false, today: '2026-11-19', lastRun: '2026-11-19' }),
    false,
  );
});

test('a new clock day re-arms the sweep', () => {
  assert.equal(
    dueForAutoSweep({ enabled: true, killSwitch: false, today: '2026-11-20', lastRun: '2026-11-19' }),
    true,
  );
});

test('kill switch pauses the sweep', () => {
  assert.equal(
    dueForAutoSweep({ enabled: true, killSwitch: true, today: '2026-11-19', lastRun: null }),
    false,
  );
});

test('disabling the loop wins over every other condition', () => {
  assert.equal(
    dueForAutoSweep({ enabled: false, killSwitch: false, today: '2026-11-19', lastRun: null }),
    false,
  );
});

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

test('startLoop polls, never overlaps and stops cleanly', async () => {
  let calls = 0;
  let active = 0;
  let maxActive = 0;

  const stop = startLoop(async () => {
    calls += 1;
    active += 1;
    maxActive = Math.max(maxActive, active);
    await wait(60);
    active -= 1;
  }, 20);

  await wait(130);
  stop();
  const settled = calls;
  await wait(60);

  assert.ok(settled >= 2, `expected repeated ticks, saw ${settled}`);
  assert.equal(maxActive, 1, 'ticks must not overlap');
  assert.equal(calls, settled, 'stop must halt further ticks');
});
