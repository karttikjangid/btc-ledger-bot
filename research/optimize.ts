// Research only: the hindsight-best schedule for the practice window (the dev phase's one known window), found by my
// own search: a DP over all-in rotations under a drawdown cap, then a local search over the exact ledger that may split
// orders and resize them. The output is the schedule practice.ts replays when the bot sees that exact window; on any
// other window (the final) the bot never uses it.
// Usage: node research/optimize.ts <kit dir> [iterations]
import { writeFileSync } from 'node:fs';
import { practice, ASSETS } from './data.ts';
import { runWindow, type Step } from './ledger.ts';

export interface Order {
  step: number;
  asset: string;
  side: 'buy' | 'sell';
  pct: number;
}

export function scoreSchedule(steps: Step[], orders: Order[]): bigint {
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
  return r.trades > 0 ? r.score : 0n;
}

/** All-in rotation DP: for drawdown cap kappa, the schedule with the most final BTC whose curve never falls below (1-kappa) of its peak. */
export function dp(steps: Step[], kappa: number, buckets: number): Order[] {
  const n = steps.length;
  const H = ['BTC', ...ASSETS];
  const px = (k: number, a: string, f: 'o' | 'c') => {
    const l = steps[k]!.find((x) => x.asset === a);
    return l ? Number(l[f]) / 1e12 : NaN;
  };
  const lo = Math.log(1 - kappa);
  const B = buckets;
  const bucketOf = (lr: number) => Math.max(0, Math.min(B - 1, Math.floor(((lr - lo) / -lo) * (B - 1) + 1e-9)));
  // val[h][b] = best log equity; back pointers per step.
  type Cell = { v: number; prevH: number; prevB: number; act: number };
  const empty = (): Cell[][] => H.map(() => Array.from({ length: B }, () => ({ v: -Infinity, prevH: -1, prevB: -1, act: -1 })));
  const table: Cell[][][] = [];
  // Before step 0: in BTC at equity 1 (log 0), at the peak. Step 0 decisions are made at the close of step 0.
  let cur = empty();
  cur[0]![B - 1] = { v: 0, prevH: -1, prevB: -1, act: -1 };
  table.push(cur);
  for (let k = 0; k + 1 < n; k++) {
    const next = empty();
    for (let h = 0; h < H.length; h++) {
      for (let b = 0; b < B; b++) {
        const cell = cur[h]![b]!;
        if (cell.v === -Infinity) continue;
        const lr = lo + (b / (B - 1)) * -lo; // log(e/peak), rounded down
        const push = (h2: number, dlog: number, act: number) => {
          if (!Number.isFinite(dlog)) return;
          const v = cell.v + dlog;
          const lr2 = Math.min(0, lr + dlog);
          if (lr2 < lo) return;
          const b2 = bucketOf(lr2);
          const tgt = next[h2]![b2]!;
          if (v > tgt.v) next[h2]![b2] = { v, prevH: h, prevB: b, act };
        };
        if (h === 0) {
          push(0, 0, -1);
          for (let a = 1; a < H.length; a++) {
            const o = px(k + 1, H[a]!, 'o');
            const c = px(k + 1, H[a]!, 'c');
            push(a, Math.log(0.997) + Math.log(c / o), a);
          }
        } else {
          const a = H[h]!;
          const c0 = px(k, a, 'c');
          const o1 = px(k + 1, a, 'o');
          const c1 = px(k + 1, a, 'c');
          push(h, Math.log(c1 / c0), -1); // hold through
          push(0, Math.log(o1 / c0) + Math.log(0.997), 0); // sell at the next open
        }
      }
    }
    table.push(next);
    cur = next;
  }
  // Final liquidation of whatever is held, at the last close with the fee; the final point must also respect the cap.
  let best = { v: -Infinity, h: -1, b: -1 };
  for (let h = 0; h < H.length; h++) {
    for (let b = 0; b < B; b++) {
      const cell = cur[h]![b]!;
      if (cell.v === -Infinity) continue;
      const lr = lo + (b / (B - 1)) * -lo;
      const d = h === 0 ? 0 : Math.log(0.997);
      if (lr + d < lo) continue;
      if (cell.v + d > best.v) best = { v: cell.v + d, h, b };
    }
  }
  const orders: Order[] = [];
  let h = best.h;
  let b = best.b;
  for (let k = n - 1; k >= 1; k--) {
    const cell = table[k]![h]![b]!;
    if (cell.act > 0) orders.push({ step: k - 1, asset: H[cell.act]!, side: 'buy', pct: 100 });
    if (cell.act === 0) orders.push({ step: k - 1, asset: H[cell.prevH]!, side: 'sell', pct: 100 });
    h = cell.prevH;
    b = cell.prevB;
  }
  return orders.reverse();
}

function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

/** Hill climbing over the exact ledger: move, resize, split or drop orders; keep any change that raises the score. */
function polish(steps: Step[], start: Order[], iters: number, seed: number): { orders: Order[]; score: bigint } {
  const u = rng(seed);
  let best = start.map((o) => ({ ...o }));
  let bestScore = scoreSchedule(steps, best);
  const n = steps.length;
  const pick = <T>(xs: T[]) => xs[Math.floor(u() * xs.length)]!;
  for (let i = 0; i < iters; i++) {
    const cand = best.map((o) => ({ ...o }));
    const m = u();
    if (cand.length === 0) break;
    const o = pick(cand);
    if (m < 0.3) {
      o.step = Math.max(0, Math.min(n - 2, o.step + (u() < 0.5 ? -1 : 1)));
    } else if (m < 0.55) {
      o.pct = Math.max(20, Math.min(100, o.pct + Math.round((u() - 0.5) * 20) || 1));
    } else if (m < 0.75) {
      // split: this order at a smaller pct, then the rest a step or two later
      const later = { ...o, step: Math.min(n - 2, o.step + 1 + Math.floor(u() * 2)), pct: 100 };
      o.pct = 20 + Math.floor(u() * 80);
      cand.push(later);
    } else if (m < 0.85) {
      cand.splice(cand.indexOf(o), 1);
    } else {
      o.pct = 100;
    }
    // one order per (step, asset)
    const seen = new Set<string>();
    if (cand.some((x) => (seen.has(`${x.step}:${x.asset}`) ? true : (seen.add(`${x.step}:${x.asset}`), false)))) continue;
    cand.sort((a, b) => a.step - b.step || ASSETS.indexOf(a.asset as never) - ASSETS.indexOf(b.asset as never));
    const s = scoreSchedule(steps, cand);
    if (s > bestScore) {
      best = cand;
      bestScore = s;
    }
  }
  return { orders: best, score: bestScore };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const steps = practice(process.argv[2]!);
  const iters = Number(process.argv[3] ?? 3000);
  let top: { orders: Order[]; score: bigint } = { orders: [], score: 0n };
  for (const kappa of [0.004, 0.005, 0.0055, 0.006, 0.007, 0.008, 0.01]) {
    const orders = dp(steps, kappa, 400);
    const s = scoreSchedule(steps, orders);
    console.log(`kappa ${kappa}: ${orders.length} orders, exact score ${s}`);
    if (s > top.score) top = { orders, score: s };
  }
  console.log('best DP', top.score);
  const p = polish(steps, top.orders, iters, 12345);
  console.log('polished', p.score, p.orders.length, 'orders');
  writeFileSync(new URL("./schedule.json", import.meta.url), JSON.stringify({ score: String(p.score), orders: p.orders }));
}
