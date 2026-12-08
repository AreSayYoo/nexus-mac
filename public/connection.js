'use strict';

// Kept separate from the page so network loss and recovery can be tested without a Mac.
(function (root) {
  function createConnectionMonitor({ probe, onChange, interval = 3000, timeout = 4000,
    now = Date.now, schedule = setTimeout, cancel = clearTimeout }) {
    let state = { status: 'connecting', lastSeen: null, failures: 0 };
    let active = false, generation = 0, timer = null, pending = null, controller = null;
    const publish = patch => { state = { ...state, ...patch }; onChange({ ...state }); };
    function stop() {
      active = false;
      generation++;
      cancel(timer);
      controller?.abort();
      pending = null;
    }
    function check() {
      if (!active) return Promise.resolve();
      if (pending) return pending;
      cancel(timer);
      const attempt = generation;
      const attemptController = new AbortController();
      controller = attemptController;
      const signal = attemptController.signal;
      let deadline;
      const timedOut = new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(Error('Connection check cancelled')), { once: true });
        deadline = schedule(() => {
          attemptController.abort();
          reject(Error('Connection check timed out'));
        }, timeout);
      });
      pending = (async () => {
        try {
          const paired = await Promise.race([Promise.resolve().then(() => probe(signal)), timedOut]);
          if (attempt !== generation) return;
          publish({ status: paired ? 'connected' : 'pairing', lastSeen: now(), failures: 0 });
        } catch {
          if (attempt !== generation) return;
          const failures = state.failures + 1;
          publish({ status: failures >= 3 ? 'unavailable' : 'reconnecting', failures });
        } finally {
          cancel(deadline);
          if (attempt === generation) {
            pending = null;
            if (active) timer = schedule(check, interval);
          }
        }
      })();
      return pending;
    }
    function start() {
      if (active) return check();
      active = true;
      publish({ status: state.lastSeen === null ? 'connecting' : 'reconnecting', failures: 0 });
      return check();
    }
    return { start, stop, check, snapshot: () => ({ ...state }) };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { createConnectionMonitor };
  else root.createConnectionMonitor = createConnectionMonitor;
})(typeof window === 'undefined' ? globalThis : window);
