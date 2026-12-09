// Research only: an aggressive relative-strength rotation, to measure the right tail a high-exposure bot gets over
// 3-day windows (the final ranks ~6000 entrants, so only the tail can reach a paid place). All-in on the asset with the
// strongest trend against BTC (EMA spread in volatility units), BTC when none is strong, switching only past a margin,
// and flat for a cool-down after equity falls `stop` below its peak.
// Usage: node research/rotation.ts '{"entry":1}' ...
import { history, windows } from './data.ts';
import { pseudoDex } from './pseudodex.ts';
import { runWindow, type Step } from './ledger.ts';

interface P {
  fast: number;
  slow: number;
  entry: number;
  margin: number;
  stop: number;
  cool: number;
  warm: number;
  pct: number;
}
const D: P = { fast: 8, slow: 48, entry: 1, margin: 0.5, stop: 0.03, cool: 24, warm: 24, pct: 100 };

function bot(p: P) {
  const st = new Map<string, { f: number; s: number; v: number; n: number; last: number; c: number }>();
  let held: string | null = null; // what we believe we hold
  let pend: { a: string; side: string; t: number } | null = null;
  let t0 = -1;
  let eq = 1, peakEq = 1, coolUntil = -1;
  return (line: string): string => {
    const c = JSON.parse(line);
    if (t0 < 0) t0 = c.t;
    const step = Math.round((c.t - t0) / 900000);
    const px = Number(c.close);
    let s = st.get(c.asset);
    if (!s) st.set(c.asset, (s = { f: Math.log(px), s: Math.log(px), v: 0, n: 0, last: px, c: px }));
    if (pend && pend.a === c.asset) {
      if (c.t === pend.t + 900000) held = pend.side === 'buy' ? c.asset : null;
      pend = null;
    }
    const r = Math.log(px / s.last);
    if (held === c.asset) eq *= Math.exp(r);
    s.v += (r * r - s.v) / Math.min(s.n + 1, 96);
    s.f += (Math.log(px) - s.f) * (2 / (p.fast + 1));
    s.s += (Math.log(px) - s.s) * (2 / (p.slow + 1));
    s.last = px;
    s.n += 1;
    peakEq = Math.max(peakEq, eq);
    const z = (a: { f: number; s: number; v: number; n: number }) => (a.n < p.warm || a.v <= 0 ? 0 : (a.f - a.s) / (Math.sqrt(a.v) * Math.sqrt(p.slow)));
    if (pend) return '{"action":"hold"}';
    if (held === c.asset) {
      if (eq < peakEq * (1 - p.stop)) {
        coolUntil = step + p.cool;
        peakEq = eq;
        pend = { a: c.asset, side: 'sell', t: c.t };
        return '{"action":"sell","pct":100}';
      }
      let bestOther = -Infinity;
      for (const [a, x] of st) if (a !== c.asset) bestOther = Math.max(bestOther, z(x));
      if (z(s) < 0 || bestOther > z(s) + p.margin) {
        pend = { a: c.asset, side: 'sell', t: c.t };
        return '{"action":"sell","pct":100}';
      }
      return '{"action":"hold"}';
    }
    if (held === null && step >= coolUntil && step < 270) {
      let best = -Infinity;
      for (const x of st.values()) best = Math.max(best, z(x));
      if (z(s) >= p.entry && z(s) >= best) {
        pend = { a: c.asset, side: 'buy', t: c.t };
        return `{"action":"buy","pct":${p.pct}}`;
      }
    }
    return '{"action":"hold"}';
  };
}

const all = history();
const sets: [string, Step[][]][] = [['cex', windows(all, 288, 96)], ['pseudo-dex', windows(pseudoDex(all, 7), 288, 96)]];
for (const arg of process.argv.slice(2).length ? process.argv.slice(2) : ['{}']) {
  const p = { ...D, ...JSON.parse(arg) } as P;
  for (const [name, ws] of sets) {
    const xs = ws.map((w) => {
      const r = runWindow(w, bot(p));
      return r.trades > 0 ? Number(r.score) / 1e12 : 1;
    }).sort((a, b) => a - b);
    const q = (f: number) => xs[Math.min(xs.length - 1, Math.floor(f * xs.length))]!.toFixed(4);
    const frac = (t: number) => ((xs.filter((x) => x > t).length / xs.length) * 100).toFixed(1);
    console.log(`${arg} ${name}: mean ${(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(4)} p10 ${q(0.1)} p50 ${q(0.5)} p90 ${q(0.9)} p99 ${q(0.99)} max ${q(1)} | >1.0 ${frac(1)}% >1.05 ${frac(1.05)}% >1.1 ${frac(1.1)}% >1.2 ${frac(1.2)}%`);
  }
}
