// Research only: scores Strategy settings on pseudo-DEX windows (research/pseudodex.ts) cut from two years of CEX
// history, on the raw CEX windows, and on the kit's real DEX practice window.
// Usage: node research/tune.ts <kit dir> ['{"threshold":3}' ...]
import { practice, history, windows } from './data.ts';
import { pseudoDex } from './pseudodex.ts';
import { evaluate } from './backtest.ts';
import type { Params } from '../strategy.ts';

const kit = process.argv[2]!;
const all = history();
const dexLike = windows(pseudoDex(all, 7), 288, 96);
const raw = windows(all, 288, 96);
const prac = [practice(kit)];
const configs = process.argv.slice(3).map((s) => JSON.parse(s) as Partial<Params>);
if (configs.length === 0) configs.push({});
const f = (x: number) => x.toFixed(5);
for (const c of configs) {
  const d = evaluate(dexLike, c);
  const r = evaluate(raw, c);
  const p = evaluate(prac, c);
  console.log(`${JSON.stringify(c)}\n  pseudo-dex mean ${f(d.mean)} p10 ${f(d.p10)} p50 ${f(d.p50)} p90 ${f(d.p90)} | cex mean ${f(r.mean)} p50 ${f(r.p50)} | practice ${f(p.mean)} notrade ${d.noTrade + r.noTrade}`);
}
