const test = require('node:test');
const assert = require('node:assert/strict');
const { createConnectionMonitor } = require('../public/connection');

function fixture(probe) {
  let time = 1000, next = 0;
  const timers = new Map(), changes = [];
  const monitor = createConnectionMonitor({ probe, onChange: state => changes.push(state), now: () => time,
    schedule: (fn, delay) => { const id = ++next; timers.set(id, { fn, delay }); return id; },
    cancel: id => timers.delete(id),
  });
  return { monitor, changes, timers, advance: value => { time = value; },
    fire(delay) {
      const entry = [...timers].find(([, timer]) => timer.delay === delay);
      assert(entry, `Expected a ${delay}ms timer`);
      timers.delete(entry[0]); entry[1].fn();
    },
  };
}

test('network loss disables the connected state, retains last response, and automatically recovers', async () => {
  let reachable = true;
  const f = fixture(async () => { if (!reachable) throw Error('Wi-Fi lost'); return true; });
  await f.monitor.start();
  assert.deepEqual(f.monitor.snapshot(), { status: 'connected', lastSeen: 1000, failures: 0 });
  reachable = false;
  await f.monitor.check();
  assert.equal(f.monitor.snapshot().status, 'reconnecting');
  await f.monitor.check();
  await f.monitor.check();
  assert.deepEqual(f.monitor.snapshot(), { status: 'unavailable', lastSeen: 1000, failures: 3 });
  assert.equal([...f.timers.values()].filter(t => t.delay === 3000).length, 1);
  reachable = true; f.advance(16000);
  f.fire(3000);
  await f.monitor.check();
  assert.deepEqual(f.monitor.snapshot(), { status: 'connected', lastSeen: 16000, failures: 0 });
  f.monitor.stop();
  assert.equal(f.timers.size, 0);
});

test('hung requests time out and Retry now never overlaps the active probe', async () => {
  let calls = 0, signal;
  const f = fixture(value => { calls++; signal = value; return new Promise(() => {}); });
  const first = f.monitor.start();
  await Promise.resolve();
  const second = f.monitor.check();
  assert.equal(calls, 1);
  f.fire(4000);
  await Promise.all([first, second]);
  assert.equal(signal.aborted, true);
  assert.equal(f.monitor.snapshot().status, 'reconnecting');
  assert.equal(f.monitor.snapshot().lastSeen, null);
  f.monitor.stop();
});

test('initial outage can recover without reloading or losing a saved pairing key', async () => {
  let reachable = false;
  const f = fixture(async () => { if (!reachable) throw Error('Server down'); return true; });
  await f.monitor.start();
  assert.equal(f.monitor.snapshot().status, 'reconnecting');
  reachable = true;
  await f.monitor.check();
  assert.equal(f.monitor.snapshot().status, 'connected');
  f.monitor.stop();
});

test('hiding the page cancels even a hung check and removes its pending timers', async () => {
  let signal;
  const f = fixture(value => { signal = value; return new Promise(() => {}); });
  const pending = f.monitor.start();
  await Promise.resolve();
  f.monitor.stop();
  await pending;
  assert.equal(signal.aborted, true);
  assert.equal(f.timers.size, 0);
  assert.equal(f.changes.length, 1);
});

test('an unpaired response is reachable and prompts pairing instead of reporting an outage', async () => {
  let paired = false;
  const f = fixture(async () => paired);
  await f.monitor.start();
  assert.equal(f.monitor.snapshot().status, 'pairing');
  paired = true;
  await f.monitor.check();
  assert.equal(f.monitor.snapshot().status, 'connected');
  f.monitor.stop();
});

test('suspending cancels polling and ignores a stale response after the page resumes', async () => {
  let resolveOld, calls = 0;
  const f = fixture(async () => {
    calls++;
    return calls === 1 ? new Promise(resolve => { resolveOld = resolve; }) : true;
  });
  const old = f.monitor.start();
  await Promise.resolve();
  f.monitor.stop();
  await f.monitor.start();
  assert.equal(f.monitor.snapshot().status, 'connected');
  resolveOld(false); await old;
  assert.equal(f.monitor.snapshot().status, 'connected');
  assert.equal(calls, 2);
  f.monitor.stop();
  assert.equal(f.timers.size, 0);
});
