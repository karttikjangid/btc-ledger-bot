// Research only: four fields of 2000 bots and, for each historical window, the best score each field reaches (beating
// every bot of 2000 is about the quantile of a top-3 place among 6000), cached for research/search.ts.
//
// Fields:
//   matched     a pool of 30000 random-parameter bots (research/field.ts families) resampled so their behaviour on the
//               real practice window matches the real accounts' (their latest entry in the public export, replays
//               left out): the same joint distribution of trade count, drawdown and final BTC, cell by cell.
//   nearHold    60% near-hold bots (one or two small trades), 40% the matched field.
//   trend       trend followers only: per-asset EMA trend, all-in rotation and breakout bots, random parameters.
//   allIn       aggressive all-in bots only: 100% buy-and-hold of one asset (with or without a stop), all-in rotation
//               and all-in breakout.
//
// Windows: 288 steps every 48 steps (12 h) of the pseudo-DEX history (research/pseudodex.ts, seed 7), split by time:
// design = windows that end in the first half of the history, test = windows that start in the second half; windows
// touching the practice window (2026-12-01..04, used to fit the field and the noise) are left out of both.
// Usage: node research/field2.ts <kit dir> <export.jsonl>   (writes research/data/fields.json)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { history, practice } from './data.ts';
import { pseudoDex } from './pseudodex.ts';
import { run, toWin, families, lastRun, type Bot, type Win } from './field.ts';

const here = dirname(fileURLToPath(import.meta.url));
const PRACTICE_START = Date.UTC(2026, 11, 1);
const PRACTICE_END = Date.UTC(2026, 11, 4);

export function windowSets() {
  const all = pseudoDex(history(), 7);
  const mid = all[Math.floor(all.length / 2)]![0]!.t;
  const design: { t: number; w: Win; steps: typeof all }[] = [];
  const test: { t: number; w: Win; steps: typeof all }[] = [];
  for (let s = 0; s + 288 <= all.length; s += 48) {
    const steps = all.slice(s, s + 288);
    const t0 = steps[0]![0]!.t, t1 = steps[287]![0]!.t;
    if (t1 >= PRACTICE_START && t0 <= PRACTICE_END) continue;
    if (t1 < mid) design.push({ t: t0, w: toWin(steps), steps });
    else if (t0 >= mid) test.push({ t: t0, w: toWin(steps), steps });
  }
  return { design, test, mid };
}

function rng(seed: number) {
  let x = seed;
  return () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
}

const binOf = (x: number, edges: number[]) => {
  let i = 0;
  while (i < edges.length && x >= edges[i]!) i++;
  return i;
};
const TR = [3, 5, 11, 31];
const DD = [0.002, 0.01, 0.02, 0.03, 0.06];
const FI = [0.98, 1.0, 1.02, 1.04, 1.06, 1.08, 1.1];

if (import.meta.url === `file://${process.argv[1]}`) {
  const kit = process.argv[2]!;
  const evidence = (() => {
    const L = readFileSync(process.argv[3]!, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.type === 'entry' && l.status === 'finished');
    const latest = new Map<string, any>();
    for (const e of L) if (!latest.has(e.handle) || e.created_at > latest.get(e.handle).created_at) latest.set(e.handle, e);
    const out: { trades: number; dd: number; final: number }[] = [];
    for (const e of latest.values()) {
      const m = e.runs.find((x: any) => x.phase === 'dev' && x.result)?.result.performance?.metrics;
      if (!m || m.trades === 0 || Number(m.score_pbtc) / 1e12 >= 1.4) continue;
      out.push({ trades: m.trades, dd: m.drawdown_ppm / 1e6, final: Number(m.final_pbtc) / 1e12 });
    }
    return out;
  })();

  // the practice window through the exact-rule float engine, with trades counted from fills: use the curve via a probe
  const pw = toWin(practice(kit));
  const r = rng(4242);
  const names = Object.keys(families);
  type PoolBot = { fam: string; seed: number; cell: string; final: number };
  const pool: PoolBot[] = [];
  for (let i = 0; i < 30000; i++) {
    const fam = names[i % names.length]!;
    const seed = 1 + Math.floor(r() * 2 ** 30);
    const bot = makeBot(fam, seed);
    const m = measure(pw, bot);
    if (m.trades === 0) continue;
    pool.push({ fam, seed, cell: `${binOf(m.trades, TR)}:${binOf(m.dd, DD)}:${binOf(m.final, FI)}`, final: m.final });
  }
  const byCell = new Map<string, PoolBot[]>();
  for (const p of pool) (byCell.get(p.cell) ?? byCell.set(p.cell, []).get(p.cell)!).push(p);
  const cells = [...byCell.keys()].map((c) => c.split(':').map(Number));
  const pickFor = (e: { trades: number; dd: number; final: number }) => {
    const want = [binOf(e.trades, TR), binOf(e.dd, DD), binOf(e.final, FI)];
    let key = want.join(':');
    if (!byCell.has(key)) {
      let best = Infinity;
      for (const c of cells) {
        const d = Math.abs(c[0]! - want[0]!) + Math.abs(c[1]! - want[1]!) + 2 * Math.abs(c[2]! - want[2]!);
        if (d < best) {
          best = d;
          key = c.join(':');
        }
      }
    }
    const list = byCell.get(key)!;
    return list[Math.floor(r() * list.length)]!;
  };
  const matched: PoolBot[] = [];
  for (let i = 0; i < 2000; i++) matched.push(pickFor(evidence[Math.floor(r() * evidence.length)]!));

  const spec = (fam: string, n: number) => Array.from({ length: n }, () => ({ fam, seed: 1 + Math.floor(r() * 2 ** 30) }));
  const fields: Record<string, { fam: string; seed: number }[]> = {
    matched,
    nearHold: [...spec('nearHold', 1200), ...matched.slice(0, 800)],
    trend: [...spec('trend', 700), ...spec('rotation', 700), ...spec('breakout', 600)],
    allIn: [...spec('allInHold', 800), ...spec('allInRotation', 700), ...spec('allInBreakout', 500)],
  };

  // how well each field matches the evidence on the practice window
  const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.floor(p * (xs.length - 1))]!;
  const show = (label: string, ms: { trades: number; dd: number; final: number; score: number }[]) =>
    console.log(`${label.padEnd(10)} trades p25/50/75 ${q(ms.map((m) => m.trades), 0.25)}/${q(ms.map((m) => m.trades), 0.5)}/${q(ms.map((m) => m.trades), 0.75)}  dd p50 ${q(ms.map((m) => m.dd), 0.5).toFixed(4)}  final p10/50/90 ${q(ms.map((m) => m.final), 0.1).toFixed(3)}/${q(ms.map((m) => m.final), 0.5).toFixed(3)}/${q(ms.map((m) => m.final), 0.9).toFixed(3)}  score p50/p90/p99 ${q(ms.map((m) => m.score), 0.5).toFixed(3)}/${q(ms.map((m) => m.score), 0.9).toFixed(3)}/${q(ms.map((m) => m.score), 0.99).toFixed(3)}`);
  show('evidence', evidence.map((e) => ({ ...e, score: e.final * (1 - e.dd) })));
  for (const [name, f] of Object.entries(fields)) show(name, f.map((b) => measure(pw, makeBot(b.fam, b.seed))).filter((m) => m.trades > 0));

  const { design, test, mid } = windowSets();
  console.log(`windows: design ${design.length} (to ${new Date(mid).toISOString().slice(0, 10)}), test ${test.length} (from it)`);
  const out: Record<string, { design: number[][]; test: number[][] }> = {};
  for (const [name, f] of Object.entries(fields)) {
    const bots = f.map((b) => () => makeBot(b.fam, b.seed));
    const top = (set: { w: Win }[]) =>
      set.map(({ w }) => {
        const xs = bots.map((mk) => run(w, mk())).filter((s) => s > 0).sort((a, b) => b - a);
        return [xs[0]!, xs[9]!, xs[19]!]; // best (top 3 of 6000), 10th, 20th
      });
    out[name] = { design: top(design), test: top(test) };
    console.log(`field ${name}: done`);
  }
  writeFileSync(join(here, 'data', 'fields.json'), JSON.stringify({ design: design.map((d) => d.t), test: test.map((d) => d.t), fields: out }));
}

/** A field bot from its family and seed (the extra all-in families are research/field.ts families at size 100). */
export function makeBot(fam: string, seed: number): Bot {
  const r = rng(seed);
  if (fam === 'allInHold') {
    const a = Math.floor(r() * 3), at = Math.floor(r() * 24), stop = r() < 0.5 ? 0.03 + r() * 0.1 : 1;
    return (w, k, ctx) => {
      const m = ctx.mem;
      m.pk = Math.max(m.pk ?? 1, ctx.equity);
      if (k === at) ctx.orders.push(a, 1, 100);
      if (k > at && !m.out && ctx.equity < m.pk * (1 - stop)) {
        m.out = true;
        ctx.orders.push(a, -1, 100);
      }
    };
  }
  const base = fam === 'allInRotation' ? 'rotation' : fam === 'allInBreakout' ? 'breakout' : fam;
  if (base !== fam) {
    // the same family with its size pinned to 100: draw the family's parameters, then swap the size draw
    let n = 0;
    const r2 = () => {
      n += 1;
      return r();
    };
    const bot = families[base]!(r2);
    return (w, k, ctx) => {
      bot(w, k, ctx);
      for (let i = 2; i < ctx.orders.length; i += 3) if (ctx.orders[i - 1]! > 0) ctx.orders[i] = 100;
    };
  }
  return families[fam]!(r);
}

/** Trades (fills), drawdown, final BTC and score of a bot on a window, through the float engine. */
export function measure(w: Win, bot: Bot) {
  const score = run(w, bot);
  return { score, trades: lastRun.trades, dd: 1 - lastRun.keep, final: lastRun.final };
}
