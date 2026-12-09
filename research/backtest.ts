// Research only: scores Strategy configurations over every 288-step window of the downloaded history (one per day)
// and over the kit's practice window, with research/ledger.ts (checked against grade-local by research/verify.ts).
// Usage: node research/backtest.ts <kit dir> ['{"entryZ":3}' ...]
import { Strategy, type Params } from '../strategy.ts';
import { history, practice, windows } from './data.ts';
import { runWindow, type Step } from './ledger.ts';

export function evaluate(ws: Step[][], params: Partial<Params>) {
  const scores = ws.map((w) => {
    const s = new Strategy({ replay: false, ...params });
    const r = runWindow(w, (line) => s.decide(line));
    return { score: Number(r.score) / 1e12, trades: r.trades, dd: r.ddPpm / 1e6 };
  });
  const xs = scores.map((s) => s.score).sort((a, b) => a - b);
  const q = (p: number) => xs[Math.min(xs.length - 1, Math.floor(p * xs.length))]!;
  return {
    n: xs.length,
    mean: xs.reduce((s, x) => s + x, 0) / xs.length,
    p10: q(0.1),
    p50: q(0.5),
    p90: q(0.9),
    max: xs[xs.length - 1]!,
    noTrade: scores.filter((s) => s.trades === 0).length,
    above1: scores.filter((s) => s.score > 1).length / xs.length,
    trades: scores.reduce((s, x) => s + x.trades, 0) / xs.length,
    scores,
  };
}

const fmt = (x: number) => x.toFixed(4);
if (import.meta.url === `file://${process.argv[1]}`) {
  const kit = process.argv[2]!;
  const ws = windows(history(), 288, 96);
  const prac = [practice(kit)];
  const configs = process.argv.slice(3).map((s) => JSON.parse(s) as Partial<Params>);
  if (configs.length === 0) configs.push({});
  for (const c of configs) {
    const h = evaluate(ws, c);
    const p = evaluate(prac, c);
    console.log(
      `${JSON.stringify(c)}\n  history n=${h.n} mean ${fmt(h.mean)} p10 ${fmt(h.p10)} p50 ${fmt(h.p50)} p90 ${fmt(h.p90)} max ${fmt(h.max)} >1 ${(h.above1 * 100).toFixed(1)}% trades ${h.trades.toFixed(1)} notrade ${h.noTrade}` +
        `  | practice ${fmt(p.mean)} (${p.scores[0]!.trades} trades, dd ${p.scores[0]!.dd})`,
    );
  }
}
