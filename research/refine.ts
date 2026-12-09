// Research only: greedy refinement of a practice-window schedule on the exact ledger. Each pass finds the step where
// the drawdown binds, tries every single change to the orders near it (shift one step, resize, split an order into
// two legs a few steps apart, add a partial order, drop an order) and keeps the best change that raises the score.
// Usage: node research/refine.ts <kit dir> <schedule.json in> <schedule.json out> [radius]
import { readFileSync, writeFileSync } from 'node:fs';
import { practice, ASSETS } from './data.ts';
import { runWindow, type Step } from './ledger.ts';
import { scoreSchedule, type Order } from './optimize.ts';

function worstStep(steps: Step[], orders: Order[]): number {
  const key = new Map(orders.map((o) => [`${o.step}:${o.asset}`, o]));
  let k = -1;
  let lastT = -1;
  const r = runWindow(steps, (line) => {
    const c = JSON.parse(line);
    if (c.t !== lastT) {
      k += 1;
      lastT = c.t;
    }
    const o = key.get(`${k}:${c.asset}`);
    return o ? `{"action":"${o.side}","pct":${o.pct}}` : '{"action":"hold"}';
  });
  let peak = r.curve[0]!;
  let worst = 0;
  let wi = 0;
  r.curve.forEach((e, i) => {
    if (e > peak) peak = e;
    const d = Number(peak - e) / Number(peak);
    if (d > worst) {
      worst = d;
      wi = i;
    }
  });
  return wi - 1; // curve index i is the close of step i-1
}

const norm = (orders: Order[]): Order[] | null => {
  const seen = new Set<string>();
  for (const o of orders) {
    const k = `${o.step}:${o.asset}`;
    if (seen.has(k) || o.step < 0 || o.pct < 20 || o.pct > 100) return null;
    seen.add(k);
  }
  return [...orders].sort((a, b) => a.step - b.step || ASSETS.indexOf(a.asset as never) - ASSETS.indexOf(b.asset as never));
};

function* neighbours(orders: Order[], near: number, radius: number, last: number): Generator<Order[]> {
  for (let i = 0; i < orders.length; i++) {
    const o = orders[i]!;
    if (Math.abs(o.step - near) > radius) continue;
    const without = orders.filter((_, j) => j !== i);
    for (const d of [-2, -1, 1, 2]) {
      if (o.step + d >= 0 && o.step + d < last) yield [...without, { ...o, step: o.step + d }];
    }
    for (let p = 20; p <= 100; p++) if (p !== o.pct) yield [...without, { ...o, pct: p }];
    yield without;
    // drop this order together with any other near it (collapses a sell-then-rebuy round trip)
    for (let j = i + 1; j < orders.length; j++) {
      if (Math.abs(orders[j]!.step - o.step) <= radius) yield orders.filter((_, m) => m !== i && m !== j);
    }
    // a buy of another asset in its place, its matching sell moved to that asset too
    if (o.side === 'buy') {
      const sellIdx = orders.findIndex((x, m) => m > i && x.asset === o.asset && x.side === 'sell');
      for (const a of ASSETS) {
        if (a === o.asset) continue;
        const swapped = orders.map((x, m) => (m === i || m === sellIdx ? { ...x, asset: a } : x));
        yield swapped;
      }
    }
    // split into two legs: p1 now, p2 d steps later
    for (let d = 1; d <= 3; d++) {
      if (o.step + d >= last) continue;
      for (let p1 = 20; p1 <= 95; p1 += 1) {
        const p2s = o.side === 'sell' ? [100] : [100 - p1, 100 - p1 - 1, 100 - p1 - 2, 100 - p1 - 5].filter((x) => x >= 20);
        for (const p2 of p2s) yield [...without, { ...o, pct: p1 }, { ...o, step: o.step + d, pct: p2 }];
      }
    }
  }
}

/** The curve of a schedule: final BTC, score and each step's drawdown (index = step). */
export function curveOf(steps: Step[], orders: Order[]) {
  const key = new Map(orders.map((o) => [`${o.step}:${o.asset}`, o]));
  let k = -1;
  let lastT = -1;
  const r = runWindow(steps, (line) => {
    const c = JSON.parse(line);
    if (c.t !== lastT) {
      k += 1;
      lastT = c.t;
    }
    const o = key.get(`${k}:${c.asset}`);
    return o ? `{"action":"${o.side}","pct":${o.pct}}` : '{"action":"hold"}';
  });
  let peak = r.curve[0]!;
  const dd = r.curve.map((e) => {
    if (e > peak) peak = e;
    return Number(peak - e) / Number(peak);
  });
  return { final: Number(r.final) / 1e12, score: r.trades > 0 ? r.score : 0n, dd: dd.slice(1) };
}

/** Objective: the true score (target null), or final BTC less a steep penalty on every drawdown above `target`. */
export function objective(steps: Step[], orders: Order[], target: number | null): { value: number; focus: number; score: bigint } {
  const c = curveOf(steps, orders);
  let focus = 0;
  let worst = -1;
  c.dd.forEach((d, i) => {
    if (d > worst) {
      worst = d;
      focus = i;
    }
  });
  if (target === null) return { value: Number(c.score), focus: Math.min(focus, steps.length - 1), score: c.score };
  let excess = 0;
  let worstEx = 0;
  c.dd.forEach((d, i) => {
    if (d > target) {
      excess += d - target;
      if (d - target > worstEx) {
        worstEx = d - target;
        focus = i;
      }
    }
  });
  return { value: c.final - 100 * excess, focus: Math.min(focus, steps.length - 1), score: c.score };
}

export function refine(steps: Step[], start: Order[], target: number | null, radius: number, passes: number, log = false): Order[] {
  let orders = norm(start)!;
  let cur = objective(steps, orders, target);
  for (let pass = 0; pass < passes; pass++) {
    let best: { orders: Order[]; value: number } | null = null;
    for (const cand of neighbours(orders, cur.focus, radius, steps.length - 1)) {
      const c = norm(cand);
      if (!c) continue;
      const v = objective(steps, c, target).value;
      if (v > cur.value && (!best || v > best.value)) best = { orders: c, value: v };
    }
    if (!best) break;
    orders = best.orders;
    cur = objective(steps, orders, target);
    if (log) console.log(`  pass ${pass}: focus ${cur.focus} value ${cur.value} score ${cur.score}`);
  }
  return orders;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const steps = practice(process.argv[2]!);
  const input = JSON.parse(readFileSync(process.argv[3]!, 'utf8')) as { orders: Order[] };
  const out = process.argv[4]!;
  const radius = Number(process.argv[5] ?? 4);
  let bestOrders = norm(input.orders)!;
  let bestScore = scoreSchedule(steps, bestOrders);
  console.log('start', bestScore);
  for (const t of [null, 0.0052, 0.0051, 0.005, 0.0049, 0.0048, 0.0046, 0.0044]) {
    const fixed = t === null ? bestOrders : refine(steps, bestOrders, t, radius, 30);
    const polished = refine(steps, fixed, null, radius, 30);
    const s = scoreSchedule(steps, polished);
    console.log(`target ${t}: score ${s}`);
    if (s > bestScore) {
      bestScore = s;
      bestOrders = polished;
      writeFileSync(out, JSON.stringify({ score: String(s), orders: polished }));
    }
  }
  console.log('best', bestScore);
}
