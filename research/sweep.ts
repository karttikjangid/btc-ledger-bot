// Research only: exhaustive single-order sweep over the whole practice window on the exact ledger: every order's pct
// (20..100), a shift of one step, removal, and an added dust-closing sell after every order, repeated until no change
// raises (score, then final BTC). Looks for the pBTC that integer flooring leaves on the table.
// Usage: node research/sweep.ts <kit dir> <schedule in> <schedule out>
import { readFileSync, writeFileSync } from 'node:fs';
import { practice, ASSETS } from './data.ts';
import { runWindow, type Step } from './ledger.ts';
import type { Order } from './optimize.ts';

function exact(steps: Step[], orders: Order[]): { score: bigint; final: bigint; trades: number } {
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
  return { score: r.trades > 0 ? r.score : 0n, final: r.final, trades: r.trades };
}

const better = (a: { score: bigint; final: bigint }, b: { score: bigint; final: bigint }) => a.score > b.score || (a.score === b.score && a.final > b.final);
const valid = (orders: Order[]) => new Set(orders.map((o) => `${o.step}:${o.asset}`)).size === orders.length;

const steps = practice(process.argv[2]!);
let orders = (JSON.parse(readFileSync(process.argv[3]!, 'utf8')) as { orders: Order[] }).orders;
let cur = exact(steps, orders);
console.log('start', cur);
for (let pass = 0; pass < 10; pass++) {
  let best: { orders: Order[]; r: ReturnType<typeof exact> } | null = null;
  const consider = (cand: Order[]) => {
    if (!valid(cand)) return;
    const r = exact(steps, cand);
    if (better(r, best?.r ?? cur)) best = { orders: cand, r };
  };
  for (let i = 0; i < orders.length; i++) {
    const o = orders[i]!;
    const rest = orders.filter((_, j) => j !== i);
    for (let p = 20; p <= 100; p++) if (p !== o.pct) consider([...rest, { ...o, pct: p }]);
    for (const d of [-1, 1]) if (o.step + d >= 0 && o.step + d < steps.length - 1) consider([...rest, { ...o, step: o.step + d }]);
    consider(rest);
    // a dust-closing sell of the same asset one to three steps later
    for (let d = 1; d <= 3; d++) if (o.step + d < steps.length - 1) for (const a of ASSETS) consider([...orders, { step: o.step + d, asset: a, side: 'sell', pct: 20 }]);
  }
  if (!best) break;
  orders = (best as { orders: Order[] }).orders;
  cur = (best as { r: ReturnType<typeof exact> }).r;
  console.log(`pass ${pass}:`, cur);
  writeFileSync(process.argv[4]!, JSON.stringify({ score: String(cur.score), final: String(cur.final), orders }));
}
console.log('done', cur);
