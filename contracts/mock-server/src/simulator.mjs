// Simulates a branch: customers take tickets, agents call / serve / miss them.
// Uses the same Branch methods the REST API uses, so every event is real.
import { ApiError } from './state.mjs';

const MIX = [
  ['svc_cash', 0.55],
  ['svc_account', 0.12],
  ['svc_loans', 0.13],
  ['svc_transfer', 0.2],
];

export function createSimulator(store, { speed = 10, arrivalMeanSec = 25, noShowRate = 0.1, log = () => {} } = {}) {
  let running = false;
  const arrivalTimers = new Map();
  const counterTimers = new Map(); // `${branchId}|${counterId}` → timer

  const rnd = (a, b) => a + Math.random() * (b - a);
  const expo = (mean) => -Math.log(1 - Math.random()) * mean;
  const wait = (sec, fn) => setTimeout(fn, Math.max(5, (sec * 1000) / speed));

  function pickService() {
    let r = Math.random();
    for (const [id, p] of MIX) if ((r -= p) < 0 && store.services.get(id)?.active) return id;
    return [...store.services.values()].find((s) => s.active)?.id;
  }

  function scheduleArrival(branch, mean) {
    arrivalTimers.set(branch.id, wait(expo(mean), () => {
      if (!running) return;
      const serviceId = pickService();
      if (serviceId) {
        const prio = Math.random() < 0.08 ? [...store.priorityCategories.values()].find((p) => p.active)?.id ?? null : null;
        try {
          branch.issue({ serviceId, priorityCategoryId: prio });
        } catch (e) {
          if (!(e instanceof ApiError)) throw e;
        }
      }
      scheduleArrival(branch, mean);
    }));
  }

  function step(branch, counterId) {
    if (!running) return;
    const schedule = (cid, sec) => scheduleCounter(branch, cid, sec);
    const c = branch.counters.get(counterId);
    if (!c || c.status !== 'open') return schedule(counterId, 10);
    const cur = c.currentTicketId ? branch.tickets.get(c.currentTicketId) : null;
    try {
      if (!cur || !['called', 'serving'].includes(cur.status)) {
        branch.callNext(counterId);
        return schedule(counterId, rnd(4, 15)); // customer walks to the counter
      }
      if (cur.status === 'called') {
        if (Math.random() < noShowRate) {
          // autoRecall policy handles it by itself; other policies: agent presses "miss"
          if (branch.setting('missedCall.policy', cur.serviceId) === 'autoRecall') return schedule(counterId, 15);
          if (Math.random() < 0.5) branch.recall(counterId);
          else branch.miss(counterId);
          return schedule(counterId, rnd(3, 8));
        }
        if (Math.random() < 0.04 && branch.setting('transfer.enabled')) {
          const others = [...store.services.values()].filter((s) => s.active && s.id !== cur.serviceId);
          if (others.length) {
            branch.transfer(counterId, others[Math.floor(Math.random() * others.length)].id);
            return schedule(counterId, rnd(2, 5));
          }
        }
        branch.start(counterId);
        const base = cur.serviceId === 'svc_cash' ? 150 : cur.serviceId === 'svc_transfer' ? 360 : 700;
        return schedule(counterId, rnd(base * 0.4, base * 1.4));
      }
      // serving
      branch.complete(counterId);
      return schedule(counterId, rnd(3, 12));
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      return schedule(counterId, e.code === 'queue_empty' ? rnd(5, 15) : 5);
    }
  }

  function scheduleCounter(branch, counterId, sec) {
    const k = `${branch.id}|${counterId}`;
    clearTimeout(counterTimers.get(k));
    counterTimers.set(k, wait(sec, () => step(branch, counterId)));
  }

  return {
    get running() {
      return running;
    },
    get speed() {
      return speed;
    },
    start(opts = {}) {
      if (opts.speed) speed = opts.speed;
      if (running) return;
      running = true;
      log(`simulator on (speed x${speed})`);
      for (const b of store.branches.values()) {
        // smaller branches get fewer customers
        scheduleArrival(b, arrivalMeanSec * Math.max(1, 4 / Math.max(1, b.counters.size)));
        for (const id of b.counters.keys()) scheduleCounter(b, id, rnd(1, 10));
      }
    },
    stop() {
      running = false;
      for (const t of arrivalTimers.values()) clearTimeout(t);
      arrivalTimers.clear();
      for (const t of counterTimers.values()) clearTimeout(t);
      counterTimers.clear();
      log('simulator off');
    },
  };
}
