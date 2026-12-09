// Research only: does the pseudo-DEX history behave like the kit's real DEX candles? Over the practice window's own
// dates it compares, asset by asset, the real DEX series, the CEX series and the CEX series with pseudo-DEX noise:
// bar sd, lag-1 autocorrelation of returns, cross-asset return correlation, and the dislocation edge itself, the slope
// of the next one-bar trade's return (fill at the next open, exit at the open after) on the bot's signal
// -(z_own + z_common)/2, with a 95% block-bootstrap interval (blocks of 12 bars, 2000 resamples).
import { practice, history, ASSETS } from './data.ts';
import { pseudoDex } from './pseudodex.ts';
import type { Step } from './ledger.ts';

const kit = process.argv[2]!;
const dex = practice(kit);
const t0 = dex[0]![0]!.t;
const all = history();
const i0 = all.findIndex((s) => s[0]?.t === t0);
const cex = all.slice(i0, i0 + dex.length);
const pseudo = pseudoDex(all, 7).slice(i0, i0 + dex.length);

const series = (w: Step[], a: string, f: 'o' | 'c') => w.map((s) => Number(s.find((l) => l.asset === a)![f]));
const rets = (xs: number[]) => xs.slice(1).map((x, i) => Math.log(x / xs[i]!));
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const corr = (a: number[], b: number[]) => {
  const ma = mean(a), mb = mean(b);
  let ab = 0, aa = 0, bb = 0;
  a.forEach((x, i) => {
    ab += (x - ma) * (b[i]! - mb);
    aa += (x - ma) ** 2;
    bb += (b[i]! - mb) ** 2;
  });
  return ab / Math.sqrt(aa * bb);
};
const sd = (xs: number[]) => Math.sqrt(mean(xs.map((x) => (x - mean(xs)) ** 2)));

/** (signal, next trade return) pairs for every asset and bar, the signal built as strategy.ts builds it. */
function pairs(w: Step[]) {
  const out: { s: number; y: number; bar: number }[] = [];
  const v = [0, 0, 0];
  for (let k = 1; k + 2 < w.length; k++) {
    const z = [0, 0, 0];
    ASSETS.forEach((a, i) => {
      const c0 = Number(w[k - 1]!.find((l) => l.asset === a)!.c), c1 = Number(w[k]!.find((l) => l.asset === a)!.c);
      const r = Math.log(c1 / c0);
      z[i] = k > 16 && v[i]! > 0 ? r / Math.sqrt(v[i]!) : 0;
      v[i]! += (r * r - v[i]!) / Math.min(k, 96);
    });
    if (k <= 16) continue;
    ASSETS.forEach((a, i) => {
      const seen = z.slice(0, i + 1);
      const common = mean(seen);
      const s = -(z[i]! + common) / 2;
      const o1 = Number(w[k + 1]!.find((l) => l.asset === a)!.o), o2 = Number(w[k + 2]!.find((l) => l.asset === a)!.o);
      out.push({ s, y: Math.log(o2 / o1), bar: k });
    });
  }
  return out;
}
const slope = (ps: { s: number; y: number }[]) => {
  const ms = mean(ps.map((p) => p.s)), my = mean(ps.map((p) => p.y));
  let sy = 0, ss = 0;
  for (const p of ps) {
    sy += (p.s - ms) * (p.y - my);
    ss += (p.s - ms) ** 2;
  }
  return sy / ss;
};
const extreme = (ps: { s: number; y: number }[], th: number) => {
  const sel = ps.filter((p) => p.s >= th);
  return { n: sel.length, mean: sel.length ? mean(sel.map((p) => p.y)) : NaN };
};
function bootstrap(ps: { s: number; y: number; bar: number }[], stat: (q: typeof ps) => number) {
  const bars = [...new Set(ps.map((p) => p.bar))].sort((a, b) => a - b);
  const blocks: (typeof ps)[] = [];
  for (let i = 0; i < bars.length; i += 12) {
    const set = new Set(bars.slice(i, i + 12));
    blocks.push(ps.filter((p) => set.has(p.bar)));
  }
  let x = 1;
  const r = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const stats: number[] = [];
  for (let b = 0; b < 2000; b++) {
    const sample: typeof ps = [];
    for (let j = 0; j < blocks.length; j++) sample.push(...blocks[Math.floor(r() * blocks.length)]!);
    const v = stat(sample);
    if (Number.isFinite(v)) stats.push(v);
  }
  stats.sort((a, b) => a - b);
  return [stats[Math.floor(0.025 * stats.length)]!, stats[Math.floor(0.975 * stats.length)]!];
}

for (const [name, w] of [['kit DEX', dex], ['CEX', cex], ['pseudo-DEX', pseudo]] as const) {
  const rs = ASSETS.map((a) => rets(series(w, a, 'c')));
  const stats = ASSETS.map((a, i) => `${a} sd ${(sd(rs[i]!) * 100).toFixed(3)}% lag1 ${corr(rs[i]!.slice(1), rs[i]!.slice(0, -1)).toFixed(3)}`).join(' | ');
  const cc = `corr ETH-SOL ${corr(rs[0]!, rs[1]!).toFixed(2)} ETH-RAY ${corr(rs[0]!, rs[2]!).toFixed(2)} SOL-RAY ${corr(rs[1]!, rs[2]!).toFixed(2)}`;
  const ps = pairs(w);
  const sl = slope(ps);
  const [lo, hi] = bootstrap(ps, slope);
  const e3 = extreme(ps, 3);
  const [elo, ehi] = bootstrap(ps, (q) => extreme(q, 3).mean);
  console.log(`${name.padEnd(10)} ${stats}\n           ${cc}\n           edge: slope of next-bar return on signal ${(sl * 100).toFixed(3)}%/sd [95% ${(lo * 100).toFixed(3)}, ${(hi * 100).toFixed(3)}]; after signal>=3 (n=${e3.n}) mean next bar ${(e3.mean * 100).toFixed(3)}% [95% ${(elo * 100).toFixed(3)}, ${(ehi * 100).toFixed(3)}]`);
}
