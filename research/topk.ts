// Research only: for each candidate strategy, the share of historical 3-day windows (pseudo-DEX, research/pseudodex.ts)
// in which it beats every bot of a modelled field of 2000 (about the same quantile as the top 3 of 6000), plus its
// mean and median score and how often it beats the field's 99th percentile and median.
// Usage: node research/topk.ts [fieldSize=2000] [stride=192]
import { history, windows } from './data.ts';
import { pseudoDex } from './pseudodex.ts';
import { run, toWin, makeField, families, MIX, type Bot, type Win } from './field.ts';
import { Strategy } from '../strategy.ts';

const size = Number(process.argv[2] ?? 2000);
const stride = Number(process.argv[3] ?? 192);
const wins: Win[] = windows(pseudoDex(history(), Number(process.env.NOISE_SEED ?? 7)), 288, stride).map(toWin);

const fields: Record<string, Bot[]> = {
  calibrated: makeField(size, MIX, 99),
  concentrated: makeField(size, { nearHold: 0.05, buyHold: 0.4, trend: 0.1, rotation: 0.25, breakout: 0.2 }, 7),
};

const names = ['ETH', 'SOL', 'RAY'];
/** Entries 1 and 2's live rule: one minimal trade, threshold decaying from 3 to 1.5. */
const ONE = { pct: 20, holdBars: 1, repeat: false, floor: 1.5 };
/** The shipped Strategy (live rule, no practice replay), driven line by line. */
const shipped = (params: Record<string, unknown> = {}): Bot => (w, k, ctx) => {
  const s: Strategy = (ctx.mem.s ??= new Strategy({ replay: false, ...params }));
  for (let a = 0; a < 3; a++) {
    const t = 1_900_000_000_000 + k * 900_000;
    const line = `{"asset":"${names[a]}","t":${t},"open":"${Math.round(w.o[a]![k]! * 1e12)}","high":"0","low":"0","close":"${Math.round(w.c[a]![k]! * 1e12)}","volume":"0"}`;
    const d = JSON.parse(s.decide(line));
    if (d.action === 'buy') ctx.orders.push(a, 1, d.pct);
    if (d.action === 'sell') ctx.orders.push(a, -1, d.pct);
  }
};
const hold = (a: number | 'basket', at = 0, stop = 1): Bot => (w, k, ctx) => {
  const m = ctx.mem;
  m.pk = Math.max(m.pk ?? 1, ctx.equity);
  if (k === at) {
    if (a === 'basket') for (let b = 0; b < 3; b++) ctx.orders.push(b, 1, 33);
    else ctx.orders.push(a, 1, 100);
  }
  if (k > at && !m.out && ctx.equity < m.pk * (1 - stop)) {
    m.out = true;
    for (let b = 0; b < 3; b++) ctx.orders.push(b, -1, 100);
  }
};
/** All-in RAY (the highest-beta asset) while its trend is up, BTC otherwise. */
const betaTrend = (fast: number, slow: number): Bot => {
  const r = () => 0.5;
  void r;
  return (w, k, ctx) => {
    const m = (ctx.mem.t ??= { f: 0, s: 0 });
    const lp = Math.log(w.c[2]![k]!);
    if (k === 0) {
      m.f = lp;
      m.s = lp;
      ctx.orders.push(2, 1, 100);
      ctx.mem.in = true;
      return;
    }
    m.f += (lp - m.f) * (2 / (fast + 1));
    m.s += (lp - m.s) * (2 / (slow + 1));
    if (ctx.mem.in && m.f < m.s) {
      ctx.orders.push(2, -1, 100);
      ctx.mem.in = false;
    } else if (!ctx.mem.in && m.f > m.s && ctx.q[2]! === 0) {
      ctx.orders.push(2, 1, 100);
      ctx.mem.in = true;
    }
  };
};
/** Every time the shared-plus-own drop reaches z standard deviations, all-in on that asset for `hold` bars. */
const repeatBets = (z: number, hold: number): Bot => (w, k, ctx) => {
  const m = ctx.mem;
  m.v ??= [0, 0, 0];
  const zs = [0, 0, 0];
  for (let a = 0; a < 3; a++) {
    if (k === 0) continue;
    const r = Math.log(w.c[a]![k]! / w.c[a]![k - 1]!);
    zs[a] = k > 16 && m.v[a] > 0 ? r / Math.sqrt(m.v[a]) : 0;
    m.v[a] += (r * r - m.v[a]) / Math.min(k, 96);
  }
  const common = (zs[0]! + zs[1]! + zs[2]!) / 3;
  if (m.cur >= 0) {
    if (k >= m.until) {
      ctx.orders.push(m.cur, -1, 100);
      m.cur = -1;
      m.cool = k + 1;
    }
    return;
  }
  if (k <= (m.cool ?? 0) || k > 284) return;
  let best = -1, bs = z;
  for (let a = 0; a < 3; a++) {
    const sig = -(zs[a]! + common) / 2;
    if (sig >= bs) {
      bs = sig;
      best = a;
    }
  }
  if (best >= 0) {
    ctx.orders.push(best, 1, 100);
    m.cur = best;
    m.until = k + hold;
  } else if (k === 280 && !m.traded) {
    ctx.orders.push(0, 1, 20);
    m.cur = 0;
    m.until = k + 1;
  }
  if (best >= 0) m.traded = true;
};
const seeded = (fam: string, seed: number): Bot => {
  let x = seed;
  return families[fam]!(() => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  });
};

const candidates: Record<string, Bot | (() => Bot)> = {
  'shipped strategy.ts defaults (repeated 100% bets, hold 4)': () => shipped(),
  'current entry (near-flat, timed 20% one-bar)': () => shipped(ONE),
  'timed dislocation bet, 100% one bar': () => shipped({ ...ONE, pct: 100 }),
  'timed dislocation bet, 100%, threshold 4': () => shipped({ ...ONE, pct: 100, threshold: 4, floor: 2 }),
  'timed dislocation bet, 50% one bar': () => shipped({ ...ONE, pct: 50 }),
  'repeated 100% dislocation bets (z>3)': () => repeatBets(3, 1),
  'repeated 100% dislocation bets (z>4)': () => repeatBets(4, 1),
  'repeated 100% dislocation bets (z>3, hold 4)': () => repeatBets(3, 4),
  'all-in RAY hold from step 0': () => hold(2),
  'all-in RAY hold, 5% equity stop': () => hold(2, 0, 0.05),
  'all-in SOL hold': () => hold(1),
  'all-in ETH hold': () => hold(0),
  'all-in basket (33% each)': () => hold('basket'),
  'RAY all-in while EMA8>EMA48': () => betaTrend(8, 48),
  'RAY all-in while EMA16>EMA96': () => betaTrend(16, 96),
};
// a few all-in rotation and breakout bots with fixed draws (their parameters printed by name)
for (const seed of [23, 37]) candidates[`all-in rotation #${seed}`] = () => seeded('rotation', seed);
for (const seed of [5, 19]) candidates[`breakout chaser #${seed}`] = () => seeded('breakout', seed);

for (const [fname, field] of Object.entries(fields)) {
  // per window: the field's best score, 99th percentile and median
  const stats = wins.map((w) => {
    const xs = field.map((b) => run(w, b)).filter((s) => s > 0).sort((a, b) => a - b);
    return { max: xs[xs.length - 1]!, p99: xs[Math.floor(0.99 * (xs.length - 1))]!, p50: xs[Math.floor(0.5 * (xs.length - 1))]! };
  });
  const tops = stats.map((s) => s.max).sort((a, b) => a - b);
  console.log(`\nfield "${fname}" (${field.length} bots, ${wins.length} windows): best-of-field score median ${tops[Math.floor(tops.length / 2)]!.toFixed(4)}, p10 ${tops[Math.floor(tops.length * 0.1)]!.toFixed(4)}, p90 ${tops[Math.floor(tops.length * 0.9)]!.toFixed(4)}`);
  for (const [cname, make] of Object.entries(candidates)) {
    if (process.env.ONLY && !process.env.ONLY.split(",").some((s) => cname.includes(s))) continue;
    const sc = wins.map((w) => run(w, (make as () => Bot)()));
    const top = sc.filter((s, i) => s > stats[i]!.max).length / wins.length;
    const top1 = sc.filter((s, i) => s > stats[i]!.p99).length / wins.length;
    const near2 = sc.filter((s, i) => s > stats[i]!.max - 0.002).length / wins.length;
    const near5 = sc.filter((s, i) => s > stats[i]!.max - 0.005).length / wins.length;
    const half = sc.filter((s, i) => s > stats[i]!.p50).length / wins.length;
    const sorted = [...sc].sort((a, b) => a - b);
    console.log(
      `  ${cname.padEnd(46)} P(top3) ${(top * 100).toFixed(2).padStart(5)}%  within0.2% ${(near2 * 100).toFixed(1).padStart(5)}%  within0.5% ${(near5 * 100).toFixed(1).padStart(5)}%  P(top1%) ${(top1 * 100).toFixed(1).padStart(5)}%  P(>field median) ${(half * 100).toFixed(0).padStart(3)}%  mean ${(sc.reduce((a, b) => a + b, 0) / sc.length).toFixed(4)} median ${sorted[Math.floor(sorted.length / 2)]!.toFixed(4)} max ${sorted[sorted.length - 1]!.toFixed(4)}`,
    );
  }
}
